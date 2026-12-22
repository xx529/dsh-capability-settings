/**
 * Tools 域（插件级会话开关）：枚举 → 插件归组 → 会话记录 → `tools.restrict` 应用。
 *
 * 方案：`docs/architecture/v13-implementation.md` §2 / §3 / §5（唯一权威）。
 *
 * 关键口径（不得偏离）：
 *
 *   - **枚举源**：全局工具视图（0.2.x `ctx.root.get("tools").schemas()` / 0.3.0
 *     `getAll()`，见 `shared/tools-api.ts`）+ live agent 的 **pre-restriction 注册表**
 *     （v26.2：桌面 / Web 把核心工具改由 Agent 预设按会话挂载，全局层看不到）。
 *     `restrict` 只能屏蔽继承层名字；agent 自身层注册的工具标 `agentScoped`；它们
 *     实际位于**预设祖先作用域**，agent 作用域可以 restrict（v28.1）。own-layer
 *     影子名字由重试剔除；`tools.guard` 只作兜底。
 *     **v29 关键约束**：预设层名字/定义必须取自**施加 deny 之前**的注册表
 *     （0.2.x / 0.3.0 的 `layers`：`tools` 注册表 + `includes` 里的 `AgentToolRegistry`），
 *     不能取 `tools.schemas(agent)` / `tools.getAll(agent)` —— 后者是 restrict
 *     之后的投影，会与本管理器自己的 deny 互为因果，在 `tools/change` 微任务链里
 *     以二周期振荡形式无限空转（主线程 100% CPU、UI 冻死）。0.2.x 的
 *     `view().registrations` 同样被 `admits()` 过滤，也不可用；只有 `knownNames`
 *     是全量，但拿不到定义。
 *   - **一个插件 = 一个开关单元**：关闭 = 对该插件在本会话的全部可继承工具
 *     `tools.restrict({deny})`；deny 名单**每次重算**，持久化只存 `plugin:<unit>`。
 *   - **A4 未识别单元**：可开关、计入分母、不进 Jev 候选。
 *   - **A3 无项目默认**：键缺失 = 默认开启；`enabled:true` 写显式 true（为了
 *     与将来的项目默认语义稳定），`enabled:undefined` 才是"恢复默认"。
 *   - **R2 预留**：{@link applyForAgent} 是纯函数式"对任意 agent 作用域应用
 *     restrict"的入口，不假设自己只被会话创建路径调用（第一批不实现继承本身）。
 *
 * 生命周期与 `mcp/loader.ts` 同构：`agent/created` 首轮应用、`agent/disposed`
 * 只清内存（磁盘留给重启恢复）、`tools/change` 微任务合并后重算。
 *
 * **默认快照冻结（v21.2）**：全局默认 / 可见性 / 每工作区默认的变更**只影响新建
 * 会话**。会话创建时把当时的默认快照冻结进 `record.defaults`；之后的重算
 * （`tools/change` / 会话级开关）都用冻结快照，写盘不向 live agent 传播。
 *
 * @module dsh-capability-settings/tools/manager
 */

import { errMessage } from "../shared/errors.js";
import type { CapabilityDefaults } from "../overrides/types.js";
import { INVISIBLE_CAPABILITY_ERROR } from "../shared/visibility.js";
import { AGENT_SCOPED_TOOL_REASON, HOST_INJECTED_TOOL_REASON } from "../shared/host-injected.js";
import { attributeTool, hostBuiltinUnitOf, isHostBuiltinTool } from "../shared/plugin-attribution.js";
import { parseMcpToolName } from "../mcp/usage.js";
import type { SessionStateMeta, SessionStateStore } from "../session-state.js";
import {
  applyRestrictWithRetry,
  computeDenyNames,
  PRESET_TOOL_DISABLED_REASON,
  sameDenyNames,
  TOOLS_RESTRICT_UNAVAILABLE,
  TOOLS_RESTRICT_NO_TOOLS,
  TOOLS_RESTRICT_SCOPED_VISIBLE,
  TOOLS_RESTRICT_PENDING,
  TOOLS_GUARD_UNAVAILABLE,
  type RestrictOutcome,
  type ToolsRestrictionState,
} from "./restrict.js";
import {
  UNATTRIBUTED_DISPLAY,
  UNATTRIBUTED_UNIT,
  unitKeyOf,
  unitOfKey,
  type HostToolBrief,
  type ToolsInspectResult,
  type ToolsInspectedTool,
  type ToolsListView,
  type ToolsSetGlobalResult,
  type ToolsSetSessionResult,
  type ToolsUnitView,
} from "./types.js";
import type { ToolsGlobalStore } from "./global-state.js";
import { tableToolAttribution, type AttributionResolver } from "./attribution/resolver.js";
import { displayNameOfPackage, legacyUnitOf } from "./attribution/unit-id.js";
import type { ToolAttribution } from "./attribution/types.js";
import { createDiagLogger, type DiagLogger } from "./diag.js";
import { createHostScopeResolver, type HostScopeResolver } from "../shared/host-scope.js";
import { rootContextOf } from "../shared/context-root.js";
import {
  projectToolSchema,
  readScopedToolSchemas,
  readToolSchemas,
  supportsToolSchemas,
  tryScopedToolSchemas,
  toolSchemaOrder,
  type ToolSchemaView,
} from "../shared/tools-api.js";

/** 结构化 logger 子集（与插件其它模块一致，缺省静默）。 */
export interface ToolsLogger {
  warn?(message: string): void;
  info?(message: string): void;
}

/** 工具说明的码点上限（与 Jev 的 `DESCRIPTION_LIMIT` 同口径）。 */
export const TOOL_DESCRIPTION_LIMIT = 200;

/**
 * `tools.inspect` 输出的软告警阈值（UTF-8 字节）。
 *
 * 详情页要拿完整 schema（用户明确要求对齐 dsh-context 的检视器、可看原始 JSON），
 * 所以**不裁剪字段**；只在整包超过该阈值时记一条 warning（便于诊断"详情页很慢"），
 * 严禁静默丢 `parameters`。
 */
export const TOOL_INSPECT_WARN_BYTES = 1024 * 1024;

/** 旧外壳（无 `tools.restrict`）时的单元锁定文案。 */
export const LOCKED_RESTRICT_UNAVAILABLE = "当前外壳不支持按会话关闭";

/** 枚举结果（内部；`names` 是当前全局视图里的全部工具名，deny 过滤用）。 */
interface ToolsEnumeration {
  units: Array<{
    unit: string;
    name: string;
    kind: "plugin" | "unattributed";
    /** true = 宿主注入（`@deepseek-ai/*`）：会话/全局开关锁定，可见性与工作区默认可配。 */
    hostInjected: boolean;
    /** true = 该单元全部工具都注册在 Agent 预设作用域（只读，不能 restrict）。 */
    agentScoped?: boolean;
    /** 该单元里 agent-scope 工具的数量（混合单元用）。 */
    agentToolCount?: number;
    /** 单元级归属（聚合多条工具结果；`mixed` 表示依据不一致）。 */
    attribution: ToolsUnitView["attribution"];
    /** 轻量视图（name + 截断 description）：`tools.list` / deny 计算用。 */
    tools: HostToolBrief[];
    /**
     * 完整视图（name + **不截断** description + 原始 `parameters`）：
     * `tools.inspect` 懒加载用，只在同一次枚举里顺带收集（不额外扫 schemas，
     * 避免与归属逻辑二次漂移；枚举结果本身按调用即弃，不常驻内存）。
     */
    details: ToolsInspectedTool[];
  }>;
  /** 全局工具总数（诊断）。 */
  totalGlobalTools: number;
  /** 被判定为宿主内建、但**未**以只读单元展示的条数（v26 起恒 0；保留诊断字段）。 */
  excludedBuiltinCount: number;
  /** 当前全局视图里的全部工具名（restrict 的继承层安全集合）。 */
  names: ReadonlySet<string>;
  /**
   * v28.1：全局 + agent 预设层可见的全部工具名（含 scope-local 影子工具）。
   * deny 候选先按它过滤，再由 {@link applyRestrictWithRetry} 剔除宿主拒绝的名字。
   */
  candidateNames: ReadonlySet<string>;
  /** 服务缺失/异常原因（不阻断其它域）。 */
  errors: string[];
}

/** 一个 session 的 restrict 簿记。 */
interface ToolsSessionRecord {
  agent: any;
  cwd?: string;
  /** 本代会话显式关单元 → 展示名（重算时用）。 */
  targets: Array<{ unit: string; name: string }>;
  restrictDisposers: Array<() => void>;
  /**
   * v28：预设（agent-scope）工具的关闭 guard（restrict 无法屏蔽 own-layer 注册）。
   * 只对「工作区默认 / 可见性判定为关闭」的预设单元注册；重算 / 卸载时释放。
   */
  guardDisposers: Array<() => void>;
  /** 上一代 guard 覆盖的工具名（幂等短路用）。 */
  guardedNames: string[];
  appliedDeny: string[];
  /**
   * v29.1：上一代**配置指纹**（会话覆盖 + 全局默认 + 冻结的可见性/默认）。
   *
   * 振荡防线的判据必须区分「枚举源抖动」和「用户真的改了开关」：后者会让 deny
   * 合法地变回历史值（例如两个单元都关着时，把其中一个关→开→关），只比对
   * deny 历史会误判并跳过应用，导致开关显示已关、工具却仍在上下文里。
   *
   * 配置指纹在每次 `applyRecord` 末尾更新；只有指纹**未变**时才算抖动。
   */
  configKey?: string;
  /**
   * v29：最近若干代**实际应用**的 deny 指纹（按时间升序，末尾最新）。
   *
   * 枚举源若随 restrict 变化（旧外壳的 `schemas(agent)` 兜底路径就是这样），
   * deny 会在两个值之间来回跳：A→B→A→B……`sameDenyNames` 只比较相邻两代，
   * 永远命中不了，`tools/change` 微任务链就会无限空转（主线程 100% CPU 卡死）。
   *
   * 因此保留最近 3 代指纹：若**目标单元没变**（不是用户改开关）却算出历史上
   * 出现过的名单，就判定为枚举源抖动，停止迭代并 warn 一次，把发散变成收敛。
   * 必须保留多代（≥3）——两代窗口看不见 A↔B 的二周期。
   * 这是修复枚举源之后的兜底，不是主路径。
   */
  recentDenyKeys: string[];
  /** v29：枚举源抖动（deny 二周期振荡）已告警过。 */
  oscillationWarned?: boolean;
  restrictions: Array<{ unit: string; state: ToolsRestrictionState; error?: string }>;
  /**
   * 已确认「提交了 deny、复核时仍可见」的工具名（own-layer scoped 注册）。
   *
   * 宿主契约规定 restrict 只过滤继承层，scoped 注册保持可见；这类残留无法从
   * 工具表移除。记录一次后不再每轮重复提交同一批名字（避免 pre-step 抖动），
   * 面板通过 `restriction.error` 如实解释。
   */
  unremovable: Set<string>;
  /**
   * pre-step 复核缓存：上次复核时的可见工具表指纹 + 是否已确认无残留。
   *
   * 工具表稳定时不重复做归属计算；工具表变化（指纹不同）才重新求差集。
   */
  verifySignature?: string;
  verifyClean?: boolean;
  /**
   * 冻结 defaults 时使用的 cwd。
   *
   * 会话创建早期 `agent.session.header.cwd` 可能尚未就绪；用空 cwd 冻结会把
   * 项目级默认（`projects.<工作区>.tools`）算成「开启」并永久缓存。cwd 一旦
   * 就绪（同一会话）必须按新 cwd 重算一次，否则恢复会话会一直漏关。
   */
  defaultsFrozenCwd?: string;
  /** 串行化本 session 的重算（与 mcp loader 同款）。 */
  queue: Promise<void>;
  /** 降级 warning 只打一次，避免 `tools/change` 刷新刷屏。 */
  restrictWarned?: boolean;
  /** 诊断：本记录对应的 `agent/created` source（startup / resume / …）。 */
  diagSource?: string;
  /** v28：预设工具 guard 降级 warning 只打一次。 */
  guardWarned?: boolean;
  /**
   * v21.2：本会话**创建时冻结**的默认快照（unit → 当时的默认态）。
   *
   * 语义：全局默认 / 可见性 / 每工作区默认的变更**只影响新会话**；已存在的
   * live session 不能因为配置变化而改变 restrict。创建后新出现的 unit 首次
   * 重算时惰性补入（取那一刻的配置，相当于它"加入会话"时的默认）。
   */
  defaults: Map<string, CapabilityDefaults>;
  /**
   * v21.2：旧装配（无 `capabilityDefaults` 注入）的全局兜底快照；与会话同时
   * 冻结，避免 `tools-global.json` / 全局 `tools` 变更影响已存在会话。
   */
  globals?: Set<string>;
}

