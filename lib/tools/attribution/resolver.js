/**
 * 归属 resolver：T0 运行时（调用方身份优先）→ T1 静态字面量 → T2 MCP namespace
 * → T4 人工表 → T3 相似度。
 *
 * 设计：`docs/architecture/plugin-attribution-auto.md` §4（D3/D4）/ §5–§8。
 *
 * 纪律：
 *   - `resolveTool` / `resolveNamespace` **同步**（枚举路径不能 await）；
 *   - 扫描/缓存全部异步后台，绝不阻塞 `tools.list`；未就绪时退化为
 *     T0（已捕获）+ T4 + unknown（最差 = 改造前的表行为）；
 *   - 任一层失败逐层短路，异常只 warn；
 *   - `enableAutoAttribution === false` → 纯 T4（人工表）行为，不挂 T0、不扫描；
 *   - **T0 尽早挂**：tools 服务一可用就挂（不等面板首次查询），但扫描/缓存仍
 *     惰性启动，不拖慢宿主启动；
 *   - 身份映射：`fiber.name → 包 id`（loader entries）与「包根 realpath → 包 id」
 *     （解决 `link:`/`@local/*` 帧路径不含 `node_modules` 的老问题）；宿主包的
 *     fiber 名（插件导出名，如 `tool-subagent`）同样登记——同一宿主插件包的
 *     provider 实例（`config.toolName` 改名）靠它归到宿主只读单元；
 *   - 宿主声明兜底：宿主 loader 条目的 `config.toolName` → 宿主包（T1'，
 *     `matchedBy=config`），覆盖 T0 挂上之前已注册的实例工具。
 *
 * @module dsh-capability-settings/tools/attribution/resolver
 */
