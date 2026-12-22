/**
 * 会话级能力开关的持久化存储（Skills / MCP）。
 *
 * 背景：插件的「当前对话」开关原本是纯内存态（`mcp/loader.ts` 的
 * `sessionToggles`、`skills/session.ts` 的 `explicit`），宿主重启 / agent 重建后
 * 即回到项目默认，用户看到的行为与重启前不一致。本模块把**显式会话覆盖**
 * 落盘，让同一会话在重启 / resume 后恢复原状。
 *
 * 存储契约：
 *
 *   - SQLite：`<dshHome>/storages/dsh-capability-settings/capability-settings.sqlite3`
 *     （`node:sqlite`，WAL；表 `sessions` + `session_toggles`，见 shared/capability-db.ts）；
 *   - 旧文件 `<dshHome>/dsh-capability-settings/session-capabilities.json` 首次打开时
 *     一次性导入（带 meta 标记，幂等），**旧文件保留**作为回滚备份；
 *   - 写入按行 UPSERT / DELETE（只改变化的 session / toggle 行），不再整文件重写；
 *   - 读：数据库缺失 / 损坏 → 空表 + `warn`，不阻断 MCP 挂载与会话开关；
 *   - 写：内存镜像 + 行级事务；写失败只 `warn`，**本次运行内仍生效**；
 *   - **不存密钥、不存会话内容**：只有 sessionId、三个域的开关键、诊断用
 *     cwd / headerCreatedAt。
 *
 * 三个域共用同一记录（`skills` / `mcp` / `tools`），互不影响；`tools` 域为
 * v13 additive 新增（键 `plugin:<unit>`，`version` 仍为 1，旧版读忽略该字段）。
 *
 * 记录形状（`version: 1`）：
 *
 * ```jsonc
 * {
 *   "version": 1,
 *   "sessions": {
 *     "<sessionId>": {
 *       "updatedAt": 1761328800000,
 *       "headerCreatedAt": 1761000000000,
 *       "cwd": "/path/to/project",
 *       "skills": { "figma-workbench": false },
 *       "mcp": { "project:github": false, "server:figma": true },
 *       // v13 additive（version 不变）：插件级 Tools 开关，键 = 开关单元 id
 *       "tools": { "plugin:dsh-univer-office": false, "plugin:__unattributed__": false },
 *       "missingSince": 1761328800000
 *     }
 *   }
 * }
 * ```
 *
 * `headerCreatedAt` 用于防 sessionId 复用（不一致 ⇒ 丢弃旧记录）；
 * `missingSince` 是两阶段对账的"疑似已删除"标记，见 {@link SessionStateStore.reconcile}。
 *
 * @module dsh-capability-settings/session-state
 */

import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import {
  capabilityDbFile,
  legacyPluginDataDir,
  pluginStorageDir,
} from "./shared/storage-paths.js";
import { getDbMeta, openCapabilityDatabase, setDbMeta } from "./shared/capability-db.js";
import { errMessage } from "./shared/errors.js";
import { readJsonDocument } from "./shared/json-config.js";
import {
  canonicalizeToggleKeys,
  mirrorKeyFor,
  type MigrationReport,
} from "./tools/attribution/migrate.js";
import { canonicalUnitId } from "./tools/attribution/unit-id.js";

/** 当前数据文件版本；版本不认识时整份忽略（不猜测迁移）。 */
export const SESSION_STATE_VERSION = 1;

/**
 * 派生继承模式：新派生的 subagent / teammate 在创建那一刻继承什么。
 *
 * - `session`（默认）：复制当前会话的显式能力覆盖（Skills / MCP / Tools）；
 * - `workspace`：不复制，子 agent 使用工作区 / 项目默认能力；
 * - `dynamic`（v24）：按子 agent 首条任务在工作区默认能力上打分，只启用
 *   `score >= 阈值` 的能力；空集 / Jev 不可用 / 超时时回退 `session`。
 *
 * 只影响创建时刻，已存在的派生 agent 不受影响。
 */
export type DeriveMode = "session" | "workspace" | "dynamic";

/** 动态选择的创建时结果（派生会话页只读展示；不参与后续创建）。 */
export interface DerivedDynamicInfo {
  /** `ok` = 按首条任务选出并应用；`fallback` = 已回退继承策略。 */
  status: "ok" | "fallback";
  /**
   * fallback 原因码（诊断 / UI 文案用）：
   * `no-config` | `no-key` | `timeout` | `error` | `empty` | `missing` |
   * `unavailable`。
   */
  reason?: string;
  /** 本次使用的相关度阈值（0–1）。 */
  threshold: number;
  /** 达到阈值的已启用量。 */
  selected: number;
  /** 参与打分的候选总数。 */
  total: number;
  /** 三域各自选中数。 */
  counts: { skills: number; mcp: number; tools: number };
  /** fallback 时实际回退到的策略（`session` / `workspace`）。 */
  fallback?: "session" | "workspace";
  /** 写入时间（毫秒）。 */
  at: number;
}

/** 派生继承模式的默认值（与 UI 下拉的默认选中项一致）。 */
export const DEFAULT_DERIVE_MODE: DeriveMode = "session";

/** 插件在 dsh home 下的目录名（与包名一致，和 `jev.json` 共用）。 */
export const SESSION_STATE_DIR_NAME = "dsh-capability-settings";

/** 数据文件名。 */
export const SESSION_STATE_FILE_NAME = "session-capabilities.json";

/** 疑似已删除会话的默认宽限期（两阶段对账；24 小时）。 */
export const SESSION_STATE_GRACE_MS = 24 * 60 * 60 * 1000;

/** 配置目录：`<dshHome>/storages/dsh-capability-settings`。 */
export function sessionStateDir(dshHome?: string): string {
  return pluginStorageDir(dshHome);
}

/** SQLite 数据库：`<dshHome>/storages/dsh-capability-settings/capability-settings.sqlite3`。 */
export function sessionStateDbFile(dshHome?: string): string {
  return capabilityDbFile(dshHome);
}

/** 当前数据文件（SQLite 数据库；保留旧导出名）。 */
export function sessionStateFile(dshHome?: string): string {
  return capabilityDbFile(dshHome);
}

