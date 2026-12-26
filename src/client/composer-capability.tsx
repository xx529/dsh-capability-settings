/**
 * 会话「本会话能力」配置区（首屏入口 + 配置弹窗 + 会话内整页）。
 *
 * 两个入口（在 src/client.ts 注册）：
 *   - 首屏（hero）：`conversation.hero.options` 首屏行（workspace chip /「标准模式」那一行）
 *     右端的行内控件组（书 / MCP 官方标 / 扳手 + ✦ + 滑杆），点击打开居中弹窗
 *     （55% 遮罩 + 10px 背景模糊）；✦ 仍触发能力决策，结果面板 fixed 落在输入卡下方。
 *     与邻居控件同款：12px、无外底、hover 才出浅底。active 相位整行消失、入口卸载。
 *   - 会话中（conversation.view，顶部 Tab「能力」）：整页管理本会话能力；
 *     进入该 Tab 时会临时隐藏输入框（不需要对话输入），切回其它 Tab 恢复。
 *
 * 语义：所有开关只写入**当前会话**（内存态、不落盘），不改项目默认。
 *   - Skills：关闭 = 宿主 agent 作用域注册同名 runtime shadow（只可关闭/恢复，
 *     不能强制开启文件级禁用项）；
 *   - MCP：复用既有会话开关（项目条目挂载/卸载，global/外部实例 restrict）。
 *
 * 组件完全自绘：样式在 styles.ts 的 `skp-dock-*` 类（只用宿主 `--dsw-*` token，
 * 因为 composer 子树拿不到 `.skp-panel` 的 `--skp-*`）。
 *
 * @module dsh-capability-settings/client/composer-capability
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CapabilityPanelApi,
  ClientMcpRuntimeServer,
  ClientMcpServer,
  ClientPromptFile,
  ClientSkillSummary,
  ClientToolsUnit,
  DeriveGetResult,
  DerivedInfo,
  DeriveMode,
  JevApplyPlanItem,
  JevApplyResult,
  JevApplySuccess,
  JevConfigView,
  JevErrorCode,
  JevPendingOutcome,
  JevRankItem,
  OpResult,
  SessionBulkAction,
  SessionBulkDomain,
  SessionBulkFailure,
  SessionBulkTargets,
} from "./api.js";
import { useWorkspaceLabel } from "./composer-common.js";
import { JEV_CONFIG_CHANGED_EVENT } from "./jev-panel.js";
import { aggregateMounts, MOUNT_LABEL, type MountInfo } from "./mcp-common.js";
import { PromptTab, usePromptTabData } from "./prompt-tab.js";
import { HOST_INJECTED_LABEL } from "../shared/host-injected.js";

// ---------------------------------------------------------------------------
// 图标（内联 SVG，颜色走 currentColor）
// ---------------------------------------------------------------------------

function SparkleIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 2l1.5 3.8L13.5 7l-4 1.2L8 12 6.5 8.2 2.5 7l4-1.2L8 2z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

function ChevronIcon({ up = false, size = 12 }: { up?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d={up ? "m5 10 3-3 3 3" : "m5 6 3 3 3-3"} stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// 首屏入口的三域图标（图标套系 E，见 docs/figma/preview/v17-01..04）
//
//   - Skills = Lucide `book-open`；MCP = Simple Icons 的 MCP 官方标（填充）；
//     Tools = Lucide `wrench`。全部内联 path，不新增依赖。
//   - 24 viewBox、12px 渲染；线性图标 stroke 2.2（渲染约 1.1px），与首屏行
//     邻居（workspace chip /「标准模式」）的线性图标同档。
//   - 许可：Lucide ISC、Simple Icons CC0。
// ---------------------------------------------------------------------------

/** Skills：Lucide book-open。 */
function EntrySkillIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** MCP：Simple Icons 的 MCP 官方标（原图满 24 网格，视口内缩 2 对齐其它两枚的视觉体量）。 */
function EntryMcpIcon() {
  return (
    <svg width="12" height="12" viewBox="-2 -2 28 28" fill="currentColor" aria-hidden="true">
      <path d="M13.85 0a4.16 4.16 0 0 0-2.95 1.217L1.456 10.66a.835.835 0 0 0 0 1.18.835.835 0 0 0 1.18 0l9.442-9.442a2.49 2.49 0 0 1 3.541 0 2.49 2.49 0 0 1 0 3.541L8.59 12.97l-.1.1a.835.835 0 0 0 0 1.18.835.835 0 0 0 1.18 0l.1-.098 7.03-7.034a2.49 2.49 0 0 1 3.542 0l.049.05a2.49 2.49 0 0 1 0 3.54l-8.54 8.54a1.96 1.96 0 0 0 0 2.755l1.753 1.753a.835.835 0 0 0 1.18 0 .835.835 0 0 0 0-1.18l-1.753-1.753a.266.266 0 0 1 0-.394l8.54-8.54a4.185 4.185 0 0 0 0-5.9l-.05-.05a4.16 4.16 0 0 0-2.95-1.218c-.2 0-.401.02-.6.048a4.17 4.17 0 0 0-1.17-3.552A4.16 4.16 0 0 0 13.85 0m0 3.333a.84.84 0 0 0-.59.245L6.275 10.56a4.186 4.186 0 0 0 0 5.902 4.186 4.186 0 0 0 5.902 0L19.16 9.48a.835.835 0 0 0 0-1.18.835.835 0 0 0-1.18 0l-6.985 6.984a2.49 2.49 0 0 1-3.54 0 2.49 2.49 0 0 1 0-3.54l6.983-6.985a.835.835 0 0 0 0-1.18.84.84 0 0 0-.59-.245" />
    </svg>
  );
}

/** Tools：Lucide wrench。 */
function EntryToolIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 入口右侧「配置」：滑杆图标。 */
function SlidersIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M1 2.6h10M1 6h10M1 9.4h10" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="3.6" cy="2.6" r="1.5" fill="var(--dsw-alias-bg-layer-1,#fff)" stroke="currentColor" strokeWidth="1.1" />
      <circle cx="8.2" cy="6" r="1.5" fill="var(--dsw-alias-bg-layer-1,#fff)" stroke="currentColor" strokeWidth="1.1" />
      <circle cx="5.4" cy="9.4" r="1.5" fill="var(--dsw-alias-bg-layer-1,#fff)" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  );
}

/** 能力决策（填充四角星）。 */
function DecisionStarIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8Z" fill="currentColor" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// 数据快照
// ---------------------------------------------------------------------------

export interface CapabilitySnapshot {
  skills: ClientSkillSummary[];
  servers: ClientMcpServer[];
  externals: ClientMcpRuntimeServer[];
  /** Tools 域（v13）：插件级开关单元；tools 服务不可用时降级为空数组。 */
  tools: ClientToolsUnit[];
  /** true = 宿主仍在解析插件归属（task-32 additive）：首屏显示轻量「来源解析中…」，不阻塞开关。 */
  attributionSettling: boolean;
  mounts: Record<string, MountInfo>;
  settling: boolean;
  /**
   * v21：因「能力可见性（按工作区）」被隐藏的条目数（sanitize 后仅统计本工作区）。
   * 弹窗提示「能力可见性由全局控制 · 不可见 N 项已隐藏」用。
   */
  hiddenCounts: { skills: number; mcp: number; tools: number };
}

/** 卡片底部的来源标签配色（项目蓝 / 全局绿 / 内置琥珀 / 插件紫 / 预设灰 / 外部橙 / 未识别琥珀）。 */
type TagTone = "project" | "global" | "bundled" | "plugin" | "preset" | "external" | "unattributed" | "host";

export interface SkillRow {
  id: string;
  kind: "skill";
  name: string;
  description: string;
  tag: string;
  /** 来源标签配色（与 tag 文案配对）。 */
  tone: TagTone;
  /** 注入行的注入方 / 渠道名（如 `dsh-to-figma` / `cordis`）；磁盘行缺省。 */
  channel?: string;
  /** true = 宿主 registry 注入行（来源标签 + 渠道小标签，内容只读但可在会话启停）。 */
  injected?: boolean;
  /** true = 宿主注入（`@deepseek-ai/*` / 宿主预设 / 随包）：仍在会话里按单元开关（v29.2）。 */
  hostInjected?: boolean;
  /** 不可禁用的可读原因（v1.22.2：同层 runtime 冲突时给出；作为卡片 title）。 */
  blockedReason?: string;
  enabled: boolean;
  disabled: boolean;
  meta?: string;
}

export interface McpRow {
  id: string;
  kind: "mcp";
  name: string;
  tag: string;
  tone: TagTone;
  meta: string;
  enabled: boolean;
  disabled: boolean;
  dot: string;
  /** 写会话开关时的 target（项目条目 = key；global/外部 = serverName）。 */
  target: string;
  writeKind: "project" | "server";
  /** restrict 无法生效的外部实例（按会话注入）。 */
  locked: boolean;
  /** true = 宿主注入实例：只读展示，不可在会话开关。 */
  hostInjected?: boolean;
  /** 插件展示名（v13 R4：第二枚标签；缺省 = 无插件来源）。 */
  channel?: string;
  /** true = 命名空间合成行（详情/卡片可加「合成」说明）。 */
  synthesized?: boolean;
}

/**
 * Tools 域的一行（v13 R3）：一个插件 = 一个开关单元，无单工具开关。
 *
 * `unit` 是宿主给的开关单元 id（写 `tools.setSessionEnabled` 用），
 * `toolCount` 只用于描述与详情，**Tab 分母是插件数**。
 */
export interface ToolRow {
  id: string;
  kind: "tool";
  name: string;
  tag: string;
  tone: TagTone;
  /** 卡片描述（如 `13 个工具 · 插件注入`）。 */
  description: string;
  /** 行内工具数标签（如 `13 个工具`）。 */
  meta: string;
  enabled: boolean;
  disabled: boolean;
  /** 开关单元 id（`__unattributed__` = 来源未识别）。 */
  unit: string;
  /**
   * true = 本会话存在**显式覆盖**（`tools.list` additive 字段 `explicit`；
   * 旧宿主缺省按 false）。卡片据此显示 `本会话覆盖` 小标签。
   */
  explicit: boolean;
  /** 全局默认（覆盖标签的 title 用：`全局默认开启/关闭；本会话单独设置`）。 */
  defaultEnabled: boolean;
  /** 不可开关原因（正常缺省；v29.2 起只剩外壳不支持 restrict）。 */
  lockedReason?: string;
  /** true = 宿主注入单元：来源标签用；v29.2 起同样可按会话开关。 */
  hostInjected?: boolean;
  /**
   * 本会话 restrict 的生效状态（`tools.list` 的 additive 字段）。
   *
   * `pending` = 配置要求关闭但工具尚未注册（等注册后自动重试）；`failed` =
   * 提交后被宿主拒绝 / 工具注册在本会话作用域（restrict 管不到）。卡片据此
   * 显示「待生效 / 未生效」并可点击重试。
   */
  restriction?: { state: "applied" | "pending" | "skipped" | "failed"; error?: string };
}

export type Row = SkillRow | McpRow | ToolRow;

// ---------------------------------------------------------------------------
// 来源分组（v30）：筛选标签的取值；卡片自己的来源标签更细（内置/预设/未识别），
// 这里把它们收敛成用户可多选的几组：
//   - 宿主 = hostInjected / bundled / preset（宿主注入、随包内置、Agent 预设）
//   - 外部 = external / unattributed（外部注入、来源未识别）
// ---------------------------------------------------------------------------

/** 来源筛选分组。 */
export type SourceGroup = "global" | "project" | "host" | "plugin" | "external";

/** 固定展示顺序（与卡片列表的分组顺序一致）。 */
export const SOURCE_GROUP_ORDER: SourceGroup[] = ["global", "project", "host", "plugin", "external"];

const SOURCE_GROUP_LABEL: Record<SourceGroup, string> = {
  global: "全局",
  project: "项目",
  host: "宿主",
  plugin: "插件",
  external: "外部",
};

/** Tab 内的来源分组文案：Tools 的來源未识别单列「未识别」。 */
export function sourceGroupLabel(tab: TabId, group: SourceGroup): string {
  return tab === "tools" && group === "external" ? "未识别" : SOURCE_GROUP_LABEL[group];
}

/** 行来源 → 筛选分组。 */
export function sourceGroupOf(row: Row): SourceGroup {
  switch (row.tone) {
    case "project":
      return "project";
    case "global":
      return "global";
    case "plugin":
      return "plugin";
    case "external":
    case "unattributed":
      return "external";
    default:
      // host / bundled / preset
      return "host";
  }
}

/** Prompt 文件来源 → 筛选分组。 */
export function promptSourceGroup(file: ClientPromptFile): "global" | "project" {
  return file.scope === "project" ? "project" : "global";
}

/** Prompt 文件是否可在首屏开关（与 PromptTab 的 toggleable 同口径）。 */
export function promptFileToggleable(file: ClientPromptFile): boolean {
  return file.state !== "duplicate" && file.state !== "invisible" && file.state !== "too-large" && file.state !== "unreadable";
}

const EMPTY_SNAPSHOT: CapabilitySnapshot = {
  skills: [],
  servers: [],
  externals: [],
  tools: [],
  attributionSettling: false,
  mounts: {},
  settling: false,
  hiddenCounts: { skills: 0, mcp: 0, tools: 0 },
};

/** 项目来源判定（与 shared/skill-sources 的语义一致，客户端侧保持轻量）。 */
function sourceIsProject(source: string): boolean {
  return source.startsWith("project-");
}

/**
 * 技能卡片的来源标签：
 *   - 注入行按 `origin` 显示 内置 / 插件 / 预设（配色见 tone），渠道名单独成小标签；
 *   - 磁盘行仍是 项目 / 全局（只读兼容根加「只读」后缀）。
 */
function skillTag(skill: ClientSkillSummary): string {
  if (skill.hostInjected === true) return HOST_INJECTED_LABEL;
  if (skill.injected === true) {
    return skill.origin === "bundled" ? "内置" : skill.origin === "preset" ? "预设" : "插件";
  }
  return sourceIsProject(skill.source) ? "项目" : skill.readOnly ? "全局 · 只读" : "全局";
}

/** 技能卡片来源标签的配色。 */
function skillTone(skill: ClientSkillSummary): TagTone {
  if (skill.hostInjected === true) return "host";
  if (skill.injected === true) {
    return skill.origin === "bundled" ? "bundled" : skill.origin === "preset" ? "preset" : "plugin";
  }
  return sourceIsProject(skill.source) ? "project" : "global";
}

function skillEnabled(skill: ClientSkillSummary): boolean {
  // 注入行：会话视图的 enabledInSession 已含项目默认；缺失时按项目默认回落。
  if (skill.injected === true && typeof skill.enabledInSession !== "boolean") return skill.disabledInProject !== true;
  return skill.enabledInSession !== false;
}

function defaultMcpEnabled(server: ClientMcpServer): boolean {
  return server.enabled && server.disabledInProject !== true;
}

function mcpEnabled(server: ClientMcpServer): boolean {
  return server.enabledInSession ?? defaultMcpEnabled(server);
}

function externalEnabled(server: ClientMcpRuntimeServer): boolean {
  const fallback = server.restrictable ? server.disabledInProject !== true : true;
  return server.enabledInSession ?? fallback;
}

// ---------------------------------------------------------------------------
// 数据拉取
// ---------------------------------------------------------------------------

async function fetchSnapshot(api: CapabilityPanelApi, workspace: string): Promise<CapabilitySnapshot> {
  // sessionList 需要每会话 api；外壳没把 sessionId 传进来时（例如 conversation.view
  // 的 DOM 兜底也失败）退化为只读的全量列表，开关在 UI 上置灰而不是整块报错。
  // v21：优先 sessionListView 拿 hiddenCount（工作区可见性过滤掉的技能数）。
  const skillsPromise = (async (): Promise<{ rows: ClientSkillSummary[]; hidden: number }> => {
    try {
      if (api.skills.sessionListView !== undefined) {
        const view = await api.skills.sessionListView();
        return { rows: view.skills, hidden: view.hiddenCount ?? 0 };
      }
      return { rows: await api.skills.sessionList(), hidden: 0 };
    } catch {
      const rows = await api.skills.list();
      return { rows: rows.map((row) => ({ ...row, enabledInSession: true, canToggleInSession: false })), hidden: 0 };
    }
  })();
  const [skillsView, mcp, statuses, runtime, toolsView] = await Promise.all([
    skillsPromise,
    api.mcp.list(),
    api.mcp.status().catch(() => []),
    api.mcp.runtime({ cwd: workspace }).catch(() => ({ servers: [] as ClientMcpRuntimeServer[], hiddenCount: 0 })),
    // v13 Tools 域：宿主/tools 服务缺失时降级为空数组（不阻断另两域，UI 出空态）。
    api.tools.list().catch(() => ({
      units: [] as ClientToolsUnit[],
      totalGlobalTools: 0,
      excludedBuiltinCount: 0,
      errors: [],
      attributionSettling: false,
      hiddenCount: 0,
    })),
  ]);
  // 防御：旧宿主可能把不可见行也返回；显式 `visibleInWorkspace === false` 的整行剔除。
  const visibleOnly = <T extends { visibleInWorkspace?: boolean }>(row: T): boolean =>
    row.visibleInWorkspace !== false;
  return {
    skills: skillsView.rows.filter((skill) => skill.shadowStub !== true).filter(visibleOnly),
    servers: mcp.servers.filter(visibleOnly),
    externals: runtime.servers.filter(visibleOnly),
    tools: toolsView.units.filter(visibleOnly),
    attributionSettling: toolsView.attributionSettling === true,
    mounts: aggregateMounts(statuses),
    settling: statuses.some((status) => status.settling === true),
    hiddenCounts: {
      skills: skillsView.hidden,
      mcp: (mcp.hiddenCount ?? 0) + (runtime.hiddenCount ?? 0),
      tools: toolsView.hiddenCount ?? 0,
    },
  };
}

