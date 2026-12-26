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
import type { CapabilityPanelApi, ClientMcpRuntimeServer, ClientMcpServer, ClientPromptFile, ClientSkillSummary, ClientToolsUnit, SessionBulkAction, SessionBulkDomain, SessionBulkFailure } from "./api.js";
import { type MountInfo } from "./mcp-common.js";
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
    hiddenCounts: {
        skills: number;
        mcp: number;
        tools: number;
    };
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
    restriction?: {
        state: "applied" | "pending" | "skipped" | "failed";
        error?: string;
    };
}
export type Row = SkillRow | McpRow | ToolRow;
/** 来源筛选分组。 */
export type SourceGroup = "global" | "project" | "host" | "plugin" | "external";
/** 固定展示顺序（与卡片列表的分组顺序一致）。 */
export declare const SOURCE_GROUP_ORDER: SourceGroup[];
/** Tab 内的来源分组文案：Tools 的來源未识别单列「未识别」。 */
export declare function sourceGroupLabel(tab: TabId, group: SourceGroup): string;
/** 行来源 → 筛选分组。 */
export declare function sourceGroupOf(row: Row): SourceGroup;
/** Prompt 文件来源 → 筛选分组。 */
export declare function promptSourceGroup(file: ClientPromptFile): "global" | "project";
/** Prompt 文件是否可在首屏开关（与 PromptTab 的 toggleable 同口径）。 */
export declare function promptFileToggleable(file: ClientPromptFile): boolean;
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
    input?: {
        draft?: string;
    };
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
export declare function buildSkillRows(snapshot: CapabilitySnapshot, pending: Record<string, boolean>): SkillRow[];
export declare function buildMcpRows(snapshot: CapabilitySnapshot, pending: Record<string, boolean>): McpRow[];
/**
 * Tools 域行（v13 R3）：一个插件 = 一行；来源未识别合并成一个单元排最后。
 * `pending` 覆盖会话态（乐观回显 / 批量执行中）。
 */
export declare function buildToolRows(snapshot: CapabilitySnapshot, pending: Record<string, boolean>): ToolRow[];
export declare function CapabilityCard({ row, busy, onToggle, onRetry, }: {
    row: Row;
    busy: boolean;
    onToggle: () => void;
    /** `pending` / `failed` 状态的手动复核入口（工具卡片状态标签点击）。 */
    onRetry?: () => void;
}): import("react").JSX.Element;
/**
 * 会话能力弹层的四个域 Tab。
 *
 * `prompt`（v23）：首轮注入的指令文件；首屏可开关、会话内只读。
 * **不参与** Jev 能力决策，也不参与三域批量动作（`BULK_DOMAINS` 保持三域）。
 */
type TabId = "skills" | "mcp" | "tools" | "prompt";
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
export declare function CapabilityPanel(props: PanelProps & {
    initialTab?: TabId;
}): import("react").JSX.Element;
export declare function ComposerCapabilityEntry(props: ComposerCapabilityEntryProps): import("react").JSX.Element;
export declare function SessionCapabilityView({ apiFor, sessionId: initialSessionId, }: {
    apiFor: (sessionId: string | undefined) => CapabilityPanelApi;
    sessionId?: string;
}): import("react").JSX.Element;
export {};