/** 旧 JSON 数据文件（只读迁移来源 / 回滚备份）：`<dshHome>/dsh-capability-settings/session-capabilities.json`。 */
export function legacySessionStateFile(dshHome?: string): string {
  return join(legacyPluginDataDir(dshHome), SESSION_STATE_FILE_NAME);
}

/** 写记录时一并保存的会话元数据（防 id 复用 / 诊断）。 */
export interface SessionStateMeta {
  /** 会话工作目录（仅诊断，不参与匹配）。 */
  cwd?: string;
  /** 会话 header 的创建时间（与记录不一致 ⇒ 视为新会话，丢弃旧记录）。 */
  headerCreatedAt?: number;
}

/** 一个会话的记录。 */
export interface SessionStateEntry {
  /** 最后一次写入时间（毫秒）。 */
  updatedAt: number;
  /** 会话 header 创建时间（防 sessionId 复用）。 */
  headerCreatedAt?: number;
  /** 会话工作目录（仅诊断）。 */
  cwd?: string;
  /** Skills 显式开关（名字 → 是否启用；只存显式覆盖）。 */
  skills?: Record<string, boolean>;
  /** MCP 显式开关（`project:<key>` / `server:<serverName>` → 是否启用）。 */
  mcp?: Record<string, boolean>;
  /**
   * Tools 显式开关（`plugin:<unit>` → 是否启用；`plugin:__unattributed__` =
   * 「来源未识别」单元）。
   *
   * v13 additive：`version` 仍为 1；旧版插件读本文件时忽略该字段（降级 =
   * 回到默认全开，见 CHANGELOG）。键只存**单元 id**，不存工具名——插件升级
   * 增减工具后 deny 名单自动跟随（见 `tools/manager.ts`）。
   */
  tools?: Record<string, boolean>;
  /**
   * 本会话的派生继承模式（仅作用于**本会话之后创建**的 subagent / teammate）。
   * 缺省 = {@link DEFAULT_DERIVE_MODE}（`session`）。
   */
  deriveMode?: DeriveMode;
  /**
   * 本会话作为**派生会话**被创建时实际使用的继承模式（只读快照，
   * 由 `seedDerived` 写入；用于派生会话页展示，不参与后续创建）。
   */
  derivedMode?: DeriveMode;
  /** 本会话的派生来源（直接父 session id；只读诊断 / 派生会话页展示）。 */
  derivedFrom?: string;
  /** 派生快照写入时间（毫秒）。 */
  derivedAt?: number;
  /** 动态选择的创建时结果（仅 `derivedMode === "dynamic"`；只读展示）。 */
  derivedDynamic?: DerivedDynamicInfo;
  /** 两阶段对账的"首次发现不存在"时间戳；确认存在后清除。 */
  missingSince?: number;
}

/** 数据文件完整形状。 */
export interface SessionStateSnapshot {
  version: number;
  sessions: Record<string, SessionStateEntry>;
}

/** 结构化 logger 子集（与插件其它模块一致，缺省静默）。 */
export interface SessionStateLogger {
  warn?: (message: string) => void;
  info?: (message: string) => void;
}

/** 对账输入：由调度层（`session-state-reconcile.ts`）提供外部的存在性判断。 */
export interface SessionStateReconcileInput {
  /** 当前 live（有 agent/session 对象）的会话 id。 */
  liveIds: ReadonlySet<string>;
  /** 持久化快照探测：true = 存在；false = 确认不存在；undefined = 无法判断（保留）。 */
  persisted: (sessionId: string) => Promise<boolean | undefined>;
  /** `allowDelete=false` 时只标记 `missingSince`，绝不删除（关机 / disposed 触发时用）。 */
  allowDelete: boolean;
  /** 当前时间（测试注入）；缺省 `Date.now()`。 */
  now?: number;
  /** 宽限期（测试注入）；缺省 {@link SESSION_STATE_GRACE_MS}。 */
  graceMs?: number;
}

/** 对账结果（诊断 / 测试用）。 */
export interface SessionStateReconcileResult {
  /** 本轮检查的记录数。 */
  checked: number;
  /** 本轮确认"不存在"的会话（含未到宽限期、仅标记的）。 */
  missing: string[];
  /** 本轮真正删除的会话。 */
  removed: string[];
  /** 本轮判定存在的会话。 */
  retained: string[];
}

/** 构造参数。 */
export interface SessionStateDeps {
  /** dsh home 覆盖（缺省 `resolveDshHome()`）。 */
  dshHome?: string;
  /** 日志（缺省静默）。 */
  logger?: SessionStateLogger;
  /** 时间源覆盖（测试用）。 */
  now?: () => number;
}

