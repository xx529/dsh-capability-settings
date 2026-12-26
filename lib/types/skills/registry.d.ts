/**
 * 宿主技能注册表桥（registry bridge）。
 *
 * 面板的磁盘视图（`skills/manager.ts`）只覆盖本插件受管的 6 个根目录；
 * 宿主 `ctx.get("skills")`（`@deepseek-ai/dsh-skill` 的 `SkillRegistry`）里还有
 * 三类「注入条目」，模型实际能看到、面板却看不见：
 *
 *   - **DSH 随包 / 部署级 provider**（如 `dsh-skill-office`、`dsh-to-figma`）；
 *   - **插件运行时注册**（`ctx.skills.register(...)`，provider 缺省 `runtime`）；
 *   - **preset 层 provider**（preset 组合里挂的 `dsh-skill-filesystem`，只有带
 *     `scope: agent` 的读才看得见）。
 *
 * 本模块负责把这些条目 **additive 合并**进面板视图，并给出展示用的来源分类
 * （`origin` / `channel` / `provider`），同时承担三个派生能力：
 *
 *   1. 详情 fallback：磁盘读不到时用 `ctx.skills.get(name, {cwd, scope})` 取正文；
 *   2. 资源读取边界：只允许 `resourceBase.kind === "directory"` 且路径被限制在
 *      该目录内（拒绝 `..`、绝对路径、反斜杠、符号链接、realpath 逃逸）；
 *   3. 导出快照：注入技能导出为单文件正文快照（不打包资源）。
 *
 * 硬约束（`AGENTS.md`「MCP 关键模型」第 2 条）：
 *   - **只用 `ctx.get("skills")` 运行时对象**，不 import 插件自带的
 *     `@deepseek-ai/dsh-scope`（其 `kScope` 不是 `Symbol.for`，读不到宿主 scope）；
 *   - scope **直接把 agent 对象原样传进去**（`{ scope: agent }`），不自己构造
 *     scope key。
 *
 * 降级：registry 缺失 / `snapshot` 抛错 / `snapshot.complete === false` 时一律
 * 返回空注入行（面板仍完整显示磁盘技能），并在 `skills/change` 后重建缓存。
 *
 * @module dsh-capability-settings/skills/registry
 */
import type { RegistryResourceBaseKind, SkillFormat, SkillOrigin, SkillSpec, SkillSummaryView } from "./types.js";
import type { TransferResult } from "./transfer.js";
/** shadow skill 的描述（仅出现在注册表内部，用户看不到正文）。 */
export declare const SHADOW_DESCRIPTION = "\u672C\u4F1A\u8BDD\u5DF2\u7981\u7528\uFF08capability-panel\uFF09";
/** shadow 注册附带的 metadata 标记键（便于 `ctx.skills.get` 侧二次确认）。 */
export declare const SHADOW_METADATA_KEY = "capability-panel/shadow";
/**
 * preset 同层注入无法被插件 shadow 关闭时的可读原因（契约 §2.2 / §2.3）。
 *
 * 背景：preset 自带的 `dsh-skill-filesystem` 挂在 agent 自己的 scope 上，其
 * project 根条目 rank 100/200 **低于** runtime shadow 的 250，而宿主 registry
 * 「同层 rank 小者赢」⇒ 本插件的 shadow 无法遮蔽它（已用真实宿主
 * `SkillRegistry` 验证）。这类行在面板上必须禁用全局开关并给出原因。
 */
export declare const PRESET_GLOBAL_TOGGLE_BLOCKED_REASON = "\u8BE5\u6280\u80FD\u7531\u9884\u8BBE\uFF08preset\uFF09\u81EA\u5E26\u7684\u6280\u80FD\u63D0\u4F9B\u5668\u6CE8\u5165\uFF0C\u540C\u5C42\u4F18\u5148\u7EA7\u9AD8\u4E8E\u672C\u63D2\u4EF6\u7684 shadow\uFF0C\u65E0\u6CD5\u901A\u8FC7\u80FD\u529B\u9762\u677F\u5173\u95ED";
/**
 * 同层 runtime 冲突无法用 shadow 关闭时的可读原因（v1.22.2）。
 *
 * 背景：宿主 `SkillRegistry.register()` 对**同一层**同名 runtime 条目「先到先得」
 * ——已有条目时直接返回 no-op disposer（warn 不抛）。第三方插件（如 browser-skill）
 * 在每个 agent 的 ctx 上注册 runtime 技能后，本插件在同层注册的 shadow 无法覆盖，
 * 写入后的 read-after 校验必然失败，旧实现会让整个 `jev.apply` 回滚。
 *
 * 这类名字必须在枚举 / 计划阶段就判为不可禁用（`runtimeShadowBlocked`），并保留
 * 可观测性（视图字段 / Jev `applicable=false` + reason / apply 结果名单）。
 */