/** 构造依赖。 */
export interface ToolsManagerDeps {
  /**
   * 会话级开关的持久化存储（可选）：提供时开关按 sessionId 落盘，agent 重建 /
   * 宿主重启后恢复；省略时纯内存（headless / 旧装配）。
   */
  state?: SessionStateStore;
  /** 宿主日志（结构子集）。 */
  logger?: ToolsLogger;
  /**
   * 全局默认存储（`tools-global.json`，能力面板开关）。提供时
   * `effective = 会话覆盖 ?? 全局默认`；省略时按「全部启用」处理（旧装配）。
   */
  global?: ToolsGlobalStore;
  /** 全局 tools 服务访问器（测试注入；缺省 root 上下文 `get("tools")`，兼容 Cordis 4.1/4.2）。 */
  globalTools?: () => any;
  /**
   * v21：可见性 + 每工作区默认 + 全局兜底的批量入口
   * （`overrides.capabilityDefaultsMany("tools", units, cwd)`）。缺省 = 全部可见、用
   * `globallyDisabled` 的旧语义。
   */
  capabilityDefaults?: (units: readonly string[], cwd?: string) => Promise<Map<string, CapabilityDefaults>>;
  /**
   * v21：全局兜底关闭集合（`tools-global.json` disabled ∪ 全局文件 `tools` 的并集）。
   *
   * 提供时优先用它（旧 store 继续保留只读兼容）；缺省回退 `deps.global`（旧装配）。
   */
  globalDefaults?: () => Promise<ReadonlySet<string>>;
  /**
   * v21：写全局兜底默认（写 `capability-global-overrides.json` 的 `tools`）。
   *
   * 提供时 `setGlobalEnabled` 用它（不再写 `tools-global.json`）；缺省回退
   * `deps.global.setEnabled`（旧装配 / 测试）。
   */
  writeGlobalDefaults?: (units: readonly string[], enabled: boolean) => Promise<ToolsSetGlobalResult>;
  /**
   * 自动归属 resolver（T0/T1/T2/T3 + 表兜底）。缺省 = 纯人工表（旧装配/测试）。
   */
  resolver?: AttributionResolver;
}

/** 挂到 `ctx.capabilityPanel.tools` 的服务形状（方案 §5.1）。 */
export interface ToolsManager {
  /** 枚举插件单元 + 本会话开关（不传 sessionId = 只读视图，供主面板）。 */
  list(input?: { sessionId?: string }): Promise<ToolsListView>;
  /**
   * 懒加载单个单元的工具 schema（`tools.inspect`）：**完整** description +
   * 原始 `parameters` JSON Schema（不裁剪内容）。
   *
   * `unit` 接受裸 unit（= `tools.list` 的 `units[].unit`）或 `plugin:<unit>`
   * 持久化键形态；成功 value = `{ unit, tools }`，业务失败 = `{ok:false,errors}`。
   * `tools.list` 保持轻量（只 name + 200 码点 description），schema 只在这里取。
   */
  inspect(input: unknown): Promise<ToolsInspectResult>;
  /**
   * 设置本会话的插件开关（**batch-first**；单条 = 长度 1 的数组）。
   *
   * `units` 只接受单元 id（不是工具名）：宿主自己重算 deny 名单。
   * `enabled` 三种取值语义见方案 §5.3。
   */
  setSessionEnabled(input: unknown): Promise<ToolsSetSessionResult>;
  /**
   * 设置**全局默认**（能力面板开关；v21.2 起只写配置，**只影响新建会话**）。
   *
   * `{units, enabled}`；写盘后只刷新内存镜像（供列表投影与新会话初始化），
   * **不**对 live agent 重新 apply——默认变更不能改变已存在会话的 restrict。
   * 会话首屏的开关仍走 {@link setSessionEnabled}（只写本会话覆盖，即时生效）。
   */
  setGlobalEnabled(input: unknown): Promise<ToolsSetGlobalResult>;
  /**
   * 手动重试：按「配置投影 + 当前工具表」复核一次该会话的生效状态。
   *
   * 正常路径由 `tools/change` 与 `agent/pre-step` 自动收敛；本方法是面板上
   * `pending` / `failed` 的可触发入口（幂等，无残留时不重复提交）。
   * 返回 `applied` = 复核后仍在生效的 deny 工具数（0 = 没有需要关闭的工具）。
   */
  retry(input: unknown): Promise<{ ok: boolean; applied?: number; errors?: string[] }>;
  /** 本会话的显式开关快照（诊断；键带 `plugin:` 前缀）。 */
  sessionToggleState(sessionId?: string): Record<string, boolean>;
  /**
   * v21.2：可见性 / 每工作区默认写入后**只刷新内存镜像**（供列表投影 / 新建会话
   * 初始化），不传播到已存在的 live session（默认 / 可见性只影响新会话）。
   */
  refreshFromVisibility(): Promise<void>;
  /** 卸载：移除生命周期监听、解除已应用的 restrict、清空内存状态。 */
  dispose(): void;
}

/** 码点截断（不追加省略号）。 */
function truncateCodepoints(text: string, limit: number): string {
  const codepoints = Array.from(text);
  return codepoints.length <= limit ? text : codepoints.slice(0, limit).join("");
}

/**
 * 枚举全局工具视图 → 按插件聚合成开关单元（纯函数，无副作用）。
 *
 * 归属顺序（方案 §2.1，按序短路）：`mcp__*` → 宿主内建（只读宿主单元）→ 插件
 * 映射 → 未识别。
 *
 * @param access 全局 tools 服务访问器（`() => root 上下文的 get("tools")`）
 */
function enumerateGlobalTools(
  access: () => any,
  resolve: (toolName: string) => ToolAttribution = (toolName) => tableToolAttribution(toolName) ?? { matchedBy: "unknown", confidence: "low" },
  hostUnitOf: (toolName: string) => string | undefined = () => undefined,
  agentSchemas: () => Array<{ name?: unknown; description?: unknown; parameters?: unknown }> = () => [],
): ToolsEnumeration {
  const empty = (errors: string[]): ToolsEnumeration => ({
    units: [],
    totalGlobalTools: 0,
    excludedBuiltinCount: 0,
    names: new Set<string>(),
    candidateNames: new Set<string>(),
    errors,
  });
  let toolsService: any;
  try {
    toolsService = access();
  } catch (error) {
    return empty([`读取宿主 tools 服务失败：${errMessage(error)}`]);
  }
  if (toolsService === undefined || toolsService === null || !supportsToolSchemas(toolsService)) {
    return empty(['宿主 tools 服务不可用（ctx.get("tools").schemas / getAll 缺失）']);
  }
  let schemas: ToolSchemaView[] | undefined;
  try {
    schemas = readToolSchemas(toolsService);
  } catch (error) {
    return empty([`读取全局工具清单失败：${errMessage(error)}`]);
  }
  if (!Array.isArray(schemas)) {
    return empty([`全局工具清单形状异常（${toolSchemaOrder(toolsService) ?? "schemas/getAll"}() 未返回数组）`]);
  }
  // 空白注册表且没有 live agent 预设工具（宿主 tools 服务可能尚未就绪）：给空态原因，
  // 面板显示说明而非"没有插件"。
  const presetSchemas = agentSchemas();
  if (schemas.length === 0 && presetSchemas.length === 0) {
    return empty(["全局工具注册表为空（宿主 tools 服务可能尚未就绪）"]);
  }

  const byUnit = new Map<string, ToolsEnumeration["units"][number]>();
  /** 全局层工具名（restrict 的继承层安全集合；诊断/兼容用）。 */
  const names = new Set<string>();
  /** 全局 + agent 预设层的全部工具名（deny 候选；由宿主的未知名字重试兜底）。 */
  const candidateNames = new Set<string>();
  let excludedBuiltinCount = 0;

  /** 收录一个工具（全局层或 agent 预设层）。 */
  const addTool = (raw: { name?: unknown; description?: unknown; parameters?: unknown } | null | undefined, agentScoped: boolean): void => {
    const name = typeof raw?.name === "string" ? raw.name : "";
    if (name.length === 0) return;
    candidateNames.add(name);
    // 全局层名字是确定可 restrict 的集合；agent 预设层名字在宿主里位于预设祖先
    // 作用域，同样可 restrict，但是否属于 own-layer 只能由宿主裁决（重试剔除）。
    if (!agentScoped) names.add(name);
    // 规则 1：任何可解析的 mcp__<ns>__<tool> 恒归 MCP 域（Tools 永不出现）。
    if (parseMcpToolName(name) !== undefined) return;
    // 规则 2：宿主工具（内建清单 / 宿主工具目录）→ 只读「宿主」单元。
    // 目录（`tool-catalog.md`）给准确包名（`present` → dsh-tool-present 等），
    // 人工清单只在目录不可用时兜底。
    const catalogUnit = hostUnitOf(name);
    const builtin = catalogUnit !== undefined || isHostBuiltinTool(name);
    const attribution: ToolAttribution = builtin
      ? {
          packageId: catalogUnit ?? hostBuiltinUnitOf(name),
          display: displayNameOfPackage(catalogUnit ?? hostBuiltinUnitOf(name)),
          matchedBy: "builtin",
          confidence: "high",
          hostInjected: true,
        }
      : resolve(name);
    const packageId = attribution.packageId;
    const unit = packageId !== undefined ? packageId : UNATTRIBUTED_UNIT;
    const display =
      packageId !== undefined
        ? attribution.display ?? displayNameOfPackage(packageId)
        : UNATTRIBUTED_DISPLAY;
    const kind: "plugin" | "unattributed" = packageId === undefined ? "unattributed" : "plugin";
    let entry = byUnit.get(unit);
    if (entry === undefined) {
      entry = {
        unit,
        name: display,
        kind,
        hostInjected: attribution.hostInjected === true,
        agentScoped: false,
        tools: [],
        details: [],
        attribution: {
          matchedBy: attribution.matchedBy,
          ...(attribution.pattern !== undefined ? { pattern: attribution.pattern } : {}),
          ...(packageId !== undefined ? { packageName: packageId } : {}),
          confidence: attribution.confidence,
          ...(attribution.conflictsWithTable === true ? { conflictsWithTable: true } : {}),
          ...(attribution.ambiguous === true ? { ambiguous: true } : {}),
          ...(legacyUnitOf(unit) !== undefined ? { legacyUnit: legacyUnitOf(unit) } : {}),
        },
      };
      byUnit.set(unit, entry);
    } else {
      // 单元级归属聚合：取最高优先级依据；不同依据 = mixed（诊断）。
      const priority: Record<string, number> = {
        builtin: 7,
        config: 7,
        runtime: 6,
        literal: 5,
        table: 4,
        namespace: 4,
        similarity: 3,
        prefix: 2,
        exact: 2,
        source: 1,
        unknown: 0,
      };
      const currentRank = priority[entry.attribution.matchedBy] ?? 0;
      const candidateRank = priority[attribution.matchedBy] ?? 0;
      if (candidateRank > currentRank) {
        entry.attribution = {
          ...entry.attribution,
          matchedBy: attribution.matchedBy,
          confidence: attribution.confidence,
          ...(attribution.pattern !== undefined ? { pattern: attribution.pattern } : {}),
        };
      } else if (candidateRank !== currentRank) {
        entry.attribution = { ...entry.attribution, mixed: true };
      }
      if (attribution.conflictsWithTable === true) entry.attribution = { ...entry.attribution, conflictsWithTable: true };
      if (attribution.hostInjected === true) entry.hostInjected = true;
    }
    if (agentScoped) entry.agentToolCount = (entry.agentToolCount ?? 0) + 1;
    const fullDescription = typeof raw?.description === "string" && raw.description.length > 0 ? raw.description : undefined;
    // 轻量视图（list）：description 截断到 200 码点。
    const briefDescription =
      fullDescription !== undefined ? truncateCodepoints(fullDescription, TOOL_DESCRIPTION_LIMIT) : undefined;
    entry.tools.push({
      name,
      ...(briefDescription !== undefined ? { description: briefDescription } : {}),
      ...(agentScoped ? { agentScoped: true } : {}),
    });
    // 完整视图（inspect）：不截断 description，原始 parameters 原样保留（不裁剪内容）。
    const parameters = raw?.parameters;
    entry.details.push({
      name,
      ...(agentScoped ? { agentScoped: true } : {}),
      ...(fullDescription !== undefined ? { description: fullDescription } : {}),
      ...(parameters !== null && typeof parameters === "object" && !Array.isArray(parameters)
        ? { parameters: parameters as Record<string, unknown> }
        : {}),
    });
  };

  for (const schema of schemas) addTool(schema as { name?: unknown; description?: unknown; parameters?: unknown }, false);
  // 规则 3（v26.2）：Agent 预设按会话挂载的工具（桌面 / Web 组合的核心工具）。
  // 全局注册表看不到它们；只补全局里**没有**的名字（同名以继承层全局为准）。
  const seen = new Set(names);
  for (const schema of presetSchemas) {
    const name = typeof schema?.name === "string" ? schema.name : "";
    if (name.length === 0 || seen.has(name)) continue;
    seen.add(name);
    addTool(schema, true);
  }

  const units = [...byUnit.values()];
  for (const unit of units) {
    unit.tools.sort((a, b) => a.name.localeCompare(b.name));
    unit.details.sort((a, b) => a.name.localeCompare(b.name));
    // 全部工具都来自 agent 预设 ⇒ 整个单元标记 agentScoped（v29.2 起可会话开关）。
    unit.agentScoped = unit.tools.length > 0 && unit.tools.every((tool) => tool.agentScoped === true);
  }
  units.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "plugin" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return { units, totalGlobalTools: schemas.length, excludedBuiltinCount, names, candidateNames, errors: [] };
}

/** 单元级归属的确定性选择：命中规则优先，其次模式越长越优先，最后按模式字典序。 */
function isBetterAttribution(
  current: ToolsUnitView["attribution"],
  candidate: ToolsUnitView["attribution"],
): boolean {
  if (current.matchedBy === "unknown") return candidate.matchedBy !== "unknown";
  if (candidate.matchedBy === "unknown") return false;
  const currentLength = current.pattern?.length ?? 0;
  const candidateLength = candidate.pattern?.length ?? 0;
  if (candidateLength !== currentLength) return candidateLength > currentLength;
  return (candidate.pattern ?? "") < (current.pattern ?? "");
}

