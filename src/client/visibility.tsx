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

import { useState } from "react";
import type { ReactNode } from "react";
import type {
  CapabilityPanelApi,
  ClientCapabilityDomain,
  ClientCapabilityVisibility,
  ClientGlobalOverrides,
  ClientOverrides,
  ClientSetVisibilityResult,
  ClientVisibilityConflict,
  ClientVisibilityMode,
  ClientVisibilitySets,
  ClientWorkspaceVisibility,
} from "./api.js";
import { Modal } from "./modal.js";

/** 面板里工作区选项的最小形状（与 scope-chain / panel 的 projects 一致）。 */
export interface VisibilityWorkspace {
  path: string;
  title?: string;
}

/** 空可见性集合（旧宿主 / v1 全局文件缺省）。 */
export const EMPTY_VISIBILITY_SETS: ClientVisibilitySets = { skills: {}, mcp: {}, tools: {} };

/**
 * v21.2：可见性 / 每工作区默认的**生效范围**说明（用户要求确认语义）。
 * 改动只影响新建对话；已有对话保持原状态（会话「能力」Tab 可单独调整）。
 */
export const VISIBILITY_EFFECT_NOTE =
  "可见性与默认改动只对新建对话生效；已有对话保持原状态，可在会话「能力」Tab 单独调整";

/**
 * 防御性读取全局层（旧宿主 / 测试夹具可能没有 `overrides.globalGet`）：
 * 失败返回 undefined，调用方按「全部可见 / 空名单」降级。
 */
export function safeGlobalGet(api: CapabilityPanelApi): Promise<ClientGlobalOverrides | undefined> {
  const overrides = api.overrides;
  if (overrides === undefined || typeof overrides.globalGet !== "function") return Promise.resolve(undefined);
  try {
    return Promise.resolve(overrides.globalGet()).catch(() => undefined);
  } catch {
    return Promise.resolve(undefined);
  }
}

/** 防御性读取项目 overrides（旧宿主 / 测试夹具可能没有 `overrides.get`）。 */
export function safeOverridesGet(api: CapabilityPanelApi): Promise<ClientOverrides | undefined> {
  const overrides = api.overrides;
  if (overrides === undefined || typeof overrides.get !== "function") return Promise.resolve(undefined);
  try {
    return Promise.resolve(overrides.get()).catch(() => undefined);
  } catch {
    return Promise.resolve(undefined);
  }
}

/** 工作区展示名：优先 title，其次目录 basename。 */
export function visibilityWorkspaceTitle(workspace: VisibilityWorkspace): string {
  if (workspace.title !== undefined && workspace.title.trim().length > 0) return workspace.title;
  const segments = workspace.path.split(/[\\/]/).filter((segment) => segment.length > 0);
  return segments[segments.length - 1] ?? workspace.path;
}

/** 取某个能力的可见性配置（不存在 = 未配置 ⇒ 全部可见、走兜底默认）。 */
export function visibilityEntryOf(
  sets: ClientVisibilitySets | undefined,
  domain: ClientCapabilityDomain,
  key: string,
): ClientCapabilityVisibility | undefined {
  return sets?.[domain]?.[key];
}

/** 可见性模式（缺省 = all，兼容旧宿主 / v1 文件）。 */
export function visibilityModeOf(entry: ClientCapabilityVisibility | undefined): ClientVisibilityMode {
  return entry?.mode ?? "all";
}

/**
 * 某工作区是否可见（与宿主 `visibleIn` 同构，v1.22.3：新工作区缺省可见）。
 *
 * 只看该工作区显式的 `visible:false`；旧 `mode` 是保存时已知工作区的汇总标签，
 * 不再让未列出的新增工作区默认不可见。
 */
export function isWorkspaceVisible(
  entry: ClientCapabilityVisibility | undefined,
  workspacePath: string,
): boolean {
  return entry?.workspaces?.[workspacePath]?.visible !== false;
}

/** 可见的工作区数（含未列出、按缺省可见的新工作区）；`workspaces` 缺省时用配置里显式出现的 key。 */
export function visibleWorkspaceCountOf(
  entry: ClientCapabilityVisibility | undefined,
  workspaces: VisibilityWorkspace[],
): number {
  const paths = workspaces.length > 0 ? workspaces.map((workspace) => workspace.path) : Object.keys(entry?.workspaces ?? {});
  return paths.filter((path) => isWorkspaceVisible(entry, path)).length;
}

