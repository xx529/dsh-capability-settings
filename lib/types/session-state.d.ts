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
import { type MigrationReport } from "./tools/attribution/migrate.js";
/** 当前数据文件版本；版本不认识时整份忽略（不猜测迁移）。 */
export declare const SESSION_STATE_VERSION = 1;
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
    counts: {
        skills: number;
        mcp: number;
        tools: number;
    };
    /** fallback 时实际回退到的策略（`session` / `workspace`）。 */
    fallback?: "session" | "workspace";
    /** 写入时间（毫秒）。 */
    at: number;
}
/** 派生继承模式的默认值（与 UI 下拉的默认选中项一致）。 */
export declare const DEFAULT_DERIVE_MODE: DeriveMode;
/** 插件在 dsh home 下的目录名（与包名一致，和 `jev.json` 共用）。 */
export declare const SESSION_STATE_DIR_NAME = "dsh-capability-settings";
/** 数据文件名。 */
export declare const SESSION_STATE_FILE_NAME = "session-capabilities.json";
/** 疑似已删除会话的默认宽限期（两阶段对账；24 小时）。 */
export declare const SESSION_STATE_GRACE_MS: number;
/** 配置目录：`<dshHome>/storages/dsh-capability-settings`。 */
export declare function sessionStateDir(dshHome?: string): string;
/** SQLite 数据库：`<dshHome>/storages/dsh-capability-settings/capability-settings.sqlite3`。 */
export declare function sessionStateDbFile(dshHome?: string): string;
/** 当前数据文件（SQLite 数据库；保留旧导出名）。 */
export declare function sessionStateFile(dshHome?: string): string;
/** 旧 JSON 数据文件（只读迁移来源 / 回滚备份）：`<dshHome>/dsh-capability-settings/session-capabilities.json`。 */
export declare function legacySessionStateFile(dshHome?: string): string;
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
    derivedInfo(sessionId: string): {
        mode: DeriveMode;
        from?: string;
        at?: number;
        dynamic?: DerivedDynamicInfo;
    } | undefined;
    /** 写 / 清除本会话的派生继承模式（`undefined` = 恢复默认 `session`）。 */
    setDeriveMode(sessionId: string, mode: DeriveMode | undefined, meta?: SessionStateMeta): Promise<void>;
    /**
     * 创建派生会话时写入一次性快照（**一次落盘**）：
     * 记录创建模式 / 来源；`session` 与 `dynamic` 会复制/写入三域开关，
     * `workspace` 不写开关。不复制 `deriveMode` 本身（子会话对自己后代的模式
     * 仍按默认）。
     */
    seedDerived(sessionId: string, from: string, mode: DeriveMode, toggles: {
        skills?: Readonly<Record<string, boolean>>;
        mcp?: Readonly<Record<string, boolean>>;
        tools?: Readonly<Record<string, boolean>>;
    }, meta?: SessionStateMeta, dynamic?: DerivedDynamicInfo): Promise<void>;
    /**
     * 会话分叉（对话「分叉」）时把源会话的显式覆盖复制到新会话记录（一次落盘）。
     *
     * 与 {@link seedDerived} 的区别：不写 `derived*` 元数据——分叉会话仍是普通
     * 会话（派生继承下拉、派生页只服务 subagent / teammate），只是创建时复制
     * 了当时的会话级能力开关。三域都为空时不建记录。
     */
    inheritToggles(sessionId: string, toggles: {
        skills?: Readonly<Record<string, boolean>>;
        mcp?: Readonly<Record<string, boolean>>;
        tools?: Readonly<Record<string, boolean>>;
    }, meta?: SessionStateMeta): Promise<void>;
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
    setToggles(sessionId: string, domain: "skills" | "mcp" | "tools", entries: Readonly<Record<string, boolean | undefined>>, meta?: SessionStateMeta): Promise<void>;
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
/**
 * 构造会话级开关存储。
 *
 * 单实例语义：MCP loader 与 Skills 会话注册表必须共用**同一个** store
 * （组合根注入），否则两个域的内存镜像会互相覆盖。
 *
 * @param deps dsh home / 日志 / 时间源
 */
export declare function createSessionState(deps?: SessionStateDeps): SessionStateStore;