/**
 * 单元在某个会话的**生效值**：`effective = 会话覆盖 ?? 全局默认`。
 *
 * 两层语义的唯一口径（用户澄清：能力面板 = 全局默认、会话首屏 = 本会话覆盖）。
 * 纯函数，不读任何存储；`applyForAgent`（R2 预留）与 manager 共用。
 *
 * @param unit 裸 unit id
 * @param toggles 该会话的显式覆盖（`plugin:<unit>` → boolean；缺省 = 无覆盖）
 * @param globallyDisabled 全局默认关闭的 unit 集合（`tools-global.json`）
 */
export function effectiveEnabled(
  unit: string,
  toggles: ReadonlyMap<string, boolean> | undefined,
  globallyDisabled: ReadonlySet<string>,
): boolean {
  const explicit = toggles?.get(unitKeyOf(unit));
  if (explicit !== undefined) return explicit;
  return !globallyDisabled.has(unit);
}

/**
 * v21：带可见性 / 每工作区默认的生效值。
 *
 * 优先级：**不可见 ⇒ 强制关（会话显式不能打开）** > 会话显式 > 工作区默认
 * （可见性 + 每工作区全局默认 + 项目三态，来自 `overrides.capabilityDefaults`）。
 * 缺省 / 无快照时回退 {@link effectiveEnabled}（旧语义）。
 *
 * @param unit 裸 unit id
 * @param toggles 会话显式覆盖（`plugin:<unit>` → boolean）
 * @param defaults 能力默认快照（可缺省）
 * @param globallyDisabled 旧全局兜底（仅在无快照时使用）
 */
export function effectiveEnabledFor(
  unit: string,
  toggles: ReadonlyMap<string, boolean> | undefined,
  defaults: ReadonlyMap<string, CapabilityDefaults> | undefined,
  globallyDisabled: ReadonlySet<string> = new Set<string>(),
): boolean {
  const capability = defaults?.get(unit);
  if (capability !== undefined && !capability.visible) return false;
  const explicit = toggles?.get(unitKeyOf(unit));
  if (explicit !== undefined) return explicit;
  if (capability !== undefined) return capability.effectiveDefaultEnabled;
  return !globallyDisabled.has(unit);
}

/**
 * 从「会话覆盖 + 可见性/工作区默认 + 全局兜底」算出本会话要关闭的单元 + 工具清单
 * （纯函数）。目标 = 所有 effective=false 的单元；插件已卸载 / 改名后残留的会话键
 * 不会命中任何单元，自然被忽略（方案 §3.4）。
 */
function computeTargets(
  toggles: ReadonlyMap<string, boolean> | undefined,
  enumeration: ToolsEnumeration,
  globallyDisabled: ReadonlySet<string>,
  defaults?: ReadonlyMap<string, CapabilityDefaults>,
): { targets: Array<{ unit: string; name: string }>; targetTools: HostToolBrief[][] } {
  const targets: Array<{ unit: string; name: string }> = [];
  const targetTools: HostToolBrief[][] = [];
  for (const unit of enumeration.units) {
    // v28.1：预设工具注册在**预设祖先作用域**（不是 agent own-layer），agent 的
    // restrict 可以屏蔽；因此不再跳过 `agentScoped`。own-layer 影子工具混入时由
    // applyRestrictWithRetry 从宿主错误里剔除后重试。
    // 宿主工具默认仍是运行基线（effectiveDefaultEnabled 缺省 true，不会命中）；
    // v28 起只有人类显式配置（可见性 / 工作区默认）把它置为关闭时才产生 deny。
    if (effectiveEnabledFor(unit.unit, toggles, defaults, globallyDisabled)) continue;
    targets.push({ unit: unit.unit, name: unit.name });
    targetTools.push(unit.tools);
  }
  targets.sort((a, b) => a.name.localeCompare(b.name));
  return { targets, targetTools };
}

/**
 * v28：预设（agent-scope）单元里「按工作区默认 / 可见性应关闭」的单元。
 *
 * v28.1 起主路径是 `tools.restrict`（预设工具在祖先作用域，可屏蔽）；本函数
 * 仍为 own-layer 名字保留执行层 guard 兜底。默认（无配置）时全部开启，旧行为不变。
 */
function computePresetTargets(
  toggles: ReadonlyMap<string, boolean> | undefined,
  enumeration: ToolsEnumeration,
  globallyDisabled: ReadonlySet<string>,
  defaults?: ReadonlyMap<string, CapabilityDefaults>,
): ToolsEnumeration["units"] {
  const targets: ToolsEnumeration["units"] = [];
  for (const unit of enumeration.units) {
    if (unit.agentScoped !== true) continue;
    if (effectiveEnabledFor(unit.unit, toggles, defaults, globallyDisabled)) continue;
    targets.push(unit);
  }
  return targets;
}

/** 对某个 agent 的一次性应用结果（R2 预留形态的返回值）。 */
export interface ApplyForAgentResult {
  /** 本会话要关闭的单元（空 = 无需屏蔽）。 */
  targets: Array<{ unit: string; name: string }>;
  /** restrict 执行结果（`applied` 时带 disposer 供调用方释放）。 */
  outcome: RestrictOutcome;
}

/** 诊断关注的关键单元（项目默认关闭项的代表）。 */
const DIAG_UNITS = [
  "dsh-to-figma",
  "dsh-univer-office",
  "dsh-remote",
  "dsh-diff-approval",
  "@local/dsh-popout-window",
  "@deepseek-ai/dsh-mcp-resources",
] as const;

/** 诊断：关键单元在冻结 defaults 里的生效值（missing = 尚未冻结）。 */
function diagDefaults(record: {
  defaults: Map<string, CapabilityDefaults>;
  globals?: Set<string>;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const unit of DIAG_UNITS) {
    const capability = record.defaults.get(unit);
    out[unit] =
      capability !== undefined
        ? capability.effectiveDefaultEnabled
        : record.globals?.has(unit) === true
          ? "globals-off"
          : "missing";
  }
  return out;
}

/** 诊断：按关注簇统计名字数量（不输出完整 deny 名单）。 */
function diagNameCounts(names: readonly string[]): Record<string, number> {
  const set = new Set(names);
  const prefix = (value: string): number => names.filter((name) => name.startsWith(value)).length;
  return {
    figma: prefix("figma_"),
    univer: prefix("univer_"),
    rw: prefix("rw_"),
    diff: set.has("diff_approval_annotate") ? 1 : 0,
    popout: set.has("open_in_popout") ? 1 : 0,
    mcpResources: names.filter(
      (name) =>
        name === "list_mcp_resources" || name === "list_mcp_resource_templates" || name === "read_mcp_resource",
    ).length,
  };
}

/** 诊断：一层 tools 表的名字（防御性，宿主内部结构可能变化）。 */
function diagLayerNames(layer: any): string[] {
  try {
    const entries = layer?.tools?.entries?.();
    if (entries === undefined) return [];
    const out: string[] = [];
    for (const [name] of entries) {
      if (typeof name === "string" && name.length > 0) out.push(name);
    }
    return out;
  } catch {
    return [];
  }
}

/** 诊断：全量名字 + 截断标记（默认上限 200，避免日志过大）。 */
function diagNameBundle(names: string[], limit = 200): { names: string[]; total: number; truncated: boolean } {
  return { names: names.slice(0, limit), total: names.length, truncated: names.length > limit };
}

/** 诊断：scope key 的可读标识（对象没有稳定字符串，只能给构造名）。 */
function diagScopeTag(value: any): string | null {
  if (value === undefined || value === null) return null;
  try {
    return value?.constructor?.name ?? typeof value;
  } catch {
    return typeof value;
  }
}