/**
 * 有效可见范围的展示模式：按**当前已知工作区**逐一行判定后汇总
 * （全可见 ⇒ all / 全不可见 ⇒ none / 其余 ⇒ selected）。
 *
 * 与存储的 `mode` 可能不同：新增工作区默认可见，会让旧的 none/selected 快照
 * 在展示上变成「部分可见」；只有真正的显式 `visible:false` 才让某工作区不可见。
 */
export function effectiveVisibilityModeOf(
  entry: ClientCapabilityVisibility | undefined,
  workspaces: VisibilityWorkspace[],
): ClientVisibilityMode {
  if (entry === undefined) return "all";
  if (workspaces.length === 0) return visibilityModeOf(entry);
  const visible = visibleWorkspaceCountOf(entry, workspaces);
  if (visible === 0) return "none";
  if (visible === workspaces.length) return "all";
  return "selected";
}

/**
 * 能力是否「不可见」（行尾默认开关应禁用 + 标「不可见 · 不参与默认」）：
 * 当前已知工作区里没有任何一个可见（新工作区缺省可见）。
 */
export function isInvisibleCapability(
  entry: ClientCapabilityVisibility | undefined,
  workspaces: VisibilityWorkspace[],
): boolean {
  if (entry === undefined) return false;
  if (workspaces.length === 0) return visibilityModeOf(entry) === "none";
  return visibleWorkspaceCountOf(entry, workspaces) === 0;
}

/**
 * 行级不可见判定：有可见性条目 + 当前工作区列表时以逐工作区判定为准
 * （v1.22.3：宿主投影的 `visibilityMode` / `visibleWorkspaceCount` 是保存时
 * 快照的汇总，不能代表新增工作区的缺省可见）；缺省时回落宿主行字段。
 */
export function isRowInvisible(
  row: { visibilityMode?: ClientVisibilityMode; visibleWorkspaceCount?: number; disabledByVisibility?: boolean },
  entry: ClientCapabilityVisibility | undefined,
  workspaces: VisibilityWorkspace[],
): boolean {
  if (entry !== undefined) return isInvisibleCapability(entry, workspaces);
  if (row.disabledByVisibility === true) return true;
  if (row.visibilityMode === "none") return true;
  if (row.visibilityMode === "selected" && (row.visibleWorkspaceCount ?? 0) === 0) return true;
  return isInvisibleCapability(entry, workspaces);
}

/** 某工作区的默认开/关：显式 defaultEnabled 优先，否则走兜底 `!globalOff`。 */
export function workspaceDefaultOf(
  entry: ClientCapabilityVisibility | undefined,
  workspacePath: string,
  globalOff: boolean,
): boolean {
  const explicit = entry?.workspaces?.[workspacePath]?.defaultEnabled;
  return typeof explicit === "boolean" ? explicit : !globalOff;
}

/**
 * v1.20：某工作区是否标记了「不参与 Jev 判断」。
 * 缺省 / 旧宿主 / 旧数据 = false（参与）。
 */
export function workspaceJevExcludedOf(
  entry: ClientCapabilityVisibility | undefined,
  workspacePath: string,
): boolean {
  return entry?.workspaces?.[workspacePath]?.jevExcluded === true;
}

/** 全局视图行内的 Jev 摘要：显式标记不参与的工作区数（缺省 0）。 */
export function jevExcludedCountOf(entry: ClientCapabilityVisibility | undefined): number {
  if (entry === undefined) return 0;
  return Object.values(entry.workspaces ?? {}).filter((workspace) => workspace.jevExcluded === true).length;
}

/** 全局视图行内的默认摘要（只在可见工作区上统计；不可见时 undefined）。 */
export function defaultSummaryOf(
  entry: ClientCapabilityVisibility | undefined,
  workspaces: VisibilityWorkspace[],
  globalOff: boolean,
): { on: number; off: number } | undefined {
  if (isInvisibleCapability(entry, workspaces)) return undefined;
  const paths = workspaces.length > 0 ? workspaces.map((workspace) => workspace.path) : Object.keys(entry?.workspaces ?? {});
  let on = 0;
  let off = 0;
  for (const path of paths) {
    if (!isWorkspaceVisible(entry, path)) continue;
    if (workspaceDefaultOf(entry, path, globalOff)) on += 1;
    else off += 1;
  }
  return { on, off };
}