/** 会话级开关存储（挂到宿主侧；两个域共用同一实例）。 */
export interface SessionStateStore {
  /** 数据文件绝对路径（诊断 / 测试）。 */
  readonly filePath: string;
  /** 懒加载磁盘快照（幂等；读取失败降级为空表，不抛）。 */
  ready(): Promise<void>;
  /** 某会话的 Skills 显式开关（同步；调用方需先 `await ready()`）。 */
  skills(sessionId: string): Readonly<Record<string, boolean>>;
  /** 某会话的 MCP 显式开关（同步；调用方需先 `await ready()`）。 */
  mcp(sessionId: string): Readonly<Record<string, boolean>>;
  /** 某会话的 Tools 显式开关（同步；调用方先 `await ready()`；只回规范 `plugin:` 键）。 */
  tools(sessionId: string): Readonly<Record<string, boolean>>;
  /** 某会话的派生继承模式（缺省 `session`；调用方先 `await ready()`）。 */
  deriveMode(sessionId: string): DeriveMode;
  /** 某会话作为派生会话的创建时信息（无记录 / 非派生会话时返回 undefined）。 */
  derivedInfo(
    sessionId: string,
  ): { mode: DeriveMode; from?: string; at?: number; dynamic?: DerivedDynamicInfo } | undefined;
  /** 写 / 清除本会话的派生继承模式（`undefined` = 恢复默认 `session`）。 */
  setDeriveMode(sessionId: string, mode: DeriveMode | undefined, meta?: SessionStateMeta): Promise<void>;
  /**
   * 创建派生会话时写入一次性快照（**一次落盘**）：
   * 记录创建模式 / 来源；`session` 与 `dynamic` 会复制/写入三域开关，
   * `workspace` 不写开关。不复制 `deriveMode` 本身（子会话对自己后代的模式
   * 仍按默认）。
   */
  seedDerived(
    sessionId: string,
    from: string,
    mode: DeriveMode,
    toggles: {
      skills?: Readonly<Record<string, boolean>>;
      mcp?: Readonly<Record<string, boolean>>;
      tools?: Readonly<Record<string, boolean>>;
    },
    meta?: SessionStateMeta,
    dynamic?: DerivedDynamicInfo,
  ): Promise<void>;
  /**
   * 会话分叉（对话「分叉」）时把源会话的显式覆盖复制到新会话记录（一次落盘）。
   *
   * 与 {@link seedDerived} 的区别：不写 `derived*` 元数据——分叉会话仍是普通
   * 会话（派生继承下拉、派生页只服务 subagent / teammate），只是创建时复制
   * 了当时的会话级能力开关。三域都为空时不建记录。
   */
  inheritToggles(
    sessionId: string,
    toggles: {
      skills?: Readonly<Record<string, boolean>>;
      mcp?: Readonly<Record<string, boolean>>;
      tools?: Readonly<Record<string, boolean>>;
    },
    meta?: SessionStateMeta,
  ): Promise<void>;
  /**
   * 一次性 unit id 迁移（D2）：把 `plugin:<旧 display>` 归一为 `plugin:<包名>`，
   * 同时写入旧键镜像（可回滚）并保留未知键；幂等（已 settled 不写盘）。
   */
  migrateToolsUnits(): Promise<MigrationReport>;
  /**
   * 校验记录是否仍属于"当前这个会话"。
   *
   * `headerCreatedAt` 不一致（sessionId 复用）⇒ 丢弃旧记录并返回 false；
   * 无记录也返回 false（调用方按"无显式覆盖"处理）。
   */
  verifySession(sessionId: string, meta?: SessionStateMeta): boolean;
  /** 写 / 清除一个 Skills 显式开关（`enabled === undefined` = 清除）。 */
  setSkill(sessionId: string, name: string, enabled: boolean | undefined, meta?: SessionStateMeta): Promise<void>;
  /** 写 / 清除一个 MCP 显式开关（`enabled === undefined` = 清除）。 */
  setMcp(sessionId: string, toggleKey: string, enabled: boolean | undefined, meta?: SessionStateMeta): Promise<void>;
  /** 写 / 清除一个 Tools 显式开关（`enabled === undefined` = 清除覆盖）。 */
  setTool(sessionId: string, unitKey: string, enabled: boolean | undefined, meta?: SessionStateMeta): Promise<void>;
  /**
   * 批量写 / 清除同一域的多个键（**一次落盘**）。
   *
   * 供 R1 批量端点与 MCP 批量写使用：`entries` 里的 `undefined` = 清除该键，
   * **空表 = 不改任何键**（不是"清空全部"）。批量 QPS 下避免逐条
   * "读盘-合并-原子写"。
   */
  setToggles(
    sessionId: string,
    domain: "skills" | "mcp" | "tools",
    entries: Readonly<Record<string, boolean | undefined>>,
    meta?: SessionStateMeta,
  ): Promise<void>;
  /** 删除某会话的全部记录（对账确认删除 / 显式清理时用）。 */
  forget(sessionId: string): Promise<void>;
  /** 两阶段对账：见 {@link SessionStateReconcileInput}。 */
  reconcile(input: SessionStateReconcileInput): Promise<SessionStateReconcileResult>;
  /** 当前内存镜像（只读副本；诊断 / 测试）。 */
  entries(): Readonly<Record<string, SessionStateEntry>>;
  /** 会话摘要列表（按 updatedAt 降序；稳定分页）。 */
  listSessions(limit?: number, offset?: number): SessionStateSummary[];
  /** 会话记录总数（分页用）。 */
  sessionCount(): number;
  /** 卸载：停止后续写入（进行中的写盘不会被打断）。 */
  dispose(): void;
}

/** 列表 / 分页用的会话摘要。 */
export interface SessionStateSummary {
  sessionId: string;
  updatedAt: number;
  cwd?: string;
  missingSince?: number;
}

/** 空快照。 */
function emptySnapshot(): SessionStateSnapshot {
  return { version: SESSION_STATE_VERSION, sessions: {} };
}

/** 布尔开关表清洗：只收 boolean 值。 */
function sanitizeToggles(raw: unknown): Record<string, boolean> | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const toggles: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "boolean") toggles[key] = value;
  }
  return Object.keys(toggles).length > 0 ? toggles : undefined;
}

/** 单条动态选择结果清洗：形状不合法整条丢弃（只读展示用，不阻塞派生）。 */
function sanitizeDynamicInfo(raw: unknown): DerivedDynamicInfo | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;
  if (source.status !== "ok" && source.status !== "fallback") return undefined;
  if (typeof source.threshold !== "number" || !Number.isFinite(source.threshold)) return undefined;
  if (source.threshold < 0 || source.threshold > 1) return undefined;
  const selected = typeof source.selected === "number" && Number.isFinite(source.selected) ? source.selected : 0;
  const total = typeof source.total === "number" && Number.isFinite(source.total) ? source.total : 0;
  const countsRaw =
    source.counts !== null && typeof source.counts === "object" && !Array.isArray(source.counts)
      ? (source.counts as Record<string, unknown>)
      : {};
  const countOf = (key: string): number => {
    const value = countsRaw[key];
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;
  };
  const info: DerivedDynamicInfo = {
    status: source.status,
    threshold: source.threshold,
    selected: selected >= 0 ? Math.trunc(selected) : 0,
    total: total >= 0 ? Math.trunc(total) : 0,
    counts: { skills: countOf("skills"), mcp: countOf("mcp"), tools: countOf("tools") },
    at: typeof source.at === "number" && Number.isFinite(source.at) ? source.at : 0,
  };
  if (typeof source.reason === "string" && source.reason.length > 0) info.reason = source.reason;
  if (source.fallback === "session" || source.fallback === "workspace") info.fallback = source.fallback;
  return info;
}