// ---------------------------------------------------------------------------
// 派生继承（spawn-time snapshot）
// ---------------------------------------------------------------------------

/** 派生模式变更事件：首屏与能力页是两个独立挂载点，需要互相同步。 */
const DERIVE_CHANGED_EVENT = "skp-derive-changed";

const DERIVE_LABEL: Record<DeriveMode, string> = {
  session: "派生继承会话",
  workspace: "派生继承工作区",
  dynamic: "动态选择",
};

const DERIVE_DESC: Record<DeriveMode, string> = {
  session: "派生 agent 继承当前会话的能力（默认）",
  workspace: "派生 agent 使用工作区默认能力",
  dynamic: "按子 agent 首条任务自动选择；未命中回退继承父 agent",
};

/** 动态选择 fallback 原因 → 中文文案（派生页 banner 用）。 */
function dynamicReasonText(reason: string | undefined): string {
  switch (reason) {
    case "empty":
      return "没有能力达到阈值";
    case "no-config":
    case "no-key":
      return "Jev 未配置";
    case "timeout":
      return "打分超时";
    case "missing":
      return "未捕获到首条任务";
    case "unavailable":
      return "工作区能力不可用";
    default:
      return "打分失败";
  }
}

/** 派生会话页 banner 的标题 / 副文案 / chip。 */
function derivedBanner(info: DerivedInfo): { title: string; desc: string; chip?: string; warn?: boolean } {
  const dynamic = info.dynamic;
  if (info.mode === "dynamic") {
    if (dynamic === undefined || dynamic.status === "ok") {
      const selected = dynamic?.selected;
      const threshold = dynamic?.threshold;
      return {
        title:
          selected !== undefined
            ? `动态选择：按首条任务从工作区默认能力中选出 ${selected} 项`
            : "动态选择",
        desc:
          threshold !== undefined
            ? `阈值 ${threshold.toFixed(2)} · 创建时快照 · 本页修改只影响本会话，不影响主对话`
            : "创建时快照 · 本页修改只影响本会话，不影响主对话",
        chip: "动态",
      };
    }
    return {
      title: "动态选择未命中，已回退继承父 agent",
      desc: `${dynamicReasonText(dynamic.reason)} · 阈值 ${dynamic.threshold.toFixed(2)} · 回退快照 · 本页修改只影响本会话`,
      chip: "已回退",
      warn: true,
    };
  }
  return {
    title: DERIVE_LABEL[info.mode],
    desc: "创建时快照 · 本页修改只影响本会话，不影响主对话",
  };
}

/** 派生会话页 rail / 首屏静态标签（无下拉）。 */
function derivedStaticLabel(info: DerivedInfo): string {
  if (info.mode === "dynamic" && info.dynamic?.status === "fallback") return "动态选择 · 回退";
  if (info.mode === "dynamic") return "动态选择 · 创建时快照";
  return `${DERIVE_LABEL[info.mode]} · 创建时快照`;
}

/** 只用于首屏 hero 的短标签。 */
function derivedShortLabel(info: DerivedInfo): string {
  if (info.mode === "dynamic" && info.dynamic?.status === "fallback") return "动态选择 · 回退";
  return DERIVE_LABEL[info.mode];
}

/** 会话级派生模式：读取 + 写入；写入后本地回显，失败留给 UI 提示。 */
function useDeriveMode(api: CapabilityPanelApi | undefined, enabled = true) {
  const [info, setInfo] = useState<DeriveGetResult | undefined>(undefined);
  const [loading, setLoading] = useState(enabled);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [reloadToken, setReloadToken] = useState(0);
  /** 「Jev 模型」配置里的相关度阈值（动态选择菜单底部只读展示）。 */
  const [threshold, setThreshold] = useState<number | undefined>(undefined);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 阈值来源：Jev 配置页的 `decisionThreshold`；配置保存事件后刷新（与 hero 的
  // 能力决策面板同一数据源）。失败保持 undefined → 菜单显示「—」。
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const jev = api?.jev;
    if (jev === undefined || typeof jev.getConfig !== "function") return;
    let cancelled = false;
    const load = () => {
      jev
        .getConfig()
        .then((view) => {
          if (cancelled || !mountedRef.current) return;
          const value = view.decisionThreshold;
          setThreshold(typeof value === "number" && Number.isFinite(value) ? value : 0.5);
        })
        .catch(() => {
          /* 阈值展示失败不阻断派生设置 */
        });
    };
    load();
    const onChanged = () => load();
    window.addEventListener(JEV_CONFIG_CHANGED_EVENT, onChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(JEV_CONFIG_CHANGED_EVENT, onChanged);
    };
  }, [api, enabled]);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    // 旧宿主 / 测试 mock 可能没有 derive 域（或只有旧方法名）：按默认模式只读展示，
    // 不阻断能力面板。
    if (api?.derive === undefined || typeof api.derive.get !== "function") {
      setInfo({ mode: "session" });
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api.derive
      .get()
      .then((next) => {
        if (cancelled || !mountedRef.current) return;
        setInfo(next);
        setError(undefined);
      })
      .catch((err) => {
        if (cancelled || !mountedRef.current) return;
        // 读失败按默认值展示；不阻断能力面板其它功能。
        setInfo({ mode: "session" });
        setError(String(err instanceof Error ? err.message : err));
      })
      .finally(() => {
        if (!cancelled && mountedRef.current) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, enabled, reloadToken]);

  // 首屏与能力页常同时挂载：一边写入后通知另一边重读，避免触发器停留在旧值。
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const onChanged = () => setReloadToken((value) => value + 1);
    window.addEventListener(DERIVE_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(DERIVE_CHANGED_EVENT, onChanged);
  }, [enabled]);

  const setMode = useCallback(
    async (mode: DeriveMode) => {
      if (api?.derive === undefined || typeof api.derive.set !== "function") return;
      setPending(true);
      setError(undefined);
      try {
        const result = await api.derive.set(mode);
        if (!result.ok) throw new Error(result.errors.join("; "));
        setInfo((prev) => ({
          mode,
          ...(prev?.derived !== undefined ? { derived: prev.derived } : {}),
          ...(prev?.agentTeam !== undefined ? { agentTeam: prev.agentTeam } : {}),
        }));
        if (typeof window !== "undefined") window.dispatchEvent(new Event(DERIVE_CHANGED_EVENT));
      } catch (err) {
        setError(String(err instanceof Error ? err.message : err));
      } finally {
        setPending(false);
      }
    },
    [api],
  );

  return { info, loading, pending, error, setMode, threshold };
}

/**
 * 「派生继承会话 / 派生继承工作区」下拉。
 *
 * 与「标准模式」同族的文字触发器；弹出层用 fixed 定位，避免被首屏行 /
 * 面板容器裁剪。两个选项都带一句说明，选中项打勾。
 */
function DeriveModeSelect({
  value,
  loading,
  pending,
  onChange,
  variant = "hero",
  disabled = false,
  title,
  threshold,
}: {
  value: DeriveMode;
  loading?: boolean;
  pending?: boolean;
  onChange: (mode: DeriveMode) => void;
  variant?: "hero" | "rail";
  disabled?: boolean;
  title?: string;
  /** 当前「Jev 模型」配置的相关度阈值（只读展示；undefined = —）。 */
  threshold?: number;
}) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ left: number; top: number; width: number } | undefined>(undefined);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const busy = pending === true || loading === true;

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setOpen(false);
      setAnchor(undefined);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current !== null && event.target instanceof Node && !rootRef.current.contains(event.target)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const onScroll = (event: Event) => {
      // 弹出层内部滚动放行；其它容器滚动关闭。
      if (popRef.current !== null && event.target instanceof Node && popRef.current.contains(event.target)) return;
      close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  const toggle = () => {
    if (busy) return;
    if (open) {
      setOpen(false);
      setAnchor(undefined);
      return;
    }
    const rect = btnRef.current?.getBoundingClientRect();
    if (rect === undefined) return;
    const width = 300;
    const vw = typeof window === "undefined" ? 1440 : window.innerWidth;
    const vh = typeof window === "undefined" ? 900 : window.innerHeight;
    const left = Math.max(8, Math.min(rect.left, vw - 8 - width));
    const below = rect.bottom + 6;
    // 三项 + 底部阈值行（v24）；按最坏情况高估，避免向上弹出时跳动。
    const menuHeight = 232;
    const top = below + menuHeight <= vh - 8 ? below : Math.max(8, rect.top - 6 - menuHeight);
    setAnchor({ left, top, width });
    setOpen(true);
  };

  return (
    <div ref={rootRef} className={`skp-derive skp-derive-${variant}`}>
      <button
        ref={btnRef}
        type="button"
        className="skp-derive-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`派生继承方式：${DERIVE_LABEL[value]}`}
        title={title ?? "只影响之后创建的 subagent / teammate；已存在的不受影响"}
        disabled={disabled || busy}
        onClick={toggle}
      >
        <span className="skp-derive-value">{DERIVE_LABEL[value]}</span>
        <span className="skp-derive-chevron">
          <ChevronIcon />
        </span>
      </button>
      {open && anchor !== undefined && (
        <div
          ref={popRef}
          className="skp-derive-pop"
          role="listbox"
          aria-label="派生继承方式"
          style={{ left: `${anchor.left}px`, top: `${anchor.top}px`, width: `${anchor.width}px` }}
        >
          {(Object.keys(DERIVE_LABEL) as DeriveMode[]).map((mode) => {
            const active = mode === value;
            return (
              <button
                key={mode}
                type="button"
                role="option"
                aria-selected={active}
                className={`skp-derive-opt${active ? " skp-derive-opt-active" : ""}`}
                onClick={() => {
                  if (!active) onChange(mode);
                  setOpen(false);
                  setAnchor(undefined);
                }}
              >
                <span className="skp-derive-opt-main">
                  <span className="skp-derive-opt-title">{DERIVE_LABEL[mode]}</span>
                  <span className="skp-derive-opt-desc">{DERIVE_DESC[mode]}</span>
                </span>
                {active && <span className="skp-derive-check" aria-hidden="true">✓</span>}
              </button>
            );
          })}
          {/* v24：阈值只读展示（来源「Jev 模型」配置；拖动结果面板滑杆不回写）。 */}
          <span className="skp-derive-threshold" role="note">
            <span className="skp-derive-threshold-label">阈值</span>
            <span className="skp-derive-threshold-value">
              {threshold !== undefined && Number.isFinite(threshold) ? threshold.toFixed(2) : "—"}
            </span>
            <span className="skp-derive-threshold-source">取自「Jev 模型」配置</span>
          </span>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

/** 能力区数据：首次加载 + 写后刷新 + MCP settling 静默轮询收敛。 */
function useCapabilitySnapshot(api: CapabilityPanelApi, workspace: string, enabled = true) {
  const [snapshot, setSnapshot] = useState<CapabilitySnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);
  const [version, setVersion] = useState(0);
  const seqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    const seq = ++seqRef.current;
    setLoading(true);
    fetchSnapshot(api, workspace)
      .then((next) => {
        if (!mountedRef.current || seq !== seqRef.current) return;
        setSnapshot(next);
        setError(undefined);
      })
      .catch((err) => {
        if (!mountedRef.current || seq !== seqRef.current) return;
        setError(String(err instanceof Error ? err.message : err));
      })
      .finally(() => {
        if (!mountedRef.current || seq !== seqRef.current) return;
        setLoading(false);
      });
  }, [api, workspace, version, enabled]);

  // MCP 写操作后宿主 fire-and-forget 重挂：settling 为真时静默轮询收敛。
  useEffect(() => {
    if (!snapshot.settling) return;
    let cancelled = false;
    let attempts = 0;
    const timer = setInterval(() => {
      if (cancelled) return;
      attempts += 1;
      if (attempts > 20) {
        clearInterval(timer);
        return;
      }
      setVersion((value) => value + 1);
    }, 800);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [snapshot.settling]);

  const refresh = useCallback(() => setVersion((value) => value + 1), []);
  return { snapshot, loading, error, setError, refresh };
}

/** 会话相位（hero / active）：只用于 hero 固定面板的挂载判定。 */
function useConversationPhase() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<string | undefined>(undefined);
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const root = el.closest("[data-phase]");
    const read = () => setPhase(root?.getAttribute("data-phase") ?? undefined);
    read();
    if (root === null) return;
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ["data-phase"] });
    return () => observer.disconnect();
  }, []);
  return { ref, phase };
}

interface CardRect {
  left: number;
  top: number;
  width: number;
}

/** hero 固定面板：跟随输入卡的视口位置（ResizeObserver + 滚动/resize 重算）。 */
function useComposerCardRect(active: boolean, hostRef: { current: HTMLDivElement | null }) {
  const [rect, setRect] = useState<CardRect | undefined>(undefined);
  useEffect(() => {
    if (!active) return;
    const host = hostRef.current;
    const root = host?.closest("[data-phase]") as HTMLElement | null;
    if (root === null) return;
    let frame = 0;
    const read = () => {
      const card = root.querySelector("[data-composer-card]") as HTMLElement | null;
      if (card === null) return;
      const box = card.getBoundingClientRect();
      const next: CardRect = { left: box.left, top: box.bottom + 8, width: box.width };
      setRect((prev) => (prev !== undefined && prev.left === next.left && prev.top === next.top && prev.width === next.width ? prev : next));
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    };
    read();
    const observer = new ResizeObserver(schedule);
    observer.observe(root);
    const card = root.querySelector("[data-composer-card]") as HTMLElement | null;
    if (card !== null) observer.observe(card);
    window.addEventListener("resize", schedule);
    document.addEventListener("scroll", schedule, true);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      document.removeEventListener("scroll", schedule, true);
    };
  }, [active, hostRef]);
  return rect;
}

// ---------------------------------------------------------------------------
// Jev 能力决策：草稿读取 / 配置 / 自动触发调度 / 结果面板
//
// 交互与文案以 docs/ux/jev-auto-select.md v1.5 为准，调度结构与状态机见
// docs/architecture/jev-capability-decision.md §9.3–§9.6。这里的设计要点：
//   - 草稿三级降级：槽 standardProps `useInput`（订阅）→ `input.draft`（点时刻）
//     → `[data-composer-card] [data-composer-input]` DOM 兜底；三者都失败时入口
//     aria-disabled + tooltip「无法读取输入框内容」，不提供点击报错路径。
//   - 自动触发默认关闭，读取 `jev.getConfig().autoTrigger`；只影响自动路径，
//     手动入口在任何门槛下都可点（未配置时引导到「Jev 模型」Tab）。
//   - 每次评分有单调递增 runId；晚到/取消的响应一律丢弃；自动触发不 focus，
//     手动触发生效后才把焦点移到面板标题。
//   - 冷会话技能**不按 canToggleInSession 置灰**（架构 §8.6 裁决）：rank 返回
//     applicable=true，应用走宿主排队；只有宿主明确 applicable=false（硬关闭 /
//     不可 restrict / 不可切换）的行才置灰并给原因。
// ---------------------------------------------------------------------------

/** 能力面板域 Tab（`onManage` 可指定打开哪个 Tab，由 src/client.ts 接线）。 */
export type PanelDomain = "skills" | "mcp" | "jev";

/**
 * 宿主 `conversation.hero.options` 槽透传的 standardProps 子集。
 *
 * 真机契约（app.asar 只读核对）：该槽 ownerProps 为空，standardProps 含
 * `useInput: SnapshotSelectorHook<InputState>` / `inputActions` / `sessionId`
 * （与 `conversation.input.left` 同款 session 套件）；`input` 是旧槽的
 * ownerProps 形态，保留作次选。旧外壳可能都没有，因此全部可选。
 */
export interface HeroSlotProps {
  /** 订阅式草稿选择器（首选草稿来源，变化即重渲染）。 */
  useInput?: (selector: (state: any) => string) => string;
  /** 点时刻草稿（InputZone ownerProps，次选）。 */
  input?: { draft?: string };
  sessionId?: string;
}

/** 首屏入口的入参（由 `src/client.ts` 的槽注册回调装配）。 */
export interface ComposerCapabilityEntryProps {
  api: CapabilityPanelApi;
  /** 打开能力面板；传 `"jev"` 时停在「Jev 模型」Tab。 */
  onManage?: (domain?: PanelDomain) => void;
  /** 宿主槽 standardProps（`useInput` / `input`），旧外壳可能不传。 */
  slotProps?: HeroSlotProps;
}

/**
 * 结果面板阈值步长（UX §6.5）与**兜底**默认值。
 *
 * 初始阈值优先读取「Jev 模型」配置里的 `decisionThreshold`（默认 0.50）；
 * 配置未就绪 / 旧宿主缺字段时才回落到 {@link DECISION_DEFAULT_THRESHOLD}。
 */
const DECISION_DEFAULT_THRESHOLD = 0.5;
const DECISION_THRESHOLD_STEP = 0.05;

/** 阈值归一：夹到 0–1 并按步长取整、保留两位小数（配置值防御）。 */
function clampThreshold(value: number): number {
  const stepped = Math.round(value / DECISION_THRESHOLD_STEP) * DECISION_THRESHOLD_STEP;
  return Number(Math.min(1, Math.max(0, stepped)).toFixed(2));
}

/** 自动触发四个门槛（来自 getConfig().autoTrigger）。 */
interface AutoPrefs {
  enabled: boolean;
  pauseMs: number;
  minChars: number;
  minEditChars: number;
}

const DISABLED_AUTO_PREFS: AutoPrefs = { enabled: false, pauseMs: 1000, minChars: 10, minEditChars: 4 };

/** 宿主 chip / 附件占位符（与架构 §9.3 REFERENCE_PLACEHOLDER_RE 一致）。 */
const CHIP_PLACEHOLDER_RE = /[\uE100-\uE11D\uFFFC]/gu;
/** 零宽字符（从 contenteditable innerText 里剔除）。 */
const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/gu;