import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { parseMcpToolName } from "../../mcp/usage.js";
import { attributeMcpNamespace, attributeTool, isHostBuiltinTool } from "../../shared/plugin-attribution.js";
import { isHostOwnedPackage } from "../../shared/host-injected.js";
import { tryToolSchemas } from "../../shared/tools-api.js";
import { rootContextOf } from "../../shared/context-root.js";
import { createAttributionCache } from "./cache.js";
import { emptyHostToolCatalog, loadHostToolCatalog } from "./host-catalog.js";
import { createRuntimeAttributor } from "./runtime.js";
import { DEFAULT_SCAN_LIMITS, isHostPackage, rankSimilarity, resolveHostPackageRoots, resolvePackageRoots, scanPackages, } from "./scan.js";
import { canonicalUnitId, displayNameOfPackage, normalizePackageId } from "./unit-id.js";
import { errMessage } from "../../shared/errors.js";
/** 未知结果单例工厂（每次新对象，避免调用方改到共享引用）。 */
function unknownAttribution() {
    return { matchedBy: "unknown", confidence: "low" };
}
/** 包 id 的 npm 包根（去掉 exports 子路径）：`@deepseek-ai/dsh-cua/runtime-group` → `@deepseek-ai/dsh-cua`。 */
function packageBaseOf(packageId) {
    const id = normalizePackageId(packageId);
    if (id.startsWith("@")) {
        const parts = id.split("/");
        return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : id;
    }
    const slash = id.indexOf("/");
    return slash < 0 ? id : id.slice(0, slash);
}
/** T4：人工表（prefix/exact 旧值保留，保证旧客户端文案不变）。 */
/** T4 人工表解析（导出给无 resolver 的旧装配/测试用）。 */
export function tableToolAttribution(toolName) {
    const rule = attributeTool(toolName);
    if (rule === undefined)
        return undefined;
    const raw = rule.packageName ?? rule.display;
    const packageId = canonicalUnitId(raw) ?? canonicalUnitId(rule.display);
    if (packageId === undefined)
        return undefined;
    return {
        packageId,
        display: rule.display,
        matchedBy: rule.match,
        confidence: "high",
        pattern: rule.pattern,
    };
}
/** T4：MCP 命名空间表兜底（保留 `namespace` 值给既有 MCP UI 文案）。 */
function tableNamespaceAttribution(namespace) {
    const rule = attributeMcpNamespace(namespace);
    if (rule === undefined)
        return undefined;
    const packageId = canonicalUnitId(rule.packageName ?? rule.display);
    if (packageId === undefined)
        return undefined;
    return { packageId, display: rule.display, matchedBy: "namespace", confidence: "high", pattern: namespace };
}
/** 创建归属 resolver（组合根单例）。 */
export function createAttributionResolver(deps) {
    const logger = deps.logger;
    const enabled = deps.enabled !== false;
    const ctx = deps.ctx;
    /** 运行时捕获（T0；**不含** `mcp__*`）。 */
    const runtime = new Map();
    /** 诊断：最近 N 次 T0 捕获（tool → package/reader/signal），供 registrar 日志。 */
    const recent = [];
    /** 运行时捕获的插件自注册 MCP 命名空间（T0'；只接受身份信号）。 */
    const runtimeNamespace = new Map();
    /** 交叉校验识别出的注册拦截器包（兜底路径跳过；持久化到缓存）。 */
    const suspects = new Set();
    /** fiber 名 → 包 id（loader entries + 已扫描包名/展示名）。 */
    const fiberToPackage = new Map();
    /**
     * 宿主 loader 条目**声明的工具名**（`options.config.toolName`）→ 宿主包 id。
     *
     * 同一个宿主插件包可以被 profile 的 cordis patch 以不同 `toolName` 插入多次
     * （`@deepseek-ai/dsh-subagent-codex` 的 patch 就把 `@deepseek-ai/dsh-tool-subagent`
     * 再插一次，`toolName: subagent_codex`）。这些工具名不在包源码字面量里，
     * T1 扫不到；T0 只覆盖「本插件挂监听之后」的注册。这里按 loader 条目现算，
     * 作为**宿主只读单元**的确定性兜底（不依赖任何硬编码名单）。
     */
    const hostDeclaredTools = new Map();
    /** 包根（原路径 + realpath）→ 包 id，按目录长度倒序前缀匹配。 */
    let dirPackages = [];
    /** 字面量 → 候选包集合（T1）。 */
    const literalOwners = new Map();
    /** 宿主包字面量 → 候选包集合（只用于「宿主注入」只读单元，不参与普通归属）。 */
    const hostLiteralOwners = new Map();
    /**
     * 宿主包**定义点** name → 包根集合（`@deepseek-ai/*`，去 exports 子路径）。
     * 只在 hostLiteralOwners 有多个候选时消歧：官方工具名常被 UI / 文档提到。
     */
    const hostDefinitionOwners = new Map();
    /** 命名空间 → 候选包集合（T2）。 */
    const namespaceOwners = new Map();
    /** 宿主包命名空间 → 候选包集合（MCP 视图的来源判定用）。 */
    const hostNamespaceOwners = new Map();
    /** 已扫描的包（T3 用；键 = 规范包名）。 */
    const packages = new Map();
    /** 包根（刷新时复用；只内存，不写缓存）。 */
    let roots = [];
    /** 包 id → package.json description（additive；只内存）。 */
    const descriptionByPackage = new Map();
    let settling = false;
    let scanDone = false;
    let lastScanMs = 0;
    let cacheHit = false;
    let failures = 0;
    let lastFailure;
    let started = false;
    let t0Attached = false;
    let disposed = false;
    let hostVersion = deps.hostVersion ?? "unknown";
    let cache;
    let runtimeAttributor;
    let flushTimer;
    let lazyScanTimer;
    let lazyScans = 0;
    const counters = {
        runtimeHits: 0,
        configHits: 0,
        literalHits: 0,
        tableHits: 0,
        similarityHits: 0,
        namespaceHits: 0,
        unknownHits: 0,
    };
    const unknownNames = new Set();
    const conflictWarned = new Set();
    /** 宿主随包工具目录（name → 宿主包）；读不到为 empty，不阻塞任何路径。 */
    let hostCatalog = emptyHostToolCatalog();
    let hostCatalogLoaded = false;
    /** 重建字面量/命名空间索引（扫描结果/缓存 hydrate 共用）。 */
    function applyScans(scans) {
        for (const [packageId, result] of scans)
            packages.set(normalizePackageId(packageId), result);
        literalOwners.clear();
        namespaceOwners.clear();
        hostLiteralOwners.clear();
        hostNamespaceOwners.clear();
        hostDefinitionOwners.clear();
        for (const [packageId, result] of packages) {
            // 宿主包单独建索引：它们的工具只用于「宿主注入」只读单元，不能被当成
            // 第三方插件（否则相似度/字面量会误归属到用户插件）。
            const host = isHostOwnedPackage(packageId);
            const literals = host ? hostLiteralOwners : literalOwners;
            const namespaces = host ? hostNamespaceOwners : namespaceOwners;
            for (const literal of result.literals) {
                let owners = literals.get(literal);
                if (owners === undefined) {
                    owners = new Set();
                    literals.set(literal, owners);
                }
                owners.add(packageId);
            }
            for (const namespace of result.namespaceHints) {
                let owners = namespaces.get(namespace);
                if (owners === undefined) {
                    owners = new Set();
                    namespaces.set(namespace, owners);
                }
                owners.add(packageId);
            }
            if (host) {
                for (const name of result.definitionNames ?? []) {
                    let owners = hostDefinitionOwners.get(name);
                    if (owners === undefined) {
                        owners = new Set();
                        hostDefinitionOwners.set(name, owners);
                    }
                    owners.add(packageBaseOf(packageId));
                }
            }
        }
    }
    /** 同步取当前全局工具定义（0.2.x `schemas()` / 0.3.0 `getAll()`；异常给空数组）。 */
    function schemasOf() {
        const tools = rootContextOf(ctx)?.get?.("tools") ?? ctx?.get?.("tools");
        const schemas = tryToolSchemas(tools);
        if (!Array.isArray(schemas))
            return [];
        return schemas;
    }
    /** 重建 fiber 名 → 包 id 映射（同步、零 IO；loader 不可用时只用已扫描包名）。 */
    function rebuildFiberMap() {
        fiberToPackage.clear();
        for (const packageId of packages.keys()) {
            const normalized = normalizePackageId(packageId);
            // 宿主包先跳过：它们的展示名（去 scope）可能与第三方裸包名相同
            // （如第三方 `dsh-terminal-panel` vs 宿主 `@deepseek-ai/dsh-terminal-panel`），
            // 不能把裸名映射到宿主包。
            if (isHostOwnedPackage(normalized))
                continue;
            fiberToPackage.set(normalized, normalized);
            const display = displayNameOfPackage(normalized);
            if (!fiberToPackage.has(display))
                fiberToPackage.set(display, normalized);
        }
        // 宿主包只登记**完整包名**（fiber 名/loader 条目名是完整名的场景）。
        for (const packageId of packages.keys()) {
            const normalized = normalizePackageId(packageId);
            if (!isHostOwnedPackage(normalized))
                continue;
            if (!fiberToPackage.has(normalized))
                fiberToPackage.set(normalized, normalized);
        }
        try {
            const loader = ctx?.loader ?? ctx?.get?.("loader");
            const raw = typeof loader?.entries === "function" ? loader.entries() : undefined;
            const entries = Array.isArray(raw) ? raw : raw !== undefined && raw !== null && typeof raw[Symbol.iterator] === "function" ? [...raw] : [];
            for (const entry of entries) {
                const name = typeof entry?.options?.name === "string" ? entry.options.name : "";
                const packageId = normalizePackageId(name);
                if (packageId.length === 0)
                    continue;
                const fiberName = entry?.ctx?.fiber?.name ?? entry?.fiber?.name;
                if (isHostPackage(packageId)) {
                    // 宿主包（含 bridge / 自身）不参与**第三方**归属，但宿主包的
                    // **fiber 名必须登记**：cordis 的 `Fiber.name` 是插件导出名
                    // （`dsh-tool-subagent` 导出 `name = 'tool-subagent'`），T0 的调用方
                    // 身份只给 fiber 名。不登记就永远无法证明宿主归属 —— 同一插件包的
                    // 多个实例（provider 变体）注册的工具会落「来源未识别」。
                    // 仍只补**未被占用**的名字：第三方包名/展示名先登记，避免裸名撞车。
                    if (isHostOwnedPackage(packageId)) {
                        if (!fiberToPackage.has(packageId))
                            fiberToPackage.set(packageId, packageId);
                        if (typeof fiberName === "string" && fiberName.length > 0 && !fiberToPackage.has(fiberName)) {
                            fiberToPackage.set(fiberName, packageId);
                        }
                    }
                    continue;
                }
                if (typeof fiberName === "string" && fiberName.length > 0)
                    fiberToPackage.set(fiberName, packageId);
                fiberToPackage.set(packageId, packageId);
                const display = displayNameOfPackage(packageId);
                if (!fiberToPackage.has(display))
                    fiberToPackage.set(display, packageId);
            }
        }
        catch {
            /* loader 不可用：只用已扫描包名兜底 */
        }
        rebuildHostDeclaredTools();
    }
    /**
     * 从 loader 条目重建「宿主声明的工具名 → 宿主包」映射。
     *
     * 只认**宿主包**（`@deepseek-ai/*`）且 `config.toolName` 是字符串的条目；
     * 第三方条目、禁用条目一律跳过。同一工具名先到先得（与宿主注册表的
     * "同名不可重复注册" 一致）。异常全吞，loader 不可用时保持空表。
     */
    function rebuildHostDeclaredTools() {
        hostDeclaredTools.clear();
        try {
            const loader = ctx?.loader ?? ctx?.get?.("loader");
            const raw = typeof loader?.entries === "function" ? loader.entries() : undefined;
            const entries = Array.isArray(raw) ? raw : raw !== undefined && raw !== null && typeof raw[Symbol.iterator] === "function" ? [...raw] : [];
            for (const entry of entries) {
                const options = entry?.options;
                if (options === undefined || options.disabled === true)
                    continue;
                const name = typeof options.name === "string" ? options.name : "";
                const packageId = normalizePackageId(name);
                if (!isHostOwnedPackage(packageId))
                    continue;
                const config = options.config;
                const toolName = config?.toolName;
                if (typeof toolName !== "string")
                    continue;
                const key = toolName.trim();
                if (key.length === 0 || hostDeclaredTools.has(key))
                    continue;
                hostDeclaredTools.set(key, packageId);
            }
        }
        catch {
            /* loader 不可用：只靠 T0 / 静态层 */
        }
    }
    /** 重建「包根 → 包 id」映射（含 realpath，覆盖 `link:`/`@local/*` 真实路径帧）。 */
    async function rebuildDirMap(roots) {
        const seen = new Set();
        const list = [];
        for (const root of roots) {
            const packageId = normalizePackageId(root.packageId);
            if (packageId.length === 0)
                continue;
            let real = root.dir;
            try {
                real = await realpath(root.dir);
            }
            catch {
                real = root.dir;
            }
            for (const dir of [root.dir, real]) {
                const value = dir.replace(/\\/g, "/").replace(/\/+$/, "");
                if (value.length === 0)
                    continue;
                const key = `${value}\u0000${packageId}`;
                if (seen.has(key))
                    continue;
                seen.add(key);
                list.push({ dir: value, packageId });
            }
        }
        list.sort((left, right) => right.dir.length - left.dir.length);
        dirPackages = list;
    }
    /** 栈帧路径 → 包 id（包根前缀匹配；未命中返回 undefined 交给 node_modules 解析）。 */
    function packageOfPath(filePath) {
        const normalized = filePath.replace(/\\/g, "/");
        for (const entry of dirPackages) {
            if (normalized === entry.dir || normalized.startsWith(`${entry.dir}/`))
                return entry.packageId;
        }
        return undefined;
    }
    /** fiber 名 → 包 id。 */
    function packageOfFiber(fiberName) {
        return fiberToPackage.get(fiberName);
    }
    /** 登记一个交叉校验识别出的拦截器包（写缓存；幂等）。 */
    function addSuspect(packageId) {
        const normalized = normalizePackageId(packageId);
        if (normalized.length === 0 || suspects.has(normalized) || isHostPackage(normalized))
            return;
        suspects.add(normalized);
        void cache?.save({ interceptors: [...suspects] });
    }
    /** 懒加载宿主工具目录（同步、幂等；force=true 时重读，用于晚就绪的包解析器）。 */
    function ensureHostCatalog(force = false) {
        if (hostCatalogLoaded && !force)
            return;
        hostCatalogLoaded = true;
        try {
            hostCatalog = loadHostToolCatalog(ctx, logger);
        }
        catch {
            hostCatalog = emptyHostToolCatalog();
        }
    }
    /** 挂 T0（幂等、同步、零文件 IO；tools 服务可用即可挂）。 */
    function attachT0() {
        if (!enabled || disposed || t0Attached)
            return;
        t0Attached = true;
        rebuildFiberMap();
        runtimeAttributor = createRuntimeAttributor({
            ctx,
            logger,
            knownSchemas: schemasOf,
            packageOfFiber,
            packageOfPath,
            suspectPackages: () => suspects,
            onSuspect: addSuspect,
            onCapture: (capture) => {
                for (const tool of capture.tools) {
                    // 人工表是已核对的已知插件锚：自动捕获与它冲突时不写内存/缓存，
                    // 防止一次监听顺序污染（如 dsh-trace-inspect/desc-inject）把
                    // `rw_*` 永久记到拦截器名下。未知插件（无表规则）照常学习。
                    const table = tableToolAttribution(tool);
                    if (table?.packageId !== undefined && table.packageId !== capture.packageName) {
                        noteConflict(tool, table.packageId, capture.packageName);
                        continue;
                    }
                    runtime.set(tool, {
                        package: capture.packageName,
                        at: capture.at,
                        confidence: capture.confidence,
                        ...(capture.hostInjected === true ? { hostInjected: true } : {}),
                        ...(capture.reader !== undefined ? { reader: capture.reader } : {}),
                    });
                }
                // 诊断：保留最近 200 次捕获（含 reader），供 `phase:"registrar"` 读取。
                recent.push({
                    tools: [...capture.tools],
                    packageName: capture.packageName,
                    at: capture.at,
                    confidence: capture.confidence,
                    signal: capture.signal,
                    ...(capture.reader !== undefined ? { reader: capture.reader } : {}),
                });
                if (recent.length > 200)
                    recent.shift();
                // T0'：命名空间只认**身份信号**（high）；`mcp__*` 不写工具归属。
                if (capture.confidence === "high") {
                    for (const namespace of capture.namespaces)
                        runtimeNamespace.set(namespace, capture.packageName);
                }
                scheduleFlush();
            },
        });
        runtimeAttributor.attach();
    }
    /**
     * 尽早挂 T0（不等面板首次查询）：tools 服务已就绪 → 立即挂；否则等
     * `ctx.inject(["tools"])` 的就绪回调（cordis 保证依赖可用后才回调）。
     * 扫描/缓存仍走惰性 {@link ensureStarted}，不拖慢宿主启动。
     */
    function attachT0Early() {
        if (!enabled)
            return;
        let available = false;
        try {
            available = ctx?.get?.("tools", false) !== undefined;
        }
        catch {
            available = false;
        }
        if (available) {
            attachT0();
            return;
        }
        try {
            const inject = ctx?.inject;
            if (typeof inject === "function") {
                inject.call(ctx, ["tools"], () => attachT0());
            }
        }
        catch {
            /* 旧装配：退回首次查询时挂（ensureStarted） */
        }
    }
    /** 首次使用前启动（T0 已尽早挂；这里补缓存/扫描）。 */
    function ensureStarted() {
        if (!enabled || disposed)
            return;
        attachT0();
        if (started)
            return;
        started = true;
        void init();
    }
    /** 探测宿主版本指纹（`@deepseek-ai/dsh-tools` 的 package.version）。 */
    async function detectHostVersion() {
        if (deps.hostVersion !== undefined)
            return deps.hostVersion;
        try {
            const packagesService = ctx?.get?.("pluginPackages");
            const found = typeof packagesService?.packageOf === "function" ? packagesService.packageOf("@deepseek-ai/dsh-tools", undefined) : undefined;
            if (typeof found?.dir !== "string")
                return "unknown";
            const raw = await readFile(join(found.dir, "package.json"), "utf8");
            const version = JSON.parse(raw).version;
            return typeof version === "string" && version.length > 0 ? version : "unknown";
        }
        catch {
            return "unknown";
        }
    }
    /** 把缓存内容 hydrate 进内存索引（v2：runtime 不含 `mcp__*`，拦截器包先载入）。 */
    function hydrateFromCache(file) {
        const scans = new Map();
        for (const [packageId, scan] of Object.entries(file.packages)) {
            scans.set(packageId, {
                version: scan.version,
                mtimeMs: scan.mtimeMs,
                literals: Array.isArray(scan.literals) ? scan.literals : [],
                namespaceHints: Array.isArray(scan.namespaceHints) ? scan.namespaceHints : [],
                ...(Array.isArray(scan.definitionNames) ? { definitionNames: scan.definitionNames } : {}),
            });
        }
        applyScans(scans);
        for (const packageId of file.interceptors ?? []) {
            const normalized = normalizePackageId(packageId);
            if (normalized.length > 0 && !isHostPackage(normalized))
                suspects.add(normalized);
        }
        for (const [tool, entry] of Object.entries(file.runtime)) {
            if (typeof entry?.package !== "string" || entry.package.length === 0)
                continue;
            // `mcp__*` 恒归 MCP 域（命名空间层），不参与工具归属。
            if (tool.startsWith("mcp__"))
                continue;
            // 拦截器污染的历史条目不可信（v1 已被 cache 迁移丢弃，这里防手工/旧版回填）。
            if (suspects.has(normalizePackageId(entry.package)))
                continue;
            runtime.set(tool, {
                package: entry.package,
                at: typeof entry.at === "number" ? entry.at : 0,
                confidence: entry.confidence === "medium" ? "medium" : "high",
                ...(isHostOwnedPackage(entry.package) ? { hostInjected: true } : {}),
                ...(typeof entry.reader === "string" && entry.reader.length > 0 ? { reader: entry.reader } : {}),
            });
        }
    }
    /** 异步初始化：读缓存（命中零扫描）→ 否则后台全量扫描。 */
    async function init() {
        try {
            hostVersion = deps.hostVersion ?? (await detectHostVersion());
            cache = createAttributionCache({ dshHome: deps.dshHome, hostVersion, logger });
            const cached = await cache.load();
            if (cached !== undefined) {
                hydrateFromCache({
                    packages: cached.packages,
                    runtime: cached.runtime,
                    ...(cached.interceptors !== undefined ? { interceptors: cached.interceptors } : {}),
                });
                cacheHit = true;
                scanDone = true;
                // 缓存命中也可能缺包根（新装插件）：后台增量补齐（不阻塞）。
                void refresh({ force: false }).catch(() => undefined);
                return;
            }
            settling = true;
            await refresh({ force: true });
            settling = false;
        }
        catch (error) {
            settling = false;
            scanDone = true;
            failures += 1;
            lastFailure = errMessage(error);
            logger?.warn?.(`capability-panel: 归属初始化失败，退化为人工表（${errMessage(error)}）`);
        }
    }
    /** 全量/增量扫描（force=false 时只补缺失包）。 */
    async function refresh(options = {}) {
        if (!enabled || disposed)
            return;
        const force = options.force === true;
        // 宿主包解析器可能晚于本插件就绪：每次刷新顺手重读一次工具目录（读失败空表）。
        ensureHostCatalog(true);
        settling = true;
        try {
            // 第三方插件包与宿主包分开发现，但都进入同一个扫描/缓存索引：
            // `packages` 里混合存放，`applyScans` 按包名把宿主包拆到 host 索引。
            const discovered = await resolvePackageRoots(ctx);
            const hostDiscovered = await resolveHostPackageRoots(ctx);
            const allRoots = [...discovered, ...hostDiscovered];
            roots = allRoots;
            // 包描述与扫描结果解耦：扫描超时/失败也保留（readPackageMeta 与 version 同读）。
            descriptionByPackage.clear();
            for (const root of allRoots) {
                const description = root.description?.trim();
                if (description === undefined || description.length === 0)
                    continue;
                const packageId = normalizePackageId(root.packageId);
                if (packageId.length > 0)
                    descriptionByPackage.set(packageId, description);
            }
            await rebuildDirMap(allRoots);
            rebuildFiberMap();
            // 包失效判定（设计 §8）：`packages` 缓存条目按「包名 + version + mtimeMs」
            // 失效。插件升级（version 变）/ 重装/替换（目录 mtime 变）必须重扫，否则
            // literal 索引与相似度都留在旧版本上（旧缓存甚至会把已移除工具的名字
            // 继续算到原插件名下）。
            const discoveredById = new Map();
            for (const root of allRoots) {
                const packageId = normalizePackageId(root.packageId);
                if (packageId.length > 0 && !discoveredById.has(packageId))
                    discoveredById.set(packageId, root);
            }
            /** 当前 loader 条目里不再存在的包：清出内存与缓存（插件卸载/禁用/移除）。 */
            const removedPackages = [];
            // 仅当本次发现至少解析出一个包根时才做「卸载清理」：loader / pluginPackages
            // 暂时不可用或测试假 ctx 未提供包时，不能把缓存里的包全当卸载删除。
            if (discoveredById.size > 0) {
                for (const packageId of [...packages.keys()]) {
                    if (!discoveredById.has(packageId))
                        removedPackages.push(packageId);
                }
            }
            const stalePackages = [];
            for (const [packageId, root] of discoveredById) {
                const existing = packages.get(packageId);
                if (existing === undefined)
                    continue;
                // 旧缓存没有 definitionNames：宿主包补扫一次（additive，缓存版本不变）。
                const needsDefinitionNames = isHostOwnedPackage(packageId) && existing.definitionNames === undefined;
                if (existing.version !== root.version || existing.mtimeMs !== root.mtimeMs || needsDefinitionNames) {
                    stalePackages.push(packageId);
                }
            }
            // 包卸载：runtime 里由该包归属的条目一并清理（否则卸载/换插件后旧条目残留）。
            const removedRuntime = [];
            if (removedPackages.length > 0) {
                const removedSet = new Set(removedPackages);
                for (const [tool, entry] of runtime) {
                    if (removedSet.has(normalizePackageId(entry.package)))
                        removedRuntime.push(tool);
                }
            }
            if (removedPackages.length > 0 || removedRuntime.length > 0) {
                for (const packageId of removedPackages)
                    packages.delete(packageId);
                for (const tool of removedRuntime)
                    runtime.delete(tool);
                applyScans(new Map(packages));
                if (cache !== undefined) {
                    await cache.save({
                        ...(removedPackages.length > 0 ? { removePackages: removedPackages } : {}),
                        ...(removedRuntime.length > 0 ? { removeRuntime: removedRuntime } : {}),
                    });
                }
            }
            const rescan = new Set(stalePackages);
            if (stalePackages.length > 0) {
                // 升级/替换：旧版本 literal 可能已被新版本移除 —— 先删掉再以新扫描结果重建。
                for (const packageId of stalePackages)
                    packages.delete(packageId);
                applyScans(new Map(packages));
            }
            const targets = force
                ? allRoots
                : allRoots.filter((root) => {
                    const packageId = normalizePackageId(root.packageId);
                    return !packages.has(packageId) || rescan.has(packageId);
                });
            if (targets.length === 0) {
                scanDone = true;
                settling = false;
                return;
            }
            const report = await scanPackages(targets, DEFAULT_SCAN_LIMITS, logger);
            applyScans(report.packages);
            lastScanMs = report.ms;
            scanDone = true;
            for (const [packageId, reason] of Object.entries(report.failures)) {
                failures += 1;
                lastFailure = `${packageId}: ${reason}`;
            }
            if ((report.packages.size > 0 || stalePackages.length > 0) && cache !== undefined) {
                const packagesUpdate = {};
                for (const [packageId, result] of report.packages)
                    packagesUpdate[packageId] = result;
                const failedStale = stalePackages.filter((packageId) => !report.packages.has(packageId));
                await cache.save({
                    packages: packagesUpdate,
                    ...(failedStale.length > 0 ? { removePackages: failedStale } : {}),
                    ...(Object.keys(report.failures).length > 0
                        ? {
                            failures: Object.fromEntries(Object.entries(report.failures).map(([packageId, reason]) => [packageId, { reason, at: Date.now() }])),
                        }
                        : {}),
                });
            }
            logger?.info?.(`attribution scan: packages=${report.packages.size} literals=${report.files} ms=${report.ms}`);
        }
        catch (error) {
            failures += 1;
            lastFailure = errMessage(error);
            logger?.warn?.(`capability-panel: 归属扫描失败（${errMessage(error)}）`);
        }
        finally {
            settling = false;
        }
    }
    /** 2s debounce 写缓存（T0 增量；不阻塞注册路径）。 */
    function scheduleFlush() {
        if (!enabled || disposed || cache === undefined || flushTimer !== undefined)
            return;
        flushTimer = setTimeout(() => {
            flushTimer = undefined;
            if (disposed || cache === undefined)
                return;
            const runtimeUpdate = Object.fromEntries(runtime);
            void cache.save({ runtime: runtimeUpdate, interceptors: [...suspects] });
        }, 2000);
        if (typeof flushTimer === "object" && flushTimer !== null && "unref" in flushTimer) {
            flushTimer.unref?.();
        }
    }
    /** 是否已过「静态索引可用」阶段（T3 只在索引就绪后用，避免假阴性后又被覆盖）。 */
    function staticReady() {
        return scanDone;
    }
    /** 请求惰性扫描（去抖 1s；每次进程最多 3 次，防抖动风暴）。 */
    function requestScan() {
        if (!enabled || disposed || lazyScanTimer !== undefined || lazyScans >= 3)
            return;
        lazyScanTimer = setTimeout(() => {
            lazyScanTimer = undefined;
            lazyScans += 1;
            void refresh({ force: false });
        }, 1000);
        if (typeof lazyScanTimer === "object" && lazyScanTimer !== null && "unref" in lazyScanTimer) {
            lazyScanTimer.unref?.();
        }
    }
    /** 记录 T1 与 T4 冲突（warn 一次/tool）。 */
    function noteConflict(toolName, tablePackage, automaticPackage) {
        if (conflictWarned.has(toolName))
            return;
        conflictWarned.add(toolName);
        logger?.warn?.(`capability-panel: 工具 ${toolName} 的自动归属（${automaticPackage}）与人工表（${tablePackage}）冲突，采用人工表（已核对的已知插件）`);
    }
    /** 同步解析一个工具名。 */
    function resolveTool(toolName) {
        if (typeof toolName !== "string" || toolName.length === 0)
            return unknownAttribution();
        if (!enabled)
            return tableToolAttribution(toolName) ?? unknownAttribution();
        ensureStarted();
        // `mcp__*` 恒归 MCP 域：工具归属只用 runtime 的非 MCP 部分（防御性二次过滤）。
        const captured = parseMcpToolName(toolName) === undefined ? runtime.get(toolName) : undefined;
        const table = tableToolAttribution(toolName);
        if (captured !== undefined) {
            // 防御：旧缓存 / 极端时序仍可能带进污染条目——与人工表冲突时以人工表为准。
            if (table?.packageId !== undefined && table.packageId !== captured.package) {
                counters.tableHits += 1;
                noteConflict(toolName, table.packageId, captured.package);
                return { ...table, conflictsWithTable: true };
            }
            counters.runtimeHits += 1;
            return {
                packageId: captured.package,
                display: displayNameOfPackage(captured.package),
                matchedBy: "runtime",
                confidence: captured.confidence,
                ...(captured.hostInjected === true ? { hostInjected: true } : {}),
            };
        }
        // 宿主 loader 条目声明的工具名（`config.toolName`）：与 T0 同一目标（把同一
        // 宿主插件包的多个 provider 实例都归回该包），但**不依赖注册时序**——覆盖
        // 「本插件挂监听之前就注册好」的实例工具。只读宿主单元，不参与开关。
        const declared = hostDeclaredTools.get(toolName);
        if (declared !== undefined) {
            counters.configHits += 1;
            return {
                packageId: declared,
                display: displayNameOfPackage(declared),
                matchedBy: "config",
                confidence: "high",
                pattern: toolName,
                hostInjected: true,
            };
        }
        const owners = literalOwners.get(toolName);
        if (owners !== undefined && owners.size === 1) {
            const packageId = [...owners][0];
            counters.literalHits += 1;
            const result = {
                packageId,
                display: displayNameOfPackage(packageId),
                matchedBy: "literal",
                confidence: "high",
                pattern: toolName,
            };
            if (table !== undefined && table.packageId !== packageId) {
                result.conflictsWithTable = true;
                noteConflict(toolName, table.packageId ?? "?", packageId);
            }
            return result;
        }
        // 宿主包字面量：只用于识别「宿主注入」只读单元。必须在人工表 / 相似度之前，
        // 否则宿主工具会被同名第三方插件（相似度/旧表）抢走。
        const hostOwners = hostLiteralOwners.get(toolName);
        if (hostOwners !== undefined && hostOwners.size === 1) {
            const packageId = [...hostOwners][0];
            counters.literalHits += 1;
            return {
                packageId,
                display: displayNameOfPackage(packageId),
                matchedBy: "literal",
                confidence: "high",
                pattern: toolName,
                hostInjected: true,
            };
        }
        // 宿主包字面量多候选（官方工具名也出现在别的官方包 UI / 文档 / API 目录里）：
        // 只收「在定义点声明了这个名字」的包根，唯一才采信；仍不唯一 → 不猜。
        if (hostOwners !== undefined && hostOwners.size > 1) {
            const defined = hostDefinitionOwners.get(toolName);
            const only = defined !== undefined && defined.size === 1 ? [...defined][0] : undefined;
            if (only !== undefined && [...hostOwners].some((owner) => packageBaseOf(owner) === only)) {
                counters.literalHits += 1;
                return {
                    packageId: only,
                    display: displayNameOfPackage(only),
                    matchedBy: "literal",
                    confidence: "high",
                    pattern: toolName,
                    evidence: "宿主包定义点（defineTool/register/PtcToolRegistry）唯一",
                    hostInjected: true,
                };
            }
        }
        if (table !== undefined) {
            counters.tableHits += 1;
            const result = { ...table };
            if (owners !== undefined && owners.size > 1 && table.packageId !== undefined && !owners.has(table.packageId)) {
                result.conflictsWithTable = true;
            }
            return result;
        }
        if (staticReady()) {
            const ranked = rankSimilarity(packages.keys(), toolName);
            const best = ranked[0];
            const second = ranked[1];
            if (best !== undefined && best.score >= 0.5) {
                const margin = best.score - (second?.score ?? 0);
                if (margin >= 0.3) {
                    counters.similarityHits += 1;
                    return {
                        packageId: best.packageId,
                        display: displayNameOfPackage(best.packageId),
                        matchedBy: "similarity",
                        confidence: "medium",
                        pattern: best.packageId,
                        evidence: `score=${best.score.toFixed(2)} margin=${margin.toFixed(2)}`,
                    };
                }
                counters.unknownHits += 1;
                if (unknownNames.size < 32)
                    unknownNames.add(toolName);
                return { ...unknownAttribution(), ambiguous: true };
            }
        }
        counters.unknownHits += 1;
        if (unknownNames.size < 32)
            unknownNames.add(toolName);
        // 出现未知工具 → 请求后台惰性扫描（不阻塞）。
        if (staticReady())
            requestScan();
        return unknownAttribution();
    }
    /** 同步解析 MCP 命名空间。 */
    function resolveNamespace(namespace) {
        if (typeof namespace !== "string" || namespace.length === 0)
            return undefined;
        if (!enabled)
            return tableNamespaceAttribution(namespace);
        ensureStarted();
        const runtimePackage = runtimeNamespace.get(namespace);
        if (runtimePackage !== undefined) {
            counters.namespaceHits += 1;
            return {
                packageId: runtimePackage,
                display: displayNameOfPackage(runtimePackage),
                matchedBy: "runtime",
                confidence: "high",
                pattern: namespace,
            };
        }
        const owners = namespaceOwners.get(namespace);
        if (owners !== undefined && owners.size === 1) {
            const packageId = [...owners][0];
            counters.namespaceHits += 1;
            return { packageId, display: displayNameOfPackage(packageId), matchedBy: "namespace", confidence: "high", pattern: namespace };
        }
        // 宿主包命中的命名空间：MCP 视图仍可用作来源展示（但不会进入 Tools 域）。
        const hostOwners = hostNamespaceOwners.get(namespace);
        if (hostOwners !== undefined && hostOwners.size === 1) {
            const packageId = [...hostOwners][0];
            counters.namespaceHits += 1;
            return {
                packageId,
                display: displayNameOfPackage(packageId),
                matchedBy: "namespace",
                confidence: "high",
                pattern: namespace,
            };
        }
        const table = tableNamespaceAttribution(namespace);
        if (table !== undefined)
            counters.namespaceHits += 1;
        return table;
    }
    /** 是否仍在后台收敛（未启动也视为 false：不阻塞首屏）。 */
    function settlingNow() {
        return enabled && (settling || (started && !scanDone && !cacheHit));
    }
    /** 诊断：最近 N 次 T0 捕获（新→旧）。 */
    function recentCaptures(limit = 100) {
        const size = Math.max(1, Math.min(200, Math.floor(limit)));
        return recent.slice(-size).reverse().map((entry) => ({ ...entry, tools: [...entry.tools] }));
    }
    /** 诊断快照。 */
    function snapshot() {
        return {
            enabled,
            settling: settlingNow(),
            runtimeDisabled: runtimeAttributor?.disabled() === true,
            // 宿主包在同一个 packages 索引里，但快照的「包数」只统计第三方插件包
            // （v14 契约：宿主包不参与第三方归属统计）。
            packages: [...packages.keys()].filter((packageId) => !isHostOwnedPackage(packageId)).length,
            literals: literalOwners.size,
            runtime: runtime.size,
            namespace: runtimeNamespace.size,
            unknownSample: [...unknownNames].slice(0, 32),
            failures,
            ...(lastFailure !== undefined ? { lastFailure } : {}),
            lastScanMs,
            cacheHit,
            runtimeAttached: t0Attached,
            recentCaptures: recent.length,
            ...(suspects.size > 0 ? { interceptors: [...suspects] } : {}),
        };
    }
    /** 诊断计数（内部用；通过 snapshot 之外的 API 不暴露）。 */
    function countersSnapshot() {
        return { ...counters };
    }
    // 供测试/诊断读取各层命中（additive 方法，非契约必需）。
    resolveTool.counters = () => countersSnapshot();
    // 组合根：T0 尽早挂（tools 服务可用即挂；扫描/缓存仍惰性）；工具目录同步读一次
    // （失败为空表，panel 回落人工表，后续 refresh 再重试）。
    ensureHostCatalog();
    attachT0Early();
    return {
        resolveTool,
        hostUnitOf(toolName) {
            if (typeof toolName !== "string" || toolName.length === 0)
                return undefined;
            ensureHostCatalog();
            // 首次构造时宿主包解析器可能尚未就绪：目录为空时顺便启动后台初始化，
            // 下一轮 refresh 会强制重读（`tools.list` 带 attributionSettling 收敛）。
            if (hostCatalog.tools.size === 0) {
                try {
                    ensureStarted();
                }
                catch {
                    /* 初始化失败不影响回落人工表 */
                }
            }
            return hostCatalog.tools.get(toolName);
        },
        resolveNamespace,
        packageDescription(packageId) {
            if (typeof packageId !== "string" || packageId.length === 0)
                return undefined;
            return descriptionByPackage.get(normalizePackageId(packageId));
        },
        settling: settlingNow,
        refresh,
        requestScan,
        snapshot,
        dispose() {
            disposed = true;
            runtimeAttributor?.dispose();
            if (flushTimer !== undefined)
                clearTimeout(flushTimer);
            if (lazyScanTimer !== undefined)
                clearTimeout(lazyScanTimer);
            flushTimer = undefined;
            lazyScanTimer = undefined;
            cache?.dispose();
        },
    };
}
/** 工具名是否为 Tools 域候选（域名恒等判定：非 mcp、非宿主内建）。 */
export function isToolCandidates(name) {
    if (typeof name !== "string" || name.length === 0)
        return false;
    if (parseMcpToolName(name) !== undefined)
        return false;
    if (isHostBuiltinTool(name))
        return false;
    return true;
}