/** 详情一行式可见范围摘要（v21 UX 修订：详情不再内联表格/分段）。 */
export function visibilitySummaryText(
  entry: ClientCapabilityVisibility | undefined,
  workspaces: VisibilityWorkspace[],
  globalOff: boolean,
): string {
  const mode = effectiveVisibilityModeOf(entry, workspaces);
  const jevCount = jevExcludedCountOf(entry);
  const jevText = jevCount > 0 ? ` · Jev：${jevCount} 个工作区不参与` : "";
  if (mode === "none") return `可见范围：不可见（当前已知工作区均不可见；新增工作区默认可见）${jevText}`;
  const scopeText = mode === "selected" ? `指定 ${visibleWorkspaceCountOf(entry, workspaces)} 个工作区` : "全部工作区";
  const summary = defaultSummaryOf(entry, workspaces, globalOff);
  const base =
    summary === undefined
      ? `可见范围：${scopeText}`
      : `可见范围：${scopeText} · 默认：${summary.on} 开 / ${summary.off} 关`;
  return `${base}${jevText}`;
}

/** 工作区视图的「跟随全局默认 / 已覆盖」状态。 */
export type WorkspaceOverrideState = "inherit" | "on" | "off";

/** 从项目 overrides 判断某能力在本工作区是否有显式默认覆盖。 */
export function workspaceOverrideOf(
  overrides: ClientOverrides | undefined,
  domain: ClientCapabilityDomain,
  key: string,
): WorkspaceOverrideState {
  if (overrides === undefined) return "inherit";
  const enabledOf = (): string[] | undefined =>
    domain === "skills"
      ? overrides.enabledSkills
      : domain === "mcp"
        ? overrides.enabledMcp
        : overrides.enabledTools;
  const disabledOf = (): string[] | undefined =>
    domain === "skills" ? overrides.skills : domain === "mcp" ? overrides.mcp : overrides.tools;
  if (enabledOf()?.includes(key) === true) return "on";
  if (disabledOf()?.includes(key) === true) return "off";
  return "inherit";
}

/** 行内可见性标签（全部工作区 / 指定 N / 不可见）。 */
export function VisibilityBadge({
  entry,
  workspaces,
  mode,
  count,
}: {
  entry?: ClientCapabilityVisibility;
  workspaces: VisibilityWorkspace[];
  /** 宿主投影的 visibilityMode 优先（全局视图）。 */
  mode?: ClientVisibilityMode;
  /** 宿主投影的 visibleWorkspaceCount 优先。 */
  count?: number;
}): ReactNode {
  // v1.22.3：有当前工作区列表时按逐工作区判定汇总；宿主的 mode/count 是保存时
  // 快照的汇总（新工作区缺省可见后不再准确），仅在没有列表时兜底。
  const hasWorkspaces = workspaces.length > 0;
  const resolvedMode = hasWorkspaces ? effectiveVisibilityModeOf(entry, workspaces) : (mode ?? visibilityModeOf(entry));
  const resolvedCount = hasWorkspaces ? visibleWorkspaceCountOf(entry, workspaces) : (count ?? visibleWorkspaceCountOf(entry, workspaces));
  const label =
    resolvedMode === "none" ? "不可见" : resolvedMode === "selected" ? `指定 ${resolvedCount} 个工作区` : "全部工作区";
  const className = resolvedMode === "none" ? "skp-tag skp-tag-warn" : "skp-tag skp-tag-flat";
  const title =
    resolvedMode === "none"
      ? "当前已知工作区均不可见；新增工作区默认可见"
      : resolvedMode === "selected"
        ? `当前 ${resolvedCount} 个工作区可见；已有工作区的显式隐藏保持，新增工作区默认可见`
        : "全部工作区可见（可在可见范围里单独隐藏某个工作区）";
  return (
    <span className={className} title={title}>
      {label}
    </span>
  );
}