/** 单条记录清洗：非法形状丢弃，未知字段忽略。 */
function sanitizeEntry(raw: unknown): SessionStateEntry | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;
  const entry: SessionStateEntry = { updatedAt: typeof source.updatedAt === "number" && Number.isFinite(source.updatedAt) ? source.updatedAt : 0 };
  if (typeof source.headerCreatedAt === "number" && Number.isFinite(source.headerCreatedAt)) entry.headerCreatedAt = source.headerCreatedAt;
  if (typeof source.cwd === "string" && source.cwd.length > 0) entry.cwd = source.cwd;
  const skills = sanitizeToggles(source.skills);
  if (skills !== undefined) entry.skills = skills;
  const mcp = sanitizeToggles(source.mcp);
  if (mcp !== undefined) entry.mcp = mcp;
  const toolsRaw = sanitizeToggles(source.tools);
  if (toolsRaw !== undefined) {
    // unit id 迁移：读时归一（未知键原样保留，写盘时也不删）。
    const canonicalTools = canonicalizeToggleKeys(toolsRaw).entries as Record<string, boolean>;
    // 已迁移的记录里「旧键镜像」与规范键并存：读时保留镜像（否则会被判成
    // 未迁移而反复写回，破坏迁移幂等）。
    for (const [key, value] of Object.entries(toolsRaw)) {
      if (canonicalTools[key] !== undefined) continue;
      if (!key.startsWith("plugin:")) continue;
      const unit = canonicalUnitId(key.slice("plugin:".length));
      if (unit === undefined) continue;
      const canonicalKey = `plugin:${unit}`;
      // 仅当磁盘上「规范键已存在」时才保留镜像（迁移前的旧键不合成，否则会误判已迁移）。
      if (toolsRaw[canonicalKey] !== undefined && canonicalTools[canonicalKey] === value) canonicalTools[key] = value;
    }
    entry.tools = canonicalTools;
  }
  const isDeriveMode = (value: unknown): value is DeriveMode =>
    value === "session" || value === "workspace" || value === "dynamic";
  if (isDeriveMode(source.deriveMode)) entry.deriveMode = source.deriveMode;
  if (isDeriveMode(source.derivedMode)) entry.derivedMode = source.derivedMode;
  if (typeof source.derivedFrom === "string" && source.derivedFrom.length > 0) entry.derivedFrom = source.derivedFrom;
  if (typeof source.derivedAt === "number" && Number.isFinite(source.derivedAt)) entry.derivedAt = source.derivedAt;
  const dynamic = sanitizeDynamicInfo(source.derivedDynamic);
  if (dynamic !== undefined) entry.derivedDynamic = dynamic;
  if (typeof source.missingSince === "number" && Number.isFinite(source.missingSince)) entry.missingSince = source.missingSince;
  // 完全空的记录没有保存价值（只有 meta 也不影响语义，但会让文件膨胀）。
  if (
    entry.skills === undefined &&
    entry.mcp === undefined &&
    entry.tools === undefined &&
    entry.deriveMode === undefined &&
    entry.derivedMode === undefined &&
    entry.derivedFrom === undefined &&
    entry.derivedDynamic === undefined &&
    entry.missingSince === undefined
  ) {
    return undefined;
  }
  return entry;
}

/** 整份快照清洗：版本不认识时整份忽略（返回空表）。 */
function sanitizeSnapshot(raw: Record<string, unknown>): SessionStateSnapshot {
  if (raw.version !== SESSION_STATE_VERSION) {
    throw new Error(`unsupported session-capabilities version: ${String(raw.version)}`);
  }
  const source = raw.sessions;
  if (source === null || typeof source !== "object" || Array.isArray(source)) return emptySnapshot();
  const sessions: Record<string, SessionStateEntry> = {};
  for (const [sessionId, value] of Object.entries(source as Record<string, unknown>)) {
    const entry = sanitizeEntry(value);
    if (entry !== undefined) sessions[sessionId] = entry;
  }
  return { version: SESSION_STATE_VERSION, sessions };
}

/** 记录是否已经没有任何开关（用于"清空后删整条"）。 */
function isEmptyEntry(entry: SessionStateEntry): boolean {
  if (entry.missingSince !== undefined) return false;
  if (
    entry.deriveMode !== undefined ||
    entry.derivedMode !== undefined ||
    entry.derivedFrom !== undefined ||
    entry.derivedDynamic !== undefined
  ) {
    return false;
  }
  return (
    Object.keys(entry.skills ?? {}).length === 0 &&
    Object.keys(entry.mcp ?? {}).length === 0 &&
    Object.keys(entry.tools ?? {}).length === 0
  );
}

/**
 * 构造会话级开关存储。
 *
 * 单实例语义：MCP loader 与 Skills 会话注册表必须共用**同一个** store
 * （组合根注入），否则两个域各自"读盘-改-写"会互相覆盖。
 *
 * @param deps dsh home / 日志 / 时间源
 */
/** 旧 JSON 导入标记（meta 表键）；写入后不再重复导入。 */
const LEGACY_IMPORT_META_KEY = "migration.session-capabilities.v1";

/** `sessions` 表行。 */
interface SessionRow {
  session_id: string;
  updated_at: number;
  header_created_at: number | null;
  cwd: string | null;
  derive_mode: string | null;
  derived_mode: string | null;
  derived_from: string | null;
  derived_at: number | null;
  derived_dynamic_json: string | null;
  missing_since: number | null;
}

/** `session_toggles` 表行。 */
interface ToggleRow {
  session_id: string;
  domain: "skills" | "mcp" | "tools";
  toggle_key: string;
  enabled: number;
}

function isDeriveModeValue(value: unknown): value is DeriveMode {
  return value === "session" || value === "workspace" || value === "dynamic";
}

/** 深拷贝一个会话记录（用于计算行级 diff；记录很小）。 */
function cloneEntry(entry: SessionStateEntry | undefined): SessionStateEntry | undefined {
  return entry === undefined ? undefined : (JSON.parse(JSON.stringify(entry)) as SessionStateEntry);
}

