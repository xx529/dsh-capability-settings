/**
 * 能力可见性（v21）三域共用的展示与编辑组件。
 *
 * 契约：`notes/redesign/visibility-contract.md` §4 / §6。
 * - 可见性是**全局唯一控制**（按工作区），只有全局视图能改：
 *   `mode`（全部 / 指定 / 不可见）+ `workspaces[项目根]`（可见 + 默认开/关）。
 * - 每工作区默认开/关是「该工作区的初始默认」，工作区视图仍可再覆盖（三态），
 *   会话显式开关优先级最高；这些更下层逻辑不在本文件。
 * - 行内标签 / 默认摘要吃宿主投影的 `visibilityMode` / `visibleWorkspaceCount`；
 *   缺省（旧宿主）时用 `overrides.globalGet().visibility` 自行计算。
 *
 * 存储与 RPC：`overrides.globalGet` 读 `visibility`，`overrides.setVisibility`
 * 提交**整份** workspaces 映射（key = 项目根，与 workspaces[].path 原样对应）。
 *
 * @module dsh-capability-settings/client/visibility
 */
import type { ReactNode } from "react";
import type { CapabilityPanelApi, ClientCapabilityDomain, ClientCapabilityVisibility, ClientGlobalOverrides, ClientOverrides, ClientVisibilityMode, ClientVisibilitySets } from "./api.js";
/** 面板里工作区选项的最小形状（与 scope-chain / panel 的 projects 一致）。 */
export interface VisibilityWorkspace {
    path: string;
    title?: string;
}
/** 空可见性集合（旧宿主 / v1 全局文件缺省）。 */
export declare const EMPTY_VISIBILITY_SETS: ClientVisibilitySets;
/**
 * v21.2：可见性 / 每工作区默认的**生效范围**说明（用户要求确认语义）。
 * 改动只影响新建对话；已有对话保持原状态（会话「能力」Tab 可单独调整）。
 */
export declare const VISIBILITY_EFFECT_NOTE = "\u53EF\u89C1\u6027\u4E0E\u9ED8\u8BA4\u6539\u52A8\u53EA\u5BF9\u65B0\u5EFA\u5BF9\u8BDD\u751F\u6548\uFF1B\u5DF2\u6709\u5BF9\u8BDD\u4FDD\u6301\u539F\u72B6\u6001\uFF0C\u53EF\u5728\u4F1A\u8BDD\u300C\u80FD\u529B\u300DTab \u5355\u72EC\u8C03\u6574";
/**
 * 防御性读取全局层（旧宿主 / 测试夹具可能没有 `overrides.globalGet`）：
 * 失败返回 undefined，调用方按「全部可见 / 空名单」降级。
 */
export declare function safeGlobalGet(api: CapabilityPanelApi): Promise<ClientGlobalOverrides | undefined>;
/** 防御性读取项目 overrides（旧宿主 / 测试夹具可能没有 `overrides.get`）。 */
export declare function safeOverridesGet(api: CapabilityPanelApi): Promise<ClientOverrides | undefined>;
/** 工作区展示名：优先 title，其次目录 basename。 */
export declare function visibilityWorkspaceTitle(workspace: VisibilityWorkspace): string;
/** 取某个能力的可见性配置（不存在 = 未配置 ⇒ 全部可见、走兜底默认）。 */
export declare function visibilityEntryOf(sets: ClientVisibilitySets | undefined, domain: ClientCapabilityDomain, key: string): ClientCapabilityVisibility | undefined;
/** 可见性模式（缺省 = all，兼容旧宿主 / v1 文件）。 */
export declare function visibilityModeOf(entry: ClientCapabilityVisibility | undefined): ClientVisibilityMode;
/**
 * 某工作区是否可见（与宿主 `visibleIn` 同构，v1.22.3：新工作区缺省可见）。
 *
 * 只看该工作区显式的 `visible:false`；旧 `mode` 是保存时已知工作区的汇总标签，
 * 不再让未列出的新增工作区默认不可见。
 */
