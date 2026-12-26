/**
 * Skills 的**会话级**开关（按会话落盘）与**默认值**（全局默认 + 项目覆盖）的
 * 会话内投影。
 *
 * 背景：宿主 `skills` 注册表（`@deepseek-ai/dsh-skill` 的 `SkillRegistry`）
 * 没有 disable/restrict 一类的按会话禁用 API，但它是**分层**的：`register()`
 * 把 runtime skill 注册进「调用方 ctx 所属 scope」的层（`scopeOf(this.ctx)`），
 * 读取时按 `global → 祖先 → 最近层` 合并，**同名最近层赢**。因此：
 *
 *   - 取 `agent.ctx.get("skills")` 得到的可追踪代理会把 `this.ctx` 绑定成该
 *     agent ctx（cordis tracker `{associate:"skills", property:"ctx"}`），从它
 *     `register()` 就落在**该 agent 的 scope 层**（与 mcp/loader.ts 用
 *     `agent.ctx.get("tools").restrict(...)` 是同一条机制）；
 *   - 注册一个同名 runtime skill，并把 `invocation` 设成双向 false，就能同时把
 *     它从「模型目录 / `skill` 工具 / `/name` 用户口令」三条消费链路里隐藏 ——
 *     等价于「在本会话禁用该 skill」；
 *   - 解除 = 调用 `register()` 返回的 disposer（注册表按效果回收该层的条目）。
 *
 * 本模块管理两类 shadow，**分开记账**：
 *
 *   1. **会话显式开关**（`shadows`）：用户在会话内手动关掉某个技能；
 *   2. **默认关闭投影**（`projectShadows`）：有效默认关闭名单
 *      （`(global.skills ∪ project.skills) \ project.enabledSkills`，见
 *      `overrides/*` 与 `shared/skill-defaults.ts`）在 agent 创建 / 项目默认
 *      热更新 / 全局默认切换时 reconcile 进去。
 *
 * 优先级：**会话显式开关 > 工作区覆盖 > 全局默认**（显式开可以覆盖默认关）。
 *
 * **默认快照冻结（v21.2）**：默认 / 可见性 / 项目覆盖的变更**只影响新建会话**。
 * 会话创建时（首次投影）把当时的有效默认快照冻结到 `record.capabilities` /
 * `record.projectDefaults`；之后写盘不再传播到该会话（`reconcileProject` 只重放
 * 冻结快照）。会话级显式开关仍按 `explicit` 即时生效。
 * `enabledInSession` 以**实际注册状态**为准（不只看意图），并且 register 之后
 * 会 read-after 校验胜者确实是本插件的 shadow，消灭「UI 已禁用、实际仍可见」
 * 的假成功。
 *
 * **磁盘技能与注入技能都覆盖**（v20.1 B2）：宿主的 filesystem provider 注册在
 * host 层（global layer），而本插件的 shadow 注册在 agent 层 —— 读取时最近层
 * 直接赢，所以 `~/.agents/skills` / `<项目>/.agents/skills` 的磁盘技能同样能被
 * shadow 关闭（已用真实宿主 `SkillRegistry` 验证）。**已知硬边界**：preset 自带
 * 的 filesystem provider 与 shadow **同层**（project rank 100/200 < runtime 250），
 * 这类条目无法关闭；`registry.verifyShadow` 会识破并按业务失败返回，绝不静默
 * 假装已生效（面板侧以 `canToggleGlobal=false` + 原因禁用开关）。
 *
 * 语义边界：
 *   - **只可关闭，不能强制开启**：文件级已禁用（frontmatter 双 false）或项目
 *     内 shadow stub 的条目，本模块只把它们从可切换列表里过滤掉，不会去
 *     「反向开启」；
 *   - **按会话落盘**：显式会话开关写在插件数据目录
 *     （`<dshHome>/storages/dsh-capability-settings/session-capabilities.json`，见
 *     `session-state.ts`），agent 重建 / 宿主重启后恢复；默认关闭名单落在
 *     `<dshHome>/storages/dsh-capability-settings/capability-overrides.json`（项目层）
 *     与 `capability-global-overrides.json`（全局层）；
 *   - 找不到 live agent（冷会话）时开关失败并返回业务错误，不做状态暂存。
 *
 * @module dsh-capability-settings/skills/session
 */
import { findProjectRoot } from "../shared/project-root.js";
import { EMPTY_SKILL_DEFAULT_SETS, effectiveDisabledSkills as effectiveDisabledSetOf, skillDefaultFlags, skillDefaultSets, } from "../shared/skill-defaults.js";
import { INVISIBLE_CAPABILITY_ERROR } from "../shared/visibility.js";
import { HOST_INJECTED_REASON } from "../shared/host-injected.js";
import { SAME_SCOPE_RUNTIME_REASON, SHADOW_DESCRIPTION, SHADOW_METADATA_KEY } from "./registry.js";
/** 空名集合（同层 runtime 冲突不可判定 / 无冲突时的只读占位）。 */
const EMPTY_NAMES = new Set();
/** 从注册表注册失败里提取可读错误信息。 */
function errMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
/**
 * 用全局快照补齐工作区视图漏掉的**注入行**（按 name 去重，工作区快照优先）。
 *
 * 只补 `injected === true` 且工作区结果里不存在的行：磁盘行 / 项目行 /
 * `projectShadow` 判定 / `toggleable` 过滤语义完全不变。宿主 registry 在带
 * cwd 的快照里可能丢掉某些全局注入技能（插件 / preset 注入），它们在全局视图
 * 可见，工作区 / 会话列表也应可见。
 *
 * index.ts 的 `panelSkillRows(cwd)` 与 {@link SkillSessionRegistry.listView}
 * 共用这一份去重逻辑（禁止两处各写一套）。
 *
 * @param rows 工作区快照合并后的行（磁盘 + 注入，可能缺全局注入技能）
 * @param globalInjected 全局快照（cwd 缺省）的注入行
 * @returns 去重后的行（按 name 排序；无新增时返回入参浅拷贝）
 */
export function supplementInjectedRows(rows, globalInjected) {
    const names = new Set(rows.map((row) => row.name));
    const extra = [];
    for (const row of globalInjected) {
        if (row.injected !== true || names.has(row.name))
            continue;
        names.add(row.name);
        extra.push(row);
    }
    if (extra.length === 0)
        return [...rows];
    return [...rows, ...extra].sort((a, b) => a.name.localeCompare(b.name));
}
/**
 * 构造会话级 Skills 开关注册表。
 *
 * 只做「簿记 + 注册/解除 + 项目默认投影」；磁盘/注入列表由 `skills/manager.ts`
 * 与 `skills/registry.ts` 提供，避免读取口径分叉。生命周期监听与
 * `mcp/loader.ts` 的 mountAgent 同款：`agent/created` 登记、`agent/disposed`
 * 清理（shadow 注册挂在 agent fiber 的效果上，agent 销毁时由 cordis 自动回收，
 * 这里只清 Map）。
 *
 * @param ctx 宿主上下文（插件自身的 ctx；用 `ctx.get("agents")` 补登记存量）
 * @param deps 项目默认名单 / registry 桥 / 日志
 */