/** 把一行 sessions 记录还原成内存形态。 */
function decodeSessionRow(row: SessionRow): SessionStateEntry {
  const entry: SessionStateEntry = { updatedAt: Number(row.updated_at ?? 0) };
  if (typeof row.header_created_at === "number") entry.headerCreatedAt = row.header_created_at;
  if (typeof row.cwd === "string" && row.cwd.length > 0) entry.cwd = row.cwd;
  if (isDeriveModeValue(row.derive_mode)) entry.deriveMode = row.derive_mode;
  if (isDeriveModeValue(row.derived_mode)) entry.derivedMode = row.derived_mode;
  if (typeof row.derived_from === "string" && row.derived_from.length > 0) entry.derivedFrom = row.derived_from;
  if (typeof row.derived_at === "number") entry.derivedAt = row.derived_at;
  if (typeof row.derived_dynamic_json === "string" && row.derived_dynamic_json.length > 0) {
    try {
      const dynamic = sanitizeDynamicInfo(JSON.parse(row.derived_dynamic_json));
      if (dynamic !== undefined) entry.derivedDynamic = dynamic;
    } catch {
      /* 损坏的派生展示信息忽略（不影响开关） */
    }
  }
  if (typeof row.missing_since === "number") entry.missingSince = row.missing_since;
  return entry;
}

/** 全量写一个会话（仅旧 JSON 导入 / 修复时用）。 */
function fullUpsertSession(db: DatabaseSync, sessionId: string, entry: SessionStateEntry): void {
  upsertSessionMeta(db, sessionId, entry);
  db.prepare("DELETE FROM session_toggles WHERE session_id = ?").run(sessionId);
  const insert = db.prepare(
    "INSERT INTO session_toggles (session_id, domain, toggle_key, enabled) VALUES (?, ?, ?, ?)",
  );
  for (const domain of ["skills", "mcp", "tools"] as const) {
    const toggles = entry[domain] ?? {};
    for (const [key, enabled] of Object.entries(toggles)) {
      insert.run(sessionId, domain, key, enabled ? 1 : 0);
    }
  }
}

/** UPSERT sessions 行的非开关列。 */
function upsertSessionMeta(db: DatabaseSync, sessionId: string, entry: SessionStateEntry): void {
  db.prepare(
    `INSERT INTO sessions (
       session_id, updated_at, header_created_at, cwd, derive_mode, derived_mode,
       derived_from, derived_at, derived_dynamic_json, missing_since
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET
       updated_at = excluded.updated_at,
       header_created_at = excluded.header_created_at,
       cwd = excluded.cwd,
       derive_mode = excluded.derive_mode,
       derived_mode = excluded.derived_mode,
       derived_from = excluded.derived_from,
       derived_at = excluded.derived_at,
       derived_dynamic_json = excluded.derived_dynamic_json,
       missing_since = excluded.missing_since`,
  ).run(
    sessionId,
    entry.updatedAt ?? 0,
    entry.headerCreatedAt ?? null,
    entry.cwd ?? null,
    entry.deriveMode ?? null,
    entry.derivedMode ?? null,
    entry.derivedFrom ?? null,
    entry.derivedAt ?? null,
    entry.derivedDynamic !== undefined ? JSON.stringify(entry.derivedDynamic) : null,
    entry.missingSince ?? null,
  );
}

/** 按行 diff 写一个会话：会话元数据 UPSERT + 只改变化的 toggle 行；undefined = 删除。 */
function writeSessionDiff(
  db: DatabaseSync,
  sessionId: string,
  before: SessionStateEntry | undefined,
  after: SessionStateEntry | undefined,
): void {
  if (after === undefined) {
    db.prepare("DELETE FROM sessions WHERE session_id = ?").run(sessionId);
    return;
  }
  upsertSessionMeta(db, sessionId, after);
  const upsertToggle = db.prepare(
    `INSERT INTO session_toggles (session_id, domain, toggle_key, enabled) VALUES (?, ?, ?, ?)
     ON CONFLICT(session_id, domain, toggle_key) DO UPDATE SET enabled = excluded.enabled`,
  );
  const deleteToggle = db.prepare(
    "DELETE FROM session_toggles WHERE session_id = ? AND domain = ? AND toggle_key = ?",
  );
  for (const domain of ["skills", "mcp", "tools"] as const) {
    const previous = before?.[domain] ?? {};
    const next = after[domain] ?? {};
    for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
      const nextValue = next[key];
      if (nextValue === undefined) {
        if (Object.hasOwn(previous, key)) deleteToggle.run(sessionId, domain, key);
      } else if (previous[key] !== nextValue) {
        upsertToggle.run(sessionId, domain, key, nextValue ? 1 : 0);
      }
    }
  }
}

/**
 * 构造会话级开关存储。
 *
 * 单实例语义：MCP loader 与 Skills 会话注册表必须共用**同一个** store
 * （组合根注入），否则两个域的内存镜像会互相覆盖。
 *
 * @param deps dsh home / 日志 / 时间源
 */