export declare function isWorkspaceVisible(entry: ClientCapabilityVisibility | undefined, workspacePath: string): boolean;
/** 可见的工作区数（含未列出、按缺省可见的新工作区）；`workspaces` 缺省时用配置里显式出现的 key。 */
export declare function visibleWorkspaceCountOf(entry: ClientCapabilityVisibility | undefined, workspaces: VisibilityWorkspace[]): number;
/**
 * 有效可见范围的展示模式：按**当前已知工作区**逐一行判定后汇总
 * （全可见 ⇒ all / 全不可见 ⇒ none / 其余 ⇒ selected）。
 *
 * 与存储的 `mode` 可能不同：新增工作区默认可见，会让旧的 none/selected 快照
 * 在展示上变成「部分可见」；只有真正的显式 `visible:false` 才让某工作区不可见。
 */
export declare function effectiveVisibilityModeOf(entry: ClientCapabilityVisibility | undefined, workspaces: VisibilityWorkspace[]): ClientVisibilityMode;
/**
 * 能力是否「不可见」（行尾默认开关应禁用 + 标「不可见 · 不参与默认」）：
 * 当前已知工作区里没有任何一个可见（新工作区缺省可见）。
 */
export declare function isInvisibleCapability(entry: ClientCapabilityVisibility | undefined, workspaces: VisibilityWorkspace[]): boolean;
/**
 * 行级不可见判定：有可见性条目 + 当前工作区列表时以逐工作区判定为准
 * （v1.22.3：宿主投影的 `visibilityMode` / `visibleWorkspaceCount` 是保存时
 * 快照的汇总，不能代表新增工作区的缺省可见）；缺省时回落宿主行字段。
 */
export declare function isRowInvisible(row: {
    visibilityMode?: ClientVisibilityMode;
    visibleWorkspaceCount?: number;
    disabledByVisibility?: boolean;
}, entry: ClientCapabilityVisibility | undefined, workspaces: VisibilityWorkspace[]): boolean;
/** 某工作区的默认开/关：显式 defaultEnabled 优先，否则走兜底 `!globalOff`。 */
export declare function workspaceDefaultOf(entry: ClientCapabilityVisibility | undefined, workspacePath: string, globalOff: boolean): boolean;
/**
 * v1.20：某工作区是否标记了「不参与 Jev 判断」。
 * 缺省 / 旧宿主 / 旧数据 = false（参与）。
 */
export declare function workspaceJevExcludedOf(entry: ClientCapabilityVisibility | undefined, workspacePath: string): boolean;
/** 全局视图行内的 Jev 摘要：显式标记不参与的工作区数（缺省 0）。 */
export declare function jevExcludedCountOf(entry: ClientCapabilityVisibility | undefined): number;
/** 全局视图行内的默认摘要（只在可见工作区上统计；不可见时 undefined）。 */
export declare function defaultSummaryOf(entry: ClientCapabilityVisibility | undefined, workspaces: VisibilityWorkspace[], globalOff: boolean): {
    on: number;
    off: number;
} | undefined;
/** 详情一行式可见范围摘要（v21 UX 修订：详情不再内联表格/分段）。 */
export declare function visibilitySummaryText(entry: ClientCapabilityVisibility | undefined, workspaces: VisibilityWorkspace[], globalOff: boolean): string;
/** 工作区视图的「跟随全局默认 / 已覆盖」状态。 */
export type WorkspaceOverrideState = "inherit" | "on" | "off";
/** 从项目 overrides 判断某能力在本工作区是否有显式默认覆盖。 */
export declare function workspaceOverrideOf(overrides: ClientOverrides | undefined, domain: ClientCapabilityDomain, key: string): WorkspaceOverrideState;
/** 行内可见性标签（全部工作区 / 指定 N / 不可见）。 */
export declare function VisibilityBadge({ entry, workspaces, mode, count, }: {
    entry?: ClientCapabilityVisibility;
    workspaces: VisibilityWorkspace[];
    /** 宿主投影的 visibilityMode 优先（全局视图）。 */
    mode?: ClientVisibilityMode;
    /** 宿主投影的 visibleWorkspaceCount 优先。 */
    count?: number;
}): ReactNode;
/** 行内「默认：N 开 / M 关」摘要 + 可见性标签（三域行 meta 区共用）。 */
export declare function VisibilityRowMeta({ entry, workspaces, globalOff, mode, count, invisible, summaryClassName, }: {
    entry?: ClientCapabilityVisibility;
    workspaces: VisibilityWorkspace[];
    globalOff: boolean;
    mode?: ClientVisibilityMode;
    count?: number;
    /** 行级不可见（宿主字段优先）：不可见时不展示「默认 N 开/M 关」摘要。 */
    invisible?: boolean;
    summaryClassName?: string;
}): ReactNode;
/**
 * 详情「可见范围」摘要 + 编辑入口（全局视图用；v21 UX 修订）。
 *
 * 详情不再内联分段控件与工作区表格（太长、把详情裁掉），只保留一行摘要：
 * 「可见范围：全部工作区 · 默认：N 开 / M 关」；模式与每工作区默认都在
 * 「编辑可见范围」弹层里配置（弹层内已有分段 + 表格）。
 */