/** 行内「默认：N 开 / M 关」摘要 + 可见性标签（三域行 meta 区共用）。 */
export function VisibilityRowMeta({
  entry,
  workspaces,
  globalOff,
  mode,
  count,
  invisible,
  summaryClassName = "skp-vis-summary",
}: {
  entry?: ClientCapabilityVisibility;
  workspaces: VisibilityWorkspace[];
  globalOff: boolean;
  mode?: ClientVisibilityMode;
  count?: number;
  /** 行级不可见（宿主字段优先）：不可见时不展示「默认 N 开/M 关」摘要。 */
  invisible?: boolean;
  summaryClassName?: string;
}): ReactNode {
  const summary = invisible === true ? undefined : defaultSummaryOf(entry, workspaces, globalOff);
  return (
    <>
      <VisibilityBadge entry={entry} workspaces={workspaces} mode={mode} count={count} />
      {summary !== undefined && (
        <span
          className={summaryClassName}
          title="每个工作区的默认开/关（可在「可见范围」里按工作区设置；工作区仍可覆盖）"
        >
          默认：{summary.on} 开 / {summary.off} 关
        </span>
      )}
    </>
  );
}

/**
 * 详情「可见范围」摘要 + 编辑入口（全局视图用；v21 UX 修订）。
 *
 * 详情不再内联分段控件与工作区表格（太长、把详情裁掉），只保留一行摘要：
 * 「可见范围：全部工作区 · 默认：N 开 / M 关」；模式与每工作区默认都在
 * 「编辑可见范围」弹层里配置（弹层内已有分段 + 表格）。
 */
export function VisibilityDetailFields({
  api,
  domain,
  capabilityKey,
  name,
  entry,
  workspaces,
  globalOff,
  onSaved,
  summaryOnly = false,
}: {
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
}): ReactNode {
  const [open, setOpen] = useState(false);
  const summary = visibilitySummaryText(entry, workspaces, globalOff);
  return (
    <>
      <dt>可见范围</dt>
      <dd>
        <div className="skp-vis-detail-head">
          <span className="skp-vis-detail-summary" title={summary}>
            {summary}
          </span>
          {!summaryOnly && (
            <button type="button" className="skp-btn" onClick={() => setOpen(true)}>
              编辑可见范围
            </button>
          )}
        </div>
        <div className="skp-vis-tip">{VISIBILITY_EFFECT_NOTE}</div>
        {open && (
          <VisibilityModal
            api={api}
            domain={domain}
            capabilityKey={capabilityKey}
            name={name}
            entry={entry}
            workspaces={workspaces}
            globalOff={globalOff}
            onClose={() => setOpen(false)}
            onSaved={() => {
              setOpen(false);
              onSaved();
            }}
            onPersisted={onSaved}
          />
        )}
      </dd>
    </>
  );
}

/**
 * v22：全局条目的「编辑可见范围」外层入口（详情状态条右侧，不用先展开元数据面板）。
 *
 * 只渲染一个胶囊按钮（tooltip = 可见范围摘要）+ 保存成功回调；摘要本身仍在
 * 元数据面板的「可见范围」行（`VisibilityDetailFields summaryOnly`）。
 */
export function VisibilityEditControl({
  api,
  domain,
  capabilityKey,
  name,
  entry,
  workspaces,
  globalOff,
  onSaved,
}: {
  api: CapabilityPanelApi;
  domain: ClientCapabilityDomain;
  capabilityKey: string;
  name: string;
  entry?: ClientCapabilityVisibility;
  workspaces: VisibilityWorkspace[];
  globalOff: boolean;
  onSaved: () => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const summary = visibilitySummaryText(entry, workspaces, globalOff);
  return (
    <>
      <button
        type="button"
        className="skp-strip-meta-btn"
        title={`可见范围：${summary}（点击按工作区配置可见与默认开关）`}
        onClick={() => setOpen(true)}
      >
        编辑可见范围
      </button>
      {open && (
        <VisibilityModal
          api={api}
          domain={domain}
          capabilityKey={capabilityKey}
          name={name}
          entry={entry}
          workspaces={workspaces}
          globalOff={globalOff}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            onSaved();
          }}
          onPersisted={onSaved}
        />
      )}
    </>
  );
}

/** 单个工作区的编辑状态。 */
interface WorkspaceEditState {
  visible: boolean;
  /** undefined = 跟随兜底默认（不落盘 defaultEnabled）。 */
  defaultEnabled?: boolean;
}