export function createSessionState(deps: SessionStateDeps = {}): SessionStateStore {
  const logger = deps.logger;
  const now = deps.now ?? (() => Date.now());
  const filePath = capabilityDbFile(deps.dshHome);
  const legacyFile = legacySessionStateFile(deps.dshHome);
  /** 内存镜像（数据库 + 本次运行内的改动）。 */
  let image: SessionStateSnapshot = emptySnapshot();
  /** 懒加载 promise（失败也 resolve，避免每次调用重试）。 */
  let loaded: Promise<void> | undefined;
  let database: DatabaseSync | undefined;
  let databaseFailed = false;
  /** 本次待落盘的变化：sessionId → 修改前的内存记录（undefined 表示新建）。 */
  const pendingBefore = new Map<string, SessionStateEntry | undefined>();
  let disposed = false;

  /** 日志 warn 包装（缺省静默）。 */
  function warn(message: string): void {
    logger?.warn?.(message);
  }

  /** 取（或打开）SQLite 连接；失败只 warn 一次并降级为内存态。 */
  function getDb(): DatabaseSync | undefined {
    if (database !== undefined) return database;
    if (databaseFailed) return undefined;
    try {
      database = openCapabilityDatabase(deps.dshHome);
      return database;
    } catch (error) {
      databaseFailed = true;
      warn(`capability-panel: 无法打开会话能力数据库，本次运行仅内存生效（${errMessage(error)}）`);
      return undefined;
    }
  }

  /** 旧 JSON 一次性导入（幂等；旧文件保留）。 */
  async function importLegacyOnce(db: DatabaseSync): Promise<void> {
    if (getDbMeta(db, LEGACY_IMPORT_META_KEY) !== undefined) return;
    let snapshot = emptySnapshot();
    let imported = false;
    try {
      const raw = await readJsonDocument(legacyFile, "session capabilities");
      if (raw !== undefined) {
        snapshot = sanitizeSnapshot(raw);
        imported = true;
      }
    } catch (error) {
      // 旧文件损坏 / 版本不认识：不写导入标记（下次启动再试），也不阻断运行。
      warn(`capability-panel: 旧会话能力文件导入失败，旧文件保留（${errMessage(error)}）`);
      return;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      // 并发下另一个连接可能已完成导入：锁内复查标记。
      if (getDbMeta(db, LEGACY_IMPORT_META_KEY) !== undefined) {
        db.exec("COMMIT");
        return;
      }
      for (const [sessionId, entry] of Object.entries(snapshot.sessions)) fullUpsertSession(db, sessionId, entry);
      setDbMeta(
        db,
        LEGACY_IMPORT_META_KEY,
        JSON.stringify({ at: now(), sessions: Object.keys(snapshot.sessions).length, imported }),
      );
      db.exec("COMMIT");
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* ignore */
      }
      throw error;
    }
    if (imported) {
      logger?.info?.(
        `capability-panel: 已将 ${Object.keys(snapshot.sessions).length} 条会话能力记录从旧 JSON 导入 SQLite（旧文件保留）`,
      );
    }
  }

  /** 从数据库读取完整镜像。 */
  function readAll(db: DatabaseSync): void {
    const next = emptySnapshot();
    const rows = db.prepare("SELECT * FROM sessions").all() as unknown as SessionRow[];
    for (const row of rows) next.sessions[row.session_id] = decodeSessionRow(row);
    const toggles = db
      .prepare("SELECT session_id, domain, toggle_key, enabled FROM session_toggles ORDER BY session_id, domain, toggle_key")
      .all() as unknown as ToggleRow[];
    for (const row of toggles) {
      const entry = next.sessions[row.session_id];
      if (entry === undefined) continue; // 外键保证不该出现；防御孤立行
      const togglesForDomain = entry[row.domain] ?? {};
      togglesForDomain[row.toggle_key] = row.enabled === 1;
      entry[row.domain] = togglesForDomain;
    }
    image = next;
  }

  /** 加载（幂等）：打开数据库 → 旧 JSON 导入 → 读镜像。 */
  async function load(): Promise<void> {
    try {
      const db = getDb();
      if (db === undefined) {
        image = emptySnapshot();
        return;
      }
      await importLegacyOnce(db);
      readAll(db);
    } catch (error) {
      warn(`capability-panel: 读取会话能力开关失败，按空表继续（${errMessage(error)}）`);
      image = emptySnapshot();
    }
  }

  /** 懒加载（幂等）。 */
  function ready(): Promise<void> {
    loaded ??= load();
    return loaded;
  }

  /** 记录修改前的状态（同一事务窗口内只记第一次）。 */
  function markDirty(sessionId: string): void {
    if (!pendingBefore.has(sessionId)) pendingBefore.set(sessionId, cloneEntry(image.sessions[sessionId]));
  }

  /** 把 pendingBefore 里的会话按行 diff 写入数据库（一个事务）。 */
  function flush(): void {
    const db = database;
    if (db === undefined || pendingBefore.size === 0) {
      if (db === undefined || disposed) pendingBefore.clear();
      return;
    }
    if (disposed) {
      pendingBefore.clear();
      return;
    }
    const entries = [...pendingBefore.entries()];
    pendingBefore.clear();
    try {
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const [sessionId, before] of entries) {
          writeSessionDiff(db, sessionId, before, image.sessions[sessionId]);
        }
        db.exec("COMMIT");
      } catch (error) {
        try {
          db.exec("ROLLBACK");
        } catch {
          /* ignore */
        }
        throw error;
      }
    } catch (error) {
      warn(`capability-panel: 保存会话能力开关失败（仅本次运行内生效，重启后会丢失该次修改）：${errMessage(error)}`);
      // 保留修改前快照，下一次写入时从已落盘状态继续 diff。
      for (const [sessionId, before] of entries) {
        if (!pendingBefore.has(sessionId)) pendingBefore.set(sessionId, before);
      }
    }
  }

  /** 取 / 建记录（不落盘）。 */
  function ensureEntry(sessionId: string, meta?: SessionStateMeta): SessionStateEntry {
    const known = image.sessions[sessionId];
    const entry: SessionStateEntry = known ?? { updatedAt: 0 };
    if (meta?.cwd !== undefined) entry.cwd = meta.cwd;
    if (meta?.headerCreatedAt !== undefined) entry.headerCreatedAt = meta.headerCreatedAt;
    entry.updatedAt = now();
    image.sessions[sessionId] = entry;
    return entry;
  }

  /** 写 / 清除一个开关键（内存；调用方负责 markDirty + flush）。 */
  function writeToggle(
    sessionId: string,
    field: "skills" | "mcp" | "tools",
    key: string,
    enabled: boolean | undefined,
    meta?: SessionStateMeta,
  ): void {
    if (key.length === 0) return;
    markDirty(sessionId);
    const entry = ensureEntry(sessionId, meta);
    const toggles = entry[field] ?? {};
    /** Tools 域：规范键 + 旧键镜像双写（可回滚）；未知键原样写。 */
    const keys = ((): string[] => {
      if (field !== "tools" || !key.startsWith("plugin:")) return [key];
      const unit = canonicalUnitId(key.slice("plugin:".length));
      if (unit === undefined) return [key];
      const out = [`plugin:${unit}`];
      const mirror = mirrorKeyFor(unit);
      if (mirror !== undefined) out.push(`plugin:${mirror}`);
      return out;
    })();
    for (const writeKey of keys) {
      if (enabled === undefined) delete toggles[writeKey];
      else toggles[writeKey] = enabled;
    }
    if (Object.keys(toggles).length > 0) entry[field] = toggles;
    else delete entry[field];
    if (isEmptyEntry(entry)) {
      delete image.sessions[sessionId];
    }
  }

  return {
    filePath,

    ready,

    skills(sessionId: string): Readonly<Record<string, boolean>> {
      return { ...(image.sessions[sessionId]?.skills ?? {}) };
    },

    mcp(sessionId: string): Readonly<Record<string, boolean>> {
      return { ...(image.sessions[sessionId]?.mcp ?? {}) };
    },

    tools(sessionId: string): Readonly<Record<string, boolean>> {
      const raw = image.sessions[sessionId]?.tools ?? {};
      const out: Record<string, boolean> = {};
      for (const [key, value] of Object.entries(raw)) {
        if (!key.startsWith("plugin:")) continue;
        if (canonicalUnitId(key.slice("plugin:".length)) === undefined) continue;
        out[key] = value;
      }
      return out;
    },

    deriveMode(sessionId: string): DeriveMode {
      return image.sessions[sessionId]?.deriveMode ?? DEFAULT_DERIVE_MODE;
    },

    derivedInfo(
      sessionId: string,
    ): { mode: DeriveMode; from?: string; at?: number; dynamic?: DerivedDynamicInfo } | undefined {
      const entry = image.sessions[sessionId];
      if (entry?.derivedMode === undefined) return undefined;
      return {
        mode: entry.derivedMode,
        ...(entry.derivedFrom !== undefined ? { from: entry.derivedFrom } : {}),
        ...(entry.derivedAt !== undefined ? { at: entry.derivedAt } : {}),
        ...(entry.derivedDynamic !== undefined ? { dynamic: { ...entry.derivedDynamic, counts: { ...entry.derivedDynamic.counts } } } : {}),
      };
    },

    async setDeriveMode(sessionId, mode, meta): Promise<void> {
      await ready();
      markDirty(sessionId);
      const entry = ensureEntry(sessionId, meta);
      if (mode === undefined) delete entry.deriveMode;
      else entry.deriveMode = mode;
      if (isEmptyEntry(entry)) delete image.sessions[sessionId];
      flush();
    },

    async seedDerived(sessionId, from, mode, toggles, meta, dynamic): Promise<void> {
      await ready();
      markDirty(sessionId);
      const entry = ensureEntry(sessionId, meta);
      entry.derivedMode = mode;
      entry.derivedFrom = from;
      entry.derivedAt = now();
      if (dynamic !== undefined) entry.derivedDynamic = { ...dynamic, counts: { ...dynamic.counts } };
      else delete entry.derivedDynamic;
      if (mode !== "workspace") {
        const skills = { ...(toggles.skills ?? {}) };
        const mcp = { ...(toggles.mcp ?? {}) };
        const tools = { ...(toggles.tools ?? {}) };
        if (Object.keys(skills).length > 0) entry.skills = skills;
        else delete entry.skills;
        if (Object.keys(mcp).length > 0) entry.mcp = mcp;
        else delete entry.mcp;
        if (Object.keys(tools).length > 0) entry.tools = tools;
        else delete entry.tools;
      } else {
        // 继承工作区：不复制会话覆盖，让子 agent 从项目 / 全局默认启动。
        delete entry.skills;
        delete entry.mcp;
        delete entry.tools;
      }
      flush();
    },

    async inheritToggles(sessionId, toggles, meta): Promise<void> {
      await ready();
      const skills = { ...(toggles.skills ?? {}) };
      const mcp = { ...(toggles.mcp ?? {}) };
      const tools = { ...(toggles.tools ?? {}) };
      // 三域都没有可复制的显式覆盖 ⇒ 不建记录（新会话按默认值启动即可）。
      if (Object.keys(skills).length === 0 && Object.keys(mcp).length === 0 && Object.keys(tools).length === 0) return;
      markDirty(sessionId);
      const entry = ensureEntry(sessionId, meta);
      if (Object.keys(skills).length > 0) entry.skills = skills;
      else delete entry.skills;
      if (Object.keys(mcp).length > 0) entry.mcp = mcp;
      else delete entry.mcp;
      if (Object.keys(tools).length > 0) entry.tools = tools;
      else delete entry.tools;
      flush();
    },

    async migrateToolsUnits(): Promise<MigrationReport> {
      if (disposed) return { changed: false, rewritten: 0, unknown: [], mirrors: [] };
      await ready();
      const unknown: string[] = [];
      const mirrors: Array<{ unit: string; legacy: string }> = [];
      let rewritten = 0;
      let changed = false;
      for (const [sessionId, entry] of Object.entries(image.sessions)) {
        const raw = entry.tools;
        if (raw === undefined) continue;
        // settled 判定：所有 plugin: 键都是规范形态且镜像齐全。
        let settled = true;
        for (const key of Object.keys(raw)) {
          if (!key.startsWith("plugin:")) continue;
          const unit = canonicalUnitId(key.slice("plugin:".length));
          if (unit === undefined) continue;
          const canonicalKey = `plugin:${unit}`;
          if (canonicalKey !== key) {
            // 旧键镜像：规范键存在且值相等 ⇒ 已迁移（不回写成全量，保证幂等）。
            if (!Object.hasOwn(raw, canonicalKey) || raw[canonicalKey] !== raw[key]) {
              settled = false;
              break;
            }
            continue;
          }
          const mirror = mirrorKeyFor(unit);
          if (mirror !== undefined) {
            const mirrorKey = `plugin:${mirror}`;
            if (!Object.hasOwn(raw, mirrorKey) || raw[mirrorKey] !== raw[key]) {
              settled = false;
              break;
            }
          }
        }
        if (settled) continue;
        const next: Record<string, boolean> = {};
        for (const [key, value] of Object.entries(raw)) {
          if (!key.startsWith("plugin:")) {
            next[key] = value;
            unknown.push(key);
            continue;
          }
          const unit = canonicalUnitId(key.slice("plugin:".length));
          if (unit === undefined) {
            next[key] = value;
            unknown.push(key);
            continue;
          }
          if (`plugin:${unit}` !== key) rewritten += 1;
          next[`plugin:${unit}`] = value;
          const mirror = mirrorKeyFor(unit);
          if (mirror !== undefined) {
            next[`plugin:${mirror}`] = value;
            mirrors.push({ unit, legacy: `plugin:${mirror}` });
          }
        }
        markDirty(sessionId);
        entry.tools = next;
        changed = true;
      }
      if (changed) flush();
      return { changed, rewritten, unknown: [...new Set(unknown)], mirrors };
    },

    verifySession(sessionId: string, meta?: SessionStateMeta): boolean {
      const entry = image.sessions[sessionId];
      if (entry === undefined) return false;
      if (
        meta?.headerCreatedAt !== undefined &&
        entry.headerCreatedAt !== undefined &&
        entry.headerCreatedAt !== meta.headerCreatedAt
      ) {
        // sessionId 复用：旧记录不属于这个会话，丢弃。
        markDirty(sessionId);
        delete image.sessions[sessionId];
        flush();
        return false;
      }
      return true;
    },

    async setSkill(sessionId, name, enabled, meta): Promise<void> {
      await ready();
      writeToggle(sessionId, "skills", name, enabled, meta);
      flush();
    },

    async setMcp(sessionId, toggleKey, enabled, meta): Promise<void> {
      await ready();
      writeToggle(sessionId, "mcp", toggleKey, enabled, meta);
      flush();
    },

    async setTool(sessionId, unitKey, enabled, meta): Promise<void> {
      await ready();
      writeToggle(sessionId, "tools", unitKey, enabled, meta);
      flush();
    },

    async setToggles(sessionId, domain, entries, meta): Promise<void> {
      await ready();
      // 空表 = 不改（不是"清空全部"）：调用方按批给出要写的键。
      const keys = Object.keys(entries);
      if (keys.length === 0) return;
      for (const key of keys) writeToggle(sessionId, domain, key, entries[key], meta);
      flush();
    },

    async forget(sessionId): Promise<void> {
      await ready();
      if (image.sessions[sessionId] !== undefined) {
        markDirty(sessionId);
        delete image.sessions[sessionId];
        flush();
        return;
      }
      // 内存没有、但数据库可能有（另一个实例刚写入）：显式删除仍然生效。
      const db = database;
      if (db === undefined) return;
      try {
        db.prepare("DELETE FROM sessions WHERE session_id = ?").run(sessionId);
      } catch (error) {
        warn(`capability-panel: 删除会话能力记录失败（${errMessage(error)}）`);
      }
    },

    async reconcile(input): Promise<SessionStateReconcileResult> {
      await ready();
      const timestamp = input.now ?? now();
      const graceMs = input.graceMs ?? SESSION_STATE_GRACE_MS;
      const missing: string[] = [];
      const removed: string[] = [];
      const retained: string[] = [];
      let checked = 0;
      for (const [sessionId, entry] of Object.entries(image.sessions)) {
        checked += 1;
        // live（有 agent / session 对象）⇒ 必然存在。
        if (input.liveIds.has(sessionId)) {
          retained.push(sessionId);
          if (entry.missingSince !== undefined) {
            markDirty(sessionId);
            delete entry.missingSince;
          }
          continue;
        }
        let exists: boolean | undefined;
        try {
          exists = await input.persisted(sessionId);
        } catch {
          exists = undefined;
        }
        // 无法判断（服务未就绪 / 快照损坏 / 未知异常）：保留，绝不误删。
        if (exists === undefined) {
          retained.push(sessionId);
          continue;
        }
        if (exists) {
          retained.push(sessionId);
          if (entry.missingSince !== undefined) {
            markDirty(sessionId);
            delete entry.missingSince;
          }
          continue;
        }
        missing.push(sessionId);
        if (!input.allowDelete) {
          // disposed 触发的核对：只标记，交给下一次允许删除的对账。
          if (entry.missingSince === undefined) {
            markDirty(sessionId);
            entry.missingSince = timestamp;
          }
          continue;
        }
        if (entry.missingSince === undefined) {
          // 第一阶段：首次发现缺失，只打标记。
          markDirty(sessionId);
          entry.missingSince = timestamp;
          continue;
        }
        if (timestamp - entry.missingSince >= graceMs) {
          markDirty(sessionId);
          delete image.sessions[sessionId];
          removed.push(sessionId);
          continue;
        }
      }
      flush();
      return { checked, missing, removed, retained };
    },

    entries(): Readonly<Record<string, SessionStateEntry>> {
      return { ...image.sessions };
    },

    listSessions(limit = 50, offset = 0): SessionStateSummary[] {
      const safeLimit = Math.max(0, Math.trunc(limit));
      const safeOffset = Math.max(0, Math.trunc(offset));
      if (safeLimit === 0) return [];
      const db = database;
      if (db !== undefined) {
        const rows = db
          .prepare(
            `SELECT session_id, updated_at, cwd, missing_since FROM sessions
             ORDER BY updated_at DESC, session_id ASC LIMIT ? OFFSET ?`,
          )
          .all(safeLimit, safeOffset) as unknown as Array<{
          session_id: string;
          updated_at: number;
          cwd: string | null;
          missing_since: number | null;
        }>;
        return rows.map((row) => ({
          sessionId: row.session_id,
          updatedAt: Number(row.updated_at ?? 0),
          ...(typeof row.cwd === "string" && row.cwd.length > 0 ? { cwd: row.cwd } : {}),
          ...(typeof row.missing_since === "number" ? { missingSince: row.missing_since } : {}),
        }));
      }
      return Object.entries(image.sessions)
        .map(([sessionId, entry]) => ({
          sessionId,
          updatedAt: entry.updatedAt,
          ...(entry.cwd !== undefined ? { cwd: entry.cwd } : {}),
          ...(entry.missingSince !== undefined ? { missingSince: entry.missingSince } : {}),
        }))
        .sort((left, right) => right.updatedAt - left.updatedAt || left.sessionId.localeCompare(right.sessionId))
        .slice(safeOffset, safeOffset + safeLimit);
    },

    sessionCount(): number {
      if (database !== undefined) {
        const row = database.prepare("SELECT COUNT(*) AS count FROM sessions").get() as { count?: number } | undefined;
        return Number(row?.count ?? 0);
      }
      return Object.keys(image.sessions).length;
    },

    dispose(): void {
      disposed = true;
    },
  };
}