/** 草稿清洗：去 chip/附件占位符与零宽字符，再 `trim()`。 */
function cleanDraft(text: string): string {
  return text.replace(CHIP_PLACEHOLDER_RE, "").replace(ZERO_WIDTH_RE, "").trim();
}

/** 按 Unicode 码点计字符数（中文计 1）。 */
function draftLength(text: string): number {
  return Array.from(text).length;
}

/** 编辑量：前后缀对齐后的「删除 + 插入」码点数（架构 §9.4）。 */
function diffAmount(prev: string, next: string): number {
  const a = Array.from(prev);
  const b = Array.from(next);
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p += 1;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s += 1;
  return a.length - p - s + (b.length - p - s);
}

/** 停顿/倒计时的秒数显示（1 位小数）。 */
function formatSeconds(ms: number): string {
  return (ms / 1000).toFixed(1);
}

/** 取消（abort）不应进入错误态。 */
function isAbortError(error: unknown): boolean {
  return error instanceof DOMException ? error.name === "AbortError" : error instanceof Error && error.name === "AbortError";
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------
// Jev 配置：hero 挂载时读取；配置保存事件 / 相位回落 / 窗口 focus 时刷新
//
// 配置页（能力面板「Jev 模型」Tab）与本组件可能同时挂载：用户在配置页保存后
// 首屏 hero 不会重挂，因此必须用事件把「配置已变化」传过来（tester F3）。
// 事件由 jev-panel.tsx 派发（task-24），本组件只消费；刷新静默进行——成功前
// 保留旧配置（不闪 loading、不清空未配置引导），失败也保留旧配置，不打断输入。
// ---------------------------------------------------------------------------

/** window focus 兜底刷新的最小间隔，避免窗口反复聚焦触发密集 getConfig。 */
const JEV_CONFIG_FOCUS_REFRESH_MS = 2000;

type JevConfigState =
  | { status: "loading" }
  | { status: "ready"; view: JevConfigView }
  | { status: "error"; message: string };

function useJevConfig(api: CapabilityPanelApi) {
  const [state, setState] = useState<JevConfigState>({ status: "loading" });
  const seqRef = useRef(0);
  const mountedRef = useRef(true);
  const lastLoadAtRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /** `silent`：后台刷新——成功前保留旧配置，失败也保留（异常静默）。 */
  const refresh = useCallback(
    (options?: { silent?: boolean }) => {
      const silent = options?.silent === true;
      lastLoadAtRef.current = Date.now();
      const seq = ++seqRef.current;
      if (!silent) setState({ status: "loading" });
      api.jev
        .getConfig()
        .then((view) => {
          if (!mountedRef.current || seq !== seqRef.current) return;
          setState({ status: "ready", view });
        })
        .catch((error) => {
          if (!mountedRef.current || seq !== seqRef.current) return;
          // 静默刷新失败：保留当前已就绪/已失败状态；只有初始加载仍保持 loading 时才落错误。
          setState((prev) => (silent && prev.status !== "loading" ? prev : { status: "error", message: messageOf(error) }));
        });
    },
    [api],
  );

  const reload = useCallback(() => refresh(), [refresh]);
  const refreshSilently = useCallback(() => refresh({ silent: true }), [refresh]);

  useEffect(() => {
    reload();
  }, [reload]);

  // 配置保存事件 + 窗口 focus 兜底（focus 有最小间隔，不做轮询）。
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onConfigChanged = () => refreshSilently();
    const onFocus = () => {
      if (Date.now() - lastLoadAtRef.current < JEV_CONFIG_FOCUS_REFRESH_MS) return;
      refreshSilently();
    };
    window.addEventListener(JEV_CONFIG_CHANGED_EVENT, onConfigChanged);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener(JEV_CONFIG_CHANGED_EVENT, onConfigChanged);
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshSilently]);

  return { state, reload, refreshSilently };
}

// ---------------------------------------------------------------------------
// 草稿读取：DOM 兜底 + IME composition 状态
// ---------------------------------------------------------------------------

interface DraftReading {
  /** 清洗后的草稿；`undefined` = 读不到输入框。 */
  draft?: string;
  isComposing: boolean;
}

/**
 * DOM 兜底草稿读取（contenteditable 没有 `value`，只能读 innerText）。
 *
 * - `observeDraft=false` 时（槽 props 已给草稿）仍监听 composition，
 *   用于自动触发时的 IME 门槛；
 * - 监听整棵文档的 characterData/childList 变化并按内容去重，避免高频 setState；
 * - 元素找不到时返回 `draft: undefined`（入口据此禁用）。
 */
function useDomDraftReader(anchorRef: { current: HTMLDivElement | null }, observeDraft: boolean): DraftReading {
  const [reading, setReading] = useState<DraftReading>({ isComposing: false });

  useEffect(() => {
    if (typeof document === "undefined") return;
    const read = () => {
      const anchor = anchorRef.current;
      const root = (anchor?.closest("[data-phase]") ?? document.body) as HTMLElement;
      const input = root.querySelector("[data-composer-card] [data-composer-input]") as HTMLElement | null;
      const next = input === null ? undefined : cleanDraft(input.innerText ?? input.textContent ?? "");
      setReading((prev) => (prev.draft === next ? prev : { ...prev, draft: next }));
    };
    let observer: MutationObserver | undefined;
    if (observeDraft) {
      read();
      observer = new MutationObserver(read);
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
    const onStart = () => setReading((prev) => (prev.isComposing ? prev : { ...prev, isComposing: true }));
    const onEnd = () => {
      setReading((prev) => ({ ...prev, isComposing: false }));
      if (observeDraft) window.setTimeout(read, 0);
    };
    document.addEventListener("compositionstart", onStart, true);
    document.addEventListener("compositionend", onEnd, true);
    return () => {
      observer?.disconnect();
      document.removeEventListener("compositionstart", onStart, true);
      document.removeEventListener("compositionend", onEnd, true);
    };
  }, [anchorRef, observeDraft]);

  return reading;
}

// ---------------------------------------------------------------------------
// 结果面板状态与错误分类
// ---------------------------------------------------------------------------

type DecisionOrigin = "auto" | "manual";
type DecisionPhase = "loading" | "results" | "applying" | "error";
type DecisionErrorCode = JevErrorCode | "config-error" | "unknown";

interface DecisionErrorInfo {
  code: DecisionErrorCode;
  title: string;
  body: string;
  primary: "retry" | "config";
  secondary?: "config" | "cancel";
}

interface DecisionData {
  items: JevRankItem[];
  model: string;
  total: number;
  pendingOutcome?: JevPendingOutcome;
}

interface DecisionState {
  phase: DecisionPhase;
  origin: DecisionOrigin;
  /** 自动触发时的停顿阈值（说明行「停顿 x.xs 后自动发起」）。 */
  pauseMs: number;
  threshold: number;
  /** 用户手改过的行（阈值不再影响这些行）。 */
  manual: Record<string, boolean>;
  data?: DecisionData;
  error?: DecisionErrorInfo;
  /** 应用失败的行内错误条。 */
  applyError?: string;
}

const CONFIG_ERROR_INFO: DecisionErrorInfo = {
  code: "config-error",
  title: "读取 Jev 配置失败",
  body: "请稍后重试，或到「Jev 模型」Tab 检查。",
  primary: "retry",
  secondary: "config",
};

/** rank 业务错误码 → UX §6.11 文案。 */
function rankErrorInfo(code: JevErrorCode, errors: string[]): DecisionErrorInfo {
  switch (code) {
    case "auth":
      return { code, title: "评分失败：API Key 无效或无权限", body: "请到「Jev 模型」Tab 检查 API Key 或环境变量。", primary: "config", secondary: "cancel" };
    case "no-config":
      return { code, title: "评分失败：尚未配置 Jev 模型", body: "请先完成配置。", primary: "config", secondary: "cancel" };
    case "context-too-long":
      return { code, title: "评分失败：输入内容超出模型上下文上限", body: "请缩短输入框草稿后重试。", primary: "retry", secondary: "cancel" };
    case "timeout":
      return { code, title: "评分失败：请求超时", body: "Jev 服务响应超时，请稍后重试。", primary: "retry", secondary: "cancel" };
    case "network":
      return { code, title: "评分失败：无法连接 Jev 服务", body: "请检查网络后重试；若使用代理，请确认宿主可访问。", primary: "retry", secondary: "cancel" };
    case "rate-limit":
      return { code, title: "评分失败：请求过于频繁", body: "请稍后重试。", primary: "retry", secondary: "cancel" };
    case "overloaded":
      return { code, title: "评分失败：Jev 服务暂时不可用", body: "这是服务端问题，请稍后重试。", primary: "retry", secondary: "cancel" };
    case "empty-capabilities":
      return { code, title: "当前会话没有可评分的 Skills / MCP / Tools", body: "切换项目或稍后重试。", primary: "retry", secondary: "cancel" };
    case "bad-request":
    default:
      return { code: code === "bad-request" ? code : "unknown", title: "评分失败：请求无法完成", body: errors[0] ?? "请稍后重试。", primary: "retry", secondary: "cancel" };
  }
}

/** rank item 的不可切换原因（UX §6.8 / 架构 §7.3）。 */
const RANK_REASON_TEXT: Record<string, string> = {
  "hard-disabled": "该能力已在配置中禁用",
  "not-restrictable": "不可在当前对话关闭",
  "not-toggleable": "当前会话无法切换该能力",
  "host-injected": "宿主注入 · 仅展示，不可开关",
  "same-scope-runtime": "同层 runtime 注册提供 · 无法禁用（不参与关闭）",
  shadowed: "被同名能力覆盖",
  "no-answer": "未获得评分",
};

/** 预勾选口径：手改优先；否则「可切换且分数 ≥ 阈值」（含等于）。 */
function isCheckedItem(item: JevRankItem, manual: Record<string, boolean>, threshold: number): boolean {
  const override = manual[item.id];
  if (override !== undefined) return override;
  return item.applicable && item.score >= threshold;
}

/**
 * 决策结果行的来源小标签（Figma v12-03）：
 * 全局（绿）/ 项目（蓝）/ 内置（琥珀）/ 注入插件（紫，显示渠道名）/
 * 预设渠道（灰，`预设 <channel>`）。
 *
 * 字段全部是宿主 additive：旧宿主没有 `origin` / `channel` 时按 `source`
 * 回落（注入行缺 `source` 时只显示 kind，不猜来源）。
 */
function rankSourceTag(item: JevRankItem): { label: string; tone: TagTone } | undefined {
  // 宿主注入：优先标「宿主」（能力决策里仍展示，但不可选）。
  if (item.hostInjected === true) return { label: HOST_INJECTED_LABEL, tone: "host" };
  // Tools 行名称就是插件名，再挂一枚来源标签会重复（结果行只有 `插件` + `N 个工具`）。
  // origin / channel 仍写进数据供诊断与未来复用。
  if (item.kind === "tool") return undefined;
  if (item.origin === "bundled") return { label: "内置", tone: "bundled" };
  if (item.origin === "plugin") {
    return { label: item.channel !== undefined && item.channel.length > 0 ? item.channel : "插件注入", tone: "plugin" };
  }
  if (item.origin === "preset") {
    return {
      label: item.channel !== undefined && item.channel.length > 0 ? `预设 ${item.channel}` : "预设渠道",
      tone: "preset",
    };
  }
  if (item.source === "external") return { label: "注入", tone: "external" };
  if (item.source === "project") return { label: "项目", tone: "project" };
  if (item.source === "global") return { label: "全局", tone: "global" };
  return undefined;
}

/** 当前勾选项（不可切换项永不进入计划）。 */
function checkedItems(state: DecisionState): JevRankItem[] {
  if (state.data === undefined) return [];
  return state.data.items.filter((item) => item.applicable && isCheckedItem(item, state.manual, state.threshold));
}

/** 应用结果的「启用 / 关闭」条数。 */
interface ApplyCounts {
  enabled: number;
  disabled: number;
}

/**
 * 冷会话排队目标数（宿主 pending 支的 enabled/disabled = 已写入条数，恒为 0）。
 *
 * 用 rank 快照推算「若现在开始对话」会发生什么：勾选且当前关闭 → 将启用；
 * 未勾选且当前开启 → 将关闭（筛选语义）。仅统计 applicable 项。
 */
function plannedApplyCounts(items: JevRankItem[], selected: JevRankItem[]): ApplyCounts {
  const selectedIds = new Set(selected.map((item) => item.id));
  let enabled = 0;
  let disabled = 0;
  for (const item of items) {
    if (!item.applicable) continue;
    const isSelected = selectedIds.has(item.id);
    if (isSelected) {
      if (item.enabledInSession !== true) enabled += 1;
    } else if (item.enabledInSession === true) {
      disabled += 1;
    }
  }
  return { enabled, disabled };
}

/**
 * 应用结果 → toast 文案（筛选语义：启用 X / 关闭 Y；冷会话排队 + 跳过数合并）。
 *
 * - live：宿主返回 `enabled` / `disabled`；旧宿主只有 `applied`（只启用、不关闭），
 *   缺失时 `enabled` 回退 `applied`、`disabled` 回退 0。
 * - pending：新宿主已写入数为 0（排队），若宿主回传的非零计数则优先采用；
 *   否则用 `planned`（rank 快照推算的目标计数），避免出现「启用 0 · 关闭 0」。
 */
function applyToastText(result: JevApplySuccess, skipped: number, planned?: ApplyCounts): string {
  const hostEnabled = typeof result.enabled === "number" && Number.isFinite(result.enabled) ? result.enabled : undefined;
  const hostDisabled = typeof result.disabled === "number" && Number.isFinite(result.disabled) ? result.disabled : undefined;
  let counts: ApplyCounts;
  if (result.pending) {
    const hostHasCounts = (hostEnabled ?? 0) + (hostDisabled ?? 0) > 0;
    counts = hostHasCounts
      ? { enabled: hostEnabled ?? 0, disabled: hostDisabled ?? 0 }
      : { enabled: planned?.enabled ?? result.applied, disabled: planned?.disabled ?? 0 };
  } else {
    counts = { enabled: hostEnabled ?? result.applied, disabled: hostDisabled ?? 0 };
  }
  const skippedSuffix = skipped > 0 ? `；${skipped} 项不可切换已跳过` : "";
  // v1.22.2：同层 runtime 冲突（不可禁用）项不参与关闭计划，也不进 failed；toast 里说明。
  const runtimeBlockedCount = result.runtimeShadowBlocked?.length ?? 0;
  const runtimeBlockedSuffix =
    runtimeBlockedCount > 0 ? `；${runtimeBlockedCount} 项同层 runtime 冲突未参与关闭` : "";
  const suffix = `${skippedSuffix}${runtimeBlockedSuffix}`;
  const { enabled, disabled } = counts;
  if (result.pending) {
    const detail =
      enabled === 0 && disabled > 0
        ? `关闭 ${disabled} 项，当前会话未启用任何能力`
        : disabled === 0 && enabled > 0
          ? `启用 ${enabled} 项`
          : `启用 ${enabled} · 关闭 ${disabled}`;
    return `已加入本会话，发送首条消息后生效（${detail}）${suffix}`;
  }
  if (enabled === 0 && disabled > 0) return `已应用：关闭 ${disabled} 项（当前会话未启用任何能力）${suffix}`;
  if (disabled === 0 && enabled > 0) return `已应用：启用 ${enabled} 项（仅当前会话）${suffix}`;
  return `已应用：启用 ${enabled} 项、关闭 ${disabled} 项（仅当前会话）${suffix}`;
}

/** 排队结果回执（pendingOutcome）的一次性提示文案。 */
function pendingOutcomeText(outcome: JevPendingOutcome): string {
  const parts = [`上次排队应用：成功 ${outcome.applied} 项`];
  if (outcome.failed > 0) parts.push(`失败 ${outcome.failed} 项`);
  if (outcome.errors.length > 0) parts.push(outcome.errors[0] as string);
  return parts.join(" · ");
}

// ---------------------------------------------------------------------------
// 能力决策调度器（自动触发 + 手动 + 结果状态）
// ---------------------------------------------------------------------------

interface UseDecisionOptions {
  api: CapabilityPanelApi;
  /** 仅 hero 相位自动触发；false 时停表并丢弃在途请求。 */
  enabled: boolean;
  /** 清洗后的草稿；`undefined` = 不可读。 */
  draft: string | undefined;
  isComposing: boolean;
  config: JevConfigState;
  reloadConfig: () => void;
  /** 能力快照已到且存在可评分/可切换能力（自动触发与入口共用同一门槛）。 */
  capabilitiesReady: boolean;
  onManage?: (domain?: PanelDomain) => void;
  onRefreshCapabilities: () => void;
  /** 冷会话排队应用成功后做 chips 乐观回显（宿主写入前快照里没有会话态）。 */
  onOptimisticApplied: (items: Array<{ kind: "skill" | "mcp" | "tool"; name: string }>) => void;
  /** 面板关闭后由外层决定是否把焦点还给入口按钮。 */
  onClosed: (returnFocus: boolean) => void;
}

interface DecisionController {
  state: DecisionState | undefined;
  toast: { text: string; tone: "ok" | "warn" } | undefined;
  liveMessage: string;
  start: () => void;
  startConfigError: () => void;
  cancelScoring: () => void;
  close: (returnFocus?: boolean) => void;
  rescore: () => void;
  retry: () => void;
  goConfig: () => void;
  setThreshold: (value: number) => void;
  toggleItem: (id: string) => void;
  apply: () => void;
}

function useDecision(options: UseDecisionOptions): DecisionController {
  const { api, enabled, draft, isComposing, config, reloadConfig, capabilitiesReady, onManage, onRefreshCapabilities, onOptimisticApplied, onClosed } = options;
  const [state, setState] = useState<DecisionState | undefined>(undefined);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "warn" } | undefined>(undefined);
  const [liveMessage, setLiveMessage] = useState("");

  const timerRef = useRef<number | undefined>(undefined);
  const lastDraftRef = useRef<string | undefined>(undefined);
  const editCharsRef = useRef(0);
  const silentDraftRef = useRef<string | undefined>(undefined);
  const inFlightRef = useRef<{ runId: number; controller: AbortController } | undefined>(undefined);
  const runIdRef = useRef(0);
  const beginRef = useRef<(origin: DecisionOrigin, threshold: number) => void>(() => undefined);
  const stateRef = useRef<DecisionState | undefined>(undefined);

  const prefs: AutoPrefs = config.status === "ready" ? { ...config.view.autoTrigger } : DISABLED_AUTO_PREFS;
  const configured = config.status === "ready" && config.view.hasApiKey;
  /**
   * 结果面板的初始阈值：来自「Jev 模型」配置的 `decisionThreshold`（默认 0.50）。
   *
   * 只用于**新开面板**（首次手动触发 / 自动触发且当前无结果 / 配置错误态）；
   * 面板已打开时拖动滑杆不改配置，重新评分与手改语义保持原样。
   */
  const configuredThreshold = config.status === "ready" ? config.view.decisionThreshold : undefined;
  const initialThreshold =
    typeof configuredThreshold === "number" && Number.isFinite(configuredThreshold)
      ? clampThreshold(configuredThreshold)
      : DECISION_DEFAULT_THRESHOLD;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  }, []);

  const pushToast = useCallback((text: string, tone: "ok" | "warn" = "ok") => setToast({ text, tone }), []);

  useEffect(() => {
    if (toast === undefined) return;
    const timer = window.setTimeout(() => setToast(undefined), 4400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // 倒计时不再展示（用户要求去掉等待期文本），也不再有 100ms 刷新的 ticker；
  // 自动触发行为不变，仍由下面的 setTimeout 驱动。

  useEffect(() => () => {
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    inFlightRef.current?.controller.abort();
  }, []);

  function begin(origin: DecisionOrigin, threshold: number) {
    const snapshot = draft;
    if (snapshot === undefined || snapshot === "") return;
    if (inFlightRef.current !== undefined) return;
    const runId = ++runIdRef.current;
    const controller = new AbortController();
    inFlightRef.current = { runId, controller };
    editCharsRef.current = 0;
    setState({ phase: "loading", origin, pauseMs: prefs.pauseMs, threshold, manual: {} });
    if (origin === "auto") setLiveMessage("停顿时长已达，已自动发起评分");
    void (async () => {
      try {
        const result = await api.jev.rank({ draft: snapshot }, controller.signal);
        if (runId !== runIdRef.current) return;
        if (!result.ok) {
          setState({ phase: "error", origin, pauseMs: prefs.pauseMs, threshold, manual: {}, error: rankErrorInfo(result.code, result.errors) });
          return;
        }
        const items = result.items;
        const checkedCount = items.filter((item) => item.applicable && item.score >= threshold).length;
        setState({
          phase: "results",
          origin,
          pauseMs: prefs.pauseMs,
          threshold,
          manual: {},
          data: {
            items,
            model: result.model,
            // 分母 = 宿主实枚举数（含不可应用项）；旧宿主缺字段时回退本次条数。
            total: typeof result.capabilitiesTotal === "number" && Number.isFinite(result.capabilitiesTotal) ? result.capabilitiesTotal : items.length,
            ...(result.pendingOutcome !== undefined ? { pendingOutcome: result.pendingOutcome } : {}),
          },
        });
        setLiveMessage(`评分完成，共 ${items.length} 个能力，已勾选 ${checkedCount} 项`);
      } catch (error) {
        if (runId !== runIdRef.current) return;
        if (isAbortError(error)) return;
        setState({
          phase: "error",
          origin,
          pauseMs: prefs.pauseMs,
          threshold,
          manual: {},
          error: { code: "network", title: "评分失败：无法连接 Jev 服务", body: "请检查网络后重试；若使用代理，请确认宿主可访问。", primary: "retry", secondary: "cancel" },
        });
      } finally {
        if (runId === runIdRef.current) inFlightRef.current = undefined;
      }
    })();
  }
  beginRef.current = begin;
  stateRef.current = state;

  // 草稿变化：累计编辑量、解除静默、重置停顿计时；满足门槛时启动计时。
  // 结果面板打开期间（phase==="results"）允许按新草稿在停顿到点后重新自动评分（UX §7.2）。
  useEffect(() => {
    if (draft === undefined) {
      clearTimer();
      lastDraftRef.current = undefined;
      editCharsRef.current = 0;
      return;
    }
    const previous = lastDraftRef.current;
    // 首次取到草稿（含整段粘贴）也计入编辑量：基线视为空草稿。
    editCharsRef.current += previous === undefined ? draftLength(draft) : diffAmount(previous, draft);
    lastDraftRef.current = draft;
    if (draft === "") {
      editCharsRef.current = 0;
      silentDraftRef.current = undefined;
    } else if (silentDraftRef.current !== undefined && silentDraftRef.current !== draft) {
      silentDraftRef.current = undefined;
    }
    clearTimer();
    if (!enabled) return;
    const phase = stateRef.current?.phase;
    if (phase !== undefined && phase !== "results") return;
    if (!capabilitiesReady) return;
    if (!prefs.enabled || !configured) return;
    if (draft === "") return;
    if (draftLength(draft) < prefs.minChars) return;
    if (editCharsRef.current < prefs.minEditChars) return;
    if (isComposing) return;
    if (inFlightRef.current !== undefined) return;
    if (silentDraftRef.current !== undefined) return;
    const pauseMs = prefs.pauseMs;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = undefined;
      const current = stateRef.current;
      beginRef.current("auto", current !== undefined && current.phase === "results" ? current.threshold : initialThreshold);
    }, pauseMs);
    return clearTimer;
  }, [draft, enabled, config.status, capabilitiesReady, isComposing, clearTimer, prefs.enabled, prefs.pauseMs, prefs.minChars, prefs.minEditChars, configured, initialThreshold, state?.phase]);

  // hero 结束：停表、作废在途请求、重置编辑基线（首条消息后不再自动触发）。
  useEffect(() => {
    if (enabled) return;
    clearTimer();
    if (inFlightRef.current !== undefined) {
      inFlightRef.current.controller.abort();
      inFlightRef.current = undefined;
      runIdRef.current += 1;
    }
    lastDraftRef.current = undefined;
    editCharsRef.current = 0;
    silentDraftRef.current = undefined;
    setState(undefined);
  }, [enabled, clearTimer]);

  function startManual() {
    if (draft === undefined || draft === "") return;
    begin("manual", stateRef.current?.threshold ?? initialThreshold);
  }

  function startConfigError() {
    setState({
      phase: "error",
      origin: "manual",
      pauseMs: prefs.pauseMs,
      threshold: initialThreshold,
      manual: {},
      error: CONFIG_ERROR_INFO,
    });
  }

  function cancelScoring() {
    const current = stateRef.current;
    if (current?.phase !== "loading") return;
    const inFlight = inFlightRef.current;
    if (inFlight !== undefined) {
      inFlight.controller.abort();
      inFlightRef.current = undefined;
    }
    runIdRef.current += 1;
    silentDraftRef.current = draft;
    editCharsRef.current = 0;
    setState(undefined);
    setLiveMessage("已取消本次能力决策");
    // 自动触发路径不把焦点从输入框抢走；手动触发才把焦点还给入口。
    onClosed(current.origin === "manual");
  }

  function close(returnFocus = true) {
    const current = stateRef.current;
    if (current === undefined) return;
    if (current.phase === "loading" || current.phase === "applying") return;
    setState(undefined);
    onClosed(returnFocus);
  }

  function rescore() {
    const current = stateRef.current;
    if (current === undefined) return;
    begin("manual", current.threshold);
  }

  function goConfig() {
    onManage?.("jev");
    setState(undefined);
    onClosed(false);
  }

  function retry() {
    const current = stateRef.current;
    if (current === undefined || current.phase !== "error" || current.error === undefined) return;
    if (current.error.code === "config-error") {
      reloadConfig();
      setState(undefined);
      onClosed(false);
      return;
    }
    if (current.error.code === "no-config") {
      goConfig();
      return;
    }
    begin(current.origin, current.threshold);
  }

  function setThreshold(value: number) {
    const next = clampThreshold(value);
    setState((current) => (current === undefined ? current : { ...current, threshold: next }));
  }

  function toggleItem(id: string) {
    setState((current) => {
      if (current === undefined || current.data === undefined) return current;
      const item = current.data.items.find((candidate) => candidate.id === id);
      if (item === undefined || !item.applicable) return current;
      const checked = isCheckedItem(item, current.manual, current.threshold);
      return { ...current, manual: { ...current.manual, [id]: !checked } };
    });
  }

  function apply() {
    const current = stateRef.current;
    if (current === undefined || current.phase !== "results" || current.data === undefined) return;
    const selected = checkedItems(current);
    // 0 选中是合法筛选结果（= 关闭全部可应用能力）：提交空 plan，由宿主筛选语义处理。
    const plan: JevApplyPlanItem[] = selected.map((item) => ({ id: item.id, kind: item.kind, name: item.name, enabled: true }));
    setState({ ...current, phase: "applying", applyError: undefined });
    void (async () => {
      try {
        const result: JevApplyResult = await api.jev.apply({ plan });
        if (!result.ok) {
          setState((latest) => (latest === undefined ? latest : { ...latest, phase: "results", applyError: `应用失败：${result.errors[0] ?? result.code}` }));
          return;
        }
        const failed = result.failed ?? [];
        if (failed.length > 0) {
          setState((latest) => (latest === undefined ? latest : { ...latest, phase: "results", applyError: `应用失败：${failed[0]?.reason ?? "写入失败"}` }));
          return;
        }
        // 冷会话排队：宿主此时没有写会话态，先乐观回显 chips（UX §8.6）。
        if (result.pending) {
          onOptimisticApplied(selected.map((item) => ({ kind: item.kind, name: item.name })));
        }
        // 判定可能自动开启原生 agent-team / 自动选择派生方式：通知派生状态刷新。
        if (result.agentTeam?.selected === true && typeof window !== "undefined") {
          window.dispatchEvent(new Event(DERIVE_CHANGED_EVENT));
        }
        onRefreshCapabilities();
        // task-42 后 skipped 也包含「状态已一致」项（reason already-applied），
        // 它们不是「不可切换」，不能计入提示；只统计真正不可应用/未知的跳过。
        const notableSkipped = result.skipped.filter((item) => item.reason !== "already-applied").length;
        const baseText = applyToastText(
          result,
          notableSkipped,
          result.pending && current.data !== undefined ? plannedApplyCounts(current.data.items, selected) : undefined,
        );
        const voidText = result.pendingOutcome === undefined ? baseText : `${baseText} · ${pendingOutcomeText(result.pendingOutcome)}`;
        setState(undefined);
        pushToast(voidText, "ok");
        setLiveMessage(voidText);
        onClosed(true);
      } catch (error) {
        if (isAbortError(error)) return;
        setState((latest) => (latest === undefined ? latest : { ...latest, phase: "results", applyError: `应用失败：${messageOf(error)}` }));
      }
    })();
  }

  return {
    state,
    toast,
    liveMessage,
    start: startManual,
    startConfigError,
    cancelScoring,
    close,
    rescore,
    retry,
    goConfig,
    setThreshold,
    toggleItem,
    apply,
  };
}