export declare const SAME_SCOPE_RUNTIME_REASON = "\u8BE5\u6280\u80FD\u7531\u540C\u4F5C\u7528\u57DF runtime \u6CE8\u518C\u63D0\u4F9B\uFF08\u540C\u5C42\u540C\u540D runtime \u5148\u5230\u5148\u5F97\uFF09\uFF0C\u672C\u63D2\u4EF6\u7684 shadow \u65E0\u6CD5\u8986\u76D6\uFF0C\u65E0\u6CD5\u5728\u672C\u4F1A\u8BDD\u7981\u7528";
/** 判断一个 registry 摘要条目是否是**本插件自己**注册的 shadow。 */
export declare function isOwnShadow(entry: {
    provider?: string;
    description?: string;
} | undefined): boolean;
/** registry 摘要条目（`SkillSummary` 的结构子集）。 */
export interface HostSkillSummary {
    readonly name: string;
    readonly description: string;
    readonly whenToUse?: string;
    readonly invocation?: {
        readonly modelInvocable: boolean;
        readonly userInvocable: boolean;
    };
    readonly source?: string;
    readonly provider?: string;
    readonly path?: string;
    readonly resourceBase?: {
        readonly kind: "directory";
        readonly path: string;
    } | {
        readonly kind: "url";
        readonly url: string;
    } | {
        readonly kind: "opaque";
        readonly description: string;
    };
}
/** 完整定义（`SkillDefinition` 的结构子集：带正文）。 */
export interface HostSkillDefinition extends HostSkillSummary {
    readonly content: string;
    readonly metadata?: Readonly<Record<string, unknown>>;
}
/** 目录快照（`SkillCatalogSnapshot` 的结构子集）。 */
export interface HostSkillCatalogSnapshot {
    readonly skills: HostSkillSummary[];
    readonly complete?: boolean;
}
/** 读选项：`scope` 只接受 agent 对象原样传入（C2）。 */
export interface HostSkillViewOptions {
    cwd?: string;
    scope?: unknown;
}
/** 本模块用到的宿主 skills 服务子集。 */
export interface HostSkillsService {
    list?(options?: HostSkillViewOptions): Promise<HostSkillSummary[]>;
    snapshot?(options?: HostSkillViewOptions): Promise<HostSkillCatalogSnapshot>;
    get?(name: string, options?: HostSkillViewOptions): Promise<HostSkillDefinition | undefined>;
}
/** 分类后的注入行（合并与详情 fallback 共用）。 */
export interface ClassifiedInjectedRow {
    name: string;
    description: string;
    whenToUse?: string;
    invocation: {
        modelInvocable: boolean;
        userInvocable: boolean;
    };
    origin: SkillOrigin;
    channel: string;
    provider: string;
    registrySource: string;
    resourceBaseKind?: RegistryResourceBaseKind;
    path?: string;
    /** true = 宿主注入（DSH 随包 / 宿主预设 / `@deepseek-ai/*` 插件）：只读展示、不可开关。 */
    hostInjected?: boolean;
}
/** 合并入参（磁盘行用于同名去重，projectDisabled 用于 disabledInProject）。 */
export interface InjectedMergeInput {
    cwd?: string;
    sessionId?: string;
    /** 磁盘视图行（manager.list 结果）；同名时磁盘优先。 */
    diskRows: SkillSummaryView[];
    /** 项目默认禁用名单（overrides.skills）。 */
    projectDisabled: ReadonlySet<string>;
}
/** 详情 fallback 的结果（与 crud.ReadResult 兼容的超集）。 */
export interface RegistryReadResult {
    ok: true;
    spec: SkillSpec;
    body: string;
    format: SkillFormat;
    resources: string[];
    fromRegistry?: true;
    resourceBaseNote?: string;
    path?: string;
}
/** 资源读取错误码（架构契约 §7.3）。 */
export type SkillResourceErrorCode = "not-found" | "escape" | "not-text" | "too-large" | "unsupported-base" | "registry-unavailable" | "requires-session" | "read-only";
/** `skills.readResource` 的结果。 */
export type SkillResourceResult = {
    ok: true;
    path: string;
    size: number;
    content: string;
    truncated: boolean;
} | {
    ok: false;
    errors: string[];
    code?: SkillResourceErrorCode;
};
/** 名字在当前 registry 视图里的性质（写拦截用）。 */
export interface RegistryNameVerdict {
    kind: "injected" | "disk-root" | "shadow";
    row?: ClassifiedInjectedRow;
}
/** 注册表桥的构造依赖。 */
export interface SkillRegistryBridgeDeps {
    /** 插件 ctx（只读；用 `ctx.get("skills")` 取宿主服务）。 */
    ctx: any;
    logger?: {
        warn?: (message: string) => void;
    };
    /** 取某 session 的 live agent（scope 传参 + preset 归属解析用）。 */
    agentOf?: (sessionId: string) => any | undefined;
    /** 某个名字是否正被本插件的会话 shadow 遮蔽（清缓存时保留展示元数据）。 */
    isShadowed?: (sessionId: string, name: string) => boolean;
    /** 宿主服务访问器覆盖（测试/诊断用；缺省 `ctx.get("skills")`）。 */
    skillsService?: () => HostSkillsService | undefined;
}
/** 合并 / 详情 / 资源 / 导出 的公共入口。 */
export interface SkillRegistryBridge {
    /** 合并注入行（只返回注入行；磁盘行由调用方拼在其前面）。 */
    merge(input: InjectedMergeInput): Promise<SkillSummaryView[]>;
    /**
     * v21.3：**全局注入行**（cwd / session 无关）的短 TTL 缓存，供会话列表补全用。
     *
     * 会话列表先做一次带 scope 的 `merge`；某些插件 / preset 注入的全局技能会在
     * 带 cwd 的快照里漏掉，需要再取一次全局快照补齐。每次列表都做第二次全量
     * snapshot 在技能多 / 插件多的真实环境里很贵，因此把这份**与 cwd 无关**的结果
     * 缓存 3s：`skills/change` 立即失效，TTL 过期后重新读取（注入技能删除后最多
     * 3s 从会话列表消失）。
     *
     * 返回的行不含磁盘行（`diskRows: []`）与项目禁用标记（`projectDisabled` 为空集）；
     * 调用方复用时要自己排除与磁盘行同名的条目、并按当前项目名单重算
     * `disabledInProject`。registry 不可用 / snapshot 失败返回 `[]`（降级不抛）。
     *
     * @param ttlMs 缓存有效期（缺省 3000ms；测试可传 0 强制刷新）
     */
    globalInjected(ttlMs?: number): Promise<SkillSummaryView[]>;
    /** 当前 scope 视图里属于注入条目的名字集合（项目默认只作用于这些名字）。 */
    injectedNames(agent: unknown, sessionId: string | undefined, cwd?: string): Promise<Set<string> | undefined>;
    /**
     * 当前 scope 视图里属于**宿主注入**的注入条目名（随包 / 宿主预设 / 官方插件）。
     *
     * 这些名字是运行基线：会话默认投影、显式开关、Jev / 派生选择都必须跳过。
     * registry 不可用 / snapshot 失败返回 undefined（调用方保持旧行为）。
     */
    hostInjectedNames(agent: unknown, sessionId: string | undefined, cwd?: string): Promise<Set<string> | undefined>;
    /**
     * v1.22.2：同层 runtime 冲突名集合（只读）。
     *
     * 返回在 agent 的**精确 scope 层**已有、且**不是**本插件 shadow 的 runtime 注册
     * （`ctx.skills.register()`）的名字。宿主对同层同名 runtime 条目「先到先得」：
     * 已有条目时 `register()` 直接返回 no-op disposer，本插件的 shadow 永远无法覆盖。
     * 枚举 / 计划阶段据此把这些名字判为不可禁用（`runtimeShadowBlocked`），不再让
     * 写入后的 read-after 校验把它们算进失败名单并回滚整个 apply。
     *
     * 读取的是宿主 registry 的精确 scope 层（`layers.peek(agent).runtime`，只读、
     * 不创建层）。宿主内部结构不可用 / 形状漂移 / 抛错时返回 `undefined` ——
     * 调用方保持旧行为（运行期 read-after 校验兜底，不静默假成功）。
     */
    sameScopeRuntimeConflicts?(agent: unknown): Set<string> | undefined;
    /**
     * 面板**全局视图**的宿主注入行（v26 统一入口）。
     *
     * `dsh-doc` 这类 preset 层技能只存在于绑定该预设的 agent scope 里，无 scope 的
     * `snapshot({cwd})` 看不到。面板全局视图又要与首屏会话能力视图一致（能看到、
     * 但不能改），所以这里从 `agents.list()` 的 live agent scope 补宿主行：
     * 只收 `hostInjected` 行，按名字去重，不改任何状态。
     */
    hostPanelRows(input: {
        cwd?: string;
        diskRows: SkillSummaryView[];
        projectDisabled: ReadonlySet<string>;
        existing: readonly SkillSummaryView[];
    }): Promise<SkillSummaryView[]>;
    /** 名字在当前视图里的性质（写拦截用；registry 不可用返回 undefined）。 */
    inspectName(name: string, options: {
        cwd?: string;
        sessionId?: string;
    }): Promise<RegistryNameVerdict | undefined>;
    /** 详情 fallback（磁盘读不到时调用）。 */
    readDetail(input: {
        name: string;
        cwd?: string;
        sessionId?: string;
    }): Promise<RegistryReadResult | undefined>;
    /** 完整定义（资源读取 / 导出用；registry 不可用或名字不存在返回 undefined）。 */
    getDefinition(input: {
        name: string;
        cwd?: string;
        sessionId?: string;
    }): Promise<HostSkillDefinition | undefined>;
    /** 资源读取（路径边界见模块头注释）。 */
    readResource(input: {
        name: string;
        path: string;
        cwd?: string;
        sessionId?: string;
    }): Promise<SkillResourceResult>;
    /** 注入行导出：单文件正文快照（`lossy: true`）。 */
    exportSnapshot(input: {
        name: string;
        cwd?: string;
        sessionId?: string;
    }): Promise<TransferResult | undefined>;
    /** read-before-shadow：读一次 scope 快照并缓存注入元数据，返回该名字的分类。 */
    prepareShadow(agent: unknown, sessionId: string | undefined, cwd: string | undefined, name: string): Promise<ClassifiedInjectedRow | undefined>;
    /** read-after-shadow：确认该名字当前胜者就是本插件的 shadow；无法判定返回 undefined。 */
    verifyShadow(agent: unknown, sessionId: string | undefined, cwd: string | undefined, name: string): Promise<boolean | undefined>;
    /**
     * 批量 read-before-shadow（性能关键，见 `jev.apply` 的批量写入）。
     *
     * 一次全量目录发现即可拿到整批名字的注入元数据，以及「注册表里已被本插件
     * shadow 遮蔽、但本地没有 disposer」的 ghost 名字集合。逐条 `prepareShadow`
     * 会让每次 toggle 都重新做 2 次全量发现（`skills.register` 会让宿主
     * `collectCache` 整体失效），N 条 = O(N²) 磁盘扫描。
     *
     * registry 不可用 / snapshot 失败返回 undefined（调用方降级：不缓存元数据、
     * 不判 ghost）。
     */
    prepareShadows(agent: unknown, sessionId: string | undefined, cwd: string | undefined, names: ReadonlySet<string>): Promise<{
        rows: Map<string, ClassifiedInjectedRow>;
        ownShadow: Set<string>;
    } | undefined>;
    /**
     * 批量 read-after-shadow：一次 scope 快照校验整批名字的胜者是否本插件 shadow。
     *
     * 返回名字 → 是否仍是本插件 shadow；无法判定（registry 不可用 / agent 缺失 /
     * snapshot 失败）返回 undefined。名字不在快照里按 `false`（胜者不是 shadow）。
     */
    verifyShadows(agent: unknown, cwd: string | undefined, names: ReadonlySet<string>): Promise<Map<string, boolean> | undefined>;
    /** 把「正被本插件 shadow 遮蔽」的元数据写回缓存（register 触发的 skills/change 会清掉它）。 */
    keepShadowed(agent: unknown, sessionId: string | undefined, row: ClassifiedInjectedRow): void;
    /** 该名字是否已知为注入条目（用于项目默认的热更新判定）。 */
    knowsInjected(sessionId: string, name: string): boolean;
    /** 清空某个 session 的缓存（agent 销毁 / 插件卸载）。 */
    invalidateSession(sessionId: string): void;
    /** 卸载：移除监听并清空缓存。 */
    dispose(): void;
}
/** 构造注册表桥。 */
export declare function createSkillRegistryBridge(deps: SkillRegistryBridgeDeps): SkillRegistryBridge;