/** 诊断：一层 restrictions 的 deny / allow 大小。 */
function diagLayerRestrictions(layer: any): Array<{ deny: number; allow: number }> {
  try {
    const out: Array<{ deny: number; allow: number }> = [];
    for (const filter of layer?.restrictions?.values?.() ?? []) {
      out.push({ deny: filter?.deny?.size ?? 0, allow: filter?.allow?.size ?? 0 });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * 读取某 agent 当前**可见**的工具名（restrict 之后），即 dsh-context /
 * request-header 真正看到的那张表。
 *
 * 这是 pre-step 复核的判据来源：枚举（`enumerate`）只负责配置投影与首次
 * deny 计算；「配置要求关闭的工具是否真的不在工具表里」必须读宿主当前视图，
 * 不能再用枚举结果自证（否则枚举漏项时永远发现不了残留）。
 */
function visibleToolNames(agentTools: any, scopeKey: any, fallbackScope?: any): string[] | undefined {
  // 0.2.x 走 `schemas(scope?)`，0.3.0 走 `getAll(scope?)`（见 shared/tools-api）。
  // 0.3.0 的 getAll 接受 Agent 作为 viewing scope，scopeKey 解析失败时用 fallback
  // 兜底；0.2.x 保持原有严格区分（scopeKey 缺失时退回无参全局视图）。
  const schemas = tryScopedToolSchemas(agentTools, scopeKey, fallbackScope);
  if (schemas === undefined) return undefined;
  const names: string[] = [];
  for (const schema of schemas) {
    const name = schema?.name;
    if (typeof name === "string" && name.length > 0) names.push(name);
  }
  return names;
}

/** 默认的全局 tools 访问器：从 agent 的 scoped ctx 反查 root 视图。 */
function rootToolsOf(agent: any): any {
  try {
    const ctx = agent?.ctx;
    return rootContextOf(ctx)?.get?.("tools") ?? ctx?.get?.("tools");
  } catch {
    return undefined;
  }
}

/**
 * 对**任意 agent 作用域**应用 Tools restrict（R2 派生继承的唯一复用点）。
 *
 * 纯函数式：只读 `toggles` / 全局视图，只通过 `agent.ctx` 施加 restrict，
 * 不依赖本模块的会话记录、不假设自己被会话创建路径调用（提案 §5.1 的 child 侧
 * 就是再调一次同一个函数）。**第一批不调用它实现继承**，只保证形态可用。
 *
 * @param agent 目标 agent（需要 `agent.ctx`；stub 直接返回空结果）
 * @param sessionId 目标会话 id（仅诊断/日志）
 * @param toggles 该作用域的会话覆盖表（`plugin:<unit>` → boolean）
 * @param options.globalTools 全局视图访问器（缺省从 agent.ctx 反查 root）
 * @param options.globallyDisabled 全局默认关闭的 unit 集合（缺省空 = 全部启用）。
 *   传入后按 `effective = 会话覆盖 ?? 全局默认` 计算；**不从全局存储读**（R2
 *   子 agent 继承时由调用方投影父级/全局集合进来即可）。
 * @param options.logger 降级 warning 日志
 */
export function applyForAgent(
  agent: any,
  sessionId: string,
  toggles: ReadonlyMap<string, boolean>,
  options: {
    globalTools?: () => any;
    logger?: ToolsLogger;
    globallyDisabled?: ReadonlySet<string>;
    /** v21：可见性 + 每工作区默认快照（缺省 = 全部可见、按 globallyDisabled）。 */
    capabilityDefaults?: ReadonlyMap<string, CapabilityDefaults>;
    resolveTool?: (toolName: string) => ToolAttribution;
  } = {},
): ApplyForAgentResult {
  if (agent?.ctx === undefined) return { targets: [], outcome: { state: "skipped", deny: [] } };
  const enumeration = enumerateGlobalTools(
    options.globalTools ?? (() => rootToolsOf(agent)),
    options.resolveTool ?? ((name) => tableToolAttribution(name) ?? { matchedBy: "unknown", confidence: "low" }),
  );
  const { targets, targetTools } = computeTargets(
    toggles,
    enumeration,
    options.globallyDisabled ?? new Set<string>(),
    options.capabilityDefaults,
  );
  if (targets.length === 0) return { targets: [], outcome: { state: "skipped", deny: [] } };
  const deny = computeDenyNames(targetTools, enumeration.candidateNames);
  const outcome = applyRestrictWithRetry(agent?.ctx?.get?.("tools"), deny);
  if (outcome.state === "failed") {
    options.logger?.warn?.(
      `capability-panel: 关闭插件工具失败（session ${sessionId}，${targets.map((target) => target.name).join(", ")}）：${outcome.error ?? "unknown"}`,
    );
  }
  return { targets, outcome };
}

/**
 * 从 agent 作用域读出 **restrict 之前**的工具定义（v29 修复的核心）。
 *
 * 宿主的 `tools.schemas(agent)` 是 restrict **之后**的投影：本管理器施加的 deny
 * 会让被屏蔽的工具从结果里消失。用它做枚举源会与「施加 deny」互为因果，在
 * `tools/change` → 重算 → 释放 restrict → 回流 的微任务链里无限振荡。
 *
 * ⚠️ 注意 `view(agent).registrations` / `.visible` **也**被 `admits()` 过滤
 * （实测同样抖 55/90），只有 `knownNames` 是全量（恒 158）。因此这里绕过
 * `view()`，直接遍历 scope 链上的**注册表**（`layers.global.tools` +
 * `layers.chainLayers(agent)[].tools`）——注册表与限制表分开存储，施加 deny
 * 不会改动它。近作用域覆盖远作用域的登记顺序与 `ToolsService.view` 一致
 * （全局先铺，再由远到近覆盖）。
 *
 * 定义缺 `parameters` 的条目跳过（`addTool` 的 schema 投影需要它）。
 *
 * @returns name → 轻量 schema；宿主没有 `layers`（旧外壳）时返回 `undefined`
 *   表示调用方应退回 `schemas(agent)` 兜底。
 */
function layerToolDefinition(registration: any): any {
  if (registration === null || typeof registration !== "object") return undefined;
  // 0.2.x 的层表值可能是 `{ definition }` 包装；0.3.0 的 ToolLayer.tools 直接存
  // `ToolDefinition`（name/description/parameters 在值对象自身上）。
  if (registration.definition !== null && typeof registration.definition === "object") return registration.definition;
  if (typeof registration.name === "string") return registration;
  return undefined;
}

/** 收集一层（own 注册 + include 的注册表）里的工具定义（pre-restriction）。 */
function collectLayerTools(
  layer: any,
  scope: any,
  into: Map<string, { name: string; description?: unknown; parameters?: unknown }>,
): void {
  if (layer === null || typeof layer !== "object") return;
  const local = new Map<string, { name: string; description?: unknown; parameters?: unknown }>();
  try {
    for (const [name, registration] of layer.tools?.entries?.() ?? []) {
      if (typeof name !== "string" || name.length === 0) continue;
      const definition = layerToolDefinition(registration) ?? {};
      const projected = projectToolSchema({ ...definition, name });
      local.set(name, projected as { name: string; description?: unknown; parameters?: unknown });
    }
  } catch {
    /* 表不可读：跳过 own 注册 */
  }
  try {
    const sources = layer.includes?.values?.();
    if (sources !== undefined) {
      for (const source of sources) {
        let raw: unknown;
        try {
          raw = scope === undefined ? source?.getAll?.() : source?.getAll?.(scope);
        } catch {
          continue;
        }
        if (!Array.isArray(raw)) continue;
        for (const item of raw) {
          const name = (item as { name?: unknown } | null | undefined)?.name;
          if (typeof name !== "string" || name.length === 0 || local.has(name)) continue;
          const projected = projectToolSchema(item);
          local.set(name, projected as { name: string; description?: unknown; parameters?: unknown });
        }
      }
    }
  } catch {
    /* includes 不可读：保留 own 注册结果 */
  }
  for (const [name, item] of local) into.set(name, item);
}

function agentToolSchemasFromView(
  service: any,
  agent: any,
  scopeKey?: any,
): Map<string, { name: string; description?: unknown; parameters?: unknown }> | undefined {
  const layers = service?.layers;
  const canWalkLayers = layers !== null && typeof layers === "object" && typeof layers.chainLayers === "function";
  const out = new Map<string, { name: string; description?: unknown; parameters?: unknown }>();
  const viewScope = scopeKey !== undefined ? scopeKey : agent;

  // 1) 注册表直读（pre-restriction）：宿主 `layers` 存在时优先。
  //    0.3.0 的 `ctx.tools.layers` 仍是同一形状（global + chainLayers(scope)）：
  //    - own 注册在 `layer.tools`（0.3.0 值直接是 ToolDefinition）；
  //    - 按 Agent 状态提供的工具（Web/Plan/Office/Team 等）由插件 include 一个
  //      `AgentToolRegistry`，条目在 `layer.includes` 的 ToolSource 里，必须靠
  //      `source.getAll(scope)` 取（`ToolLayer.tools` 看不到它们）。
  //    注意真实宿主的 scope key 是 AgentLoop/Agent 实例（`createScope(…, this)`），
  //    不是 agent ctx；`chainLayers(agent)` 在部分旧版本上可能解析不到链，因此
  //    这里**不提前 return**，旧宿主继续用 `view(agent).knownNames` 补名字（见 2）。
  if (canWalkLayers) {
    try {
      if (layers.global !== undefined) collectLayerTools(layers.global, viewScope, out);
      for (const layer of layers.chainLayers(viewScope)) collectLayerTools(layer, viewScope, out);
    } catch {
      /* 链解析失败：交给 knownNames 兜底 */
    }
  }

  // 2) 旧宿主（0.2.x）：`view(agent).knownNames` 是 **restrict 之前**的全量名字集
  //    （实测恒定，不随 deny 变化），且不依赖 scope key。定义用
  //    `get(name, agent)` / `registrations` 补；被 deny 的工具取不到定义时只保留
  //    名字（deny 计算只需要名字，`computeDenyNames` 以 candidateNames 为准）。
  //    0.3.0 已删除 `view()`，跳过本分支。
  if (typeof service?.view === "function") {
    try {
      const view = service.view(scopeKey !== undefined ? scopeKey : agent);
      const known: unknown = view?.knownNames;
      if (known instanceof Set) {
        for (const name of known) {
          if (typeof name !== "string" || name.length === 0 || out.has(name)) continue;
          let definition: any;
          try {
            definition = typeof service.get === "function" ? service.get(name, scopeKey !== undefined ? scopeKey : agent) : undefined;
          } catch {
            definition = undefined;
          }
          const registration: any =
            view?.registrations instanceof Map ? (view.registrations as Map<string, any>).get(name) : undefined;
          const resolved = definition ?? layerToolDefinition(registration) ?? registration?.definition;
          const projected = projectToolSchema(resolved ?? {});
          out.set(name, { ...projected, name } as { name: string; description?: unknown; parameters?: unknown });
        }
        return out;
      }
    } catch {
      /* view 不可用：保留 layers 结果 */
    }
  }
  return canWalkLayers ? out : undefined;
}

/**
 * 创建 Tools 域管理器（组合根单例）。
 *
 * @param ctx 宿主插件上下文（用到 `on` / `get` / `logger` / `root`）
 * @param deps 持久化存储 / 日志 / 全局工具访问器
 */
export function createToolsManager(ctx: any, deps: ToolsManagerDeps = {}): ToolsManager {
  const logger = deps.logger ?? ctx?.logger;
  /** 可选诊断（默认关闭；开启后写 <dshHome>/storages/dsh-capability-settings/logs/dsh-capability-diag.jsonl）。 */
  const diag: DiagLogger = createDiagLogger();
  /** 宿主 scope key 解析器（修正 schemas(scope) 的传参）。 */
  const hostScope: HostScopeResolver = createHostScopeResolver(ctx);
  /** 全局 tools 访问器：优先依赖注入（测试），否则 root 视图。 */
  const globalTools = (): any => {
    if (deps.globalTools !== undefined) return deps.globalTools();
    try {
      return rootContextOf(ctx)?.get?.("tools") ?? ctx?.get?.("tools");
    } catch {
      return undefined;
    }
  };
  /** 工具名 → 插件归属（缺省只用人工表；resolver 可用时走 T0/T1/T2/T3）。 */
  const resolveTool = (name: string): ToolAttribution =>
    deps.resolver?.resolveTool(name) ?? tableToolAttribution(name) ?? { matchedBy: "unknown", confidence: "low" };
  /** 宿主随包工具目录（`tool-catalog.md`）→ 宿主包；resolver 不可用时为空。 */
  const hostUnitOf = (name: string): string | undefined => {
    try {
      return deps.resolver?.hostUnitOf?.(name);
    } catch {
      return undefined;
    }
  };
  /**
   * live agent 作用域里可见的工具 schema（v26.2）。
   *
   * 桌面 / Web 组合把核心工具挂在 Agent 预设里（`tools.schemas(agent)` 才看得到，
   * 全局 `schemas()` 没有）。这里只做**并集**收集，按名字去重；上限 20 个 agent
   * 防抖，单个 agent 失败不影响其它。
   *
   * **必须取 restrict 之前的视图（v29 修复）**：`schemas(agent)` / `getAll(agent)` 是
   * restrict **之后**的投影——本管理器自己施加的 deny 会让被屏蔽的预设工具从结果里
   * 消失，于是下一次枚举少算这些工具、deny 名单缩小；`sameDenyNames` 短路失效 →
   * 释放 restrict → 工具回流 → deny 变大……在微任务里无限振荡，主线程 100% CPU。
   * 因此名字/定义一律从 `layers`（`tools` + `includes` 的 ToolSource）或旧宿主的
   * `view(agent).registrations` 取（只反映注册表 + 作用域遮蔽，与限制表无关）；
   * 可见视图仅在拿不到上述来源的旧外壳上兜底。
   */
  const agentToolSchemas = (): Array<{ name?: unknown; description?: unknown; parameters?: unknown }> => {
    try {
      const service = globalTools();
      const listed = ctx?.get?.("agents")?.list?.();
      if (!Array.isArray(listed) || listed.length === 0) return [];
      const collected = new Map<string, { name?: unknown; description?: unknown; parameters?: unknown }>();
      for (const agent of listed.slice(0, 20)) {
        const scopeKey = hostScope.scopeOf(agent?.ctx);
        // 优先：pre-restriction 的注册表（不受本管理器自身 deny 影响）。
        const viaView = agentToolSchemasFromView(service, agent, scopeKey);
        if (viaView !== undefined) {
          for (const [name, item] of viaView) if (!collected.has(name)) collected.set(name, item);
          continue;
        }
        // 兜底：拿不到 layers/view 的宿主退回可见视图（0.2.x schemas / 0.3.0 getAll）。
        // ★ 这条路径会因为 restrict 收窄视图而在「隐藏了预设工具」的会话上振荡，
        // 仅用于兼容旧外壳。
        let scoped: ToolSchemaView[] | undefined;
        try {
          // 0.2.x 预设采集一直是 `schemas(agent)`（agent 作为 scope 传参）；0.3.0
          // `getAll(scope)` 需要 scope key，解析不到时用 agent 兜底。
          scoped =
            typeof service?.schemas === "function"
              ? readToolSchemas(service, agent)
              : readScopedToolSchemas(service, scopeKey, agent);
        } catch {
          continue;
        }
        if (!Array.isArray(scoped)) continue;
        for (const item of scoped) {
          const name = item?.name;
          if (typeof name === "string" && name.length > 0 && !collected.has(name)) {
            collected.set(name, item as { name?: unknown; description?: unknown; parameters?: unknown });
          }
        }
      }
      return [...collected.values()];
    } catch {
      return [];
    }
  };
  /** 本管理器统一枚举入口（全局 + agent 预设 + 宿主目录归属）。 */
  const enumerate = (): ToolsEnumeration => enumerateGlobalTools(globalTools, resolveTool, hostUnitOf, agentToolSchemas);

  /**
   * 运行时单个工具名 → 归属单元（与 `enumerate` 的 unit 口径一致）。
   *
   * pre-step 复核用：可见工具表里的名字可能不在枚举结果里（注册时机、视图
   * 差异），归属只能按名字现算，才能把「配置要求关闭」投影到真实工具表上。
   */
  function runtimeUnitOfTool(name: string): string | undefined {
    try {
      const catalogUnit = hostUnitOf(name);
      if (catalogUnit !== undefined) return catalogUnit;
      if (isHostBuiltinTool(name)) return hostBuiltinUnitOf(name);
      const attribution = resolveTool(name);
      return attribution.packageId ?? UNATTRIBUTED_UNIT;
    } catch {
      return undefined;
    }
  }

  const sessions = new Map<string, ToolsSessionRecord>();
  /** sessionId → 显式开关（`plugin:<unit>` → boolean）。 */
  const sessionToggles = new Map<string, Map<string, boolean>>();
  /** 已从磁盘恢复过开关的 session（每个 session 只 hydrate 一次）。 */
  const hydratedSessions = new Set<string>();
  const listeners: Array<() => void> = [];
  let disposed = false;
  /**
   * 全局默认关闭的单元缓存（`tools-global.json` 的内存镜像）。
   *
   * `effective = 会话覆盖 ?? !globalDisabled.has(unit)`；由 {@link refreshGlobal}
   * 从 `deps.global` 拉取，避免每次 list/重算都读盘。
   */
  let globalDisabled = new Set<string>();
  let globalHydrated = false;

  /** 会话 header 创建时间（防 sessionId 复用；取不到就不带）。 */
  function headerCreatedAtOf(agent: any): number | undefined {
    const value = agent?.session?.header?.createdAt;
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  }

  /** 会话记录 → 落盘元数据（cwd 仅诊断、headerCreatedAt 防 id 复用）。 */
  function metaOf(record: ToolsSessionRecord | undefined): SessionStateMeta {
    const meta: SessionStateMeta = {};
    if (record?.cwd !== undefined) meta.cwd = record.cwd;
    const createdAt = headerCreatedAtOf(record?.agent);
    if (createdAt !== undefined) meta.headerCreatedAt = createdAt;
    return meta;
  }

  /** 按 agent.id 找记录（`sessions` 的键就是 agent id）。 */
  function findRecord(sessionId: string | undefined): ToolsSessionRecord | undefined {
    if (sessionId === undefined) return undefined;
    return sessions.get(sessionId);
  }

  /** 从 `deps.global` 刷新全局默认镜像（失败退化为「全部启用」，不阻断）。 */
  async function refreshGlobal(): Promise<void> {
    // v21：优先用组合根注入的并集口径（旧 tools-global.json ∪ 全局文件 tools）。
    if (deps.globalDefaults !== undefined) {
      try {
        globalDisabled = new Set(await deps.globalDefaults());
      } catch (error) {
        logger?.warn?.(`capability-panel: 读取全局 Tools 兜底默认失败，按全部启用继续：${errMessage(error)}`);
        globalDisabled = new Set<string>();
      }
      globalHydrated = true;
      return;
    }
    const store = deps.global;
    if (store === undefined) {
      globalDisabled = new Set<string>();
      globalHydrated = true;
      return;
    }
    await store.ready();
    globalDisabled = new Set(store.disabled());
    globalHydrated = true;
  }

  /**
   * v21：批量读取能力默认快照（可见性 + 每工作区默认 + 项目三态）。
   *
   * 缺省 / 失败返回空 map ⇒ 回退「全部可见 + 旧全局兜底」语义（旧装配 / 测试）。
   */
  async function capabilityDefaultsFor(
    cwd: string | undefined,
    units: readonly string[],
  ): Promise<Map<string, CapabilityDefaults>> {
    if (deps.capabilityDefaults === undefined || units.length === 0) return new Map();
    try {
      return await deps.capabilityDefaults([...new Set(units)], cwd);
    } catch (error) {
      logger?.warn?.(`capability-panel: 读取 Tools 可见性/默认失败（${errMessage(error)}），按全部可见处理`);
      return new Map();
    }
  }

  /** 首次使用前 hydrate（幂等；读盘失败按全部启用，绝不让 Tools 域整体失败）。 */
  async function hydrateGlobal(): Promise<void> {
    if (globalHydrated) return;
    try {
      await refreshGlobal();
    } catch (error) {
      logger?.warn?.(`capability-panel: 读取全局 Tools 默认失败，按全部启用继续：${errMessage(error)}`);
      globalDisabled = new Set<string>();
      globalHydrated = true;
    }
  }

  /**
   * 从持久化存储恢复某 session 的显式开关（幂等；每个 session 一次）。
   *
   * 内存里已有的键优先：同一运行内用户刚改过的开关不被磁盘旧值覆盖。
   * 读取前先 `await state.ready()`；失败降级为"无显式覆盖"（不阻断其它域）。
   */
  async function hydrateToggles(sessionId: string | undefined, meta: SessionStateMeta = {}): Promise<void> {
    const state = deps.state;
    if (state === undefined || sessionId === undefined || hydratedSessions.has(sessionId)) return;
    await state.ready();
    hydratedSessions.add(sessionId);
    // sessionId 复用（header 创建时间不一致）⇒ 旧记录已作废。
    if (!state.verifySession(sessionId, meta)) return;
    const stored = state.tools(sessionId);
    const keys = Object.keys(stored);
    if (keys.length === 0) return;
    let toggles = sessionToggles.get(sessionId);
    if (toggles === undefined) {
      toggles = new Map<string, boolean>();
      sessionToggles.set(sessionId, toggles);
    }
    for (const key of keys) if (!toggles.has(key)) toggles.set(key, stored[key]);
  }

  /** 释放本 session 上一代的 restrict（只动 restrict；guard 由 releaseGuards 释放）。 */
  function releaseRestrict(record: ToolsSessionRecord): void {
    const disposers = record.restrictDisposers;
    record.restrictDisposers = [];
    record.appliedDeny = [];
    for (const dispose of disposers) {
      try {
        dispose();
      } catch (error) {
        logger?.warn?.(
          `capability-panel: 解除插件工具屏蔽失败（session ${record.agent?.id}）：${errMessage(error)}`,
        );
      }
    }
  }

  /** 释放预设工具的执行层 guard（只动 guard）。 */
  function releaseGuards(record: ToolsSessionRecord): void {
    const disposers = record.guardDisposers;
    record.guardDisposers = [];
    record.guardedNames = [];
    for (const dispose of disposers) {
      try {
        dispose();
      } catch (error) {
        logger?.warn?.(
          `capability-panel: 解除预设工具关闭 guard 失败（session ${record.agent?.id}）：${errMessage(error)}`,
        );
      }
    }
  }

  /** 释放本 session 上一代的 restrict + guard（卸载 / 整代重算前调用）。 */
  function releaseRestrictions(record: ToolsSessionRecord): void {
    releaseRestrict(record);
    releaseGuards(record);
    record.restrictions = [];
  }

  /**
   * 会话重建（resume / 宿主重启 / agent 替换）后把记录绑到新的 agent ctx。
   *
   * 旧 agent 的 restrict / guard 已随其 ctx 释放，这里只清簿记、不操作旧作用域；
   * 随后由 {@link scheduleRefresh} 在新作用域重新求差集。没有这一步时
   * `agent/created` 会因 `sessions.has(id)` 直接返回，restrict 一直挂在旧 ctx
   * 上——面板显示已关、新工具表却仍是全量。
   */
  function rebindRecord(record: ToolsSessionRecord, agent: any): void {
    if (record.agent === agent) return;
    record.agent = agent;
    if (typeof agent?.session?.header?.cwd === "string") record.cwd = agent.session.header.cwd;
    record.defaultsFrozenCwd = undefined;
    record.restrictDisposers = [];
    record.guardDisposers = [];
    record.guardedNames = [];
    record.appliedDeny = [];
    record.unremovable.clear();
    record.restrictions = [];
    record.verifySignature = undefined;
    record.verifyClean = undefined;
  }

  /**
   * **pre-step 复核**：以「配置投影 + 当前工具表」重新求差集。
   *
   * 为什么需要它：`agent/created` 时工具注册表可能还没稳定（桌面实测首轮仅
   * 29–33 个工具，插件/MCP 随后注册），而 `appliedDeny` 短路会让「名单没变」
   * 的错误结论一直复用到后续请求。`tools/change` 是主刷新通道，但它可能
   * 因为注册时机 / 视图差异漏掉名字；这里每步在宿主组装 request-header 之前
   * 读**真实可见工具表**，发现「配置要求关闭却仍可见」就补提交。
   *
   * 幂等：没有残留时只做一次只读扫描（不写 restrict）；提交后仍可见的名字
   * 记入 `unremovable`（own-layer scoped 注册，宿主契约决定 restrict 管不到），
   * 不再每步重试。
   */
  async function verifyRecord(
    record: ToolsSessionRecord,
    agent: any,
    meta: { turn?: unknown; step?: unknown } = {},
  ): Promise<void> {
    if (disposed) return;
    if (record.agent !== agent) rebindRecord(record, agent);
    // 恢复会话时 header.cwd 可能晚于 agent/created 就绪：同步后再求差集，
    // 让 frozenDefaultsOf 按真实工作区重算项目级默认。
    const headerCwd = typeof agent?.session?.header?.cwd === "string" ? agent.session.header.cwd : undefined;
    if (headerCwd !== undefined && headerCwd !== record.cwd) {
      record.cwd = headerCwd;
      // cwd 变化会让冻结默认失效：清掉后由 frozenDefaultsOf 按新 cwd 重算，
      // 否则 `missing` 为空会直接复用旧 cwd 算出的「开启」结论。
      record.defaults.clear();
      record.defaultsFrozenCwd = undefined;
      record.verifySignature = undefined;
      record.verifyClean = undefined;
    }
    const agentTools = record.agent?.ctx?.get?.("tools");
    // 宿主 scopeOf(agent.ctx) 取真实 scope key；解析失败才退回无参（global）并标注。
    await hostScope.ready();
    const scopeKey = hostScope.scopeOf(record.agent?.ctx);
    const visible = visibleToolNames(agentTools, scopeKey, record.agent);
    const base = {
      phase: "verify",
      sessionId: record.agent?.id,
      source: record.diagSource,
      turn: meta.turn,
      step: meta.step,
      cwd: record.cwd,
      agentSame: record.agent === agent,
      scopeKeyResolved: scopeKey !== undefined,
      visible: visible?.length ?? null,
    } as const;
    if (visible === undefined) {
      diag.log({ ...base, outcome: "no-visible-tools" });
      return;
    }
    const signature = visible.join("\u0000");
    if (record.verifySignature === signature && record.verifyClean === true) {
      diag.log({ ...base, outcome: "cached-clean" });
      return;
    }
    const unitOf = new Map<string, string>();
    const missing: string[] = [];
    for (const name of visible) {
      // MCP 工具归 MCP 域（mcp loader 自己复核 mcp__<server>__*）。
      if (parseMcpToolName(name) !== undefined) continue;
      const unit = runtimeUnitOfTool(name);
      if (unit === undefined) continue;
      unitOf.set(name, unit);
      if (!record.defaults.has(unit) && !missing.includes(unit)) missing.push(unit);
    }
    // 新注册单元首次进入本会话：按它“加入会话时”的默认补进冻结快照。
    if (missing.length > 0) await frozenDefaultsOf(record, missing);
    const toggles = typeof record.agent?.id === "string" ? sessionToggles.get(record.agent.id) : undefined;
    const leaking = [...unitOf].filter(
      ([name, unit]) => !record.unremovable.has(name) && !effectiveEnabledFor(unit, toggles, record.defaults, record.globals),
    );
    // 诊断：残留到底在 global / 继承 / own，以及 restrict 是否落在 header 视图的 scope。
    if (diag.enabled) {
      const leakingNames = leaking.map(([name]) => name);
      const layers = agentTools?.layers;
      if (layers === null || typeof layers !== "object") {
        diag.log({ ...base, phase: "layers", outcome: "no-layers", leaking: leakingNames.length });
      } else {
        const ownLayer =
          scopeKey !== undefined && typeof layers.peek === "function" ? layers.peek(scopeKey) : undefined;
        const chain: any[] =
          scopeKey !== undefined && typeof layers.chainLayers === "function" ? layers.chainLayers(scopeKey) : [];
        const inheritedLayers = chain.filter((layer) => layer !== ownLayer);
        const globalNames = diagLayerNames(layers.global);
        const ownNames = diagLayerNames(ownLayer);
        const inheritedNames = [...new Set(inheritedLayers.flatMap((layer) => diagLayerNames(layer)))];
        const inLayer = (names: string[]): string[] => leakingNames.filter((name) => names.includes(name));
        const scopeParent = scopeKey !== undefined ? hostScope.scopeParentOf(scopeKey) : undefined;
        const scopeChain = scopeKey !== undefined ? hostScope.scopeChainOf(scopeKey) : undefined;
        diag.log({
          ...base,
          phase: "layers",
          outcome: "dump",
          leaking: leakingNames.length,
          global: globalNames.length,
          own: ownNames.length,
          inherited: inheritedNames.length,
          globalNames: diagNameBundle(globalNames),
          ownNames: diagNameBundle(ownNames),
          inheritedNames: diagNameBundle(inheritedNames),
          scopeKeyTag: diagScopeTag(scopeKey),
          scopeParentTag: diagScopeTag(scopeParent),
          scopeChainCount: scopeChain?.length ?? null,
          chainLayersCount: chain.length,
          ownLayerExists: ownLayer !== undefined,
          leakingInGlobal: inLayer(globalNames).length,
          leakingInOwn: inLayer(ownNames).length,
          leakingInInherited: inLayer(inheritedNames).length,
          leakingInGlobalSample: inLayer(globalNames).slice(0, 8),
          leakingInOwnSample: inLayer(ownNames).slice(0, 8),
          inheritedLayers: inheritedLayers.map((layer, index) => ({
            index,
            tools: diagLayerNames(layer).length,
            names: diagNameBundle(diagLayerNames(layer)),
            restrictions: diagLayerRestrictions(layer),
          })),
          ownRestrictions: diagLayerRestrictions(ownLayer),
        });
      }
    }
    // 诊断：T0 捕获的 tool → package / reader fiber（registrar），用于指名注册方。
    if (diag.enabled) {
      const hasRecent = typeof deps.resolver?.recentCaptures === "function";
      const registrar = hasRecent ? (deps.resolver?.recentCaptures?.(100) ?? []) : [];
      const leakingNames = leaking.map(([name]) => name);
      const ownersOf = (tool: string) =>
        registrar
          .filter((entry) => entry.tools.includes(tool))
          .map((entry) => ({
            packageName: entry.packageName,
            ...(entry.reader !== undefined ? { reader: entry.reader } : {}),
            signal: entry.signal,
            at: entry.at,
          }))
          .slice(-4);
      diag.log({
        ...base,
        phase: "registrar",
        outcome: hasRecent ? "dump" : "unsupported",
        recent: registrar.length,
        entries: registrar.slice(0, 80).map((entry) => ({
          packageName: entry.packageName,
          ...(entry.reader !== undefined ? { reader: entry.reader } : {}),
          signal: entry.signal,
          at: entry.at,
          toolsTotal: entry.tools.length,
          tools: entry.tools.slice(0, 40),
        })),
        leakingRegistrars: leakingNames.slice(0, 60).map((tool) => ({ tool, owners: ownersOf(tool) })),
      });
    }
    if (leaking.length === 0) {
      diag.log({
        ...base,
        outcome: "no-leaking",
        units: unitOf.size,
        defaults: diagDefaults(record),
        appliedDeny: record.appliedDeny.length,
      });
      record.verifySignature = signature;
      record.verifyClean = true;
      return;
    }
    // 上一代已生效的 deny 与当前残留取并集：配置投影算出的名字 + 真实表里
    // 的漏项，一次性提交（applyRestrictWithRetry 会剔除宿主拒绝的名字）。
    const deny = [...new Set([...record.appliedDeny, ...leaking.map(([name]) => name)])].sort((a, b) =>
      a.localeCompare(b),
    );
    releaseRestrict(record);
    const outcome = applyRestrictWithRetry(agentTools, deny);
    if (outcome.state === "applied") {
      if (typeof outcome.dispose === "function") record.restrictDisposers.push(outcome.dispose);
      record.appliedDeny = outcome.deny;
    }
    // 提交后仍在可见表里：宿主 restrict 只过滤继承层，scoped 注册保持可见。
    const after = new Set(visibleToolNames(agentTools, scopeKey, record.agent) ?? []);
    const still = leaking.filter(([name]) => after.has(name));
    diag.log({
      ...base,
      outcome: "submitted",
      units: unitOf.size,
      leaking: leaking.length,
      leakingCounts: diagNameCounts(leaking.map(([name]) => name)),
      leakingSample: leaking.slice(0, 6).map(([name]) => name),
      deny: deny.length,
      denyCounts: diagNameCounts(deny),
      denyState: outcome.state,
      denyError: outcome.error,
      appliedDeny: record.appliedDeny.length,
      still: still.length,
      stillSample: still.slice(0, 6).map(([name]) => name),
      unremovable: record.unremovable.size,
      defaults: diagDefaults(record),
    });
    if (still.length === 0) {
      record.verifySignature = signature;
      record.verifyClean = true;
      return;
    }
    const failedUnits = new Set<string>();
    for (const [name] of still) {
      record.unremovable.add(name);
      const unit = unitOf.get(name);
      if (unit !== undefined) failedUnits.add(unit);
    }
    const state: ToolsRestrictionState = outcome.state === "applied" ? "failed" : outcome.state;
    for (const unit of failedUnits) {
      const entry = record.restrictions.find((item) => item.unit === unit);
      if (entry !== undefined) {
        entry.state = state;
        entry.error = TOOLS_RESTRICT_SCOPED_VISIBLE;
      } else {
        record.restrictions.push({ unit, state, error: TOOLS_RESTRICT_SCOPED_VISIBLE });
      }
    }
    // 不可移除项已记入 unremovable；同一工具表后续复核会直接判为干净。
    record.verifySignature = signature;
    record.verifyClean = true;
  }

  /**
   * v28：给「按工作区默认关闭」的预设单元注册执行层 guard。
   *
   * 预设工具通常注册在预设祖先作用域（restrict 已能移除）；但如果单元里混入
   * agent own-layer 的影子工具，restrict 重试会把它们剔除。这里保留
   * `tools.guard`（monotonic denial）兜底：即使工具仍在上下文，调用也被拒绝。
   * 任何失败只降级为 `skipped` + warning，绝不抛穿会话创建路径。
   */
  function applyPresetGuards(
    record: ToolsSessionRecord,
    presetTargets: ToolsEnumeration["units"],
  ): Array<{ unit: string; state: ToolsRestrictionState; error?: string }> {
    if (presetTargets.length === 0) return [];
    const names = [...new Set(presetTargets.flatMap((unit) => unit.tools.map((tool) => tool.name)))].sort();
    const agentTools = record.agent?.ctx?.get?.("tools");
    if (typeof agentTools?.guard !== "function") {
      if (record.guardWarned !== true) {
        record.guardWarned = true;
        logger?.warn?.(
          `capability-panel: ${TOOLS_GUARD_UNAVAILABLE}（session ${record.agent?.id}，${presetTargets.map((unit) => unit.name).join(", ")}）`,
        );
      }
      return presetTargets.map((unit) => ({ unit: unit.unit, state: "skipped" as const, error: TOOLS_GUARD_UNAVAILABLE }));
    }
    if (names.length === 0) {
      return presetTargets.map((unit) => ({ unit: unit.unit, state: "skipped" as const, error: TOOLS_RESTRICT_NO_TOOLS }));
    }
    try {
      const denied = new Set(names);
      const dispose = agentTools.guard((execution: any) => {
        const name = typeof execution?.name === "string" ? execution.name : "";
        return name.length > 0 && denied.has(name) ? PRESET_TOOL_DISABLED_REASON : undefined;
      });
      if (typeof dispose === "function") record.guardDisposers.push(dispose);
      record.guardedNames = names;
      return presetTargets.map((unit) => ({ unit: unit.unit, state: "applied" as const }));
    } catch (error) {
      if (record.guardWarned !== true) {
        record.guardWarned = true;
        logger?.warn?.(
          `capability-panel: 无法关闭预设工具（session ${record.agent?.id}，${presetTargets.map((unit) => unit.name).join(", ")}）：${errMessage(error)}`,
        );
      }
      return presetTargets.map((unit) => ({
        unit: unit.unit,
        state: "failed" as const,
        error: errMessage(error),
      }));
    }
  }

  /**
   * v29.1：本会话的配置指纹（只含**用户可写输入**，不含工具枚举）。
   *
   * 振荡防线要回答的问题是「deny 变了，是枚举源在抖，还是人改了开关？」。
   * 会话覆盖 / 全局默认 / 冻结可见性都不变时，deny 本应稳定；只有枚举源收缩
   * 才会让它在两个值间跳。反过来，人把某个单元关→开→关时指纹会变，deny 即使
   * 等于历史值也属于合法重算，不能拦。
   *
   * 故意不包含 enumerate 结果：振荡恰恰表现为枚举随 restrict 收缩，把它算进
   * 指纹会让真正的抖动被当成配置变更而放行。
   */
  function configFingerprint(
    toggles: ReadonlyMap<string, boolean> | undefined,
    globallyDisabled: ReadonlySet<string>,
    defaults: ReadonlyMap<string, CapabilityDefaults> | undefined,
  ): string {
    const parts: string[] = [];
    if (toggles !== undefined) {
      for (const [key, value] of [...toggles.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        parts.push(`t:${key}=${value ? "1" : "0"}`);
      }
    }
    for (const unit of [...globallyDisabled].sort()) parts.push(`g:${unit}`);
    if (defaults !== undefined) {
      for (const [unit, capability] of [...defaults.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        parts.push(`d:${unit}=${capability.visible ? "1" : "0"}${capability.effectiveDefaultEnabled ? "1" : "0"}`);
      }
    }
    return parts.join("\n");
  }

  /**
   * 按当前全局工具清单（重）计算本 session 的 plugin 屏蔽。全程同步，不与其它
   * 队列的异步挂载交错。幂等：名单与上一代完全一致时直接返回（`tools.restrict`
   * 自身也会触发 `tools/change`，这条短路是刷新路径不形成循环的关键）。
   */
  function applyRecord(record: ToolsSessionRecord, enumeration: ToolsEnumeration): void {
    // 注册表尚未就绪（空表 / tools 服务不可用）：此刻算出的 targets 为空**不能**
    // 证明「没有要关的东西」。保留上一代 restrict 并等待重试——否则
    // tools/change 微任务会把刚补交的 deny 释放掉，退回「面板已关、工具仍在」。
    if (enumeration.units.length === 0 && enumeration.errors.length > 0) {
      const pendingTargets = record.targets;
      if (pendingTargets.length > 0) {
        record.restrictions = pendingTargets.map((target) => ({
          unit: target.unit,
          state: "pending" as const,
          error: TOOLS_RESTRICT_PENDING,
        }));
      }
      return;
    }
    const sessionId = typeof record.agent?.id === "string" ? record.agent.id : undefined;
    const toggles = sessionId !== undefined ? sessionToggles.get(sessionId) : undefined;
    // v21.2：用**本会话创建时冻结的**默认快照，而非当前配置文件（默认 / 可见性
    // 变更只影响新会话；会话级显式开关仍按 `toggles` 即时生效）。
    const globallyDisabled = record.globals ?? new Set<string>();
    const configKey = configFingerprint(toggles, globallyDisabled, record.defaults);
    const configChanged = record.configKey !== undefined && record.configKey !== configKey;
    const { targets, targetTools } = computeTargets(toggles, enumeration, globallyDisabled, record.defaults);
    const presetTargets = computePresetTargets(toggles, enumeration, globallyDisabled, record.defaults);
    record.targets = targets;

    /** restrict 应用于继承层（插件 + v28 显式关闭的宿主工具）。 */
    let restrictStates: Array<{ unit: string; state: ToolsRestrictionState; error?: string }> = [];
    if (targets.length > 0) {
      const deny = computeDenyNames(targetTools, enumeration.candidateNames);
      const denyKey = deny.join(" ");
      // v29 兜底：算出的 deny 在最近几代里出现过（A→B→A→…）⇒ 枚举源随 restrict
      // 抖动（施加 deny 使工具从枚举里消失，下一轮算出另一份名单，来回振荡）。
      // v29.1：只有**配置指纹未变**时才算抖动；用户改了会话开关 / 可见性时
      // deny 回到历史值是合法重算（否则关→开→关会被误拦，工具留在上下文）。
      const repeatOfEarlier = !configChanged && record.recentDenyKeys.includes(denyKey);
      if (record.restrictDisposers.length > 0 && sameDenyNames(deny, record.appliedDeny)) {
        // 幂等短路：名单与上一代完全一致（`tools/change` 不形成循环的关键）。
        restrictStates = targets.map((target) => ({ unit: target.unit, state: "applied" as const }));
      } else if (record.restrictDisposers.length > 0 && repeatOfEarlier) {
        if (record.oscillationWarned !== true) {
          record.oscillationWarned = true;
          logger?.warn?.(
            `capability-panel: 工具枚举随 restrict 抖动（session ${record.agent?.id}，deny ${deny.length}↔${record.appliedDeny.length}），已停止本轮迭代；请确认宿主 tools 服务提供 layers（pre-restriction 枚举源）`,
          );
        }
        restrictStates = targets.map((target) => ({ unit: target.unit, state: "applied" as const }));
      } else {
        releaseRestrict(record);
        const agentTools = record.agent?.ctx?.get?.("tools");
        const outcome = applyRestrictWithRetry(agentTools, deny);
        if (outcome.state === "applied") {
          if (typeof outcome.dispose === "function") record.restrictDisposers.push(outcome.dispose);
          // 新的一代：把本代指纹并入历史窗口（保留最近 3 代，二周期可见）。
          record.recentDenyKeys.push(denyKey);
          if (record.recentDenyKeys.length > 3) record.recentDenyKeys.shift();
          record.appliedDeny = deny;
        } else if (record.restrictWarned !== true) {
          record.restrictWarned = true;
          const reason =
            outcome.error ??
            (typeof agentTools?.restrict !== "function" ? TOOLS_RESTRICT_UNAVAILABLE : "empty deny list");
          logger?.warn?.(
            `capability-panel: 无法关闭插件工具（session ${record.agent?.id}，${targets.map((target) => target.name).join(", ")}）：${reason}`,
          );
        }
        restrictStates = targets.map((target) => ({
          unit: target.unit,
          state: outcome.state,
          ...(outcome.error !== undefined ? { error: outcome.error } : {}),
        }));
      }
    } else if (record.restrictDisposers.length > 0) {
      // v29 兜底：枚举里**整个单元都消失**（targets 为空）同样可能是振荡的一相
      // ——施加 deny 后预设工具从 `schemas(agent)` 里整批消失，单元归零；释放后
      // 又全部回流。这个分支以前无条件 release → 触发 tools/change → 再枚举，
      // 让循环绕过了 targets>0 分支里的防线。用空名单指纹（""）统一纳入检测。
      if (!configChanged && record.recentDenyKeys.includes("")) {
        if (record.oscillationWarned !== true) {
          record.oscillationWarned = true;
          logger?.warn?.(
            `capability-panel: 工具枚举随 restrict 抖动（session ${record.agent?.id}，目标单元在 0↔N 间跳变），已停止本轮迭代；请确认宿主 tools 服务提供 layers（pre-restriction 枚举源）`,
          );
        }
      } else {
        releaseRestrict(record);
        record.recentDenyKeys.push("");
        if (record.recentDenyKeys.length > 3) record.recentDenyKeys.shift();
        record.appliedDeny = [];
      }
    }

    /** 预设工具（agent-scope）走执行层 guard；目标为空时释放上一代 guard。 */
    let guardStates: Array<{ unit: string; state: ToolsRestrictionState; error?: string }> = [];
    const guardNames = [...new Set(presetTargets.flatMap((unit) => unit.tools.map((tool) => tool.name)))].sort();
    const sameGuard =
      guardNames.length === record.guardedNames.length &&
      guardNames.every((name, index) => name === record.guardedNames[index]);
    if (presetTargets.length === 0) {
      if (record.guardDisposers.length > 0) releaseGuards(record);
    } else if (!sameGuard || record.guardDisposers.length === 0) {
      releaseGuards(record);
      guardStates = applyPresetGuards(record, presetTargets);
    } else {
      guardStates = presetTargets.map((unit) => ({ unit: unit.unit, state: "applied" as const }));
    }

    record.configKey = configKey;
    record.restrictions = [...restrictStates, ...guardStates];
    diag.log({
      phase: "applyRecord",
      sessionId,
      source: record.diagSource,
      cwd: record.cwd,
      units: enumeration.units.length,
      enumErrors: enumeration.errors.length,
      targets: targets.map((target) => target.unit),
      appliedDeny: record.appliedDeny.length,
      denyCounts: diagNameCounts(record.appliedDeny),
      restrictions: record.restrictions,
      defaults: diagDefaults(record),
    });
  }

  /**
   * v21.2：取本会话冻结的默认快照；创建后新出现的 unit 惰性补入（保留"只对新
   * 会话生效"的语义，同时保证后来注册的工具也能按它加入会话时的默认被评估）。
   *
   * 冻结发生在**首次重算**（即 agent 创建时的初始化路径），之后配置变化不再影响
   * 已存在会话。旧装配没有 `capabilityDefaults` 时，额外冻结当时的全局兜底镜像。
   */
  async function frozenDefaultsOf(record: ToolsSessionRecord, units: readonly string[]): Promise<void> {
    // cwd 由空 → 有值（agent 创建早期 header 尚未就绪，或会话切换工作区）：
    // 之前用空 cwd 冻结的项目级默认全部作废，按新 cwd 重算。只重算一次/次变化。
    if (record.defaultsFrozenCwd !== record.cwd) {
      record.defaults.clear();
      record.defaultsFrozenCwd = record.cwd;
    }
    const missing = units.filter((unit) => !record.defaults.has(unit));
    if (missing.length > 0) {
      const fetched = await capabilityDefaultsFor(record.cwd, missing);
      for (const [unit, capability] of fetched) record.defaults.set(unit, capability);
    }
    if (record.globals === undefined) record.globals = new Set(globalDisabled);
  }

  /** 本 session 串行化重算：先补 hydration（会话覆盖 + 冻结默认），再按当前视图应用 restrict。 */
  function scheduleRefresh(record: ToolsSessionRecord): Promise<void> {
    const run = record.queue.then(async () => {
      if (disposed) return;
      await hydrateGlobal();
      await hydrateToggles(typeof record.agent?.id === "string" ? record.agent.id : undefined, metaOf(record));
      const enumeration = enumerate();
      await frozenDefaultsOf(
        record,
        enumeration.units.map((unit) => unit.unit),
      );
      applyRecord(record, enumeration);
    });
    record.queue = run.catch(() => undefined);
    return run;
  }

  /** 工具集变化后的刷新合并标记：同一轮同步变更只安排一次微任务重算。 */
  let refreshQueued = false;

  /**
   * `tools/change`（「A tool was registered or unregistered, or a scoped
   * restriction changed」）后的重算：restrict 只能按当前已注册的名字屏蔽，首轮
   * 名单会漏掉插件懒加载后注册的工具。微任务合并 + `applyRecord` 幂等短路，
   * 不会自激。
   */
  function scheduleRefreshAll(): void {
    if (refreshQueued || disposed) return;
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      if (disposed) return;
      // 全局默认必须先 hydrate：用空集合重算会把「全局默认关闭」的 deny 误释放。
      void (async () => {
        await hydrateGlobal();
        if (disposed) return;
        const enumeration = enumerate();
        const units = enumeration.units.map((unit) => unit.unit);
        for (const record of sessions.values()) {
          await frozenDefaultsOf(record, units);
          if (disposed) return;
          applyRecord(record, enumeration);
        }
      })();
    });
  }

  /**
   * 登记一个 agent 并触发首轮应用（跳过无 ctx/id 的 stub）。
   *
   * **返回首轮收敛的 Promise**：宿主 `agent/created` 是 serial 且被 await 的
   * （`AgentFactory.create` 在放行首轮请求前等待监听器），不返回会让「首屏改的
   * 会话开关」在首轮工具表组装完成之后才落下——新会话第一轮拿到全量工具。
   * 存量补挂（插件加载时 agents.list()）忽略返回值即可（内部已 catch）。
   */
  function mountAgent(agent: any, source?: string): Promise<void> | void {
    if (agent?.ctx === undefined || agent?.id === undefined) return;
    const existing = sessions.get(agent.id);
    if (existing !== undefined) {
      // resume / 重启后宿主会为同一 sessionId 重建 agent：旧记录指向已释放的
      // ctx，必须重绑并把 restrict 应用到新作用域，不能因「已有记录」直接返回。
      if (existing.agent === agent) return;
      rebindRecord(existing, agent);
      if (source !== undefined) existing.diagSource = source;
      return scheduleRefresh(existing).catch((error) => {
        logger?.warn?.(`capability-panel: Tools restrict sweep failed for session ${agent.id}: ${String(error)}`);
      });
    }
    const cwd = typeof agent.session?.header?.cwd === "string" ? agent.session.header.cwd : undefined;
    const record: ToolsSessionRecord = {
      agent,
      ...(cwd !== undefined ? { cwd } : {}),
      targets: [],
      restrictDisposers: [],
      guardDisposers: [],
      guardedNames: [],
      appliedDeny: [],
      recentDenyKeys: [],
      restrictions: [],
      unremovable: new Set<string>(),
      diagSource: source ?? "startup-list",
      queue: Promise.resolve(),
      defaults: new Map(),
    };
    sessions.set(agent.id, record);
    // catch 之后再返回：宿主 await 这个监听器，refresh 失败也只能 warn，
    // **不能**把异常抛回 agent 创建路径（与 mcp loader / skills 的 fail-open 同口径）。
    const settled = scheduleRefresh(record).catch((error) => {
      logger?.warn?.(`capability-panel: Tools restrict sweep failed for session ${agent.id}: ${String(error)}`);
    });
    return settled;
  }

  // —— 生命周期监听（与 mcp loader 同款）——
  if (typeof ctx?.on === "function") {
    const offCreated = ctx.on("agent/created", (payload: any) => mountAgent(payload?.agent, payload?.source));
    if (typeof offCreated === "function") listeners.push(offCreated as () => void);
    const offDisposed = ctx.on("agent/disposed", (payload: any) => {
      const sessionId = payload?.agent?.id;
      if (typeof sessionId !== "string") return;
      // 只清内存：磁盘记录要留给宿主重启后恢复（见 session-state.ts）。
      sessions.delete(sessionId);
      sessionToggles.delete(sessionId);
      hydratedSessions.delete(sessionId);
    });
    if (typeof offDisposed === "function") listeners.push(offDisposed as () => void);
    const offToolsChange = ctx.on("tools/change", () => scheduleRefreshAll());
    if (typeof offToolsChange === "function") listeners.push(offToolsChange as () => void);
    // 请求组装前的最终复核：工具注册表在 agent/created 之后仍可能变化
    // （首轮 29–33 个工具 → 插件/MCP 陆续注册）。以真实可见工具表求差集，
    // 发现配置要求关闭却仍可见就补提交；宿主按工具表组装 request-header，
    // 因此必须在这一步之前收敛。fail-open：复核异常只 warn，不影响对话。
    const offPreStep = ctx.on("agent/pre-step", async (payload: any, next: any) => {
      try {
        const agent = payload?.agent;
        const sessionId = typeof agent?.id === "string" ? agent.id : undefined;
        if (!disposed && sessionId !== undefined) {
          const record = sessions.get(sessionId);
          if (record !== undefined) {
            diag.log({
              phase: "pre-step",
              sessionId,
              source: record.diagSource,
              turn: payload?.turn,
              step: payload?.step,
            });
            await verifyRecord(record, agent, { turn: payload?.turn, step: payload?.step });
          } else {
            diag.log({ phase: "pre-step", sessionId, outcome: "no-record" });
          }
        }
      } catch (error) {
        logger?.warn?.(`capability-panel: Tools 请求前复核失败：${errMessage(error)}`);
      }
      return typeof next === "function" ? next() : undefined;
    });
    if (typeof offPreStep === "function") listeners.push(offPreStep as () => void);
  }
  // 插件加载时已经存活的 agent（resume / 历史 session）补应用。
  try {
    for (const agent of ctx?.get?.("agents")?.list?.() ?? []) mountAgent(agent, "startup-list");
  } catch {
    /* agents 服务不可用：按无存量会话处理 */
  }

  /**
   * `tools.list` 主体：枚举单元 + 本会话开关 +（v21）可见性投影。
   *
   * 传入 `cwd` 时按工作区计算可见性 / 每工作区默认：**不可见的单元从工作区视图
   * 隐藏**并计入 `hiddenCount`（全局视图仍返回全部单元，带「不可见」标签）。
   */
  async function list(input?: { cwd?: string; sessionId?: string }): Promise<ToolsListView> {
    const sessionId = typeof input?.sessionId === "string" && input.sessionId.length > 0 ? input.sessionId : undefined;
    const cwd = typeof input?.cwd === "string" && input.cwd.length > 0 ? input.cwd : undefined;
    await hydrateGlobal();
    const enumeration = enumerate();
    const record = findRecord(sessionId);
    if (sessionId !== undefined) await hydrateToggles(sessionId, metaOf(record));
    const toggles = sessionId !== undefined ? sessionToggles.get(sessionId) : undefined;
    // v21：可见性 + 每工作区默认（一次批量读取；旧装配返回空 map ⇒ 旧语义）。
    // v21.2：带 sessionId 的 live 会话用**冻结快照**展示（默认 / 可见性变更只影响
    // 新会话；已存在会话的生效值保持创建时口径）；面板只读视图（无 sessionId）
    // 仍按当前配置展示。
    const unitIds = enumeration.units.map((unit) => unit.unit);
    let defaults: Map<string, CapabilityDefaults>;
    if (record !== undefined) {
      await frozenDefaultsOf(record, unitIds);
      defaults = record.defaults;
    } else {
      defaults = await capabilityDefaultsFor(cwd, unitIds);
    }
    // 旧外壳（无 agent 级 restrict）→ 开关从一开始就置灰，不等用户点了才失败。
    let lockedReason: string | undefined;
    if (record !== undefined) {
      const agentTools = record.agent?.ctx?.get?.("tools");
      if (typeof agentTools?.restrict !== "function") lockedReason = LOCKED_RESTRICT_UNAVAILABLE;
    }
    const workspaceView = cwd !== undefined || record?.cwd !== undefined;
    let hiddenCount = 0;
    const units: ToolsUnitView[] = [];
    for (const unit of enumeration.units) {
      // 插件用途描述（package.json description）：扫描未完成 / 包根读不到时缺省；
      // 不阻塞列表（Jev 侧有占位兜底）。
      const description = deps.resolver?.packageDescription?.(unit.unit);
      const briefTools = unit.tools.map((tool) => ({ ...tool }));
      // v28 起宿主 / 预设工具不再整行只读；v29.2 起**会话开关**也可用（写会话
      // 覆盖，与插件单元同一条 restrict 路径）。可见范围、每工作区默认与工作区
      // 覆盖仍由人类配置。默认无配置时仍恒启用，保持旧行为。
      const humanOnly = unit.hostInjected === true || unit.agentScoped === true;
      const key = unitKeyOf(unit.unit);
      // 宿主 / 预设单元与插件单元共用会话覆盖（v29.2 起会话开关也可写）；
      // 读端口径与运行层 `effectiveEnabledFor` 一致。
      const explicit = toggles?.has(key) === true;
      const capability = defaults.get(unit.unit);
      const visible = capability?.visible ?? true;
      if (workspaceView && !visible) {
        hiddenCount += 1;
        continue; // 工作区视图不展示不可见单元
      }
      // 两层语义：`defaultEnabled` = 当前视图口径的默认（工作区 = 每工作区默认 +
      // 项目覆盖；全局视图 = 兜底全局默认）；`enabled` = 本会话生效
      // （会话覆盖 ?? 默认）。`enabledInSession` 是恒等 legacy 别名。宿主 / 预设
      // 单元没有全局默认开关，缺省基线恒为开（旧行为）；v28 起可见性 / 工作区
      // 默认显式关闭时，host 单元进 restrict、preset 单元进执行层 guard。
      const baseline = humanOnly ? true : !globalDisabled.has(unit.unit);
      const effectiveDefault =
        capability !== undefined ? capability.effectiveDefaultEnabled : baseline;
      const defaultEnabled = workspaceView
        ? (capability?.workspaceDefaultEnabled ?? baseline)
        : (capability?.globalDefaultEnabled ?? baseline);
      const enabled = explicit ? toggles?.get(key) === true : effectiveDefault;
      const unitLockedReason = lockedReason;
      const restriction = record?.restrictions.find((entry) => entry.unit === unit.unit);
      units.push({
        unit: unit.unit,
        name: unit.name,
        kind: unit.kind,
        ...(unit.hostInjected ? { hostInjected: true } : {}),
        ...(unit.agentScoped === true ? { agentScoped: true } : {}),
        ...(unit.agentToolCount !== undefined && unit.agentToolCount > 0
          ? { agentToolCount: unit.agentToolCount }
          : {}),
        ...(description !== undefined && description.trim().length > 0 ? { description: description.trim() } : {}),
        tools: briefTools,
        toolCount: unit.tools.length,
        attribution: { ...unit.attribution },
        defaultEnabled,
        enabled,
        enabledInSession: enabled,
        explicit,
        ...(capability !== undefined
          ? {
              visibilityMode: capability.visibilityMode,
              visibleWorkspaceCount: capability.visibleWorkspaceCount,
              ...(!workspaceView && capability.visibilityMode === "none" ? { disabledByVisibility: true } : {}),
              globalDefaultEnabled: capability.globalDefaultEnabled,
              workspaceDefaultEnabled: capability.workspaceDefaultEnabled,
              ...(capability.projectOverride !== undefined ? { projectOverride: capability.projectOverride } : {}),
              ...(workspaceView ? { visibleInWorkspace: capability.visible } : {}),
            }
          : {}),
        ...(unitLockedReason !== undefined ? { lockedReason: unitLockedReason } : {}),
        ...(restriction !== undefined
          ? { restriction: { state: restriction.state, ...(restriction.error !== undefined ? { error: restriction.error } : {}) } }
          : {}),
      });
    }
    return {
      units,
      totalGlobalTools: enumeration.totalGlobalTools,
      excludedBuiltinCount: enumeration.excludedBuiltinCount,
      errors: [...enumeration.errors],
      ...(sessionId !== undefined ? { sessionId } : {}),
      ...(cwd !== undefined ? { cwd } : {}),
      hiddenCount,
      ...(deps.resolver !== undefined ? { attributionSettling: deps.resolver.settling() } : {}),
    };
  }

  /**
   * `tools.inspect` 主体：懒加载单个单元的工具 schema。
   *
   * 设计约束：
   *   - **复用 `tools.list` 同一次枚举逻辑**（同一份归属/边界判定，不另起扫描，
   *     避免两套口径漂移）；完整 description 与原始 `parameters` 在同一次
   *     `schemas()` 扫描里顺带收集，不常驻内存；
   *   - `unit` 兼容裸 unit（= `tools.list` 的 `units[].unit`）与 `plugin:<unit>`
   *     持久化键两种写法，归一后匹配；
   *   - 成功 value = `{ unit, tools }`（**无 `ok` 字段**）；业务失败 =
   *     `{ok:false, errors}`：unit 未知 / tools 服务缺失 / schemas 抛错；
   *   - `sessionId` 目前仅做入参兼容、不参与枚举（inspect 是全局注册表视图，
   *     保留给将来「按会话可见性裁剪」）。
   */
  async function inspect(input: unknown): Promise<ToolsInspectResult> {
    if (disposed) return { ok: false, errors: ["tools manager disposed"] };
    const payload =
      input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    const rawUnit = typeof payload.unit === "string" ? payload.unit.trim() : "";
    if (rawUnit.length === 0) return { ok: false, errors: ["unit is required"] };
    // 兼容两种写法：`plugin:<unit>`（持久化键，任务书示例）与裸 unit（list 返回形）。
    const unit = unitOfKey(rawUnit) ?? rawUnit;
    const enumeration = enumerate();
    if (enumeration.errors.length > 0) return { ok: false, errors: [...enumeration.errors] };
    const found = enumeration.units.find((entry) => entry.unit === unit);
    if (found === undefined) return { ok: false, errors: [`unknown tools unit: ${rawUnit}`] };
    const tools: ToolsInspectedTool[] = found.details.map((tool) => ({ ...tool }));
    // 软保护：详情页要**完整** schema（用户明确要求可看原始 JSON），因此只告警、
    // 绝不裁剪字段；阈值仅用于排查"详情页很慢"。
    try {
      const bytes = Buffer.byteLength(JSON.stringify({ unit: found.unit, tools }), "utf8");
      if (bytes > TOOL_INSPECT_WARN_BYTES) {
        logger?.warn?.(
          `capability-panel: tools.inspect 输出较大（unit ${found.unit}，${bytes} bytes > ${TOOL_INSPECT_WARN_BYTES}）；按完整 schema 返回，未裁剪`,
        );
      }
    } catch {
      /* 序列化失败（异常 schema，如循环引用）：不影响返回 */
    }
    return { unit: found.unit, tools };
  }

  /** `tools.setSessionEnabled` 主体（batch-first；只信 unit id，工具名宿主重算）。 */
  async function setSessionEnabled(input: unknown): Promise<ToolsSetSessionResult> {
    if (disposed) return { ok: false, errors: ["tools manager disposed"] };
    const payload =
      input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    const sessionId = typeof payload.sessionId === "string" ? payload.sessionId.trim() : "";
    if (sessionId.length === 0) return { ok: false, errors: ["sessionId is required"] };
    if (!Array.isArray(payload.units)) return { ok: false, errors: ["units must be an array"] };
    const enabled = payload.enabled;
    if (enabled !== undefined && typeof enabled !== "boolean") {
      return { ok: false, errors: ["enabled must be boolean or undefined"] };
    }
    const record = findRecord(sessionId);
    await hydrateGlobal();
    await hydrateToggles(sessionId, metaOf(record));
    const enumeration = enumerate();
    const known = new Map(enumeration.units.map((unit) => [unit.unit, unit]));
    // v29.2：宿主 / 预设单元的**会话开关**也开放（写会话覆盖，与插件单元同一条
    // restrict 路径）；它们只是没有全局默认，`lockedReason` 只表示外壳缺少
    // `tools.restrict`。全局默认写入仍由 setGlobalEnabled 拒绝。
    const requestedAll = [
      ...new Set(
        payload.units.filter((unit): unit is string => typeof unit === "string" && unit.length > 0 && known.has(unit)),
      ),
    ];
    const requestedUnits = requestedAll;
    // v21.2：live 会话用冻结快照判定可见性（创建后的全局可见性变更不影响本会话，
    // 会话级开关仍可正常写）；冷会话按当前配置。
    let defaults: Map<string, CapabilityDefaults>;
    if (record !== undefined) {
      await frozenDefaultsOf(record, requestedUnits);
      defaults = record.defaults;
    } else {
      defaults = await capabilityDefaultsFor(undefined, requestedUnits);
    }
    const visibleUnits = new Set(requestedUnits.filter((unit) => defaults.get(unit)?.visible !== false));
    if (requestedUnits.length > 0 && visibleUnits.size === 0) {
      return { ok: false, errors: [INVISIBLE_CAPABILITY_ERROR] };
    }
    let toggles = sessionToggles.get(sessionId);
    if (toggles === undefined) {
      toggles = new Map<string, boolean>();
      sessionToggles.set(sessionId, toggles);
    }
    let applied = 0;
    /** 本批落盘条目（`undefined` = 清除该键）；一次 `setToggles` 落盘。 */
    const writes: Record<string, boolean | undefined> = {};
    const seen = new Set<string>();
    for (const rawUnit of payload.units) {
      if (typeof rawUnit !== "string" || rawUnit.length === 0) continue;
      if (seen.has(rawUnit)) continue;
      seen.add(rawUnit);
      // 只接受当前枚举出的单元 id：客户端注入的任意名字一律忽略（不改 deny）。
      if (!known.has(rawUnit)) continue;
      // v21：不可见单元不写（混合请求跳过；composer 不会渲染它们）。
      if (!visibleUnits.has(rawUnit)) continue;
      const key = unitKeyOf(rawUnit);
      const has = toggles.has(key);
      // 当前生效值（无覆盖时跟随可见性/每工作区默认，旧装配回退全局兜底）。
      const capability = defaults.get(rawUnit);
      const current = has
        ? toggles.get(key) === true
        : capability !== undefined
          ? capability.effectiveDefaultEnabled
          : !globalDisabled.has(rawUnit);
      if (enabled === undefined) {
        if (!has) continue; // 本来就是默认，无需清除
        toggles.delete(key);
        writes[key] = undefined;
        applied += 1;
        continue;
      }
      if (current === enabled) continue; // 已是目标态：幂等短路（applied 不计）
      toggles.set(key, enabled);
      writes[key] = enabled;
      applied += 1;
    }
    if (Object.keys(writes).length > 0 && deps.state !== undefined) {
      // 落盘失败只 warn（本次运行内仍生效），不向 RPC 抛。
      await deps.state.setToggles(sessionId, "tools", writes, record !== undefined ? metaOf(record) : {});
    }
    if (record !== undefined) await scheduleRefresh(record);
    return { ok: true, applied };
  }

  /**
   * `tools.setGlobalEnabled` 主体：设置**全局默认**（能力面板开关）。
   *
   * - 写 `tools-global.json`（`{version:1, disabled:string[]}`）：`enabled=false`
   *   加入 disabled、`true` 移出；幂等（无变化 `applied:0` 且不写盘）；
   * - 只接受当前枚举出的单元 id（客户端无法注入任意名字），兼容裸 unit 与
   *   `plugin:<unit>` 两种写法；
   * - **只写配置**（v21.2）：写成功后只刷新本管理器的内存镜像（供列表投影与
   *   **新建会话**初始化使用），**不再扇出到 live agent**——默认变更只影响新会话，
   *   已存在 session 的 restrict 不受影响；会话级开关仍走 {@link setSessionEnabled}
   *   即时生效。
   */
  async function setGlobalEnabled(input: unknown): Promise<ToolsSetGlobalResult> {
    if (disposed) return { ok: false, errors: ["tools manager disposed"] };
    const payload =
      input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    if (!Array.isArray(payload.units)) return { ok: false, errors: ["units must be an array"] };
    if (typeof payload.enabled !== "boolean") return { ok: false, errors: ["enabled must be a boolean"] };
    const store = deps.global;
    if (store === undefined && deps.writeGlobalDefaults === undefined) {
      return { ok: false, errors: ["tools global store unavailable"] };
    }
    await hydrateGlobal();
    const enumeration = enumerate();
    if (enumeration.errors.length > 0) return { ok: false, errors: [...enumeration.errors] };
    const known = new Set(enumeration.units.map((unit) => unit.unit));
    const lockedReasons = new Map<string, string>();
    for (const unit of enumeration.units) {
      // Agent 预设注入更具体：宿主工具也可能挂在预设里，优先解释「随预设固定」。
      if (unit.agentScoped === true) lockedReasons.set(unit.unit, AGENT_SCOPED_TOOL_REASON);
      else if (unit.hostInjected) lockedReasons.set(unit.unit, HOST_INJECTED_TOOL_REASON);
    }
    const requested: string[] = [];
    const seen = new Set<string>();
    let hostRequested = false;
    let lockedRequested: string | undefined;
    for (const raw of payload.units) {
      if (typeof raw !== "string") continue;
      const unit = unitOfKey(raw) ?? raw.trim();
      if (unit.length === 0 || seen.has(unit) || !known.has(unit)) continue;
      seen.add(unit);
      if (lockedReasons.has(unit)) {
        hostRequested = true;
        lockedRequested ??= lockedReasons.get(unit);
        continue;
      }
      requested.push(unit);
    }
    if (requested.length === 0) {
      return hostRequested ? { ok: false, errors: [lockedRequested ?? HOST_INJECTED_TOOL_REASON] } : { ok: true, applied: 0 };
    }
    // v21：全局兜底写入 `capability-global-overrides.json` 的 `tools`（旧
    // tools-global.json 只读兼容）；旧装配回退旧 store。
    const result =
      deps.writeGlobalDefaults !== undefined
        ? await deps.writeGlobalDefaults(requested, payload.enabled)
        : await (store as ToolsGlobalStore).setEnabled(requested, payload.enabled);
    // 无论写盘成败都刷新内存镜像：store 在内存里已生效（本次运行内保持一致）。
    // v21.2：**不扇出到 live agent**——默认变更只影响新建会话（agent/created 时
    // 由 frozenDefaultsOf 取当时的配置），已存在的 session 保持创建时的快照。
    await refreshGlobal();
    return result.ok ? { ok: true, applied: result.applied } : result;
  }

  /**
   * v21.2：可见性 / 每工作区默认写入后的**内存镜像刷新**（不传播到 live 会话）。
   *
   * 只重读全局兜底（旧 ∪ 新名单），供列表投影与**新建会话**的初始化使用；
   * 按用户要求，默认 / 可见性变更**只影响新会话**，这里**不再**扇出到 live
   * agent 重算 restrict（已存在 session 保持自己的冻结快照；会话级开关另行即时
   * 生效）。组合根当前不再调用本方法，保留为显式/诊断入口。
   */
  async function refreshFromVisibility(): Promise<void> {
    if (disposed) return;
    globalHydrated = false;
    try {
      await hydrateGlobal();
    } catch (error) {
      logger?.warn?.(`capability-panel: 刷新 Tools 默认失败，按全部启用继续：${errMessage(error)}`);
    }
  }

  /**
   * 手动重试入口（面板 `pending` / `failed` 状态）。
   *
   * 先走一次常规重算（枚举 + 配置投影），再做 pre-step 同款复核（真实工具表
   * 差集）。两步都幂等：工具表稳定时只会产生一次只读扫描，不重复提交 restrict。
   */
  async function retry(input: unknown): Promise<{ ok: boolean; applied?: number; errors?: string[] }> {
    if (disposed) return { ok: false, errors: ["tools manager disposed"] };
    const payload =
      input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    const sessionId = typeof payload.sessionId === "string" ? payload.sessionId.trim() : "";
    if (sessionId.length === 0) return { ok: false, errors: ["sessionId is required"] };
    const record = findRecord(sessionId);
    if (record === undefined) return { ok: false, errors: ["session is not live（没有可复核的 agent）"] };
    await hydrateGlobal();
    await hydrateToggles(sessionId, metaOf(record));
    await scheduleRefresh(record);
    await verifyRecord(record, record.agent);
    return { ok: true, applied: record.appliedDeny.length };
  }

  /** 本会话的显式开关快照（诊断；键带 `plugin:` 前缀）。 */
  function sessionToggleState(sessionId?: string): Record<string, boolean> {
    if (sessionId === undefined) return {};
    return Object.fromEntries(sessionToggles.get(sessionId) ?? []);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const off of listeners) {
      try {
        off();
      } catch {
        /* 监听移除失败不阻断卸载 */
      }
    }
    listeners.length = 0;
    // best-effort 解除已应用的 restrict：agent 可能仍存活，插件卸载 / 热重载不会
    // 自动回收 agent 作用域上的 restrict（否则会留下「插件已卸载、工具仍被隐藏」）。
    for (const record of sessions.values()) {
      releaseRestrictions(record);
    }
    sessions.clear();
    sessionToggles.clear();
    hydratedSessions.clear();
  }

  return {
    list,
    inspect,
    setSessionEnabled,
    setGlobalEnabled,
    retry,
    sessionToggleState,
    refreshFromVisibility,
    dispose,
  };
}

export type { ToolsRestrictionState };