export function createSkillSessionRegistry(ctx, deps = {}) {
    /** sessionId → 记录（agent.id === session.id，见 dsh-agent）。 */
    const sessions = new Map();
    /** 生命周期监听 disposer（`ctx.on` 在 cordis 4 返回函数）。 */
    const listeners = [];
    /** 已 warn 过的「跳过非注入名」记录（避免每次 list 刷日志）。 */
    const warnedSkips = new Set();
    let disposed = false;
    /**
     * 默认值三层集合快照（全局默认 + 项目覆盖；失败降级为空，不阻断列表）。
     *
     * 首选 `deps.defaultSets`（组合根注入 `overrides.defaultSets`）；缺省回退
     * 旧的 `projectDisabled`（只有项目层，全局层视为空）。
     */
    async function defaultsOf(cwd) {
        if (deps.defaultSets !== undefined) {
            try {
                const sets = await deps.defaultSets(cwd);
                if (sets !== undefined)
                    return sets;
            }
            catch {
                /* 降级到旧注入点 / 空快照 */
            }
        }
        if (deps.projectDisabled === undefined)
            return EMPTY_SKILL_DEFAULT_SETS;
        try {
            return skillDefaultSets({ projectSkills: await deps.projectDisabled(cwd) });
        }
        catch {
            return EMPTY_SKILL_DEFAULT_SETS;
        }
    }
    /**
     * 有效默认关闭名单（排序后的数组）：
     * `(global.skills ∪ project.skills) \ project.enabledSkills`（契约 §2.3）。
     */
    async function effectiveDisabledOf(cwd) {
        return [...effectiveDisabledSetOf(await defaultsOf(cwd))].sort((a, b) => a.localeCompare(b));
    }
    /** 登记一个 agent（无 ctx / 无 id 的 stub 跳过；重复登记先到先得）。 */
    function track(agent) {
        if (agent?.ctx === undefined || agent?.id === undefined)
            return undefined;
        const known = sessions.get(agent.id);
        if (known !== undefined)
            return known;
        const cwd = typeof agent.session?.header?.cwd === "string" ? agent.session.header.cwd : undefined;
        const record = {
            agent,
            ...(cwd !== undefined ? { cwd } : {}),
            ...(cwd !== undefined ? { projectRoot: findProjectRoot(cwd) } : {}),
            shadows: new Map(),
            projectShadows: new Map(),
            explicit: new Map(),
            explicitHydrated: false,
            projectDefaults: new Set(),
            hostInjected: new Set(),
            capabilities: new Map(),
            defaultsFrozen: false,
            projectPending: new Set(),
            defaultBlocked: new Set(),
            projectAttempts: new Map(),
            queue: Promise.resolve(),
        };
        sessions.set(agent.id, record);
        return record;
    }
    /** 按 sessionId 找记录；内存里没有时从 `agents.list()` 补登记一次。 */
    function find(sessionId) {
        const known = sessions.get(sessionId);
        if (known !== undefined)
            return known;
        try {
            const agents = ctx.get?.("agents")?.list?.() ?? [];
            for (const agent of Array.isArray(agents) ? agents : []) {
                if (agent?.id !== sessionId)
                    continue;
                return track(agent);
            }
        }
        catch {
            /* agents 服务不可用：按冷会话处理 */
        }
        return undefined;
    }
    /** 当前 session 的 skills 注册表代理（访问方是 agent.ctx ⇒ 注册进 agent 层）。 */
    function skillsOf(record) {
        try {
            return record.agent?.ctx?.get?.("skills");
        }
        catch {
            return undefined;
        }
    }
    /** 某个名字当前的实际 shadow disposer（显式或项目默认，二者不会同时存在）。 */
    function shadowOf(record, name) {
        return record.shadows.get(name) ?? record.projectShadows.get(name);
    }
    /** 该名字当前是否被 shadow 遮蔽（实际注册状态）。 */
    function shadowed(record, name) {
        return record.shadows.has(name) || record.projectShadows.has(name);
    }
    /**
     * 同层 runtime 冲突名集合（只读）：该 agent 的精确 scope 层已有非本插件 shadow
     * 的 runtime 注册（`ctx.skills.register()`）。宿主对同层同名 runtime 条目
     * 「先到先得」——本插件的 shadow 注册拿不到效果，必须在枚举 / 视图阶段就判为
     * 不可禁用（而不是写入后 read-after 失败、拖垮整个 apply 回滚）。
     *
     * registry 桥没有该方法 / 宿主内部结构不可用 / 读取抛错 ⇒ 空集（保持旧行为：
     * 运行期 read-after 校验兜底，不静默假成功）。
     */
    function sameScopeRuntimeOf(record) {
        const bridge = deps.registry;
        if (bridge?.sameScopeRuntimeConflicts === undefined)
            return EMPTY_NAMES;
        try {
            return bridge.sameScopeRuntimeConflicts(record.agent) ?? EMPTY_NAMES;
        }
        catch {
            return EMPTY_NAMES;
        }
    }
    /**
     * 刷新并返回本会话的宿主注入技能名集合。
     *
     * 失败返回上一次快照（缺省空集），绝不阻塞列表 / 创建路径。
     */
    async function hostInjectedOf(record) {
        const registry = deps.registry;
        if (registry === undefined)
            return record.hostInjected;
        const sessionId = typeof record.agent?.id === "string" ? record.agent.id : undefined;
        try {
            const names = await registry.hostInjectedNames(record.agent, sessionId, record.cwd);
            if (names !== undefined)
                record.hostInjected = names;
        }
        catch {
            /* registry 暂不可用：保留上次快照 */
        }
        return record.hostInjected;
    }
    /**
     * 意图状态：**不可见 ⇒ 强制关**（会话显式也不能打开）；否则显式开关优先，
     * 再跟随工作区默认（可见性 + 每工作区默认 + 项目三态）。
     *
     * 宿主注入能力是运行基线：恒为启用，任何默认 / 显式关闭都视为无效。
     */
    function desiredEnabled(record, name) {
        if (record.hostInjected.has(name))
            return true;
        const capability = record.capabilities.get(name);
        if (capability !== undefined && !capability.visible)
            return false;
        const explicit = record.explicit.get(name);
        if (explicit !== undefined)
            return explicit;
        return !record.projectDefaults.has(name);
    }
    /**
     * v21：批量读取能力默认快照（优先级 `overrides.capabilityDefaultsMany`；
     * 缺省 / 失败返回空 map ⇒ 全部可见 + 旧默认语义）。
     */
    async function capabilityDefaultsOf(names, cwd) {
        if (deps.capabilityDefaults === undefined || names.length === 0)
            return new Map();
        try {
            return await deps.capabilityDefaults([...new Set(names)], cwd);
        }
        catch {
            return new Map();
        }
    }
    /** v21：可见性里出现过的技能名（旧装配缺省为空）。 */
    async function visibilityNamesOf(cwd) {
        if (deps.visibilityNames === undefined)
            return [];
        try {
            return await deps.visibilityNames(cwd);
        }
        catch {
            return [];
        }
    }
    /** 该名字当前是否对本工作区不可见（capability 缺省 = 可见）。 */
    function invisibleOf(record, name) {
        return record.capabilities.get(name)?.visible === false;
    }
    /**
     * v21.2：取某技能在**本会话**的默认态（会话冻结快照优先）。
     *
     * - 已缓存（创建时解析过 / 之前遇到过）⇒ 原样返回，**不**重新读配置——
     *   默认 / 可见性变更只影响新会话；
     * - 创建后才出现的技能名：冻结后**不**再读配置，按「可见 + 默认开」处理
     *   （创建时它没有被投影关闭，运行时应保持一致；新会话才会按新配置冻结）；
     * - 更新 `record.projectDefaults` 的成员关系，保证 `desiredEnabled` 的 fallback
     *   与该快照一致。
     */
    async function sessionCapabilityOf(record, name) {
        const cached = record.capabilities.get(name);
        if (cached !== undefined)
            return cached;
        // 已冻结的会话不读新配置：创建时没解析过的名字一律按「可见 + 默认开」处理
        // （它们在创建时也确实没有被投影关闭），保证默认 / 可见性变更不影响已存在会话。
        if (record.defaultsFrozen)
            return undefined;
        const fetched = (await capabilityDefaultsOf([name], record.cwd)).get(name);
        if (fetched !== undefined) {
            record.capabilities.set(name, fetched);
            if (fetched.effectiveDefaultEnabled)
                record.projectDefaults.delete(name);
            else
                record.projectDefaults.add(name);
        }
        return fetched;
    }
    /** {@link sessionCapabilityOf} 的批量版（未缓存的名字一次读取）。 */
    async function sessionCapabilitiesOf(record, names) {
        const out = new Map();
        const missing = [];
        for (const name of names) {
            const cached = record.capabilities.get(name);
            if (cached !== undefined)
                out.set(name, cached);
            else
                missing.push(name);
        }
        // 已冻结：不读新配置，未缓存名字按「可见 + 默认开」处理（同上）。
        if (missing.length > 0 && !record.defaultsFrozen) {
            const fetched = await capabilityDefaultsOf(missing, record.cwd);
            for (const [name, capability] of fetched) {
                record.capabilities.set(name, capability);
                if (capability.effectiveDefaultEnabled)
                    record.projectDefaults.delete(name);
                else
                    record.projectDefaults.add(name);
                out.set(name, capability);
            }
        }
        return out;
    }
    /** 会话记录 → 落盘元数据（cwd 仅诊断、headerCreatedAt 防 id 复用）。 */
    function metaOf(record) {
        const meta = {};
        if (record.cwd !== undefined)
            meta.cwd = record.cwd;
        const createdAt = record.agent?.session?.header?.createdAt;
        if (typeof createdAt === "number" && Number.isFinite(createdAt))
            meta.headerCreatedAt = createdAt;
        return meta;
    }
    /**
     * 从持久化存储恢复本会话的显式开关（幂等；每个会话一次）。
     *
     * 内存里已有的键优先：同一运行内用户刚改过的开关不被磁盘旧值覆盖。
     * sessionId 复用（header 创建时间不一致）时旧记录作废（见 `verifySession`）。
     */
    async function hydrateExplicit(record) {
        const state = deps.state;
        if (state === undefined || record.explicitHydrated)
            return;
        await state.ready();
        record.explicitHydrated = true;
        const sessionId = typeof record.agent?.id === "string" ? record.agent.id : undefined;
        if (sessionId === undefined)
            return;
        if (!state.verifySession(sessionId, metaOf(record)))
            return;
        const stored = state.skills(sessionId);
        for (const [name, enabled] of Object.entries(stored)) {
            if (!record.explicit.has(name))
                record.explicit.set(name, enabled);
        }
    }
    /** 每 session 的串行队列（写操作互斥；读路径不排队，避免死锁）。 */
    function withQueue(record, work) {
        const run = record.queue.then(work, work);
        record.queue = run.then(() => undefined, () => undefined);
        return run;
    }
    /** 只 warn 一次。 */
    function warnSkip(record, name, message) {
        const key = `${String(record.agent?.id)}::${name}`;
        if (warnedSkips.has(key))
            return;
        warnedSkips.add(key);
        deps.logger?.warn?.(message);
    }
    /**
     * 注册 shadow 的**纯簿记核心**（无目录发现、无 read-after 校验）。
     *
     * 单条 `ensureShadow` 与批量 `setEnabledBatch` 共用：批量路径把整批的目录
     * 发现收敛到 `registry.prepareShadows` 一次，这里只做同步注册与桶归位。
     *
     * @param viaProject true = 因项目默认禁用而注册（记入 projectShadows），否则记入 shadows
     * @returns `created=true` = 本次新建了 shadow（批量路径只对新建项做 read-after 校验，
     *   与单条 `ensureShadow` 的幂等短路语义一致）
     */
    function registerShadowCore(record, name, viaProject) {
        if (disposed)
            return { ok: false, errors: ["skill session registry disposed"] };
        const explicitDisposer = record.shadows.get(name);
        const projectDisposer = record.projectShadows.get(name);
        const existing = explicitDisposer ?? projectDisposer;
        if (existing !== undefined) {
            // 幂等；但要把簿记归位（项目默认驱动 ↔ 会话显式驱动），否则项目默认解除时
            // 会漏掉一个「记在显式桶里、但其实是项目默认造成」的 shadow。
            if (viaProject && explicitDisposer !== undefined) {
                record.shadows.delete(name);
                record.projectShadows.set(name, explicitDisposer);
            }
            else if (!viaProject && projectDisposer !== undefined) {
                record.projectShadows.delete(name);
                record.shadows.set(name, projectDisposer);
            }
            return { ok: true, created: false };
        }
        const skills = skillsOf(record);
        if (typeof skills?.register !== "function") {
            return { ok: false, errors: [`skills service unavailable for session ${String(record.agent?.id)}`], retryable: true };
        }
        let dispose;
        try {
            dispose = skills.register({
                name,
                description: SHADOW_DESCRIPTION,
                content: "",
                source: "runtime",
                metadata: { [SHADOW_METADATA_KEY]: true },
                invocation: { modelInvocable: false, userInvocable: false },
            });
        }
        catch (error) {
            // 名称非法 / 服务内部异常都收敛成业务失败，不向 RPC 层抛。
            return { ok: false, errors: [`failed to disable skill "${name}": ${errMessage(error)}`] };
        }
        // 同层已有同名 runtime skill 时 registry 返回 no-op disposer（warn 不抛）：
        // 仍记下来，之后「恢复」会调用它（幂等无害）；read-after 校验会识破它。
        const recorded = typeof dispose === "function" ? dispose : () => undefined;
        const bucket = viaProject ? record.projectShadows : record.shadows;
        bucket.set(name, recorded);
        return { ok: true, created: true };
    }
    /**
     * 注册 shadow（幂等）：read-before-shadow 缓存元数据 → register → read-after 校验。
     *
     * @param viaProject true = 因项目默认禁用而注册（记入 projectShadows），否则记入 shadows
     */
    async function ensureShadow(record, name, viaProject) {
        if (disposed)
            return { ok: false, errors: ["skill session registry disposed"] };
        // 宿主注入能力不可关闭：即使调用方构造了同名的默认/显式关闭，也不注册 shadow。
        if (record.hostInjected.has(name))
            return { ok: false, errors: [HOST_INJECTED_REASON] };
        const existing = record.shadows.get(name) ?? record.projectShadows.get(name);
        // 幂等分支：已有 shadow（含项目默认驱动）时只需桶归位，无需再读目录。
        if (existing !== undefined) {
            const idempotent = registerShadowCore(record, name, viaProject);
            // 单条接口不暴露内部 `created` 标记（结果形状与旧实现一致）。
            return idempotent.ok ? { ok: true } : idempotent;
        }
        const registry = deps.registry;
        const agent = record.agent;
        const sessionId = typeof agent?.id === "string" ? agent.id : undefined;
        // read-before-shadow：缓存注入元数据，保证「被自己遮蔽的条目」仍能显示。
        let meta;
        if (registry !== undefined) {
            try {
                meta = await registry.prepareShadow(agent, sessionId, record.cwd, name);
            }
            catch {
                meta = undefined;
            }
        }
        // read-before-shadow 已确认是宿主注入 ⇒ 不注册 shadow（含创建路径的默认投影）。
        if (meta?.hostInjected === true) {
            record.hostInjected.add(name);
            return { ok: false, errors: [HOST_INJECTED_REASON] };
        }
        const result = registerShadowCore(record, name, viaProject);
        if (!result.ok)
            return result;
        if (registry !== undefined) {
            let verified;
            try {
                verified = await registry.verifyShadow(agent, sessionId, record.cwd, name);
            }
            catch {
                verified = undefined;
            }
            if (verified === false) {
                // 同层 runtime 先到先得（宿主 registry 硬边界）：撤销簿记并回滚注册。
                const recorded = record.shadows.get(name) ?? record.projectShadows.get(name);
                record.shadows.delete(name);
                record.projectShadows.delete(name);
                try {
                    recorded?.();
                }
                catch {
                    /* 回滚失败无额外副作用 */
                }
                return {
                    ok: false,
                    errors: [`skill "${name}" 由同作用域已注册的运行时条目提供，无法在本会话禁用`],
                };
            }
            // register 触发的 skills/change 会清掉刚缓存的元数据：显式写回。
            if (meta !== undefined) {
                try {
                    registry.keepShadowed(agent, sessionId, meta);
                }
                catch {
                    /* 缓存写回失败只影响展示，不影响启停 */
                }
            }
        }
        return { ok: true };
    }
    /**
     * 解除 shadow 的**纯簿记核心**（无目录发现）。
     *
     * `released=false` = 本地没有本插件的 disposer（可能是插件重载前旧实例注册的
     * ghost shadow），由调用方用 registry 胜者校验裁定。
     */
    function releaseShadowCore(record, name) {
        if (disposed)
            return { ok: false, errors: ["skill session registry disposed"] };
        const explicitDisposer = record.shadows.get(name);
        const projectDisposer = record.projectShadows.get(name);
        const target = explicitDisposer ?? projectDisposer;
        if (target === undefined)
            return { ok: true, released: false };
        const wasExplicit = explicitDisposer !== undefined;
        const restore = () => {
            if (wasExplicit)
                record.shadows.set(name, target);
            else
                record.projectShadows.set(name, target);
        };
        record.shadows.delete(name);
        record.projectShadows.delete(name);
        try {
            target();
        }
        catch (error) {
            // disposer 理论上幂等；这里仍降级成业务失败，避免假成功。
            restore();
            return { ok: false, errors: [`failed to restore skill "${name}": ${errMessage(error)}`] };
        }
        return { ok: true, released: true, restore };
    }
    /**
     * 解除 shadow（幂等）。**两步校验**，避免「UI 显示已恢复、实际仍被隐藏」：
     *
     * 1. 本地无 disposer 时（插件重载前的旧实例注册的 ghost shadow）：用 registry
     *    胜者校验判断当前是否仍被本插件的 shadow 遮蔽 —— 仍遮蔽则返回业务失败，
     *    而不是直接 ok；
     * 2. 本地有 disposer 时：调用 disposer 后 read-after 校验胜者不再是本插件的
     *    shadow；否则恢复簿记并返回业务失败（同层 runtime 先到先得 / ghost 冲突）。
     */
    async function releaseShadow(record, name) {
        if (disposed)
            return { ok: false, errors: ["skill session registry disposed"] };
        const hasLocal = record.shadows.has(name) || record.projectShadows.has(name);
        const registry = deps.registry;
        const agent = record.agent;
        const sessionId = typeof agent?.id === "string" ? agent.id : undefined;
        /** 用 registry 胜者校验该名字当前是否仍是本插件的 shadow（无法判定 = undefined）。 */
        const stillShadowed = async () => {
            if (registry === undefined)
                return undefined;
            try {
                return await registry.verifyShadow(agent, sessionId, record.cwd, name);
            }
            catch {
                return undefined;
            }
        };
        if (!hasLocal) {
            // 幂等分支：本来就没 shadow，或 shadow 是本插件重载/卸载前旧实例注册的
            // （本地没有 disposer，解除不了）。用胜者校验区分两者，不做假成功。
            if ((await stillShadowed()) === true) {
                return {
                    ok: false,
                    errors: [
                        `skill "${name}" 的会话级禁用仍由宿主技能注册表持有（可能来自插件重载前的实例），无法在本会话恢复；请重新打开该会话`,
                    ],
                };
            }
            return { ok: true };
        }
        const released = releaseShadowCore(record, name);
        if (!released.ok)
            return released;
        // read-after：确认胜者不再是本插件的 shadow（no-op disposer / 旧实例 ghost
        // 都会让验证失败）；失败时恢复簿记，状态与 UI 保持一致。
        if ((await stillShadowed()) === true) {
            released.restore?.();
            return {
                ok: false,
                errors: [
                    `failed to restore skill "${name}": 会话级禁用仍被其它注册持有（同层 runtime 先到先得），本会话无法恢复；请重新打开该会话`,
                ],
            };
        }
        return { ok: true };
    }
    /** 把 shadow 归到正确桶：没有显式覆盖 ⇒ 属于项目默认（否则项目默认解除时漏删）。 */
    function rebucketShadow(record, name) {
        const disposer = record.shadows.get(name);
        if (disposer === undefined || record.explicit.has(name))
            return;
        record.shadows.delete(name);
        record.projectShadows.set(name, disposer);
    }
    /** 延迟重试项目默认投影（registry/preset 层还没就绪时的降级路径）。 */
    function scheduleRetry(record, attempt) {
        if (disposed || record.retryTimer !== undefined)
            return;
        if (attempt >= 4)
            return;
        const delay = attempt <= 0 ? 0 : attempt === 1 ? 100 : 300;
        record.retryTimer = setTimeout(() => {
            record.retryTimer = undefined;
            void runApply(record, attempt + 1);
        }, delay);
        if (typeof record.retryTimer?.unref === "function")
            record.retryTimer.unref();
    }
    /**
     * 把**有效默认关闭名单**投影到该会话（幂等、逐名独立）。
     *
     * 覆盖对象 = 注入技能 ∪ 磁盘技能（v20.1 B2；磁盘技能同样靠 agent 层 runtime
     * shadow 关闭，已用真实宿主 `SkillRegistry` 验证）。名单里出现「既非注入也非
     * 磁盘」的未知名字时按 0 / 100 / 300ms 短重试，仍失败只 warn 一次、不阻断
     * 会话（也不给不存在的名字注册 ghost shadow）。
     *
     * 关闭路径收敛成「一次目录发现（prepareShadows）+ 批量注册 + 一次 read-after
     * 校验（verifyShadows）」；同层更高优先级 provider 抢先（preset 自带
     * filesystem：rank 100/200 < runtime 250）时逐名撤销注册并回滚，错误交给
     * 调用方，**不静默把列表当已生效**。已判定硬失败的名字记入
     * `record.defaultBlocked`，后续 list / reconcile 不再重复注册回滚（避免每次
     * 读取都刷一遍失败）；默认值恢复或显式开关会解除封锁。
     *
     * @param attempt 已重试次数（0 = 首次）
     * @param preloadedDisabled 调用方已读到的名单（避免重复读文件）
     */
    async function applyProjectDefaults(record, attempt = 0, preloadedDisabled) {
        // 先恢复落盘的显式会话开关：desiredEnabled 依赖它（否则重启后会被默认值盖掉）。
        await hydrateExplicit(record);
        const registry = deps.registry;
        if (registry === undefined)
            return { ok: true };
        // 宿主注入能力是运行基线：从默认关闭名单里剔除（兼容历史遗留的关闭记录）。
        const hostNames = await hostInjectedOf(record);
        // v1.22.2：同层 runtime 冲突名同样无法用 shadow 关闭（同层 runtime 先到先得）：
        // 默认关闭投影直接跳过它们（不注册、不报错、不每次重试），避免把可关闭的
        // 默认投影也拖成失败。
        const runtimeBlocked = sameScopeRuntimeOf(record);
        // v21.2：默认快照在**会话创建时冻结**（首次投影）。之后全局默认 / 可见性 /
        // 项目覆盖变化不再影响本会话（只写配置、只影响新会话）；这里直接复用快照。
        let disabled;
        if (record.defaultsFrozen) {
            disabled = [...record.projectDefaults].filter((name) => !hostNames.has(name));
        }
        else {
            // v21：禁用名单 = 旧有效默认关闭名单 ∪ 可见性 / 每工作区默认关掉的名字。
            // 后者可能不在任何默认名单里（mode/selected、workspaces[ws].defaultEnabled=false），
            // 所以先用 visibilityNames 发现，再批量取统一默认快照。
            const legacyDisabled = preloadedDisabled ?? (await effectiveDisabledOf(record.cwd));
            const visibilityNames = await visibilityNamesOf(record.cwd);
            const namesToResolve = [...new Set([...legacyDisabled, ...visibilityNames])];
            const capabilities = await capabilityDefaultsOf(namesToResolve, record.cwd);
            record.capabilities = new Map(capabilities);
            disabled = [];
            for (const name of namesToResolve) {
                if (hostNames.has(name))
                    continue;
                const capability = capabilities.get(name);
                const isDisabled = capability !== undefined ? !capability.effectiveDefaultEnabled : legacyDisabled.includes(name);
                if (isDisabled)
                    disabled.push(name);
            }
            record.projectDefaults = new Set(disabled);
            // 冻结原始三层快照：列表行 flags（globalDefaultDisabled / effectiveDefaultEnabled）
            // 也使用创建时口径，避免配置变化后会话视图与运行时不一致。
            try {
                record.skillDefaults = await defaultsOf(record.cwd);
            }
            catch {
                record.skillDefaults = undefined;
            }
            record.defaultsFrozen = true;
        }
        // 常见路径：没有任何默认关闭、也没有待处理项、也没有显式会话开关
        // ⇒ 不必读 registry（显式开关也要走下面的恢复逻辑，不能提前返回）。
        if (disabled.length === 0 &&
            record.projectShadows.size === 0 &&
            record.projectPending.size === 0 &&
            record.explicit.size === 0 &&
            record.defaultBlocked.size === 0) {
            return { ok: true };
        }
        const sessionId = typeof record.agent?.id === "string" ? record.agent.id : undefined;
        let injected;
        try {
            injected = await registry.injectedNames(record.agent, sessionId, record.cwd);
        }
        catch {
            injected = undefined;
        }
        // 磁盘技能名（全局默认必须同样作用于磁盘条目）；缺 dep 时退化为只处理注入条目。
        //
        // 只在**默认关闭名单非空**时读取磁盘视图：仅存在显式会话开关时不需要它
        // （显式开关由 `restoreExplicit` / `setEnabled` 按可见名字处理），避免每次
        // 列表刷新都对全部技能做一遍磁盘扫描。
        let diskNames;
        if (deps.diskNames !== undefined && record.projectDefaults.size > 0) {
            try {
                diskNames = new Set(await deps.diskNames(record.cwd));
            }
            catch {
                diskNames = undefined;
            }
        }
        if (injected === undefined && diskNames === undefined) {
            if (disabled.length > 0) {
                for (const name of disabled)
                    record.projectPending.add(name);
                scheduleRetry(record, attempt);
            }
            return { ok: true };
        }
        // 注入名单快照不可用（snapshot 失败 / preset 尚未就绪）时无法区分「不是注入
        // 技能」与「尚未出现」，未知名字一律按 pending 重试。
        const injectedUnknown = injected === undefined;
        const names = new Set([
            ...record.projectDefaults,
            ...record.projectShadows.keys(),
            ...record.explicit.keys(),
            ...record.projectPending,
            ...record.defaultBlocked,
        ]);
        const errors = [];
        const toDisable = [];
        const toEnable = [];
        for (const name of [...names].sort()) {
            const desired = desiredEnabled(record, name);
            // 硬失败封锁：默认已恢复或用户显式开启 ⇒ 解除；仍要关闭 ⇒ 跳过（已报过）。
            if (record.defaultBlocked.has(name)) {
                if (desired)
                    record.defaultBlocked.delete(name);
                else
                    continue;
            }
            const known = injected?.has(name) === true ||
                diskNames?.has(name) === true ||
                record.projectShadows.has(name) ||
                record.shadows.has(name) ||
                (sessionId !== undefined && registry.knowsInjected(sessionId, name));
            if (!known) {
                if (record.projectDefaults.has(name)) {
                    if (injectedUnknown) {
                        record.projectPending.add(name);
                        scheduleRetry(record, attempt);
                        continue;
                    }
                    const tries = (record.projectAttempts.get(name) ?? 0) + 1;
                    record.projectAttempts.set(name, tries);
                    if (tries <= 3) {
                        // 可能是 preset 层尚未就绪：留待下一次读取重试。
                        record.projectPending.add(name);
                        scheduleRetry(record, attempt);
                        continue;
                    }
                    warnSkip(record, name, `capability-panel: 默认关闭名单中的 "${name}" 不是宿主注入技能或磁盘技能（或宿主尚未提供），已跳过`);
                }
                record.projectPending.delete(name);
                continue;
            }
            record.projectAttempts.delete(name);
            if (desired)
                toEnable.push(name);
            else if (runtimeBlocked.has(name)) {
                // 同层 runtime 冲突：shadow 必然无效（同层先到先得），不进入关闭名单 /
                // 失败名单；只 warn 一次保留可观测性（视图与 Jev 枚举同样标注原因）。
                record.projectPending.delete(name);
                warnSkip(record, name, `capability-panel: "${name}" ${SAME_SCOPE_RUNTIME_REASON}；默认关闭投影已跳过（该技能在本会话保持启用）`);
            }
            else
                toDisable.push(name);
        }
        // —— 关闭：一次目录发现 + 批量注册 + 一次 read-after 校验 ——
        if (toDisable.length > 0) {
            let prepared;
            try {
                prepared = await registry.prepareShadows(record.agent, sessionId, record.cwd, new Set(toDisable));
            }
            catch {
                prepared = undefined;
            }
            const created = [];
            const applied = [];
            for (const name of toDisable) {
                const explicitOff = record.explicit.get(name) === false;
                const result = registerShadowCore(record, name, !explicitOff);
                if (!result.ok) {
                    errors.push(...result.errors);
                    if (result.retryable === true) {
                        record.projectPending.add(name);
                        scheduleRetry(record, attempt);
                    }
                    continue;
                }
                const recorded = record.shadows.get(name) ?? record.projectShadows.get(name);
                if (result.created === true && recorded !== undefined)
                    created.push({ name, recorded });
                applied.push(name);
            }
            let verified;
            if (created.length > 0) {
                try {
                    verified = await registry.verifyShadows(record.agent, record.cwd, new Set(created.map((entry) => entry.name)));
                }
                catch {
                    verified = undefined;
                }
            }
            const hardFailed = new Set();
            if (verified !== undefined) {
                for (const entry of created) {
                    if (verified.get(entry.name) === true)
                        continue;
                    // 同层更高优先级 provider 抢先（preset 自带 filesystem：rank 100/200
                    // < runtime 250）：撤销注册并回滚簿记，逐名报业务失败。
                    record.shadows.delete(entry.name);
                    record.projectShadows.delete(entry.name);
                    try {
                        entry.recorded();
                    }
                    catch {
                        /* 回滚失败无额外副作用 */
                    }
                    record.projectPending.delete(entry.name);
                    record.defaultBlocked.add(entry.name);
                    hardFailed.add(entry.name);
                    const message = `skill "${entry.name}" 由同作用域的更高优先级条目（如 preset 自带的技能提供器）提供，无法关闭；能力面板已把该行标为不可全局切换`;
                    errors.push(message);
                    warnSkip(record, entry.name, `capability-panel: ${message}`);
                }
            }
            // register 触发的 skills/change 会清掉刚缓存的元数据：显式写回（展示用）。
            if (prepared !== undefined) {
                for (const name of applied) {
                    if (hardFailed.has(name))
                        continue;
                    const row = prepared.rows.get(name);
                    if (row === undefined)
                        continue;
                    try {
                        registry.keepShadowed(record.agent, sessionId, row);
                    }
                    catch {
                        /* 缓存写回失败只影响展示，不影响启停 */
                    }
                }
            }
            for (const name of applied) {
                if (!hardFailed.has(name))
                    record.projectPending.delete(name);
            }
        }
        // —— 开启：逐条解除（数量少；read-after 校验在 releaseShadow 内） ——
        for (const name of toEnable) {
            const result = await releaseShadow(record, name);
            if (result.ok) {
                record.projectPending.delete(name);
                continue;
            }
            errors.push(...result.errors);
            if (result.retryable === true) {
                record.projectPending.add(name);
                scheduleRetry(record, attempt);
            }
            else {
                // 同层冲突等硬失败：不再重试（重试也不会变），只保留错误给调用方。
                record.projectPending.delete(name);
            }
        }
        return errors.length > 0 ? { ok: false, errors } : { ok: true };
    }
    /** 项目默认投影的串行化入口（同一 session 的多次 reconcile 不并发注册）。 */
    function runApply(record, attempt = 0, preloadedDisabled) {
        return withQueue(record, () => applyProjectDefaults(record, attempt, preloadedDisabled));
    }
    /**
     * 恢复显式会话开关（list 路径，能同时看到磁盘 + 注入技能名）。
     *
     * `applyProjectDefaults` 只处理**默认关闭名单**里的名字；会话显式开关还可能
     * 落在「不在默认名单里」的技能上（用户手动关掉一个默认启用的技能）。这里按
     * "当前仍可见的名字"恢复：可见 ⇒ 按状态注册/解除 shadow；已删除 ⇒ 清掉显式
     * 覆盖并落盘（避免重启后给已删技能造出幽灵 shadow）。
     */
    async function restoreExplicit(record, visibleNames, runtimeBlocked = EMPTY_NAMES) {
        if (record.explicit.size === 0)
            return;
        await withQueue(record, async () => {
            const sessionId = typeof record.agent?.id === "string" ? record.agent.id : undefined;
            for (const [name, enabled] of [...record.explicit.entries()]) {
                // 宿主注入能力不能被显式关闭：清掉历史遗留的显式记录并跳过投影。
                if (record.hostInjected.has(name)) {
                    record.explicit.delete(name);
                    if (sessionId !== undefined && deps.state !== undefined) {
                        await deps.state.setSkill(sessionId, name, undefined, metaOf(record));
                    }
                    continue;
                }
                // v21：不可见能力的显式覆盖**保留但不生效**（契约 §2.3）；不投影 shadow，
                // 也不当作"已删除"清掉，恢复可见后重新生效。
                if (invisibleOf(record, name))
                    continue;
                // v1.22.2：同层 runtime 冲突的显式关闭永远无法生效（shadow 注册拿不到效果）：
                // 不重复尝试注册 / 回滚（保留显式意图；视图按实际状态显示恒启用 + 原因）。
                if (!enabled && runtimeBlocked.has(name))
                    continue;
                if (!visibleNames.has(name)) {
                    record.explicit.delete(name);
                    if (sessionId !== undefined && deps.state !== undefined) {
                        await deps.state.setSkill(sessionId, name, undefined, metaOf(record));
                    }
                    continue;
                }
                const result = enabled ? await releaseShadow(record, name) : await ensureShadow(record, name, false);
                // 失败保留意图（下次读取重试），不清显式记录。
                if (result.ok)
                    rebucketShadow(record, name);
            }
        });
    }
    /** 构造完成后回填（供 agent/created 时立即应用落盘开关；见 onAgentCreated）。 */
    let registryApi;
    /**
     * 把落盘的显式开关在 agent 创建时**立即**批量应用。
     *
     * 背景：默认关闭投影（{@link applyProjectDefaults}）只覆盖名单里的名字，显式
     * 开关还可能落在名单之外（用户手动关掉默认启用的技能）；宿主重启 / resume 后
     * 模型首轮可能先于面板加载，出现「面板显示 19 / 模型实际 155」的不一致。这里
     * 在创建路径用现有 `setEnabledBatch`（一次目录发现 + 一次落盘）提前收敛。
     */
    async function applyPersistedExplicit(record) {
        const api = registryApi;
        const sessionId = typeof record.agent?.id === "string" ? record.agent.id : undefined;
        if (api === undefined || deps.state === undefined || sessionId === undefined)
            return;
        await deps.state.ready();
        const hostNames = await hostInjectedOf(record);
        const entries = Object.entries(deps.state.skills(sessionId))
            .filter(([name]) => !hostNames.has(name))
            .map(([name, enabled]) => ({ name, enabled }));
        if (entries.length === 0)
            return;
        const result = await api.setEnabledBatch({ sessionId, entries });
        const failed = result.outcomes.filter((outcome) => outcome.ok !== true).length;
        if (failed > 0) {
            deps.logger?.warn?.(`capability-panel: 会话恢复时 ${failed} 个技能显式开关未能立即应用`);
        }
    }
    /**
     * 生命周期回调：登记 + **立即**应用默认关闭名单与落盘显式开关。
     *
     * agent/created 是 serial 且被 await：返回 Promise 可把首轮前的 shadow 收敛
     * 纳入创建路径（全局默认 / 项目默认对磁盘技能同样要生效，不能等面板 list）；
     * 失败只 warn，绝不让 agent 创建失败。
     */
    function onAgentCreated(agent) {
        const record = track(agent);
        if (record === undefined)
            return;
        return (async () => {
            await hydrateExplicit(record);
            const hostNames = await hostInjectedOf(record);
            const disabled = (await effectiveDisabledOf(record.cwd)).filter((name) => !hostNames.has(name));
            record.projectDefaults = new Set(disabled);
            if (disabled.length > 0) {
                const result = await runApply(record, 0, disabled);
                if (!result.ok) {
                    deps.logger?.warn?.(`capability-panel: 默认关闭投影失败（${result.errors.slice(0, 3).join("; ")}）`);
                }
            }
            else {
                // 无默认关闭：延后一次（preset 层 / registry 可能稍后才就绪；幂等）。
                scheduleRetry(record, 0);
            }
            // 落盘显式开关最后应用（优先级最高；批量路径一次目录发现 + 一次落盘）。
            await applyPersistedExplicit(record);
        })().catch((error) => {
            deps.logger?.warn?.(`capability-panel: 会话恢复技能开关失败（${String(error)}）`);
        });
    }
    // —— 生命周期簿记 ——
    if (typeof ctx.on === "function") {
        const offCreated = ctx.on("agent/created", ({ agent }) => onAgentCreated(agent));
        if (typeof offCreated === "function")
            listeners.push(offCreated);
        const offDisposed = ctx.on("agent/disposed", ({ agent }) => {
            // 不手动 dispose shadow：注册挂在该 agent ctx 的效果上，fiber 销毁即回收。
            if (agent?.id === undefined)
                return;
            const record = sessions.get(agent.id);
            if (record?.retryTimer !== undefined)
                clearTimeout(record.retryTimer);
            sessions.delete(agent.id);
            deps.registry?.invalidateSession(agent.id);
        });
        if (typeof offDisposed === "function")
            listeners.push(offDisposed);
    }
    const api = {
        /** 数组形态（宿主内部：jev / session-bulk 等）：丢掉 hiddenCount。 */
        async list(baseList, cwd, sessionId) {
            const internal = registryApi;
            if (internal === undefined)
                return [];
            return (await internal.listView(baseList, cwd, sessionId)).skills;
        },
        async listView(baseList, cwd, sessionId) {
            const record = sessionId !== undefined ? find(sessionId) : undefined;
            // 默认值三层快照（全局默认 + 工作区覆盖）；行字段与运行时投影共用同一口径。
            // v21.2：live session 用创建时冻结的默认三层快照（不再读新配置）；冷会话
            // （无 live agent）仍按当前配置投影，下次 resume 时在创建路径重新冻结。
            const defaults = record?.skillDefaults ?? (await defaultsOf(cwd));
            // 宿主注入能力不吃默认关闭 / 可见性：先取名字集合，再把它们从关闭名单剔除。
            const hostNames = record !== undefined ? await hostInjectedOf(record) : new Set();
            const effectiveDisabled = new Set([...effectiveDisabledSetOf(defaults)].filter((name) => !hostNames.has(name)));
            // 冷会话（agent 已释放）没有 record，但面板仍应显示落盘快照而不是默认全开。
            let persisted = {};
            // 只有「派生继承会话」的快照是"缺席即关闭"；派生继承工作区没有快照，
            // 缺席名字应回落到工作区 / 项目默认（否则面板会把注入技能全显示成关闭）。
            let derivedSessionSnapshot = false;
            if (sessionId !== undefined && deps.state !== undefined) {
                await deps.state.ready();
                persisted = deps.state.skills(sessionId);
                derivedSessionSnapshot = deps.state.entries()[sessionId]?.derivedMode === "session";
            }
            // 默认关闭投影（fire-and-await；读路径允许触发一次幂等 reconcile）。
            if (record !== undefined)
                await runApply(record, 0, [...effectiveDisabled]);
            const diskRows = await baseList(cwd);
            let injectedRows = [];
            if (deps.registry !== undefined) {
                try {
                    injectedRows = await deps.registry.merge({
                        cwd,
                        // 冷会话（无 live agent）退化为无 scope 读：只看得见 global 层注入。
                        sessionId: record !== undefined ? sessionId : undefined,
                        diskRows,
                        // `disabledInProject` 沿用「项目级覆盖」口径（全局默认层由新字段表达）。
                        projectDisabled: defaults.projectDisabled,
                    });
                }
                catch {
                    injectedRows = [];
                }
                // v21 修复：工作区 / 会话作用域快照可能漏掉全局注入技能（插件 / preset
                // 注入），用**全局注入行**补齐；磁盘行、项目行、shadow 行与后续 toggleable
                // 过滤保持原样。
                //
                // v21.3 性能：全局注入行由 registry 短 TTL 缓存（3s + `skills/change` 失效），
                // 不再每次列表都做第二次全量 snapshot；缓存与 cwd 无关，这里按当前工作区的
                // 磁盘行 / 项目禁用名单做二次过滤与标注。失败静默降级（结果仍基于 session merge）。
                if (cwd !== undefined) {
                    try {
                        const globalInjected = typeof deps.registry.globalInjected === "function"
                            ? await deps.registry.globalInjected()
                            : // 兼容旧/测试 registry 桥：无缓存入口时退回一次性全局 merge。
                                await deps.registry.merge({
                                    cwd: undefined,
                                    sessionId: undefined,
                                    diskRows: [],
                                    projectDisabled: new Set(),
                                });
                        const existing = new Set([...diskRows, ...injectedRows].map((row) => row.name));
                        const candidates = globalInjected
                            .filter((row) => row.injected === true && !existing.has(row.name))
                            // `disabledInProject` 是工作区相关字段（缓存里为空集口径），这里按当前
                            // 项目覆盖名单重标，避免跨工作区复用缓存时显示错误。
                            .map((row) => ({ ...row, disabledInProject: defaults.projectDisabled.has(row.name) }));
                        injectedRows = supplementInjectedRows(injectedRows, candidates);
                    }
                    catch {
                        /* 防御性补全失败不影响主列表 */
                    }
                }
            }
            const rows = [...diskRows, ...injectedRows].sort((a, b) => a.name.localeCompare(b.name));
            /**
             * 全局磁盘行被**项目副本**遮蔽：该项目行才是本项目实际生效的条目（磁盘列表
             * 已按「项目根在前」排序，首屏/Jev 又都按 name 去重）。会话视图里过滤掉这条
             * 重复的全局行，避免同名两行、也避免把被遮蔽的全局行当成"当前启用"。
             */
            const shadowedByProjectSkill = (row) => row.injected !== true && row.projectShadow === "skill";
            /**
             * 全局磁盘行被**项目屏蔽占位（shadow stub）**遮蔽：该技能在本项目内被宿主
             * 原生禁用（占位行因双向 false 已被过滤），但全局行本身仍可见/可 toggle。
             * 它在本项目的默认态必须是"关闭"——不能再用 `!shadowed(record, name)`
             * 判断（stub 是磁盘文件层面的遮蔽，不在 record 的 runtime shadow 里）。
             */
            const shadowedByProjectStub = (row) => row.injected !== true && row.projectShadow === "stub";
            // 硬关闭的条目（文件级双向 false、项目内 shadow stub）不可在会话层切换：
            // shadow 只能「再藏一层」，无法把文件级禁用反向开启，过滤掉避免误导。
            const toggleable = rows.filter((row) => row.shadowStub !== true &&
                !shadowedByProjectSkill(row) &&
                (row.invocation.modelInvocable || row.invocation.userInvocable));
            // 恢复显式会话开关（磁盘 + 注入都覆盖；已删除技能顺便清理覆盖记录）。
            // 注意：不可见条目也要传给 restoreExplicit —— 它的显式覆盖要**保留**（契约
            // §2.3：不可见能力的显式值保留但不生效），不能在这里被当作"已删除"清掉。
            const allNames = toggleable.map((row) => row.name);
            // v1.22.2：同层 runtime 冲突名（agent 精确 scope 层已有非本插件 shadow 的
            // runtime 注册）—— 宿主同层 runtime 先到先得，shadow 无法覆盖。视图 / 枚举
            // 阶段直接判为不可禁用（不写、不失败回滚），并给出可读原因。
            const runtimeBlockedNames = record !== undefined ? sameScopeRuntimeOf(record) : EMPTY_NAMES;
            if (record !== undefined)
                await restoreExplicit(record, new Set(allNames), runtimeBlockedNames);
            // v21：批量取可见性 + 每工作区默认；工作区视图过滤不可见条目并计 hiddenCount。
            // v21.2：live session 用**冻结快照**（全局默认/可见性变更不影响已存在会话的
            // 展示与运行时；创建后新出现的名字惰性补入）；冷会话（无 live agent）仍按
            // 当前配置投影（下次 resume 会在创建时重新冻结）。
            const workspaceCwd = record?.cwd ?? cwd;
            // v21.2：live session 只用冻结快照里已解析的能力（未解析 = 创建时可见 + 默认开，
            // 不再读新配置）；冷会话按当前配置投影（下次 resume 会在创建时重新冻结）。
            const capabilities = record !== undefined
                ? new Map(allNames.flatMap((name) => {
                    const cached = record.capabilities.get(name);
                    return cached !== undefined ? [[name, cached]] : [];
                }))
                : await capabilityDefaultsOf(allNames, workspaceCwd);
            const workspaceView = workspaceCwd !== undefined;
            let hiddenCount = 0;
            const visibleRows = toggleable.filter((row) => {
                if (row.hostInjected === true)
                    return true;
                const capability = capabilities.get(row.name);
                if (workspaceView && capability !== undefined && !capability.visible) {
                    hiddenCount += 1;
                    return false;
                }
                return true;
            });
            const views = visibleRows.map((row) => {
                const explicit = record?.explicit.get(row.name);
                // 实际注册状态（默认关闭投影 + 会话 shadow 共同决定）。冷会话没有 shadow，
                // 用 v21 统一默认快照（缺省回退旧的全局默认关闭名单）。
                const coldCapability = capabilities.get(row.name);
                const registered = record !== undefined
                    ? !shadowed(record, row.name)
                    : coldCapability !== undefined
                        ? coldCapability.effectiveDefaultEnabled
                        : !effectiveDisabled.has(row.name);
                // 优先级：显式会话覆盖 > 项目级默认（stub 遮蔽）> 落盘快照（冷会话 /
                // 派生会话缺席名字按关闭）> 实际注册状态。
                const persistedValue = persisted[row.name];
                const enabledInSession = explicit !== undefined
                    ? explicit
                    : shadowedByProjectStub(row)
                        ? false
                        : persistedValue !== undefined
                            ? persistedValue
                            : derivedSessionSnapshot
                                ? false
                                : registered;
                // v21：可见性 + 每工作区默认（覆盖旧 flags 的 effectiveDefaultEnabled，
                // 否则工作区默认开关会显示成"跟随兜底全局默认"）。
                const capability = capabilities.get(row.name);
                const hostRow = row.hostInjected === true;
                // v1.22.2：同层 runtime 冲突 ⇒ shadow 永远无法覆盖；实际恒启用、不可切换。
                const runtimeBlocked = record !== undefined && !hostRow && runtimeBlockedNames.has(row.name);
                const flags = skillDefaultFlags(defaults, row.name);
                return {
                    ...row,
                    // v20.1 B2：默认态四列（全局 / 项目 / 有效），前后端共用同一口径。
                    ...flags,
                    ...(capability !== undefined && !hostRow
                        ? {
                            effectiveDefaultEnabled: capability.effectiveDefaultEnabled,
                            visibilityMode: capability.visibilityMode,
                            visibleWorkspaceCount: capability.visibleWorkspaceCount,
                            globalDefaultEnabled: capability.globalDefaultEnabled,
                            workspaceDefaultEnabled: capability.workspaceDefaultEnabled,
                            ...(capability.projectOverride !== undefined
                                ? { projectDefaultEnabledByOverride: capability.projectOverride }
                                : {}),
                            ...(workspaceView ? { visibleInWorkspace: capability.visible } : {}),
                            ...(!capability.visible ? { disabledByVisibility: true, enabledInSession: false } : {}),
                        }
                        : {}),
                    // 宿主注入 = 运行基线：恒启用、不可切换、不吃可见性 / 落盘显式开关。
                    ...(hostRow ? { hostInjected: true } : {}),
                    ...(runtimeBlocked
                        ? {
                            runtimeShadowBlocked: true,
                            runtimeShadowBlockedReason: SAME_SCOPE_RUNTIME_REASON,
                        }
                        : {}),
                    enabledInSession: hostRow || runtimeBlocked ? true : enabledInSession,
                    canToggleInSession: hostRow || runtimeBlocked ? false : record !== undefined || deps.state !== undefined,
                    ...(hostRow || runtimeBlocked
                        ? {}
                        : record === undefined && deps.state !== undefined
                            ? { activationPending: true }
                            : {}),
                };
            });
            return { skills: views, hiddenCount };
        },
        async setEnabled(input) {
            if (disposed)
                return { ok: false, errors: ["skill session registry disposed"] };
            const sessionId = typeof input?.sessionId === "string" ? input.sessionId : "";
            const name = typeof input?.name === "string" ? input.name : "";
            if (sessionId.length === 0)
                return { ok: false, errors: ["sessionId is required"] };
            if (name.length === 0)
                return { ok: false, errors: ["skill name is required"] };
            const record = find(sessionId);
            if (record?.hostInjected.has(name) === true) {
                return { ok: false, errors: [HOST_INJECTED_REASON] };
            }
            // 宿主注入能力（随包 / 宿主预设 / 官方插件）只读展示，任何作用域都不接受开关。
            if (deps.registry !== undefined) {
                try {
                    const verdict = await deps.registry.inspectName(name, {
                        ...(record?.cwd !== undefined ? { cwd: record.cwd } : {}),
                        sessionId,
                    });
                    if (verdict?.row?.hostInjected === true) {
                        if (record !== undefined)
                            record.hostInjected.add(name);
                        return { ok: false, errors: [HOST_INJECTED_REASON] };
                    }
                }
                catch {
                    /* registry 暂不可用：交给下面的常规路径（默认不会关闭宿主能力） */
                }
            }
            if (record === undefined) {
                // 冷会话（teammate 已结束）：没有 live agent ctx，无法注册 shadow；
                // 先落盘，等下次 restore / resume 时由 applyPersistedExplicit 应用。
                if (deps.state === undefined)
                    return { ok: false, errors: [`session not found: ${sessionId}`] };
                await deps.state.ready();
                await deps.state.setSkill(sessionId, name, input.enabled);
                return { ok: true };
            }
            // v21：不可见能力拒绝会话开关（用户须先在全局开启可见）。
            // v21.2：用**本会话冻结快照**判定（创建后全局改为不可见不影响已存在会话）。
            const gateCapability = await sessionCapabilityOf(record, name);
            if (gateCapability !== undefined && !gateCapability.visible) {
                return { ok: false, errors: [INVISIBLE_CAPABILITY_ERROR] };
            }
            const skills = skillsOf(record);
            if (typeof skills?.register !== "function") {
                return { ok: false, errors: [`skills service unavailable for session ${sessionId}`] };
            }
            if (deps.registry === undefined) {
                // 无 registry 桥（旧装配）：保持旧的显式开关行为。
                return withQueue(record, async () => {
                    await hydrateExplicit(record);
                    if (input.enabled === undefined)
                        record.explicit.delete(name);
                    else
                        record.explicit.set(name, input.enabled === true);
                    // v21.2：默认 fallback 用会话冻结快照（不重新读配置）。
                    const capability = await sessionCapabilityOf(record, name);
                    if (capability !== undefined && !capability.visible) {
                        return { ok: false, errors: [INVISIBLE_CAPABILITY_ERROR] };
                    }
                    const desired = desiredEnabled(record, name);
                    if (!desired && sameScopeRuntimeOf(record).has(name)) {
                        return { ok: false, errors: [SAME_SCOPE_RUNTIME_REASON] };
                    }
                    const result = desired ? await releaseShadow(record, name) : await ensureShadow(record, name, record.explicit.get(name) !== false);
                    if (result.ok) {
                        rebucketShadow(record, name);
                        // 落盘：失败只 warn（本次运行内仍生效），不影响开关结果。
                        if (deps.state !== undefined)
                            await deps.state.setSkill(sessionId, name, input.enabled, metaOf(record));
                    }
                    return result;
                });
            }
            return withQueue(record, async () => {
                await hydrateExplicit(record);
                // v21.2：默认 fallback 用**会话冻结快照**（默认/可见性变更只影响新会话）。
                const capability = await sessionCapabilityOf(record, name);
                if (capability !== undefined && !capability.visible) {
                    return { ok: false, errors: [INVISIBLE_CAPABILITY_ERROR] };
                }
                const defaultEnabled = capability !== undefined ? capability.effectiveDefaultEnabled : !record.projectDefaults.has(name);
                const desired = input.enabled === undefined ? defaultEnabled : input.enabled === true;
                // v1.22.2：同层 runtime 冲突无法用 shadow 关闭 —— 直接业务失败（不注册 / 不回滚）。
                if (!desired && sameScopeRuntimeOf(record).has(name)) {
                    return { ok: false, errors: [SAME_SCOPE_RUNTIME_REASON] };
                }
                const explicitOff = input.enabled === false;
                const result = desired
                    ? await releaseShadow(record, name)
                    : await ensureShadow(record, name, !explicitOff);
                if (!result.ok)
                    return { ok: false, errors: result.errors };
                // 校验成功后才写显式状态（失败保留原状），并把 shadow 归到正确桶。
                if (input.enabled === undefined)
                    record.explicit.delete(name);
                else
                    record.explicit.set(name, input.enabled === true);
                rebucketShadow(record, name);
                // 落盘：失败只 warn（本次运行内仍生效），不向 RPC 报错误导 UI。
                if (deps.state !== undefined)
                    await deps.state.setSkill(sessionId, name, input.enabled, metaOf(record));
                return { ok: true };
            });
        },
        /**
         * 批量会话开关（性能路径）：**整批一次**目录发现 + **一次**落盘。
         *
         * 语义与逐条 `setEnabled` 一致（`false` 注册 shadow / `true` 解除 /
         * `undefined` 清除显式覆盖回项目默认）；逐项失败不影响其它条目，成功项用
         * 一次 `state.setToggles` 落盘。read-after 校验用一次快照覆盖整批，
         * ghost shadow（宿主注册表里仍是本插件 shadow、本地没有 disposer）与同层
         * runtime 冲突都按单条口径判为失败，不做假成功。
         */
        async setEnabledBatch(input) {
            if (disposed)
                return { ok: false, errors: ["skill session registry disposed"], outcomes: [] };
            const sessionId = typeof input?.sessionId === "string" ? input.sessionId : "";
            if (sessionId.length === 0)
                return { ok: false, errors: ["sessionId is required"], outcomes: [] };
            if (!Array.isArray(input?.entries))
                return { ok: false, errors: ["entries must be an array"], outcomes: [] };
            /** 去重（同名后者覆盖）并保持首次出现顺序。 */
            const wanted = new Map();
            for (const raw of input.entries) {
                if (raw === null || typeof raw !== "object")
                    continue;
                const name = typeof raw.name === "string" ? raw.name : "";
                if (name.length === 0)
                    continue;
                const rawEnabled = raw.enabled;
                wanted.set(name, rawEnabled === true ? true : rawEnabled === false ? false : undefined);
            }
            if (wanted.size === 0)
                return { ok: true, errors: [], outcomes: [] };
            const record = find(sessionId);
            if (record !== undefined)
                await hostInjectedOf(record);
            if (record === undefined) {
                if (deps.state === undefined) {
                    return { ok: false, errors: [`session not found: ${sessionId}`], outcomes: [] };
                }
                await deps.state.ready();
                const writes = {};
                const outcomes = [];
                for (const [name, enabled] of wanted) {
                    // 冷会话也可能命中宿主注入技能（registry 无 agent 时按 global 视图判定）。
                    let host = false;
                    if (deps.registry !== undefined) {
                        try {
                            const verdict = await deps.registry.inspectName(name, { sessionId });
                            host = verdict?.row?.hostInjected === true;
                        }
                        catch {
                            host = false;
                        }
                    }
                    if (host) {
                        outcomes.push({ name, ok: false, errors: [HOST_INJECTED_REASON] });
                        continue;
                    }
                    writes[name] = enabled;
                    outcomes.push({ name, ok: true });
                }
                if (Object.keys(writes).length > 0)
                    await deps.state.setToggles(sessionId, "skills", writes);
                return { ok: true, errors: [], outcomes };
            }
            const skills = skillsOf(record);
            if (typeof skills?.register !== "function") {
                return { ok: false, errors: [`skills service unavailable for session ${sessionId}`], outcomes: [] };
            }
            return withQueue(record, async () => {
                await hydrateExplicit(record);
                // 刷新宿主注入集合：即使 prepareShadows 失败，也能拦住宿主能力。
                await hostInjectedOf(record);
                // v21.2：默认 fallback 用**会话冻结快照**（未缓存的名字一次补入）。
                const capabilityMap = await sessionCapabilitiesOf(record, [...wanted.keys()]);
                const registry = deps.registry;
                const agent = record.agent;
                const names = new Set(wanted.keys());
                // v1.22.2：同层 runtime 冲突名（shadow 无法覆盖）—— 关闭请求逐项明确失败。
                const runtimeBlocked = sameScopeRuntimeOf(record);
                // 一次目录发现：整批的注入元数据（展示缓存）+ ghost shadow 判定。
                let prepared;
                if (registry !== undefined) {
                    try {
                        prepared = await registry.prepareShadows(agent, sessionId, record.cwd, names);
                    }
                    catch {
                        prepared = undefined;
                    }
                }
                const outcomes = new Map();
                const persistWrites = {};
                /** 本批真正动过 shadow 的项（稍后用一次快照批量校验）。 */
                const touched = [];
                /** 成功关闭的名字（含已存在的 shadow）：稍后统一写回展示元数据。 */
                const disabledNames = [];
                for (const [name, enabled] of wanted) {
                    // 宿主注入能力只读展示：即使批量请求里带了它，也逐项明确失败。
                    if (record.hostInjected.has(name) || prepared?.rows.get(name)?.hostInjected === true) {
                        outcomes.set(name, { name, ok: false, errors: [HOST_INJECTED_REASON] });
                        continue;
                    }
                    const capability = capabilityMap.get(name);
                    // v21：不可见能力不能写会话开关（整批不因此失败；逐项给出业务失败）。
                    if (capability !== undefined && !capability.visible) {
                        outcomes.set(name, { name, ok: false, errors: [INVISIBLE_CAPABILITY_ERROR] });
                        continue;
                    }
                    const defaultEnabled = capability !== undefined ? capability.effectiveDefaultEnabled : !record.projectDefaults.has(name);
                    const desired = enabled === undefined ? defaultEnabled : enabled === true;
                    if (!desired && runtimeBlocked.has(name)) {
                        outcomes.set(name, { name, ok: false, errors: [SAME_SCOPE_RUNTIME_REASON] });
                        continue;
                    }
                    const prevExplicit = record.explicit.get(name);
                    if (!desired) {
                        // 关闭：`false` = 显式关闭；`undefined` = 项目默认禁用驱动的 shadow。
                        const viaProject = enabled !== false;
                        const result = registerShadowCore(record, name, viaProject);
                        if (!result.ok) {
                            outcomes.set(name, { name, ok: false, errors: result.errors });
                            continue;
                        }
                        const recorded = record.shadows.get(name) ?? record.projectShadows.get(name);
                        if (enabled === undefined)
                            record.explicit.delete(name);
                        else
                            record.explicit.set(name, false);
                        rebucketShadow(record, name);
                        // 只对**本次新建**的 shadow 做 read-after 校验（与单条幂等短路一致）。
                        if (recorded !== undefined && result.created === true) {
                            touched.push({ name, kind: "disabled", recorded, prevExplicit });
                        }
                        disabledNames.push(name);
                        persistWrites[name] = enabled;
                        outcomes.set(name, { name, ok: true });
                        continue;
                    }
                    // 开启：解除 shadow（显式开启 / 清除显式覆盖回项目默认）。
                    const released = releaseShadowCore(record, name);
                    if (!released.ok) {
                        outcomes.set(name, { name, ok: false, errors: released.errors });
                        continue;
                    }
                    // 本地没有 disposer、但宿主快照里胜者已是本插件 shadow = ghost：不做假成功。
                    if (!released.released && prepared?.ownShadow.has(name) === true) {
                        outcomes.set(name, {
                            name,
                            ok: false,
                            errors: [
                                `skill "${name}" 的会话级禁用仍由宿主技能注册表持有（可能来自插件重载前的实例），无法在本会话恢复；请重新打开该会话`,
                            ],
                        });
                        continue;
                    }
                    if (enabled === undefined)
                        record.explicit.delete(name);
                    else
                        record.explicit.set(name, true);
                    touched.push({ name, kind: "enabled", restore: released.restore, prevExplicit });
                    persistWrites[name] = enabled;
                    outcomes.set(name, { name, ok: true });
                }
                // 一次 read-after 校验（等同逐条 `ensureShadow` / `releaseShadow` 的校验）。
                if (registry !== undefined && touched.length > 0) {
                    let verified;
                    try {
                        verified = await registry.verifyShadows(agent, record.cwd, new Set(touched.map((entry) => entry.name)));
                    }
                    catch {
                        verified = undefined;
                    }
                    if (verified !== undefined) {
                        for (const entry of touched) {
                            if (outcomes.get(entry.name)?.ok !== true)
                                continue;
                            const still = verified.get(entry.name) === true;
                            if (entry.kind === "disabled" && !still) {
                                // 同层 runtime 先到先得（宿主 registry 硬边界）：撤销簿记并回滚注册。
                                record.shadows.delete(entry.name);
                                record.projectShadows.delete(entry.name);
                                try {
                                    entry.recorded();
                                }
                                catch {
                                    /* 回滚失败无额外副作用 */
                                }
                                if (entry.prevExplicit === undefined)
                                    record.explicit.delete(entry.name);
                                else
                                    record.explicit.set(entry.name, entry.prevExplicit);
                                delete persistWrites[entry.name];
                                outcomes.set(entry.name, {
                                    name: entry.name,
                                    ok: false,
                                    errors: [`skill "${entry.name}" 由同作用域已注册的运行时条目提供，无法在本会话禁用`],
                                });
                            }
                            else if (entry.kind === "enabled" && still) {
                                // no-op disposer / 旧实例 ghost：恢复簿记，状态与 UI 保持一致。
                                entry.restore?.();
                                if (entry.prevExplicit === undefined)
                                    record.explicit.delete(entry.name);
                                else
                                    record.explicit.set(entry.name, entry.prevExplicit);
                                delete persistWrites[entry.name];
                                outcomes.set(entry.name, {
                                    name: entry.name,
                                    ok: false,
                                    errors: [
                                        `failed to restore skill "${entry.name}": 会话级禁用仍被其它注册持有（同层 runtime 先到先得），本会话无法恢复；请重新打开该会话`,
                                    ],
                                });
                            }
                        }
                    }
                }
                // register 触发的 skills/change 会清掉刚缓存的元数据：批量写回被遮蔽项。
                if (registry !== undefined && prepared !== undefined) {
                    for (const name of disabledNames) {
                        if (outcomes.get(name)?.ok !== true)
                            continue;
                        const row = prepared.rows.get(name);
                        if (row === undefined)
                            continue;
                        try {
                            registry.keepShadowed(agent, sessionId, row);
                        }
                        catch {
                            /* 缓存写回失败只影响展示，不影响启停 */
                        }
                    }
                }
                // 一次落盘：`undefined` 值 = 清除显式覆盖（`writeToggle` 已实现该语义）。
                if (deps.state !== undefined && Object.keys(persistWrites).length > 0) {
                    await deps.state.setToggles(sessionId, "skills", persistWrites, metaOf(record));
                }
                return { ok: true, errors: [], outcomes: [...outcomes.values()] };
            });
        },
        async reconcileProject(cwd) {
            if (disposed)
                return { ok: false, errors: ["skill session registry disposed"] };
            const projectRoot = cwd !== undefined ? findProjectRoot(cwd) : undefined;
            const errors = [];
            for (const record of sessions.values()) {
                if (projectRoot !== undefined && record.projectRoot !== projectRoot)
                    continue;
                const result = await runApply(record, 0);
                if (!result.ok)
                    errors.push(...result.errors);
            }
            return errors.length > 0 ? { ok: false, errors } : { ok: true };
        },
        sessionState(sessionId) {
            const record = sessions.get(sessionId);
            if (record === undefined)
                return [];
            return [...new Set([...record.shadows.keys(), ...record.projectShadows.keys()])].sort();
        },
        trackAgent(agent) {
            track(agent);
        },
        agentOf(sessionId) {
            return find(sessionId)?.agent;
        },
        isShadowed(sessionId, name) {
            const record = sessions.get(sessionId);
            return record !== undefined && shadowed(record, name);
        },
        dispose() {
            if (disposed)
                return;
            disposed = true;
            for (const off of listeners) {
                try {
                    off();
                }
                catch {
                    /* 卸载阶段忽略监听解绑异常 */
                }
            }
            listeners.length = 0;
            // best-effort 解除已记录的会话 shadow：注册挂在 agent ctx 上，插件卸载 /
            // 热重载不会自动回收（agent 可能仍存活），不显式释放会留下「插件已卸载、
            // 技能仍被隐藏」的 ghost shadow。单个 disposer 失败不影响其余清理。
            const released = new Set();
            for (const record of sessions.values()) {
                if (record.retryTimer !== undefined)
                    clearTimeout(record.retryTimer);
                for (const disposer of [...record.shadows.values(), ...record.projectShadows.values()]) {
                    if (released.has(disposer))
                        continue;
                    released.add(disposer);
                    try {
                        disposer();
                    }
                    catch {
                        /* 卸载阶段 best-effort：disposer 可能已随 agent fiber 回收 */
                    }
                }
            }
            sessions.clear();
            warnedSkips.clear();
        },
    };
    registryApi = api;
    // api 就绪后再补应用存量 agent：此前 agent/created 若已错过，这里仍能恢复
    // 落盘显式开关（异步，不阻塞插件加载）。
    try {
        const existing = ctx.get?.("agents")?.list?.() ?? [];
        for (const agent of Array.isArray(existing) ? existing : [])
            void onAgentCreated(agent);
    }
    catch {
        /* agents 服务不可用：按无存量会话处理 */
    }
    return api;
}