// ---------------------------------------------------------------------------
// 「✦ 能力决策」入口与结果面板
// ---------------------------------------------------------------------------

/** 评分中骨架（5 行，与结果行同高）。 */
function DecisionSkeleton() {
  return (
    <div className="skp-decision-skeleton" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((index) => (
        <div key={index} className="skp-decision-skel-row">
          <span className="skp-decision-skel-dot" />
          <span className="skp-decision-skel-line skp-decision-skel-line-a" />
          <span className="skp-decision-skel-line skp-decision-skel-line-b" />
          <span className="skp-decision-skel-line skp-decision-skel-line-c" />
        </div>
      ))}
    </div>
  );
}

interface DecisionPanelProps {
  state: DecisionState;
  config: JevConfigState;
  draft: string | undefined;
  /** 评分中态还没拿到真实 N 时的估算值（当前能力快照总数）。 */
  estimateTotal: number;
  titleRef: { current: HTMLDivElement | null };
  onClose: (returnFocus: boolean) => void;
  onCancel: () => void;
  onRescore: () => void;
  onRetry: () => void;
  onGoConfig: () => void;
  onThreshold: (value: number) => void;
  onToggle: (id: string) => void;
  onApply: () => void;
}

/**
 * 「✦ 能力决策」结果面板（fixed 容器内替换 hero 内容）。
 *
 * a11y（UX §9）：`role="dialog"` + `aria-modal="false"`（不阻断输入框）、
 * `aria-labelledby` 标题；倒计时不播报；评分完成、应用结果由 hero 的 polite
 * live 节点播报；Esc 只在结果/错误态关闭。
 */