export declare function VisibilityDetailFields({ api, domain, capabilityKey, name, entry, workspaces, globalOff, onSaved, summaryOnly, }: {
    api: CapabilityPanelApi;
    domain: ClientCapabilityDomain;
    /** 可见性存储 key：skills=name / mcp=serverName / tools=unit。 */
    capabilityKey: string;
    /** 展示名（弹层标题用）。 */
    name: string;
    entry?: ClientCapabilityVisibility;
    workspaces: VisibilityWorkspace[];
    /** 兜底默认：名字在全局默认关闭名单里。 */
    globalOff: boolean;
    /** 保存成功后回调（面板重拉列表 + 全局层）。 */
    onSaved: () => void;
    /**
     * v22：只渲染「可见范围」摘要（编辑入口在详情状态条外层，见 VisibilityEditControl）；
     * 默认 false = 摘要 + 编辑按钮（保持旧调用方行为）。
     */
    summaryOnly?: boolean;
}): ReactNode;
/**
 * v22：全局条目的「编辑可见范围」外层入口（详情状态条右侧，不用先展开元数据面板）。
 *
 * 只渲染一个胶囊按钮（tooltip = 可见范围摘要）+ 保存成功回调；摘要本身仍在
 * 元数据面板的「可见范围」行（`VisibilityDetailFields summaryOnly`）。
 */
export declare function VisibilityEditControl({ api, domain, capabilityKey, name, entry, workspaces, globalOff, onSaved, }: {
    api: CapabilityPanelApi;
    domain: ClientCapabilityDomain;
    capabilityKey: string;
    name: string;
    entry?: ClientCapabilityVisibility;
    workspaces: VisibilityWorkspace[];
    globalOff: boolean;
    onSaved: () => void;
}): ReactNode;
/**
 * 可见范围编辑弹层（v21.1；v1.20 加「参与 Jev」列）：
 * - **没有模式分段**：模式在保存时由行状态推导（全可见 ⇒ all；全不可见 ⇒ none；
 *   其余 ⇒ selected）；新工作区语义在说明文案里说清。
 * - 工作区表格：每行 [可见 checkbox] + [默认开/关] + [参与 Jev switch]；表头的
 *   「全选/全不选」「全部默认开/关」是批量切换按钮（默认列只作用于可见行）。
 * - **Jev 开关即时保存**：每次切换单独调 `overrides.setJevExcluded`，失败在弹层内
 *   可见报错；其余列仍走「保存」按钮（dirty 判定不含 Jev）。
 * - 固定 footer + dirty 态（无改动时保存置灰且不发 RPC）。
 * - 冲突决策：保存返回 `code:"visibility-conflicts"` 时弹二级确认框
 *   （取消 / 保留工作区配置 keep / 清除工作区的开启配置 clear 后重试）。
 */
export declare function VisibilityModal({ api, domain, capabilityKey, name, entry, workspaces, globalOff, onClose, onSaved, onPersisted, }: {
    api: CapabilityPanelApi;
    domain: ClientCapabilityDomain;
    capabilityKey: string;
    name: string;
    entry?: ClientCapabilityVisibility;
    workspaces: VisibilityWorkspace[];
    globalOff: boolean;
    onClose: () => void;
    onSaved: () => void;
    /**
     * v1.20：Jev 开关即时保存成功后的刷新回调（**不关闭弹层**）。
     * 包装层把 `onSaved` 传进来；批量保存仍用 `onSaved`（关闭 + 刷新）。
     */
    onPersisted?: () => void;
}): import("react").JSX.Element;
