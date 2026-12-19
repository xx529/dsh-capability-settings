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
import type { CapabilityDefaults } from "../overrides/types.js";
import type { SessionStateStore } from "../session-state.js";
import { type RestrictOutcome, type ToolsRestrictionState } from "./restrict.js";
import { type ToolsInspectResult, type ToolsListView, type ToolsSetGlobalResult, type ToolsSetSessionResult } from "./types.js";
import type { ToolsGlobalStore } from "./global-state.js";
import { type AttributionResolver } from "./attribution/resolver.js";
import type { ToolAttribution } from "./attribution/types.js";
/** 结构化 logger 子集（与插件其它模块一致，缺省静默）。 */
export interface ToolsLogger {
    warn?(message: string): void;
    info?(message: string): void;
}
/** 工具说明的码点上限（与 Jev 的 `DESCRIPTION_LIMIT` 同口径）。 */
export declare const TOOL_DESCRIPTION_LIMIT = 200;
/**
 * `tools.inspect` 输出的软告警阈值（UTF-8 字节）。
 *
 * 详情页要拿完整 schema（用户明确要求对齐 dsh-context 的检视器、可看原始 JSON），
 * 所以**不裁剪字段**；只在整包超过该阈值时记一条 warning（便于诊断"详情页很慢"），
 * 严禁静默丢 `parameters`。
 */
export declare const TOOL_INSPECT_WARN_BYTES: number;
/** 旧外壳（无 `tools.restrict`）时的单元锁定文案。 */
export declare const LOCKED_RESTRICT_UNAVAILABLE = "\u5F53\u524D\u5916\u58F3\u4E0D\u652F\u6301\u6309\u4F1A\u8BDD\u5173\u95ED";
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
    list(input?: {
        sessionId?: string;
    }): Promise<ToolsListView>;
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
    retry(input: unknown): Promise<{
        ok: boolean;
        applied?: number;
        errors?: string[];
    }>;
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
export declare function effectiveEnabled(unit: string, toggles: ReadonlyMap<string, boolean> | undefined, globallyDisabled: ReadonlySet<string>): boolean;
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
export declare function effectiveEnabledFor(unit: string, toggles: ReadonlyMap<string, boolean> | undefined, defaults: ReadonlyMap<string, CapabilityDefaults> | undefined, globallyDisabled?: ReadonlySet<string>): boolean;
/** 对某个 agent 的一次性应用结果（R2 预留形态的返回值）。 */
export interface ApplyForAgentResult {
    /** 本会话要关闭的单元（空 = 无需屏蔽）。 */
    targets: Array<{
        unit: string;
        name: string;
    }>;
    /** restrict 执行结果（`applied` 时带 disposer 供调用方释放）。 */
    outcome: RestrictOutcome;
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
export declare function applyForAgent(agent: any, sessionId: string, toggles: ReadonlyMap<string, boolean>, options?: {
    globalTools?: () => any;
    logger?: ToolsLogger;
    globallyDisabled?: ReadonlySet<string>;
    /** v21：可见性 + 每工作区默认快照（缺省 = 全部可见、按 globallyDisabled）。 */
    capabilityDefaults?: ReadonlyMap<string, CapabilityDefaults>;
    resolveTool?: (toolName: string) => ToolAttribution;
}): ApplyForAgentResult;
/**
 * 创建 Tools 域管理器（组合根单例）。
 *
 * @param ctx 宿主插件上下文（用到 `on` / `get` / `logger` / `root`）
 * @param deps 持久化存储 / 日志 / 全局工具访问器
 */
export declare function createToolsManager(ctx: any, deps?: ToolsManagerDeps): ToolsManager;
export type { ToolsRestrictionState };