function DecisionPanel(props: DecisionPanelProps) {
  const { state, config, draft, estimateTotal, titleRef } = props;
  const loading = state.phase === "loading";
  const applying = state.phase === "applying";
  const errorPhase = state.phase === "error";
  const data = state.data;
  const items = data?.items ?? [];
  const total = data?.total ?? estimateTotal;
  const model = data?.model ?? (config.status === "ready" ? config.view.model : "");
  const selected = checkedItems(state);
  const selectedCount = selected.length;
  const draftCleared = !loading && !errorPhase && !applying && draft === "";
  const noMatch = !loading && !errorPhase && items.length > 0 && items.every((item) => !item.applicable || item.score < state.threshold);
  const pendingOutcome = data?.pendingOutcome;
  const errorInfo = state.error;
  const titleId = "skp-decision-title";
  // FINDING-03：结果列表“可滚”的可见提示（macOS overlay 滚动条默认不可见）。
  // 只在内容真的溢出时显示底部渐隐；滚动/尺寸变化时重算。
  const listRef = useRef<HTMLUListElement | null>(null);
  const [listScrollable, setListScrollable] = useState(false);
  const updateListScrollable = useCallback(() => {
    const element = listRef.current;
    if (element === null) return;
    setListScrollable(element.scrollHeight - element.clientHeight > 2);
  }, []);
  useEffect(() => {
    updateListScrollable();
    const element = listRef.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateListScrollable);
    observer.observe(element);
    return () => observer.disconnect();
  }, [updateListScrollable, items.length, loading]);

  return (
    <div
      className="skp-decision-panel"
      role="dialog"
      aria-modal={false}
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        if (loading || applying) return;
        event.preventDefault();
        props.onClose(true);
      }}
    >
      <div className="skp-decision-head">
        <div className="skp-decision-title" id={titleId} ref={titleRef} tabIndex={-1}>
          <span className="skp-decision-star" aria-hidden="true">
            ✦
          </span>
          能力决策
        </div>
        {model.length > 0 && (
          <span className="skp-decision-badge" title={model}>
            Jev · {model}
          </span>
        )}
        {state.origin === "auto" && (
          <span className="skp-decision-badge skp-decision-badge-auto" title={`停顿 ${formatSeconds(state.pauseMs)}s 后自动发起`}>
            自动
          </span>
        )}
        <button
          type="button"
          className="skp-decision-close"
          aria-label="关闭"
          title={loading ? "评分中，取消请点「取消评分」" : applying ? "正在应用所选能力" : "关闭"}
          aria-disabled={loading || applying ? true : undefined}
          onClick={() => {
            if (loading || applying) return;
            props.onClose(true);
          }}
        >
          ×
        </button>
      </div>

      {errorPhase && errorInfo !== undefined ? (
        <div className="skp-decision-error" role="alert">
          <p className="skp-decision-error-title">{errorInfo.title}</p>
          <p className="skp-decision-error-body">{errorInfo.body}</p>
        </div>
      ) : (
        <>
          <div className="skp-decision-threshold">
            <span className="skp-decision-threshold-label">相关度阈值</span>
            <input
              className="skp-decision-range"
              type="range"
              min={0}
              max={1}
              step={DECISION_THRESHOLD_STEP}
              value={state.threshold}
              aria-label="相关度阈值"
              aria-valuetext={state.threshold.toFixed(2)}
              disabled={loading || applying}
              onChange={(event) => props.onThreshold(Number(event.target.value))}
            />
            <span className="skp-decision-threshold-value">{state.threshold.toFixed(2)}</span>
            {!loading && <span className="skp-decision-count">已选 {selectedCount} / {total}</span>}
          </div>
          {noMatch && selectedCount === 0 && (
            <p className="skp-decision-nomatch">
              没有达到阈值 {state.threshold.toFixed(2)} 的能力；可直接应用，当前会话将不启用任何能力（可调低阈值或手动勾选）
            </p>
          )}
        </>
      )}

      {pendingOutcome !== undefined && <div className="skp-decision-banner">{pendingOutcomeText(pendingOutcome)}</div>}

      {loading ? (
        <>
          <div className="skp-decision-loading" role="status" aria-live="off">
            <span className="skp-decision-spinner" aria-hidden="true" />
            正在评分… · 1 次请求 · {total} 个能力
          </div>
          <DecisionSkeleton />
        </>
      ) : errorPhase ? null : (
        <div className="skp-decision-list-wrap">
          <ul className="skp-decision-list" ref={listRef} onScroll={updateListScrollable}>
            {items.map((item) => {
              const checked = isCheckedItem(item, state.manual, state.threshold);
              const unavailable = !item.applicable;
              const manual = state.manual[item.id] !== undefined;
              const below = !unavailable && !checked && !manual && item.score < state.threshold;
              const reasonText = item.reason === undefined ? undefined : RANK_REASON_TEXT[item.reason] ?? item.reason;
              const reasonId = `skp-decision-reason-${item.id.slice(4)}`;
              // 来源小标签（全局 / 项目 / 内置 / 注入插件 / 预设渠道）；旧宿主缺字段时不渲染。
              const srcTag = rankSourceTag(item);
              // FINDING-04：Tools 行的工具数已由 `N 个工具` 标签表达，说明列不再重复数量；
              // 改成帧 08 的口径（说明「插件注入 + 以插件整体计分」）。宿主原文留在 title。
              const descText =
                item.kind === "tool"
                  ? item.hostInjected === true
                    ? "宿主注入 · 只读展示"
                    : "插件注入 · 能力决策以插件整体计分"
                  : item.description;
              return (
                <li
                  key={item.id}
                  className={`skp-decision-row${checked ? " skp-decision-row-selected" : ""}${manual ? " skp-decision-row-manual" : ""}${below ? " skp-decision-row-below" : ""}${unavailable ? " skp-decision-row-unavailable" : ""}`}
                >
                  <label className="skp-decision-check">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={unavailable || applying}
                      aria-label={`选择 ${item.name}`}
                      aria-disabled={unavailable ? true : undefined}
                      aria-describedby={unavailable && reasonText !== undefined ? reasonId : undefined}
                      onChange={() => props.onToggle(item.id)}
                    />
                  </label>
                  <span className={`skp-decision-kind skp-decision-kind-${item.kind}`}>
                    {item.kind === "skill" ? "Skills" : item.kind === "mcp" ? "MCP" : "插件"}
                  </span>
                  <span className="skp-decision-name-cell">
                    <span className="skp-decision-name" title={item.name}>
                      {item.name}
                    </span>
                    {item.kind === "tool" && typeof item.toolCount === "number" && item.toolCount > 0 && (
                      <span className="skp-decision-toolcount" title="该插件提供的工具数（以插件整体计分/启用）">
                        {item.toolCount} 个工具
                      </span>
                    )}
                    {srcTag !== undefined && (
                      <span className={`skp-decision-src skp-decision-src-${srcTag.tone}`} title="能力来源">
                        {srcTag.label}
                      </span>
                    )}
                  </span>
                  <span className="skp-decision-desc-cell">
                    <span className="skp-decision-desc" title={item.description.length > 0 ? item.description : descText}>
                      {descText.length > 0 ? descText : "—"}
                    </span>
                    {reasonText !== undefined && (
                      <span className="skp-decision-reason" id={reasonId}>
                        {reasonText}
                      </span>
                    )}
                  </span>
                  <span className="skp-decision-bar" aria-hidden="true">
                    <i style={{ width: `${Math.round(Math.min(1, Math.max(0, item.score)) * 100)}%` }} />
                  </span>
                  <span className="skp-decision-score" aria-label={`相关度 ${item.score.toFixed(2)}`}>
                    {item.score.toFixed(2)}
                  </span>
                </li>
              );
            })}
          {items.length === 0 && <li className="skp-decision-empty">没有可评分的能力</li>}
          </ul>
          {listScrollable && <div className="skp-decision-list-fade" aria-hidden="true" />}
        </div>
      )}
      {!loading && !errorPhase && items.some((item) => item.kind === "tool") && (
        <p className="skp-decision-note">
          Tools 以插件整体计分与启用：选中即开启该插件全部工具；Jev 只收窄，不重新打开已关闭的能力。
        </p>
      )}

      {state.applyError !== undefined && (
        <div className="skp-decision-applyerr" role="alert">
          <span className="skp-decision-applyerr-text">{state.applyError}</span>
          <button type="button" className="skp-decision-link" onClick={props.onApply}>
            重试
          </button>
        </div>
      )}

      <div className="skp-decision-foot">
        {errorPhase ? (
          <>
            <button
              type="button"
              className="skp-decision-btn skp-decision-btn-primary"
              disabled={errorInfo?.primary === "retry" && errorInfo.code !== "config-error" && (draft === undefined || draft === "")}
              title={errorInfo?.primary === "retry" && errorInfo.code !== "config-error" && (draft === undefined || draft === "") ? "输入框已清空" : undefined}
              onClick={errorInfo?.primary === "config" ? props.onGoConfig : props.onRetry}
            >
              {errorInfo?.primary === "config" ? "去配置" : "重试"}
            </button>
            {errorInfo?.secondary === "config" && errorInfo.primary !== "config" && (
              <button type="button" className="skp-decision-btn" onClick={props.onGoConfig}>
                去配置
              </button>
            )}
            <button type="button" className="skp-decision-btn" onClick={() => props.onClose(true)}>
              取消
            </button>
          </>
        ) : loading ? (
          <button type="button" className="skp-decision-btn skp-decision-btn-primary" onClick={props.onCancel}>
            取消评分
          </button>
        ) : (
          <>
            <button
              type="button"
              className="skp-decision-btn"
              disabled={applying || draftCleared || draft === undefined}
              title={draftCleared || draft === undefined ? "输入框已清空" : undefined}
              onClick={props.onRescore}
            >
              重新评分
            </button>
            <button type="button" className="skp-decision-btn" disabled={applying} onClick={() => props.onClose(true)}>
              取消
            </button>
            <button type="button" className="skp-decision-btn skp-decision-btn-primary" disabled={applying} onClick={props.onApply}>
              {applying ? "应用中…" : selectedCount === 0 ? "应用（关闭全部）" : `应用所选（${selectedCount}）`}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 视图模型
// ---------------------------------------------------------------------------

export function buildSkillRows(snapshot: CapabilitySnapshot, pending: Record<string, boolean>): SkillRow[] {
  // 同名跨根（项目 vs 全局）只保留第一行：磁盘列表按「项目根在前 + 名称排序」
  // 返回，第一行即宿主实际生效的那份；会话 shadow 按名字生效，重复行没有意义。
  const seen = new Set<string>();
  const unique = snapshot.skills.filter((skill) => {
    if (seen.has(skill.name)) return false;
    seen.add(skill.name);
    return true;
  });
  return unique.map((skill) => {
    const id = `skill:${skill.name}`;
    const hostInjected = skill.hostInjected === true;
    // v1.22.2：同层 runtime 冲突 ⇒ 无法用 shadow 关闭（宿主同层 runtime 先到先得）。
    const runtimeBlocked = skill.runtimeShadowBlocked === true;
    const canToggle = !hostInjected && !runtimeBlocked && skill.canToggleInSession !== false;
    const pendingActivation = skill.activationPending === true;
    return {
      id,
      kind: "skill",
      name: skill.name,
      description: skill.description,
      tag: skillTag(skill),
      tone: skillTone(skill),
      ...(skill.injected === true ? { injected: true } : {}),
      ...(hostInjected ? { hostInjected: true } : {}),
      ...(runtimeBlocked
        ? { blockedReason: skill.runtimeShadowBlockedReason ?? "该技能由同层 runtime 注册提供，无法在本会话禁用" }
        : {}),
      ...(skill.injected === true && skill.channel !== undefined && skill.channel.length > 0 ? { channel: skill.channel } : {}),
      enabled: hostInjected || runtimeBlocked ? true : (pending[id] ?? skillEnabled(skill)),
      disabled: !canToggle,
      ...(hostInjected
        ? { meta: "宿主注入 · 不可关闭" }
        : runtimeBlocked
          ? { meta: "同层 runtime · 不可禁用" }
          : pendingActivation
            ? { meta: "改动待激活生效" }
            : canToggle
              ? {}
              : { meta: "会话未激活" }),
    };
  });
}

export function buildMcpRows(snapshot: CapabilitySnapshot, pending: Record<string, boolean>): McpRow[] {
  const rows: McpRow[] = [];
  const project = snapshot.servers.filter((server) => server.scope === "project");
  // 全局条目只保留全局已启用的（全局已禁用的本项目也无法生效，去能力面板处理）。
  const global = snapshot.servers.filter((server) => server.scope === "global" && server.enabled);
  for (const server of [...project, ...global]) {
    const id = `mcp:${server.scope}:${server.key}`;
    const mounted = snapshot.mounts[server.key];
    const meta =
      server.scope === "global"
        ? "共享实例"
        : mounted === undefined
          ? "未挂载"
          : mounted.error ?? MOUNT_LABEL[mounted.state];
    rows.push({
      id,
      kind: "mcp",
      name: server.key,
      tag: server.scope === "project" ? "项目" : "全局",
      tone: server.scope === "project" ? "project" : "global",
      meta,
      enabled: pending[id] ?? mcpEnabled(server),
      disabled: false,
      dot: server.scope === "global" ? (mcpEnabled(server) ? "mounted" : "none") : (mounted?.state ?? "none"),
      target: server.scope === "project" ? server.key : server.serverName,
      writeKind: server.scope === "project" ? "project" : "server",
      locked: false,
    });
  }
  for (const server of snapshot.externals) {
    const id = `mcp:external:${server.serverName}`;
    // v13 R4 三态：有插件展示名 → `插件` + channel 第二枚标签；
    // 命名空间合成但无映射 → `未识别`（琥珀）；其余 → `外部注入`。
    // MCP 宿主注入单独标「宿主」并锁定（运行基线，不可按会话卸载）。
    const hostInjected = server.hostInjected === true;
    const hasChannel = typeof server.channel === "string" && server.channel.length > 0;
    const synthesized = server.synthesized === true || server.origin === "namespace";
    const tag = hostInjected ? HOST_INJECTED_LABEL : hasChannel ? "插件" : synthesized ? "未识别" : "外部注入";
    const tone: TagTone = hostInjected ? "host" : hasChannel ? "plugin" : synthesized ? "unattributed" : "external";
    const meta = hostInjected
      ? "宿主注入 · 不可关闭"
      : server.restrictable !== true
        ? "不可在当前对话关闭"
        : hasChannel
          ? server.tools.length > 0
            ? `${server.tools.length} 个工具`
            : (server.source ?? server.channel as string)
          : server.tools.length > 0
            ? synthesized
              ? `${server.tools.length} 个工具 · 来源未识别`
              : `${server.tools.length} 个工具`
            : typeof server.source === "string" && server.source.length > 0
              ? server.source
              : "外部实例";
    rows.push({
      id,
      kind: "mcp",
      name: server.serverName,
      tag,
      tone,
      meta,
      enabled: hostInjected ? true : (pending[id] ?? externalEnabled(server)),
      disabled: hostInjected || server.restrictable !== true,
      dot: hostInjected ? "mounted" : server.restrictable ? "mounted" : "none",
      target: server.serverName,
      writeKind: "server",
      locked: hostInjected || server.restrictable !== true,
      ...(hostInjected ? { hostInjected: true } : {}),
      ...(hasChannel ? { channel: server.channel as string } : {}),
      ...(synthesized ? { synthesized: true } : {}),
    });
  }
  return rows;
}

/**
 * Tools 域行（v13 R3）：一个插件 = 一行；来源未识别合并成一个单元排最后。
 * `pending` 覆盖会话态（乐观回显 / 批量执行中）。
 */
export function buildToolRows(snapshot: CapabilitySnapshot, pending: Record<string, boolean>): ToolRow[] {
  const rows = snapshot.tools.map((unit) => {
    const id = `tool:${unit.unit}`;
    const hostInjected = unit.hostInjected === true;
    const unattributed = unit.kind === "unattributed";
    // v29.2：宿主 / 预设单元的会话开关开放；只锁宿主明确报告不可用的单元。
    const locked = unit.lockedReason !== undefined;
    const toolCount = unit.toolCount;
    const defaultEnabled = unit.defaultEnabled ?? unit.enabledInSession ?? true;
    return {
      id,
      kind: "tool" as const,
      name: unit.name,
      tag: hostInjected ? HOST_INJECTED_LABEL : unattributed ? "未识别" : "插件",
      tone: (hostInjected ? "host" : unattributed ? "unattributed" : "plugin") as TagTone,
      description: `${toolCount} 个工具 · ${hostInjected ? "宿主注入" : unattributed ? "来源未识别" : "插件注入"}`,
      meta: `${toolCount} 个工具`,
      // 首屏 = 本会话生效值（会话覆盖 ?? 全局默认）。adapter 已归一；旧宿主/夹具
      // 缺新字段时按旧 `enabledInSession` 再按默认开启回落。v28：宿主工具也读
      // `unit.enabled`（工作区默认 / 会话覆盖都可能显式关闭）。
      enabled: pending[id] ?? unit.enabled ?? unit.enabledInSession ?? unit.defaultEnabled ?? true,
      disabled: locked,
      unit: unit.unit,
      explicit: unit.explicit === true,
      defaultEnabled,
      ...(hostInjected ? { hostInjected: true } : {}),
      ...(locked ? { lockedReason: unit.lockedReason } : {}),
      ...(unit.restriction !== undefined ? { restriction: unit.restriction } : {}),
    };
  });
  // 宿主单元恒排最前，其余已识别插件按展示名排序，来源未识别恒排最后（UX v1.8 §5.4）。
  return rows.sort((a, b) => {
    const rank = (row: ToolRow): number => (row.hostInjected === true ? 0 : row.tone === "unattributed" ? 2 : 1);
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    return a.name.localeCompare(b.name);
  });
}

// ---------------------------------------------------------------------------
// 开关
// ---------------------------------------------------------------------------

/**
 * 卡片内的整插件 / 单条开关。
 *
 * **必须阻断冒泡**（FINDING-01）：卡片外层也可点（`onClick` = 切换），若不阻断，
 * 点一次开关会同时触发 input 的 `onChange` 与卡片的 `onClick`，发出两条相同 RPC。
 * label 上的 onClick/onKeyDown 覆盖「点轨道」「键盘 Space」两种激活路径。
 */
function DockSwitch({ checked, disabled, title, onChange }: { checked: boolean; disabled?: boolean; title?: string; onChange: () => void }) {
  return (
    <label
      className="skp-dock-switch"
      title={title}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <input type="checkbox" checked={checked} disabled={disabled} aria-label={title} onChange={onChange} />
      <span className="skp-dock-switch-track" />
    </label>
  );
}

/** 事件目标是否落在卡片内的开关上（FINDING-01 的兜底短路，兼容键盘触发）。 */
function isSwitchEventTarget(target: EventTarget | null): boolean {
  const element = target as { closest?: (selector: string) => Element | null } | null;
  return typeof element?.closest === "function" && element.closest(".skp-dock-switch") !== null;
}

function Tag({ label, tone }: { label: string; tone: TagTone }) {
  return <span className={`skp-dock-tag skp-dock-tag-${tone}`}>{label}</span>;
}

// ---------------------------------------------------------------------------
// 卡片 / Tab / 面板
// ---------------------------------------------------------------------------

export function CapabilityCard({
  row,
  busy,
  onToggle,
  onRetry,
}: {
  row: Row;
  busy: boolean;
  onToggle: () => void;
  /** `pending` / `failed` 状态的手动复核入口（工具卡片状态标签点击）。 */
  onRetry?: () => void;
}) {
  const desc = row.kind === "skill" ? row.description : row.kind === "tool" ? row.description : row.meta;
  const title =
    row.kind === "tool"
      ? row.disabled
        ? (row.lockedReason ?? "该插件无法在当前会话切换")
        : row.enabled
          ? "关闭：本会话关闭此插件全部工具（全局默认不变）"
          : "开启：本会话启用（覆盖全局默认）"
      : row.disabled
        ? (row.kind === "skill" ? row.blockedReason : undefined) ?? "该能力无法在当前会话切换，请到能力面板管理"
        : row.name;
  return (
    <div
      className={`skp-dock-card${row.enabled ? " skp-dock-card-on" : " skp-dock-card-off"}${row.disabled ? " skp-dock-card-disabled" : ""}`}
      role="button"
      tabIndex={0}
      aria-pressed={row.enabled}
      title={title}
      onClick={(event) => {
        // 开关自己处理激活（见 DockSwitch）：卡片不再重复触发，保证一次点击一条 RPC。
        if (isSwitchEventTarget(event.target)) return;
        if (!row.disabled && !busy) onToggle();
      }}
      onKeyDown={(event) => {
        if (isSwitchEventTarget(event.target)) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          if (!row.disabled && !busy) onToggle();
        }
      }}
    >
      <div className="skp-dock-card-head">
        <span className="skp-dock-card-icon">
          {row.kind === "skill" ? <SparkleIcon size={13} /> : row.kind === "tool" ? <ToolIcon /> : <McpIcon />}
        </span>
        <span className="skp-dock-card-name">{row.name}</span>
        <DockSwitch
          checked={row.enabled}
          disabled={row.disabled || busy}
          title={row.enabled ? "在当前会话关闭（不落盘）" : "在当前会话恢复"}
          onChange={() => {
            if (!row.disabled && !busy) onToggle();
          }}
        />
      </div>
      <p className="skp-dock-card-desc">{desc}</p>
      <div className="skp-dock-card-foot">
        <span className="skp-dock-card-state">{row.enabled ? "已启用" : "未启用"}</span>
        {row.kind === "tool" && row.restriction !== undefined && row.restriction.state !== "applied" && (
          <button
            type="button"
            className="skp-dock-link"
            title={`${row.restriction.state === "pending" ? "等待工具注册后自动重试" : (row.restriction.error ?? "未生效")}${onRetry !== undefined ? "（点击重试）" : ""}`}
            onClick={(event) => {
              event.stopPropagation();
              onRetry?.();
            }}
          >
            {row.restriction.state === "pending" ? "待生效" : row.restriction.state === "skipped" ? "受限" : "未生效"}
          </button>
        )}
        <Tag label={row.tag} tone={row.tone} />
        {row.kind === "tool" && row.explicit && (
          <span
            className="skp-dock-tag skp-dock-tag-override"
            title={`全局默认${row.defaultEnabled ? "开启" : "关闭"}；本会话单独设置`}
          >
            本会话覆盖
          </span>
        )}
        {row.kind === "skill" && row.channel !== undefined && (
          <span className="skp-dock-tag-channel" title={`${row.channel} · 注入方 / 渠道名（内容只读，开关只作用于当前会话）`}>
            {row.channel}
          </span>
        )}
        {row.kind === "mcp" && row.channel !== undefined && (
          <span className="skp-dock-tag-channel" title={`${row.channel} · 插件来源（命名空间 / 注入方归一后的展示名）`}>
            {row.channel}
          </span>
        )}
        {row.kind === "skill" ? (
          row.meta !== undefined && <span className="skp-dock-card-meta">{row.meta}</span>
        ) : row.kind === "mcp" ? (
          <span className={`skp-dock-dot skp-dock-dot-${row.dot}`} title={row.meta} />
        ) : null}
      </div>
    </div>
  );
}

function McpIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6 3v4a2 2 0 0 0 4 0V3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M8 9v4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

/** Tools 域卡片的图标（插件单元；与 skill / MCP 区分）。 */
function ToolIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M9.5 2.5a3.2 3.2 0 0 0-4.2 4.2L2.6 9.4a1.4 1.4 0 0 0 2 2l2.7-2.7a3.2 3.2 0 0 0 4.2-4.2l-2 2-1.4-1.4 2-2z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * 会话能力弹层的四个域 Tab。
 *
 * `prompt`（v23）：首轮注入的指令文件；首屏可开关、会话内只读。
 * **不参与** Jev 能力决策，也不参与三域批量动作（`BULK_DOMAINS` 保持三域）。
 */
type TabId = "skills" | "mcp" | "tools" | "prompt";

/** 批量动作的三域执行顺序（与宿主 §6.2-6 一致：skills → mcp → tools）。 */
const BULK_DOMAINS: SessionBulkDomain[] = ["skills", "mcp", "tools"];

/** 批量态（idle / 执行中 / 部分失败）；按当前 Tab 的筛选子集执行。 */
export interface BulkState {
  phase: "idle" | "running" | "partial";
  /** 本次动作；idle 且从未执行时缺省。 */
  action?: SessionBulkAction;
  /** 目标条数（enable/disable）或域数（reset）。 */
  total: number;
  /** 本批所属 Tab；reset（全局）缺省 = 在所有 Tab 可见。 */
  tab?: TabId;
  /** 聚合的逐项失败（`{n} 项失败 · 重试`）。 */
  failed: SessionBulkFailure[];
  /** 含失败的域（reset 重试只重放这些域）。 */
  failedDomains: SessionBulkDomain[];
  /** 传输层 / 业务失败的一次性文案。 */
  error?: string;
}

const IDLE_BULK: BulkState = { phase: "idle", total: 0, failed: [], failedDomains: [] };

/** 批量失败后的重试计划：只重放失败项 / 失败域。 */
interface BulkRetryPlan {
  action: SessionBulkAction;
  /** 行批量时记录当时的 Tab（重试不受当前 Tab 切换影响）。 */
  tab?: TabId;
  targets?: SessionBulkTargets;
  domains?: SessionBulkDomain[];
  promptIds?: string[];
  scope: string;
  total: number;
}

interface PanelProps {
  mode: "dock" | "hero" | "overlay" | "view" | "modal";
  /** 每会话 API：派生继承下拉读写本会话设置（旧测试 / 旧宿主可缺省）。 */
  api?: CapabilityPanelApi;
  loading: boolean;
  error?: string;
  snapshot: CapabilitySnapshot;
  skillRows: SkillRow[];
  mcpRows: McpRow[];
  /** Tools 域行（v13 R3）：一个插件一行。 */
  toolRows: ToolRow[];
  pending: Record<string, boolean>;
  busy: Record<string, boolean>;
  onToggle: (row: Row) => void;
  onRefresh: () => void;
  onCollapse: () => void;
  onRetry?: () => void;
  /** 单个工具卡的生效状态重试（`pending` / `failed` 时点击状态标签）。 */
  onRetryRow?: (row: Row) => void;
  /** 用户切 Tab 时通知外层（首屏入口用它记住上次的域，下次打开弹窗落点一致）。 */
  onTabChange?: (tab: TabId) => void;
}

export function CapabilityPanel(props: PanelProps & { initialTab?: TabId }) {
  const {
    mode,
    api,
    loading,
    error,
    skillRows,
    mcpRows,
    toolRows,
    pending,
    busy,
    onToggle,
    onRefresh,
    onCollapse,
    onRetry,
    onRetryRow,
    initialTab,
    onTabChange,
  } = props;
  /** 旧宿主 / 测试桩没有 `api.prompt`：不渲染 Prompt Tab，保持三域行为不变。 */
  const promptSupported = typeof api?.prompt?.list === "function";
  const [tab, setTabState] = useState<TabId>(initialTab ?? "skills");
  /** v21：三域因可见性被隐藏的条目总数（弹窗提示；全局视图的可见范围控制）。 */
  const hiddenTotal =
    (props.snapshot?.hiddenCounts?.skills ?? 0) +
    (props.snapshot?.hiddenCounts?.mcp ?? 0) +
    (props.snapshot?.hiddenCounts?.tools ?? 0);
  const setTab = (next: TabId) => {
    setTabState(next);
    onTabChange?.(next);
  };
  useEffect(() => {
    if (!promptSupported && tab === "prompt") setTabState("skills");
  }, [promptSupported, tab]);
  const [query, setQuery] = useState("");
  /** v30：来源筛选按 Tab 分别记忆；空数组 = 全部。 */
  const [filters, setFilters] = useState<Record<TabId, SourceGroup[]>>({
    skills: [],
    mcp: [],
    tools: [],
    prompt: [],
  });
  const [bulk, setBulk] = useState<BulkState>(IDLE_BULK);
  const bulkRef = useRef<BulkState>(IDLE_BULK);
  bulkRef.current = bulk;
  const retryRef = useRef<BulkRetryPlan | undefined>(undefined);
  // 派生继承：主对话显示下拉；派生会话只读展示创建时的模式。
  const derive = useDeriveMode(api, mode === "view" || mode === "modal");
  const derivedHead = derive.info?.derived !== undefined ? derivedBanner(derive.info.derived) : undefined;
  // Prompt 域（v23）：面板挂载时拉一次；`view` 为只读页（数据以 list().frozen 为准）。
  const prompt = usePromptTabData(api, mode === "view");
  const readOnlyPrompt = mode === "view";

  const rows: Row[] = tab === "skills" ? skillRows : tab === "mcp" ? mcpRows : tab === "tools" ? toolRows : [];
  const selectedGroups = filters[tab];
  const queryLower = query.trim().toLowerCase();
  const readOnlyPromptTab = tab === "prompt" && readOnlyPrompt;

  const filteredRows = useMemo(() => {
    let list = rows;
    if (selectedGroups.length > 0) list = list.filter((row) => selectedGroups.includes(sourceGroupOf(row)));
    if (queryLower !== "") {
      list = list.filter((row) => {
        const text = `${row.name} ${row.kind === "skill" ? row.description : row.kind === "tool" ? row.description : row.meta}`;
        return text.toLowerCase().includes(queryLower);
      });
    }
    return list;
  }, [rows, selectedGroups, queryLower]);

  const promptGroupsSelected = useMemo(
    () =>
      new Set(selectedGroups.filter((group): group is "global" | "project" => group === "global" || group === "project")),
    [selectedGroups],
  );
  const filteredPromptFiles = useMemo(() => {
    let list = prompt.files;
    if (promptGroupsSelected.size > 0) {
      list = list.filter((file) => promptGroupsSelected.has(promptSourceGroup(file)));
    }
    if (queryLower !== "") {
      list = list.filter((file) =>
        `${file.name} ${file.displayPath} ${file.scope === "project" ? "项目" : "全局"}`.toLowerCase().includes(queryLower),
      );
    }
    return list;
  }, [prompt.files, promptGroupsSelected, queryLower]);

  const currentTotal = tab === "prompt" ? prompt.fileCount : rows.length;
  const groupCounts = useMemo(() => {
    const counts = new Map<SourceGroup, number>();
    const add = (group: SourceGroup) => counts.set(group, (counts.get(group) ?? 0) + 1);
    if (tab === "prompt") {
      for (const file of prompt.files) add(promptSourceGroup(file));
    } else {
      for (const row of rows) add(sourceGroupOf(row));
    }
    return counts;
  }, [tab, rows, prompt.files]);
  const groupOptions = SOURCE_GROUP_ORDER.filter((group) => (groupCounts.get(group) ?? 0) > 0);

  // 批量目标：先按来源标签 + 搜索收窄，再剔除锁定 / 不可切换行。
  const switchableRows = filteredRows.filter((row) => !row.disabled);
  const enabledRows = switchableRows.filter((row) => row.enabled).length;
  const promptToggleable = filteredPromptFiles.filter(promptFileToggleable);
  const enabledPrompt = promptToggleable.filter((file) => file.enabled).length;
  const frozenFiles = prompt.frozen?.files ?? [];
  const injectedVisible = filteredPromptFiles.filter((file) =>
    frozenFiles.some((frozen) => frozen.id === file.id || frozen.displayPath === file.displayPath),
  ).length;
  const targetCount = tab === "prompt" ? promptToggleable.length : switchableRows.length;

  const bulkRunning = bulk.phase === "running";
  // 行 / Prompt 的批量只在本 Tab 显示进度与失败；reset 是全局动作，所有 Tab 可见。
  const bulkVisible = bulk.tab === undefined || bulk.tab === tab;
  const canEnable = readOnlyPromptTab
    ? false
    : tab === "prompt"
      ? promptToggleable.some((file) => !file.enabled)
      : switchableRows.some((row) => !row.enabled);
  const canDisable = readOnlyPromptTab
    ? false
    : tab === "prompt"
      ? promptToggleable.some((file) => file.enabled)
      : switchableRows.some((row) => row.enabled);

  const scopeLabel =
    selectedGroups.length === 0
      ? "当前 Tab 全部"
      : [...selectedGroups]
          .sort((a, b) => SOURCE_GROUP_ORDER.indexOf(a) - SOURCE_GROUP_ORDER.indexOf(b))
          .map((group) => sourceGroupLabel(tab, group))
          .join(" / ");
  const searchActive = queryLower !== "";
  const visibleCount = tab === "prompt" ? filteredPromptFiles.length : filteredRows.length;
  const noTargets = !readOnlyPromptTab && !searchActive && targetCount === 0;
  const scopeBase = readOnlyPromptTab
    ? `${visibleCount} 个指令文件`
    : searchActive
      ? `搜索命中 ${visibleCount} 项`
      : noTargets
        ? "无可切换项"
        : `可切换 ${targetCount} 项`;
  const scopeState = noTargets
    ? ""
    : readOnlyPromptTab
      ? `${injectedVisible} 已注入`
      : tab === "prompt"
        ? `${enabledPrompt} 已注入`
        : `${enabledRows} 已启用`;
  const scopeTitle = readOnlyPromptTab ? "只读" : "批量作用";
  const scopeText = `${scopeTitle}：${scopeLabel} · ${scopeBase}${scopeState !== "" ? ` · ${scopeState}` : ""}`;

  const actionLabel = (action: "enable" | "disable"): string => {
    if (bulkRunning && bulk.action === action) return action === "enable" ? "全部开启中…" : "全部关闭中…";
    // partial / idle：按钮恢复常态文案，失败项单独显示「重试」。
    return action === "enable" ? "全部开启" : "全部关闭";
  };
  const progressText = bulkRunning
    ? bulk.action === "reset"
      ? "正在恢复默认…"
      : `正在${bulk.action === "enable" ? "开启" : "关闭"} ${bulk.total} 项…`
    : undefined;
  const failureText =
    bulk.failed.length > 0
      ? `${bulk.failed.length} 项失败 · 重试`
      : bulk.failedDomains.length > 0
        ? `${bulk.failedDomains.length} 个域失败 · 重试`
        : bulk.error !== undefined && retryRef.current !== undefined
          ? "重试"
          : undefined;
  const bulkButtonTitle = (action: "enable" | "disable"): string => {
    if (bulkRunning) return "批量执行中";
    if (readOnlyPromptTab) return "会话已开始：Prompt 首轮注入已冻结";
    if (targetCount === 0) return "当前筛选没有可切换的能力";
    if (action === "enable" && !canEnable) return "已全部开启";
    if (action === "disable" && !canDisable) return "已全部关闭";
    return `${action === "enable" ? "开启" : "关闭"}「${scopeLabel}」中的 ${targetCount} 项（仅当前 Tab）`;
  };

  function setTabGroups(groups: SourceGroup[]): void {
    setFilters((prev) => ({ ...prev, [tab]: groups }));
  }

  function toggleGroup(group: SourceGroup): void {
    const current = filters[tab];
    const next =
      current.length === 0
        ? [group]
        : current.includes(group)
          ? current.filter((candidate) => candidate !== group)
          : [...current, group];
    setTabGroups(next);
  }

  function rowTargetName(row: Row): string {
    return row.kind === "skill" ? row.name : row.kind === "mcp" ? row.target : row.unit;
  }

  function targetsForRows(targetRows: Row[]): SessionBulkTargets {
    const targets: SessionBulkTargets = {};
    const names = targetRows.map((row) => rowTargetName(row));
    if (tab === "skills") targets.skills = names;
    else if (tab === "mcp") targets.mcp = names;
    else if (tab === "tools") targets.tools = names;
    return targets;
  }

  function beginBulk(action: SessionBulkAction, total: number, tabForBulk?: TabId): void {
    const next: BulkState = {
      phase: "running",
      action,
      total,
      ...(tabForBulk !== undefined ? { tab: tabForBulk } : {}),
      failed: [],
      failedDomains: [],
    };
    bulkRef.current = next;
    setBulk(next);
  }

  function finishBulk(next: BulkState, retry?: BulkRetryPlan): void {
    bulkRef.current = next;
    retryRef.current = retry;
    setBulk(next);
  }

  async function runScopedRows(
    action: "enable" | "disable",
    targets: SessionBulkTargets,
    count: number,
    scope: string,
    domain: SessionBulkDomain = tab as SessionBulkDomain,
  ): Promise<void> {
    if (api === undefined || bulkRef.current.phase === "running") return;
    beginBulk(action, count, domain as TabId);
    try {
      const result = await api.session.setBulk({ action, domains: [domain], targets });
      if (!result.ok) {
        finishBulk({
          phase: "idle",
          action,
          total: count,
          tab: domain as TabId,
          failed: [],
          failedDomains: [],
          error: result.errors.join("; ") || "批量设置失败",
        });
        return;
      }
      const failedDomains = [...new Set(result.failed.map((item) => item.domain))];
      const retryTargets: SessionBulkTargets = {};
      for (const item of result.failed) {
        const list = retryTargets[item.domain] ?? [];
        list.push(item.target);
        retryTargets[item.domain] = list;
      }
      finishBulk(
        {
          phase: result.failed.length > 0 ? "partial" : "idle",
          action,
          total: count,
          tab: domain as TabId,
          failed: result.failed,
          failedDomains,
        },
        result.failed.length > 0 ? { action, tab: domain, targets: retryTargets, scope, total: result.failed.length } : undefined,
      );
      onRefresh();
    } catch (err) {
      finishBulk({
        phase: "idle",
        action,
        total: count,
        tab: domain as TabId,
        failed: [],
        failedDomains: [],
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function runPromptBulk(action: "enable" | "disable", files: ClientPromptFile[], scope: string): Promise<void> {
    if (bulkRef.current.phase === "running") return;
    beginBulk(action, files.length, "prompt");
    const result = await prompt.setEnabledMany(files, action === "enable");
    if (!result.ok) {
      finishBulk(
        {
          phase: "partial",
          action,
          total: files.length,
          tab: "prompt",
          failed: [],
          failedDomains: [],
          error: result.errors.join("; ") || "Prompt 写入失败",
        },
        { action, tab: "prompt", promptIds: files.map((file) => file.id), scope, total: files.length },
      );
      return;
    }
    finishBulk({ phase: "idle", action, total: files.length, tab: "prompt", failed: [], failedDomains: [] });
  }

  async function runReset(domains: SessionBulkDomain[] = BULK_DOMAINS): Promise<void> {
    if (api === undefined || bulkRef.current.phase === "running") return;
    beginBulk("reset", domains.length);
    const failed: SessionBulkFailure[] = [];
    const failedDomains: SessionBulkDomain[] = [];
    let bulkError: string | undefined;
    for (const domain of domains) {
      try {
        const result = await api.session.setBulk({ action: "reset", domains: [domain] });
        if (!result.ok) {
          bulkError = result.errors.join("; ");
          failedDomains.push(domain);
        } else if (result.failed.length > 0) {
          failed.push(...result.failed);
          failedDomains.push(domain);
        }
      } catch (err) {
        bulkError = err instanceof Error ? err.message : String(err);
        failedDomains.push(domain);
      }
    }
    const uniqueDomains = [...new Set(failedDomains)];
    finishBulk(
      {
        phase: failed.length > 0 || uniqueDomains.length > 0 ? "partial" : "idle",
        action: "reset",
        total: domains.length,
        failed,
        failedDomains: uniqueDomains,
        ...(bulkError !== undefined ? { error: bulkError } : {}),
      },
      uniqueDomains.length > 0 ? { action: "reset", domains: uniqueDomains, scope: "三域全部", total: uniqueDomains.length } : undefined,
    );
    onRefresh();
  }

  function handleBulk(action: "enable" | "disable"): void {
    if (api === undefined || bulkRunning) return;
    if (tab === "prompt") {
      if (promptToggleable.length === 0) return;
      void runPromptBulk(action, promptToggleable, scopeLabel);
      return;
    }
    if (switchableRows.length === 0) return;
    void runScopedRows(action, targetsForRows(switchableRows), switchableRows.length, scopeLabel);
  }

  function retryBulk(): void {
    const plan = retryRef.current;
    if (plan === undefined || bulkRef.current.phase === "running") return;
    if (plan.action === "reset") {
      void runReset(plan.domains ?? BULK_DOMAINS);
      return;
    }
    if (plan.tab === "prompt") {
      const ids = new Set(plan.promptIds ?? []);
      const files = prompt.files.filter((file) => ids.has(file.id));
      if (files.length > 0) void runPromptBulk(plan.action as "enable" | "disable", files, plan.scope);
      return;
    }
    if (plan.targets !== undefined) {
      void runScopedRows(
        plan.action as "enable" | "disable",
        plan.targets,
        plan.total,
        plan.scope,
        plan.tab as SessionBulkDomain,
      );
    }
  }

  const footerOn = tab === "prompt" ? prompt.enabledCount : rows.filter((row) => row.enabled).length;
  const footerTotal = tab === "prompt" ? prompt.fileCount : rows.length;
  const sourceInjectedOn = rows.filter(
    (row) =>
      row.enabled && (row.tone === "host" || row.tone === "bundled" || row.tone === "preset" || row.tone === "plugin"),
  ).length;
  const sessionNote = mode === "view" ? "仅当前会话" : "开关只作用于当前对话";

  return (
    <div className={`skp-dock-panel skp-dock-panel-${mode}`}>
      {/* 头部：标题 + 作用域 + 搜索 + 收起 */}
      <div className="skp-dock-head">
        <span className="skp-dock-title-icon">
          <SparkleIcon />
        </span>
        <span className="skp-dock-title">本会话能力</span>
        {mode === "modal" && <span className="skp-dock-scope">仅当前会话</span>}
        {(mode === "view" || mode === "modal") && (
          <span className="skp-dock-subtitle">
            {mode === "modal" ? "开关只作用于当前对话 · 不改项目默认" : "开关只作用于当前会话，不修改项目默认"}
          </span>
        )}
        <div className="skp-dock-head-right">
          <label className="skp-dock-search">
            <span className="skp-dock-search-icon">
              <SearchIcon />
            </span>
            <input
              type="search"
              value={query}
              placeholder="搜索能力"
              aria-label="搜索能力"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {mode === "modal" ? (
            <button type="button" className="skp-dock-modal-close" title="关闭" aria-label="关闭" onClick={onCollapse}>
              ✕
            </button>
          ) : (
            mode !== "view" && (
              <button type="button" className="skp-dock-icon-btn" title="收起" aria-label="收起" onClick={onCollapse}>
                <ChevronIcon up />
              </button>
            )
          )}
        </div>
      </div>

      {derivedHead !== undefined && (mode === "view" || mode === "modal") && (
        <div
          className={`skp-derive-banner${derivedHead.warn === true ? " skp-derive-banner-warn" : ""}`}
          role="note"
        >
          <span className="skp-derive-banner-title">{derivedHead.title}</span>
          <span className="skp-derive-banner-desc">{derivedHead.desc}</span>
          {derivedHead.chip !== undefined && (
            <span
              className={`skp-derive-banner-chip${derivedHead.warn === true ? " skp-derive-banner-chip-warn" : ""}`}
            >
              {derivedHead.chip}
            </span>
          )}
        </div>
      )}

      {/* Tab 栏：能力类型 + 当前 Tab 的批量开关（原「管理全部」位置） */}
      <div className="skp-dock-tab-row">
        <div className="skp-dock-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "skills"}
            disabled={bulkRunning}
            className={`skp-dock-tab${tab === "skills" ? " skp-dock-tab-active" : ""}`}
            onClick={() => setTab("skills")}
          >
            Skills
            <span className="skp-dock-tab-count">
              {skillRows.filter((row) => row.enabled).length} / {skillRows.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "mcp"}
            disabled={bulkRunning}
            className={`skp-dock-tab${tab === "mcp" ? " skp-dock-tab-active" : ""}`}
            onClick={() => setTab("mcp")}
          >
            MCP
            <span className="skp-dock-tab-count">
              {mcpRows.filter((row) => row.enabled).length} / {mcpRows.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "tools"}
            disabled={bulkRunning}
            className={`skp-dock-tab${tab === "tools" ? " skp-dock-tab-active" : ""}`}
            onClick={() => setTab("tools")}
          >
            Tools
            <span className="skp-dock-tab-count">
              {toolRows.filter((row) => row.enabled).length} / {toolRows.length}
            </span>
          </button>
          {promptSupported && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "prompt"}
              disabled={bulkRunning}
              className={`skp-dock-tab${tab === "prompt" ? " skp-dock-tab-active" : ""}`}
              title="首轮注入的指令文件（AGENTS.md / CLAUDE.md 等）· 首屏可开关，会话开始后只读冻结"
              onClick={() => setTab("prompt")}
            >
              Prompt
              <span className="skp-dock-tab-count">
                {readOnlyPrompt
                  ? `${prompt.injectedCount} / ${prompt.fileCount}`
                  : `${prompt.enabledCount} / ${prompt.fileCount}`}
              </span>
            </button>
          )}
        </div>
        <span className="skp-dock-spacer" />
        <div className="skp-dock-bulk" role="group" aria-label="当前 Tab 批量开关">
          <button
            type="button"
            className="skp-dock-rail-btn skp-dock-rail-btn-primary"
            disabled={bulkRunning || !canEnable}
            title={bulkButtonTitle("enable")}
            onClick={() => handleBulk("enable")}
          >
            {actionLabel("enable")}
          </button>
          <button
            type="button"
            className="skp-dock-rail-btn"
            disabled={bulkRunning || !canDisable}
            title={bulkButtonTitle("disable")}
            onClick={() => handleBulk("disable")}
          >
            {actionLabel("disable")}
          </button>
        </div>
      </div>

      {/* 筛选行：来源标签（多选）+ 批量作用范围 + 派生继承 */}
      <div className="skp-dock-rail skp-dock-filter" role="group" aria-label="按来源筛选">
        <div className="skp-dock-chips" role="group" aria-label="来源筛选">
          <button
            type="button"
            className={`skp-dock-chip skp-dock-chip-all${selectedGroups.length === 0 ? " skp-dock-chip-active" : ""}`}
            aria-pressed={selectedGroups.length === 0}
            title="显示全部来源"
            onClick={() => setTabGroups([])}
          >
            全部
            <span className="skp-dock-chip-count">{currentTotal}</span>
          </button>
          <span className="skp-dock-chip-sep" aria-hidden="true" />
          {groupOptions.map((group) => (
            <button
              key={group}
              type="button"
              className={`skp-dock-chip${selectedGroups.includes(group) ? " skp-dock-chip-active" : ""}`}
              aria-pressed={selectedGroups.includes(group)}
              title={`${sourceGroupLabel(tab, group)}来源，${groupCounts.get(group) ?? 0} 项`}
              onClick={() => toggleGroup(group)}
            >
              {sourceGroupLabel(tab, group)}
              <span className="skp-dock-chip-count">{groupCounts.get(group) ?? 0}</span>
            </button>
          ))}
        </div>
        <span className="skp-dock-spacer" />
        <div className="skp-dock-filter-right">
          {bulkVisible && bulk.phase === "partial" && failureText !== undefined ? (
            <button type="button" className="skp-dock-rail-fail" title="只重放失败项" onClick={retryBulk}>
              {failureText}
            </button>
          ) : bulkVisible && bulkRunning && progressText !== undefined ? (
            <span className="skp-dock-rail-progress">{progressText}</span>
          ) : (
            <span className="skp-dock-rail-scope" title={scopeText}>
              {scopeTitle}：<b>{scopeLabel}</b> · {scopeBase}
              {scopeState !== "" ? <> · {scopeState}</> : null}
            </span>
          )}
          {tab !== "prompt" && derive.info?.agentTeam !== undefined && derive.info.agentTeam.enabled && (
            <span
              className="skp-dock-tag skp-dock-tag-agent-team"
              data-agent-team-status="enabled"
              title="由 Jev 能力判定自动开启；不属于能力项，不受可见性 / 白名单 / 阈值约束，面板不提供开关"
            >
              Agent Team 已开启
            </span>
          )}
          {tab !== "prompt" &&
            derive.info?.agentTeam !== undefined &&
            !derive.info.agentTeam.enabled &&
            (derive.info.agentTeam.lastStatus === "failed" || derive.info.agentTeam.lastStatus === "unavailable") && (
              <span
                className="skp-dock-tag skp-dock-tag-agent-team-warn"
                data-agent-team-status="warn"
                title={derive.info.agentTeam.errors?.[0] ?? "Jev 判定命中 agent-team 但未能在宿主开启"}
              >
                Agent Team 未开启
              </span>
            )}
          {tab === "prompt" ? (
            <span
              className="skp-dock-tag skp-dock-tag-preset"
              title={
                readOnlyPrompt
                  ? "会话已开始：首轮注入清单已冻结，文件开关与批量按钮都不再生效"
                  : "Prompt 只决定把哪些指令文件交给 DSH；Jev 能力决策与三域批量开关只处理 Skills / MCP / Tools"
              }
            >
              {readOnlyPrompt ? "首轮冻结 · 只读" : "不参与 Jev 能力决策"}
            </span>
          ) : derive.info?.derived !== undefined ? (
            <span
              className="skp-derive-static skp-derive-rail-static"
              title="派生会话：创建时的继承方式已固定；本页修改只影响本会话"
            >
              {derivedStaticLabel(derive.info.derived)}
            </span>
          ) : (
            <DeriveModeSelect
              variant="rail"
              value={derive.info?.mode ?? "session"}
              loading={derive.loading}
              pending={derive.pending}
              title={derive.error ?? undefined}
              threshold={derive.threshold}
              onChange={(next) => void derive.setMode(next)}
            />
          )}
        </div>
      </div>

      {bulkVisible && bulk.error !== undefined && (
        <div className="skp-dock-banner" role="alert">
          <span>{bulk.error}</span>
          {retryRef.current !== undefined && (
            <button type="button" className="skp-dock-link" onClick={retryBulk}>
              重试
            </button>
          )}
        </div>
      )}

      {error !== undefined && (
        <div className="skp-dock-banner" role="alert">
          <span>{error}</span>
          {onRetry !== undefined && (
            <button type="button" className="skp-dock-link" onClick={onRetry}>
              重试
            </button>
          )}
        </div>
      )}

      {/* 卡片网格：Prompt 用独立网格（首屏可开关 / 会话内只读），其余三域沿用原网格 */}
      {tab === "prompt" ? (
        <PromptTab
          data={prompt}
          readOnly={readOnlyPrompt}
          query={query}
          onClearQuery={() => setQuery("")}
          scopeFilter={promptGroupsSelected}
          onClearFilter={() => setTabGroups([])}
        />
      ) : (
        <div className="skp-dock-grid" role="tabpanel">
          {tab === "tools" && props.snapshot.attributionSettling && (
            <div className="skp-dock-grid-note">来源解析中…</div>
          )}
          {loading && filteredRows.length === 0 ? (
            <div className="skp-dock-empty">加载中…</div>
          ) : filteredRows.length === 0 ? (
            <div className="skp-dock-empty">
              {queryLower !== ""
                ? `没有匹配「${query.trim()}」的能力`
                : selectedGroups.length > 0
                  ? "当前筛选下没有能力"
                  : tab === "skills"
                    ? "本会话暂无可配置的 Skills"
                    : tab === "mcp"
                      ? "本会话暂无可配置的 MCP"
                      : "本会话暂无可配置的 Tools"}
              {queryLower !== "" ? (
                <button type="button" className="skp-dock-link" onClick={() => setQuery("")}>
                  清空搜索
                </button>
              ) : selectedGroups.length > 0 ? (
                <button type="button" className="skp-dock-link" onClick={() => setTabGroups([])}>
                  清除筛选
                </button>
              ) : null}
            </div>
          ) : (
            filteredRows.map((row) => (
              <CapabilityCard
                key={row.id}
                row={row}
                busy={bulkRunning || busy[row.id] === true}
                onToggle={() => onToggle(row)}
                onRetry={onRetryRow !== undefined ? () => onRetryRow(row) : undefined}
              />
            ))
          )}
        </div>
      )}

      {/* 底栏 */}
      <div className="skp-dock-foot">
        <span className="skp-dock-foot-note">
          {tab === "prompt" ? (
            readOnlyPrompt ? (
              `首轮已冻结 ${prompt.injectedCount} / ${prompt.fileCount} 个指令文件 · 只读`
            ) : (
              `${footerOn} / ${footerTotal} 个指令文件参与首轮注入 · ${sessionNote}`
            )
          ) : (
            <>
              {footerOn} / {footerTotal} 项已启用
              {sourceInjectedOn > 0 ? ` · 其中 ${sourceInjectedOn} 项来自宿主 / 插件` : ""} · {sessionNote}
              {hiddenTotal > 0 && (
                <span
                  className="skp-vis-summary"
                  title="能力可见性由全局「可见范围」按工作区控制；不可见能力不出现在本会话，也不能在这里打开"
                >
                  {" "}
                  · 能力可见性由全局控制 · 不可见 {hiddenTotal} 项已隐藏
                </span>
              )}
            </>
          )}
        </span>
        {/* 「恢复默认」只清三域会话覆盖；Prompt 有独立的会话选择，不在这里重置。 */}
        {tab !== "prompt" && (
          <button
            type="button"
            className="skp-dock-btn"
            disabled={bulkRunning}
            title="清除本会话的显式开关，恢复默认（Skills / MCP / Tools 三域；Tools 回落到全局默认）"
            onClick={() => void runReset()}
          >
            恢复默认
          </button>
        )}
        {mode !== "view" && (
          <button type="button" className="skp-dock-btn skp-dock-btn-primary" onClick={onCollapse}>
            完成
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 会话控制器：一次拉取 + 开关/恢复默认（hero / overlay / view 共用）
// ---------------------------------------------------------------------------

function useCapabilityController(api: CapabilityPanelApi, workspace: string, enabled = true) {
  const { snapshot, loading, error, setError, refresh } = useCapabilitySnapshot(api, workspace, enabled);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  // 冷会话「能力决策」应用走宿主排队，写入前快照里没有会话态；这里做乐观回显，
  // 让 chips 立即出现（UX §8.6「冷会话 chips 立即回显」）。Tools 按单元 id 记。
  const [optimistic, setOptimistic] = useState<{
    skills: Record<string, boolean>;
    mcp: Record<string, boolean>;
    tools: Record<string, boolean>;
  }>({ skills: {}, mcp: {}, tools: {} });
  const skillRows = useMemo(
    () =>
      buildSkillRows(snapshot, pending).map((row) => {
        if (pending[row.id] !== undefined) return row;
        const value = optimistic.skills[row.name];
        return value === undefined ? row : { ...row, enabled: value };
      }),
    [snapshot, pending, optimistic.skills],
  );
  const mcpRows = useMemo(
    () =>
      buildMcpRows(snapshot, pending).map((row) => {
        if (pending[row.id] !== undefined) return row;
        const value = optimistic.mcp[row.name];
        return value === undefined ? row : { ...row, enabled: value };
      }),
    [snapshot, pending, optimistic.mcp],
  );
  const toolRows = useMemo(
    () =>
      buildToolRows(snapshot, pending).map((row) => {
        if (pending[row.id] !== undefined) return row;
        const value = optimistic.tools[row.unit];
        return value === undefined ? row : { ...row, enabled: value };
      }),
    [snapshot, pending, optimistic.tools],
  );

  const applyOptimistic = useCallback(
    (items: Array<{ kind: "skill" | "mcp" | "tool"; name: string }>) => {
      setOptimistic((prev) => {
        const skills = { ...prev.skills };
        const mcp = { ...prev.mcp };
        const tools = { ...prev.tools };
        for (const item of items) {
          if (item.kind === "skill") {
            skills[item.name] = true;
            continue;
          }
          if (item.kind === "tool") {
            // rank 的 name 是插件展示名；行按单元 id 记，先解析回快照单元。
            const unit = snapshot.tools.find((candidate) => candidate.name === item.name) ?? snapshot.tools.find((candidate) => candidate.unit === item.name);
            if (unit !== undefined) tools[unit.unit] = true;
            continue;
          }
          // rank 的 name 是 serverName；composer 行名对项目条目用的是 key，
          // 因此先按 serverName / key 在快照里解析出行名。
          const server =
            snapshot.servers.find((candidate) => candidate.serverName === item.name) ?? snapshot.servers.find((candidate) => candidate.key === item.name);
          mcp[server?.key ?? item.name] = true;
        }
        return { skills, mcp, tools };
      });
    },
    [snapshot.servers, snapshot.tools],
  );

  useEffect(() => {
    setPending({});
  }, [snapshot]);

  const toggle = useCallback(
    async (row: Row) => {
      const next = !row.enabled;
      setPending((prev) => ({ ...prev, [row.id]: next }));
      setBusy((prev) => ({ ...prev, [row.id]: true }));
      setError(undefined);
      try {
        if (row.kind === "skill") {
          const result = await api.skills.setSessionEnabled({ name: row.name, enabled: next });
          if (!result.ok) throw new Error(result.errors.join("; "));
        } else if (row.kind === "mcp") {
          await api.mcp.setSessionEnabled({ target: row.target, kind: row.writeKind, enabled: next });
        } else {
          // Tools：一条 RPC 关掉该插件全部工具（宿主重算 restrict deny 名单）。
          await api.tools.setSessionEnabled({ units: [row.unit], enabled: next });
        }
      } catch (err) {
        setPending((prev) => ({ ...prev, [row.id]: !next }));
        setError(String(err instanceof Error ? err.message : err));
      } finally {
        setBusy((prev) => {
          const copy = { ...prev };
          delete copy[row.id];
          return copy;
        });
        refresh();
      }
    },
    [api, refresh, setError],
  );

  /**
   * 手动复核单个工具单元：只对 Tools 行生效（`tools.retry` 幂等、只补差集）。
   * 结果状态由随后的 `refresh()` 从 `tools.list` 重新投影。
   */
  const retryRestriction = useCallback(
    async (row: Row) => {
      if (row.kind !== "tool") return;
      setBusy((prev) => ({ ...prev, [row.id]: true }));
      setError(undefined);
      try {
        await api.tools.retry({});
      } catch (err) {
        setError(String(err instanceof Error ? err.message : err));
      } finally {
        setBusy((prev) => {
          const copy = { ...prev };
          delete copy[row.id];
          return copy;
        });
        refresh();
      }
    },
    [api, refresh, setError],
  );

  return {
    snapshot,
    loading,
    error,
    refresh,
    skillRows,
    mcpRows,
    toolRows,
    pending,
    busy,
    toggle,
    retryRestriction,
    applyOptimistic,
  };
}

// ---------------------------------------------------------------------------
// 首屏入口：挂在首屏行右端（conversation.hero.options，v18 落地）
//
// 设计（Figma v16 样式 + v17 图标 E 套）：
//   - 与 workspace chip /「标准模式」同族：12px、无外底、无边框、无分隔线，
//     24px 高（首屏行维持 26px，不再被入口撑高）；hover 才出单项浅底；
//   - 内容：「书 Skills 数 / MCP 官方标 数 / 扳手 Tools 数 + ✦ + 滑杆」，
//     计数项各是独立 24px 目标；
//   - 点击计数项 → 居中弹窗（背景模糊，落在对应 Tab），滑杆 → 配置弹窗；
//   - ✦ 仍是「能力决策」手动入口，结果面板沿用 v13（fixed 落在输入卡下方）。
// hero 相位之外（active / settling）整行消失、组件卸载；入口内部的相位判断
// 仍保留，用于结果面板与弹窗的挂载判定。
// ---------------------------------------------------------------------------

export function ComposerCapabilityEntry(props: ComposerCapabilityEntryProps) {
  const { api, onManage } = props;
  const slot = props.slotProps;
  if (slot !== undefined && typeof slot.useInput === "function") {
    return <EntryWithSubscribedDraft api={api} onManage={onManage} slotProps={slot} useInput={slot.useInput} />;
  }
  return <EntryBody api={api} onManage={onManage} slotProps={slot} slotDraft={undefined} />;
}

/**
 * 槽 standardProps 可用分支：`useInput` 是订阅式 hook，草稿变化即重渲染。
 * 单独成组件是为了避免在 props 形态切换时改变 EntryBody 的 hooks 顺序。
 */
function EntryWithSubscribedDraft({
  api,
  onManage,
  slotProps,
  useInput,
}: {
  api: CapabilityPanelApi;
  onManage?: (domain?: PanelDomain) => void;
  slotProps: HeroSlotProps;
  useInput: NonNullable<HeroSlotProps["useInput"]>;
}) {
  const draft = useInput((state: any) => (typeof state?.draft === "string" ? state.draft : ""));
  return <EntryBody api={api} onManage={onManage} slotProps={slotProps} slotDraft={draft} />;
}

function EntryBody({
  api,
  onManage,
  slotProps,
  slotDraft,
}: {
  api: CapabilityPanelApi;
  onManage?: (domain?: PanelDomain) => void;
  slotProps?: HeroSlotProps;
  /** 订阅式草稿（`useInput`）；`undefined` = 宿主的标准套件不可用。 */
  slotDraft: string | undefined;
}) {
  const { ref, phase } = useConversationPhase();
  const isHero = phase === "hero";
  const workspace = useWorkspaceLabel(api);
  const controller = useCapabilityController(api, workspace, isHero);
  const derive = useDeriveMode(api, isHero);
  const rect = useComposerCardRect(isHero, ref);
  const [modalOpen, setModalOpen] = useState(false);
  // 弹窗初始 Tab：点哪个域的 icon 就落到哪个 Tab；滑杆沿用上次（默认 Skills）。
  const [modalTab, setModalTab] = useState<TabId>("skills");
  const contentRef = useRef<HTMLDivElement | null>(null);
  const entryRef = useRef<HTMLDivElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLDivElement | null>(null);

  // 草稿三级降级：useInput（已订阅）→ input.draft（点时刻）→ DOM 兜底。
  const staticDraft = typeof slotProps?.input?.draft === "string" ? slotProps.input.draft : undefined;
  const dom = useDomDraftReader(ref, slotDraft === undefined && staticDraft === undefined);
  const rawDraft = slotDraft !== undefined ? slotDraft : staticDraft !== undefined ? staticDraft : dom.draft;
  const draft = rawDraft === undefined ? undefined : cleanDraft(rawDraft);

  const jevConfig = useJevConfig(api);
  // 相位兜底：从 active 回到 hero（组件不卸载）时重读一次配置，覆盖外壳未派发
  // 配置事件 / 配置页与本组件不同挂载期的遗漏。首次进入 hero（初始 undefined
  // → "hero"）由挂载时加载覆盖，不重复请求。
  const lastPhaseRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const previous = lastPhaseRef.current;
    lastPhaseRef.current = phase;
    if (previous !== undefined && previous !== "hero" && phase === "hero") jevConfig.refreshSilently();
  }, [phase, jevConfig.refreshSilently]);
  // 三域能力单元总数（Tools 按插件计；用于「N 个能力」与决策面板估算分母）。
  const totalCapabilities = controller.skillRows.length + controller.mcpRows.length + controller.toolRows.length;
  // 冷会话技能走宿主排队应用（架构 §8.6），不按 canToggleInSession 置灰，
  // 因此这里只把「外部不可 restrict 实例 / 锁定插件」从可切换集合里排除。
  const switchableCapabilities =
    controller.skillRows.length +
    controller.mcpRows.filter((row) => !row.locked).length +
    controller.toolRows.filter((row) => !row.disabled).length;
  const returnFocusToEntry = useCallback((returnFocus: boolean) => {
    if (!returnFocus) return;
    requestAnimationFrame(() => {
      entryRef.current?.querySelector<HTMLButtonElement>(".skp-dock-entry-decision")?.focus();
    });
  }, []);
  const decision = useDecision({
    api,
    enabled: isHero,
    draft,
    isComposing: dom.isComposing,
    config: jevConfig.state,
    reloadConfig: jevConfig.reload,
    capabilitiesReady: !controller.loading && totalCapabilities > 0 && switchableCapabilities > 0,
    onManage,
    onRefreshCapabilities: controller.refresh,
    onOptimisticApplied: controller.applyOptimistic,
    onClosed: returnFocusToEntry,
  });

  // 手动触发的评分态把焦点移到面板标题（自动触发不移动焦点）。
  const previousPhaseRef = useRef<DecisionPhase | undefined>(undefined);
  useEffect(() => {
    const currentPhase = decision.state?.phase;
    const wasInactive = previousPhaseRef.current === undefined;
    previousPhaseRef.current = currentPhase;
    if (!wasInactive || currentPhase === undefined) return;
    if (decision.state?.origin !== "manual") return;
    requestAnimationFrame(() => titleRef.current?.focus());
  }, [decision.state]);

  const configured = jevConfig.state.status === "ready" && jevConfig.state.view.hasApiKey;
  const autoOff = jevConfig.state.status === "ready" && !jevConfig.state.view.autoTrigger.enabled;

  let entryDisabled = false;
  let entryGuide = jevConfig.state.status === "ready" && !configured;
  let entryTooltip = configured
    ? autoOff
      ? "自动触发默认关闭 · 可在 Jev 模型 Tab 开启"
      : "根据输入框草稿，为 Skills、MCP 与 Tools 打分并勾选相关能力（仅当前会话）"
    : "尚未配置 Jev 模型，点击去配置";
  if (decision.state?.phase === "applying") {
    entryDisabled = true;
    entryGuide = false;
    entryTooltip = "正在应用所选能力";
  } else if (decision.state?.phase === "loading") {
    entryDisabled = true;
    entryGuide = false;
    entryTooltip = "正在评分，请稍候";
  } else if (jevConfig.state.status === "loading") {
    entryDisabled = true;
    entryGuide = false;
    entryTooltip = "正在读取 Jev 配置…";
  } else if (controller.loading) {
    entryDisabled = true;
    entryGuide = false;
    entryTooltip = "正在加载本会话能力…";
  } else if (draft === undefined) {
    entryDisabled = true;
    entryGuide = false;
    entryTooltip = "无法读取输入框内容";
  } else if (draft === "") {
    entryDisabled = true;
    entryGuide = false;
    entryTooltip = "先在输入框写下你要做的事";
  } else if (totalCapabilities === 0) {
    entryDisabled = true;
    entryGuide = false;
    entryTooltip = "当前会话没有可评分的 Skills / MCP / Tools";
  } else if (switchableCapabilities === 0) {
    entryDisabled = true;
    entryGuide = false;
    entryTooltip = "当前会话没有可切换的能力";
  } else if (jevConfig.state.status === "error") {
    entryGuide = false;
    entryTooltip = "读取 Jev 配置失败，点击查看详情";
  }

  const onEntryClick = () => {
    if (entryDisabled) return;
    if (jevConfig.state.status === "error") {
      decision.startConfigError();
      return;
    }
    if (jevConfig.state.status !== "ready") return;
    if (!jevConfig.state.view.hasApiKey) {
      onManage?.("jev");
      return;
    }
    decision.start();
  };

  // 弹窗关闭：状态复位 + 焦点还给入口。
  const closeModal = useCallback(() => {
    setModalOpen(false);
    requestAnimationFrame(() => entryRef.current?.querySelector<HTMLButtonElement>(".skp-dock-entry-config")?.focus());
  }, []);

  // 相位切走（hero → active）时关闭弹窗，避免弹层残留在对话页。
  useEffect(() => {
    if (!isHero) setModalOpen(false);
  }, [isHero]);

  // 弹窗 a11y：Esc 关闭 + Tab 焦点圈定在弹窗内（capture，避免被宿主输入框快捷键抢走）。
  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeModal();
        return;
      }
      if (event.key !== "Tab") return;
      const root = modalRef.current;
      if (root === null) return;
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((node) => node.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    const frame = requestAnimationFrame(() => {
      modalRef.current?.querySelector<HTMLButtonElement>(".skp-dock-modal-close")?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [modalOpen, closeModal]);

  // 入口三域计数（已启用数；加载中显示 —）。
  const skillsOn = controller.skillRows.filter((row) => row.enabled).length;
  const mcpOn = controller.mcpRows.filter((row) => row.enabled).length;
  const toolsOn = controller.toolRows.filter((row) => row.enabled).length;
  const countsLoading = controller.loading && totalCapabilities === 0;
  const countText = (value: number) => (countsLoading ? "—" : String(value));
  const countTitle = (label: string, on: number, total: number) => `${label}：已启用 ${on} / ${total} · 点击配置本会话能力`;

  const viewportHeight = typeof window === "undefined" ? 900 : window.innerHeight;
  const decisionStyle =
    rect === undefined
      ? undefined
      : (() => {
          const maxHeight = Math.max(180, Math.min(decision.state !== undefined ? 560 : 360, viewportHeight - rect.top - 24));
          return { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, maxHeight: `${maxHeight}px` };
        })();

  return (
    <div ref={ref} className="skp-dock-entry-host">
      {isHero && (
        <div ref={entryRef} className="skp-dock-entry" role="group" aria-label="本会话能力">
          {derive.info?.derived !== undefined ? (
            <span
              className="skp-derive-static skp-derive-static-hero"
              title="派生会话：创建时的继承方式已固定，本页修改只影响本会话"
            >
              {derivedShortLabel(derive.info.derived)}
            </span>
          ) : (
            <DeriveModeSelect
              variant="hero"
              value={derive.info?.mode ?? "session"}
              loading={derive.loading}
              pending={derive.pending}
              title={derive.error ?? undefined}
              threshold={derive.threshold}
              onChange={(mode) => void derive.setMode(mode)}
            />
          )}
          <button
            type="button"
            className="skp-dock-entry-item"
            title={countTitle("Skills", skillsOn, controller.skillRows.length)}
            aria-label={`配置 Skills：已启用 ${skillsOn} / ${controller.skillRows.length}`}
            onClick={() => {
              setModalTab("skills");
              setModalOpen(true);
            }}
          >
            <span className="skp-dock-entry-icon">
              <EntrySkillIcon />
            </span>
            <span className="skp-dock-entry-count">{countText(skillsOn)}</span>
          </button>
          <button
            type="button"
            className="skp-dock-entry-item"
            title={countTitle("MCP", mcpOn, controller.mcpRows.length)}
            aria-label={`配置 MCP：已启用 ${mcpOn} / ${controller.mcpRows.length}`}
            onClick={() => {
              setModalTab("mcp");
              setModalOpen(true);
            }}
          >
            <span className="skp-dock-entry-icon">
              <EntryMcpIcon />
            </span>
            <span className="skp-dock-entry-count">{countText(mcpOn)}</span>
          </button>
          <button
            type="button"
            className="skp-dock-entry-item"
            title={countTitle("Tools", toolsOn, controller.toolRows.length)}
            aria-label={`配置 Tools：已启用 ${toolsOn} / ${controller.toolRows.length}`}
            onClick={() => {
              setModalTab("tools");
              setModalOpen(true);
            }}
          >
            <span className="skp-dock-entry-icon">
              <EntryToolIcon />
            </span>
            <span className="skp-dock-entry-count">{countText(toolsOn)}</span>
          </button>
          <button
            type="button"
            className="skp-dock-entry-btn skp-dock-entry-decision"
            title={entryTooltip}
            aria-label="能力决策"
            aria-disabled={entryDisabled ? true : undefined}
            onClick={onEntryClick}
          >
            <DecisionStarIcon />
            {entryGuide && <i className="skp-dock-entry-guide-dot" aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="skp-dock-entry-btn skp-dock-entry-config"
            title="配置本会话能力"
            aria-label="配置本会话能力"
            onClick={() => setModalOpen(true)}
          >
            <SlidersIcon />
          </button>
        </div>
      )}
      {isHero && decision.state !== undefined && decisionStyle !== undefined && (
        <div ref={contentRef} className="skp-dock-fixed" style={decisionStyle}>
          <DecisionPanel
            state={decision.state}
            config={jevConfig.state}
            draft={draft}
            estimateTotal={totalCapabilities}
            titleRef={titleRef}
            onClose={decision.close}
            onCancel={decision.cancelScoring}
            onRescore={decision.rescore}
            onRetry={decision.retry}
            onGoConfig={decision.goConfig}
            onThreshold={decision.setThreshold}
            onToggle={decision.toggleItem}
            onApply={decision.apply}
          />
          {decision.toast !== undefined && (
            <div className={`skp-decision-toast skp-decision-toast-${decision.toast.tone}`} role="status">
              {decision.toast.text}
            </div>
          )}
        </div>
      )}
      {isHero && modalOpen && (
        <div
          className="skp-dock-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
        >
          <div ref={modalRef} className="skp-dock-modal" role="dialog" aria-modal="true" aria-label="本会话能力">
            <CapabilityPanel
              mode="modal"
              api={api}
              initialTab={modalTab}
              onTabChange={setModalTab}
              loading={controller.loading}
              error={controller.error}
              snapshot={controller.snapshot}
              skillRows={controller.skillRows}
              mcpRows={controller.mcpRows}
              toolRows={controller.toolRows}
              pending={controller.pending}
              busy={controller.busy}
              onToggle={(row) => void controller.toggle(row)}
              onRefresh={controller.refresh}
              onCollapse={closeModal}
              onRetry={controller.refresh}
              onRetryRow={(row) => void controller.retryRestriction(row)}
            />
          </div>
        </div>
      )}
      <span className="skp-sr-only" role="status" aria-live="polite">
        {decision.liveMessage}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 会话内整页：conversation.view 的「能力」Tab
// ---------------------------------------------------------------------------

export function SessionCapabilityView({
  apiFor,
  sessionId: initialSessionId,
}: {
  apiFor: (sessionId: string | undefined) => CapabilityPanelApi;
  sessionId?: string;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [sessionId, setSessionId] = useState<string | undefined>(initialSessionId);

  // `conversation.view` 的渲染参数只带 inspectCall/openView 等，没有 sessionId；
  // 这里从外层会话容器（[data-conversation-session]）补读一次，确保 api 绑定到
  // 当前会话（composerApiFor(sessionId)），避免退化成「当前工作区第一项」。
  useEffect(() => {
    if (sessionId !== undefined) return;
    const host = rootRef.current?.closest("[data-conversation-session]");
    const value = host?.getAttribute("data-conversation-session");
    if (typeof value === "string" && value !== "") setSessionId(value);
  }, [sessionId]);

  // 外壳若复用实例只替换 props，也要跟随切换会话。
  useEffect(() => {
    if (initialSessionId !== undefined) setSessionId(initialSessionId);
  }, [initialSessionId]);

  // 「能力」Tab 是管理页，不需要对话输入框：挂载期间给会话容器加类，
  // 由 CSS 隐藏 [data-composer-seat]；切回其它 Tab（组件卸载）即恢复。
  useEffect(() => {
    const host = rootRef.current?.closest("[data-conversation-content]");
    if (!(host instanceof HTMLElement)) return;
    host.classList.add("skp-cap-view-host");
    return () => {
      host.classList.remove("skp-cap-view-host");
    };
  }, []);

  const api = useMemo(() => apiFor(sessionId), [apiFor, sessionId]);
  const workspace = useWorkspaceLabel(api);
  const controller = useCapabilityController(api, workspace, true);
  return (
    <div ref={rootRef} className="skp-cap-view" data-capability-view-session={sessionId ?? ""}>
      <div className="skp-cap-view-inner">
        <CapabilityPanel
          mode="view"
          api={api}
          loading={controller.loading}
          error={controller.error}
          snapshot={controller.snapshot}
          skillRows={controller.skillRows}
          mcpRows={controller.mcpRows}
          toolRows={controller.toolRows}
          pending={controller.pending}
          busy={controller.busy}
          onToggle={(row) => void controller.toggle(row)}
          onRefresh={controller.refresh}
          onCollapse={() => undefined}
          onRetry={controller.refresh}
          onRetryRow={(row) => void controller.retryRestriction(row)}
        />
      </div>
    </div>
  );
}