/** 由现有配置初始化弹层状态。 */
function initEditState(
  entry: ClientCapabilityVisibility | undefined,
  workspaces: VisibilityWorkspace[],
): Record<string, WorkspaceEditState> {
  const state: Record<string, WorkspaceEditState> = {};
  for (const workspace of workspaces) {
    const explicit = entry?.workspaces?.[workspace.path]?.defaultEnabled;
    state[workspace.path] = {
      visible: isWorkspaceVisible(entry, workspace.path),
      ...(typeof explicit === "boolean" ? { defaultEnabled: explicit } : {}),
    };
  }
  return state;
}

/**
 * v1.20：初始化每个工作区的 Jev 参与状态（缺省 / 旧数据 = 参与）。
 * 与 `edit`（可见性/默认，批量保存）分开：Jev 切换是**即时保存**的独立状态，
 * 不受「保存」按钮的 dirty 判定影响。
 */
function initJevState(
  entry: ClientCapabilityVisibility | undefined,
  workspaces: VisibilityWorkspace[],
): Record<string, boolean> {
  const state: Record<string, boolean> = {};
  for (const workspace of workspaces) state[workspace.path] = workspaceJevExcludedOf(entry, workspace.path);
  return state;
}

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
export function VisibilityModal({
  api,
  domain,
  capabilityKey,
  name,
  entry,
  workspaces,
  globalOff,
  onClose,
  onSaved,
  onPersisted,
}: {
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
}) {
  const [edit, setEdit] = useState<Record<string, WorkspaceEditState>>(() => initEditState(entry, workspaces));
  /** 打开时的初始快照（用于 dirty 判定；弹层生命周期内不变）。 */
  const [initial] = useState(() => initEditState(entry, workspaces));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  /** v1.20：每个工作区的 Jev 参与状态（true = 不参与）；即时保存、独立于 dirty。 */
  const [jevExcluded, setJevExcluded] = useState<Record<string, boolean>>(() => initJevState(entry, workspaces));
  /** 正在保存 Jev 的工作区（行内禁用 + 文案「保存中…」）。 */
  const [jevSaving, setJevSaving] = useState<Record<string, boolean>>({});
  /** Jev 即时保存失败的可见反馈（不关闭弹层）。 */
  const [jevError, setJevError] = useState<string | undefined>(undefined);
  /** 冲突二级确认框的数据（非空 = 打开）；`conflictError` 是二级框内的错误位。 */
  const [conflict, setConflict] = useState<ClientVisibilityConflict[] | undefined>(undefined);
  const [conflictError, setConflictError] = useState<string | undefined>(undefined);

  const visibleOf = (path: string): boolean => edit[path]?.visible === true;
  const defaultOnOf = (path: string): boolean => edit[path]?.defaultEnabled ?? !globalOff;
  const jevExcludedOf = (path: string): boolean => jevExcluded[path] === true;
  /** 有 Jev 单条写入在飞：暂停批量保存，避免「整份 workspaces」覆盖刚写的标记。 */
  const anyJevSaving = Object.keys(jevSaving).length > 0;
  const visibleWorkspaces = workspaces.filter((workspace) => visibleOf(workspace.path));
  const allRowsVisible = workspaces.length > 0 && visibleWorkspaces.length === workspaces.length;
  const noRowsVisible = visibleWorkspaces.length === 0;

  /**
   * 保存时推导 mode（用户要求，v21.1）：所有行可见 ⇒ all；全部不可见 ⇒ none；
   * 其余 ⇒ selected。空工作区列表按 all（等价于删除条目）。
   */
  const derivedMode: ClientVisibilityMode =
    workspaces.length === 0 ? "all" : allRowsVisible ? "all" : noRowsVisible ? "none" : "selected";

  /** 所有可见行的默认是否都为开（决定默认列批量按钮的方向与文案）。 */
  const allVisibleDefaultsOn =
    visibleWorkspaces.length > 0 && visibleWorkspaces.every((workspace) => defaultOnOf(workspace.path));

  /** 状态规范化 key：按 workspaces 顺序遍历，顺序无关、等价映射即不 dirty。 */
  const stateKey = (state: Record<string, WorkspaceEditState>): string =>
    workspaces
      .map((workspace) => {
        const item = state[workspace.path];
        const visible = item?.visible === true;
        const fallback = item?.defaultEnabled === undefined ? "-" : item.defaultEnabled ? "1" : "0";
        return `${workspace.path}:${visible ? 1 : 0}:${fallback}`;
      })
      .join("|");

  /** 有改动才允许保存（取消始终可用）。 */
  const dirty = stateKey(edit) !== stateKey(initial);

  /** 批量：可见列——按当前状态反转（半选时先全选）。 */
  const toggleVisibleAll = () => {
    const next = !allRowsVisible;
    setEdit((current) => {
      const copy = { ...current };
      for (const workspace of workspaces) copy[workspace.path] = { ...(copy[workspace.path] ?? { visible: next }), visible: next };
      return copy;
    });
  };

  /** 批量：默认列——所有可见行按当前状态反转（有任一关闭则全开，全开则全关）。 */
  const toggleDefaultAll = () => {
    if (visibleWorkspaces.length === 0) return;
    const next = !allVisibleDefaultsOn;
    setEdit((current) => {
      const copy = { ...current };
      for (const workspace of visibleWorkspaces) {
        copy[workspace.path] = { ...(copy[workspace.path] ?? { visible: true }), defaultEnabled: next };
      }
      return copy;
    });
  };

  const setWorkspaceVisible = (path: string, visible: boolean) => {
    setEdit((current) => ({ ...current, [path]: { ...(current[path] ?? { visible }), visible } }));
  };

  const setWorkspaceDefault = (path: string, defaultEnabled: boolean) => {
    setEdit((current) => ({ ...current, [path]: { ...(current[path] ?? { visible: true }), defaultEnabled } }));
  };

  /**
   * v1.20：即时保存某工作区的「参与 Jev」开关（单条 RPC）。
   *
   * 成功后才更新本地状态（失败保持原值，行内 switch 弹回），失败文案带工作区名；
   * 保存期间该行禁用，避免同一行并发写。成功回调 `onPersisted` 只刷新面板数据，
   * **不关闭弹层**。
   */
  const saveJevExclusion = async (workspace: VisibilityWorkspace, excluded: boolean) => {
    const path = workspace.path;
    if (saving || jevSaving[path] === true) return;
    setJevError(undefined);
    setJevSaving((current) => ({ ...current, [path]: true }));
    const label = visibilityWorkspaceTitle(workspace);
    try {
      const result = await api.overrides.setJevExcluded({
        domain,
        key: capabilityKey,
        workspace: path,
        excluded,
      });
      if (!result.ok) {
        setJevError(`「${label}」的 Jev 设置未保存：${result.errors.join("; ")}`);
        return;
      }
      setJevExcluded((current) => ({ ...current, [path]: excluded }));
      onPersisted?.();
    } catch (failure) {
      setJevError(
        `「${label}」的 Jev 设置未保存：${failure instanceof Error ? failure.message : String(failure)}`,
      );
    } finally {
      setJevSaving((current) => {
        const copy = { ...current };
        delete copy[path];
        return copy;
      });
    }
  };

  /**
   * 提交载荷：**完整映射**（每个已知工作区都显式一行）：
   * - `visible` 恒写；不可见行 `visible:false`（不带 defaultEnabled）；
   * - `defaultEnabled` 只在「可见且用户显式设置过」时写；
   * - `jevExcluded` 只在 true 时写（false = 缺省「参与」，同时保持旧测试/旧读端
   *   的载荷形状不变）。**必须原样带回**，否则整份替换会清掉即时保存的标记。
   */
  const buildWorkspaces = (): Record<string, ClientWorkspaceVisibility> => {
    const payload: Record<string, ClientWorkspaceVisibility> = {};
    for (const workspace of workspaces) {
      const jev = jevExcludedOf(workspace.path) ? { jevExcluded: true } : {};
      const item = edit[workspace.path];
      if (item === undefined) {
        payload[workspace.path] = { visible: false, ...jev };
        continue;
      }
      const visible = item.visible;
      const explicitDefault =
        visible && typeof item.defaultEnabled === "boolean" ? { defaultEnabled: item.defaultEnabled } : {};
      payload[workspace.path] = { visible, ...explicitDefault, ...jev };
    }
    return payload;
  };

  /** 一次保存请求；`resolveConflicts` 用于冲突确认后的重试。 */
  const requestSave = async (resolveConflicts?: "keep" | "clear") => {
    if (saving || anyJevSaving || (!dirty && resolveConflicts === undefined)) return;
    setSaving(true);
    const isRetry = resolveConflicts !== undefined;
    if (isRetry) setConflictError(undefined);
    else setError(undefined);
    const showError = (message: string) => {
      if (isRetry) setConflictError(message);
      else setError(message);
    };
    try {
      const result: ClientSetVisibilityResult = await api.overrides.setVisibility({
        domain,
        key: capabilityKey,
        mode: derivedMode,
        workspaces: buildWorkspaces(),
        ...(resolveConflicts !== undefined ? { resolveConflicts } : {}),
      });
      if (!result.ok) {
        const conflicts = result.conflicts ?? [];
        if (!isRetry && result.code === "visibility-conflicts" && conflicts.length > 0) {
          // 首次保存遇到冲突：不关弹窗，弹二级确认。
          setConflict(conflicts);
          setConflictError(undefined);
          return;
        }
        showError(result.errors.join("; "));
        return;
      }
      setConflict(undefined);
      onSaved();
    } catch (failure) {
      showError(String(failure instanceof Error ? failure.message : failure));
    } finally {
      setSaving(false);
    }
  };

  /** 关闭冲突确认框（回到主弹层继续编辑）。 */
  const dismissConflict = () => {
    if (saving) return;
    setConflict(undefined);
    setConflictError(undefined);
  };

  const headerNote =
    derivedMode === "all"
      ? "全部工作区可见；新工作区默认可见、默认开、参与 Jev。可用表头批量按钮全选 / 全部默认开/关。"
      : derivedMode === "selected"
        ? "仅勾选的工作区可见；新工作区默认可见、默认开、参与 Jev；已有工作区的显式隐藏保持。"
        : "当前已知工作区全部不可见；新工作区默认可见、默认开、参与 Jev（旧覆盖保留不删）。";

  return (
    <>
      <Modal
        title={`可见范围与 Jev · ${name}`}
        wide
        onClose={onClose}
        header={
          <>
            <div className="skp-vis-modal-note">{headerNote}</div>
            <div className="skp-vis-jev-note">
              「参与 Jev」按能力 × 工作区设置，默认参与；关掉 = 该工作区里这个能力不参与 Jev
              判断（切换即时保存，不随「保存」按钮提交）。
            </div>
            <div className="skp-vis-tip">{VISIBILITY_EFFECT_NOTE}</div>
            {error !== undefined && (
              <div className="skp-error" role="alert">
                {error}
              </div>
            )}
            {jevError !== undefined && (
              <div className="skp-error" role="alert">
                {jevError}
              </div>
            )}
          </>
        }
        footer={
          <>
            <button type="button" className="skp-btn" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className={dirty && !saving && !anyJevSaving ? "skp-btn skp-btn-primary" : "skp-btn"}
              disabled={saving || anyJevSaving || !dirty}
              title={anyJevSaving ? "Jev 设置保存中…" : dirty ? "保存可见范围与每工作区默认" : "没有改动"}
              onClick={() => void requestSave()}
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </>
        }
      >
        {workspaces.length === 0 ? (
          <div className="skp-note">还没有已知工作区；新建工作区后再来配置。</div>
        ) : (
          <div className="skp-vis-table" role="table" aria-label="各工作区可见性、默认与 Jev 参与">
            <div className="skp-vis-table-head" role="row">
              <span role="columnheader">工作区</span>
              <span role="columnheader" className="skp-vis-col-head">
                <span>可见</span>
                <button
                  type="button"
                  className="skp-vis-batch"
                  disabled={saving}
                  title={allRowsVisible ? "全部不勾选（当前已全选）" : "全部勾选（半选时先全选）"}
                  onClick={toggleVisibleAll}
                >
                  {allRowsVisible ? "全不选" : "全选"}
                </button>
              </span>
              <span role="columnheader" className="skp-vis-col-head">
                <span>默认</span>
                <button
                  type="button"
                  className="skp-vis-batch"
                  disabled={saving || visibleWorkspaces.length === 0}
                  title={
                    visibleWorkspaces.length === 0
                      ? "没有可见工作区"
                      : allVisibleDefaultsOn
                        ? "所有可见工作区默认关"
                        : "所有可见工作区默认开"
                  }
                  onClick={toggleDefaultAll}
                >
                  {allVisibleDefaultsOn ? "全部默认关" : "全部默认开"}
                </button>
              </span>
              <span role="columnheader" className="skp-vis-col-head" title="关掉 = 该工作区里这个能力不参与 Jev 判断（即时保存）">
                <span>参与 Jev</span>
              </span>
            </div>
            {workspaces.map((workspace) => {
              const visible = visibleOf(workspace.path);
              const defaultOn = defaultOnOf(workspace.path);
              const jevOff = jevExcludedOf(workspace.path);
              const jevPending = jevSaving[workspace.path] === true;
              const title = visibilityWorkspaceTitle(workspace);
              return (
                <div key={workspace.path} className="skp-vis-table-row" role="row" title={workspace.path}>
                  <span className="skp-vis-ws-name" role="cell">
                    {title}
                  </span>
                  <span role="cell">
                    <label className="skp-vis-check">
                      <input
                        type="checkbox"
                        checked={visible}
                        disabled={saving}
                        aria-label={`${title} 可见`}
                        onChange={(event) => setWorkspaceVisible(workspace.path, event.target.checked)}
                      />
                      <span>可见</span>
                    </label>
                  </span>
                  <span role="cell">
                    <label className="skp-row-toggle skp-vis-default-toggle" title="该工作区的默认开/关（工作区仍可覆盖）">
                      <span className="skp-row-default-label">{defaultOn ? "默认开" : "默认关"}</span>
                      <span className="skp-switch">
                        <input
                          type="checkbox"
                          role="switch"
                          aria-label={`${title} 默认开启`}
                          checked={defaultOn}
                          disabled={saving || !visible}
                          onChange={(event) => setWorkspaceDefault(workspace.path, event.target.checked)}
                        />
                        <span className="skp-switch-track" />
                      </span>
                    </label>
                  </span>
                  <span role="cell">
                    <label
                      className="skp-row-toggle skp-vis-jev-toggle"
                      title={
                        jevOff
                          ? "该工作区里这个能力不参与 Jev 判断；打开恢复参与（即时保存）"
                          : "该工作区里这个能力参与 Jev 判断；关掉则不作为 Jev 候选/依据（即时保存）"
                      }
                    >
                      <span className="skp-row-default-label">{jevPending ? "保存中…" : jevOff ? "不参与" : "参与"}</span>
                      <span className="skp-switch">
                        <input
                          type="checkbox"
                          role="switch"
                          aria-label={`${title} 参与 Jev 判断`}
                          checked={!jevOff}
                          disabled={saving || jevPending}
                          onChange={(event) => void saveJevExclusion(workspace, !event.target.checked)}
                        />
                        <span className="skp-switch-track" />
                      </span>
                    </label>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      {/* 冲突二级确认框（独立 Modal：固定头/底、列表可滚；关闭只回主弹层） */}
      {conflict !== undefined && (
        <Modal
          title="可见性冲突"
          onClose={dismissConflict}
          header={
            <div className="skp-note">以下工作区显式开启了该能力，但本次将设为不可见：</div>
          }
          footer={
            <>
              <button type="button" className="skp-btn" disabled={saving} onClick={dismissConflict}>
                取消
              </button>
              <button type="button" className="skp-btn" disabled={saving} onClick={() => void requestSave("keep")}>
                {saving ? "处理中…" : "保留工作区配置"}
              </button>
              <button
                type="button"
                className="skp-btn skp-btn-danger-ghost"
                disabled={saving}
                title="移除这些工作区的显式开启配置；其它默认不变"
                onClick={() => void requestSave("clear")}
              >
                清除工作区的开启配置
              </button>
            </>
          }
        >
          <ul className="skp-vis-conflict-list" aria-label="冲突工作区">
            {conflict.map((item) => (
              <li key={`${item.workspace}|${item.projectRoot}`} className="skp-vis-conflict-row" title={item.projectRoot}>
                <span className="skp-vis-ws-name">{visibilityWorkspaceTitle({ path: item.workspace })}</span>
                {item.projectRoot !== item.workspace && <span className="skp-vis-conflict-root">{item.projectRoot}</span>}
              </li>
            ))}
          </ul>
          <div className="skp-note">
            「保留工作区配置」保留这些工作区现有的显式开启；「清除工作区的开启配置」会移除它们的显式开启，其它默认不变。
          </div>
          {conflictError !== undefined && <div className="skp-error">{conflictError}</div>}
        </Modal>
      )}
    </>
  );
}
