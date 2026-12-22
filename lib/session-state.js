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
import { join } from "node:path";
import { capabilityDbFile, legacyPluginDataDir, pluginStorageDir, } from "./shared/storage-paths.js";
import { getDbMeta, openCapabilityDatabase, setDbMeta } from "./shared/capability-db.js";
import { errMessage } from "./shared/errors.js";
import { readJsonDocument } from "./shared/json-config.js";
import { canonicalizeToggleKeys, mirrorKeyFor, } from "./tools/attribution/migrate.js";
import { canonicalUnitId } from "./tools/attribution/unit-id.js";
/** 当前数据文件版本；版本不认识时整份忽略（不猜测迁移）。 */
export const SESSION_STATE_VERSION = 1;
/** 派生继承模式的默认值（与 UI 下拉的默认选中项一致）。 */
export const DEFAULT_DERIVE_MODE = "session";
/** 插件在 dsh home 下的目录名（与包名一致，和 `jev.json` 共用）。 */
export const SESSION_STATE_DIR_NAME = "dsh-capability-settings";
/** 数据文件名。 */
export const SESSION_STATE_FILE_NAME = "session-capabilities.json";
/** 疑似已删除会话的默认宽限期（两阶段对账；24 小时）。 */
export const SESSION_STATE_GRACE_MS = 24 * 60 * 60 * 1000;
/** 配置目录：`<dshHome>/storages/dsh-capability-settings`。 */
export function sessionStateDir(dshHome) {
    return pluginStorageDir(dshHome);
}
/** SQLite 数据库：`<dshHome>/storages/dsh-capability-settings/capability-settings.sqlite3`。 */
export function sessionStateDbFile(dshHome) {
    return capabilityDbFile(dshHome);
}
/** 当前数据文件（SQLite 数据库；保留旧导出名）。 */
export function sessionStateFile(dshHome) {
    return capabilityDbFile(dshHome);
}
/** 旧 JSON 数据文件（只读迁移来源 / 回滚备份）：`<dshHome>/dsh-capability-settings/session-capabilities.json`。 */
export function legacySessionStateFile(dshHome) {
    return join(legacyPluginDataDir(dshHome), SESSION_STATE_FILE_NAME);
}
/** 空快照。 */
function emptySnapshot() {
    return { version: SESSION_STATE_VERSION, sessions: {} };
}
/** 布尔开关表清洗：只收 boolean 值。 */
function sanitizeToggles(raw) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw))
        return undefined;
    const toggles = {};
    for (const [key, value] of Object.entries(raw)) {
        if (typeof value === "boolean")
            toggles[key] = value;
    }
    return Object.keys(toggles).length > 0 ? toggles : undefined;
}
/** 单条动态选择结果清洗：形状不合法整条丢弃（只读展示用，不阻塞派生）。 */
function sanitizeDynamicInfo(raw) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw))
        return undefined;
    const source = raw;
    if (source.status !== "ok" && source.status !== "fallback")
        return undefined;
    if (typeof source.threshold !== "number" || !Number.isFinite(source.threshold))
        return undefined;
    if (source.threshold < 0 || source.threshold > 1)
        return undefined;
    const selected = typeof source.selected === "number" && Number.isFinite(source.selected) ? source.selected : 0;
    const total = typeof source.total === "number" && Number.isFinite(source.total) ? source.total : 0;
    const countsRaw = source.counts !== null && typeof source.counts === "object" && !Array.isArray(source.counts)
        ? source.counts
        : {};
    const countOf = (key) => {
        const value = countsRaw[key];
        return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;
    };
    const info = {
        status: source.status,
        threshold: source.threshold,
        selected: selected >= 0 ? Math.trunc(selected) : 0,
        total: total >= 0 ? Math.trunc(total) : 0,
        counts: { skills: countOf("skills"), mcp: countOf("mcp"), tools: countOf("tools") },
        at: typeof source.at === "number" && Number.isFinite(source.at) ? source.at : 0,
    };
    if (typeof source.reason === "string" && source.reason.length > 0)
        info.reason = source.reason;
    if (source.fallback === "session" || source.fallback === "workspace")
        info.fallback = source.fallback;
    return info;
}
/** 单条记录清洗：非法形状丢弃，未知字段忽略。 */
function sanitizeEntry(raw) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw))
        return undefined;
    const source = raw;
    const entry = { updatedAt: typeof source.updatedAt === "number" && Number.isFinite(source.updatedAt) ? source.updatedAt : 0 };
    if (typeof source.headerCreatedAt === "number" && Number.isFinite(source.headerCreatedAt))
        entry.headerCreatedAt = source.headerCreatedAt;
    if (typeof source.cwd === "string" && source.cwd.length > 0)
        entry.cwd = source.cwd;
    const skills = sanitizeToggles(source.skills);
    if (skills !== undefined)
        entry.skills = skills;
    const mcp = sanitizeToggles(source.mcp);
    if (mcp !== undefined)
        entry.mcp = mcp;
    const toolsRaw = sanitizeToggles(source.tools);
    if (toolsRaw !== undefined) {
        // unit id 迁移：读时归一（未知键原样保留，写盘时也不删）。
        const canonicalTools = canonicalizeToggleKeys(toolsRaw).entries;
        // 已迁移的记录里「旧键镜像」与规范键并存：读时保留镜像（否则会被判成
        // 未迁移而反复写回，破坏迁移幂等）。
        for (const [key, value] of Object.entries(toolsRaw)) {
            if (canonicalTools[key] !== undefined)
                continue;
            if (!key.startsWith("plugin:"))
                continue;
            const unit = canonicalUnitId(key.slice("plugin:".length));
            if (unit === undefined)
                continue;
            const canonicalKey = `plugin:${unit}`;
            // 仅当磁盘上「规范键已存在」时才保留镜像（迁移前的旧键不合成，否则会误判已迁移）。
            if (toolsRaw[canonicalKey] !== undefined && canonicalTools[canonicalKey] === value)
                canonicalTools[key] = value;
        }
        entry.tools = canonicalTools;
    }
    const isDeriveMode = (value) => value === "session" || value === "workspace" || value === "dynamic";
    if (isDeriveMode(source.deriveMode))
        entry.deriveMode = source.deriveMode;
    if (isDeriveMode(source.derivedMode))
        entry.derivedMode = source.derivedMode;
    if (typeof source.derivedFrom === "string" && source.derivedFrom.length > 0)
        entry.derivedFrom = source.derivedFrom;
    if (typeof source.derivedAt === "number" && Number.isFinite(source.derivedAt))
        entry.derivedAt = source.derivedAt;
    const dynamic = sanitizeDynamicInfo(source.derivedDynamic);
    if (dynamic !== undefined)
        entry.derivedDynamic = dynamic;
    if (typeof source.missingSince === "number" && Number.isFinite(source.missingSince))
        entry.missingSince = source.missingSince;
    // 完全空的记录没有保存价值（只有 meta 也不影响语义，但会让文件膨胀）。
    if (entry.skills === undefined &&
        entry.mcp === undefined &&
        entry.tools === undefined &&
        entry.deriveMode === undefined &&
        entry.derivedMode === undefined &&
        entry.derivedFrom === undefined &&
        entry.derivedDynamic === undefined &&
        entry.missingSince === undefined) {
        return undefined;
    }
    return entry;
}
/** 整份快照清洗：版本不认识时整份忽略（返回空表）。 */
function sanitizeSnapshot(raw) {
    if (raw.version !== SESSION_STATE_VERSION) {
        throw new Error(`unsupported session-capabilities version: ${String(raw.version)}`);
    }
    const source = raw.sessions;
    if (source === null || typeof source !== "object" || Array.isArray(source))
        return emptySnapshot();
    const sessions = {};
    for (const [sessionId, value] of Object.entries(source)) {
        const entry = sanitizeEntry(value);
        if (entry !== undefined)
            sessions[sessionId] = entry;
    }
    return { version: SESSION_STATE_VERSION, sessions };
}
/** 记录是否已经没有任何开关（用于"清空后删整条"）。 */
function isEmptyEntry(entry) {
    if (entry.missingSince !== undefined)
        return false;
    if (entry.deriveMode !== undefined ||
        entry.derivedMode !== undefined ||
        entry.derivedFrom !== undefined ||
        entry.derivedDynamic !== undefined) {
        return false;
    }
    return (Object.keys(entry.skills ?? {}).length === 0 &&
        Object.keys(entry.mcp ?? {}).length === 0 &&
        Object.keys(entry.tools ?? {}).length === 0);
}
/**
 * 构造会话级开关存储。
 *
 * 单实例语义：MCP loader 与 Skills 会话注册表必须共用**同一个** store
 * （组合根注入），否则两个域各自"读盘-改-写"会互相覆盖。
 *
 * @param deps dsh home / 日志 / 时间源
 */
/** 旧 JSON 导入标记（meta 表键）；写入后不再重复导入。 */
const LEGACY_IMPORT_META_KEY = "migration.session-capabilities.v1";
function isDeriveModeValue(value) {
    return value === "session" || value === "workspace" || value === "dynamic";
}
/** 深拷贝一个会话记录（用于计算行级 diff；记录很小）。 */
function cloneEntry(entry) {
    return entry === undefined ? undefined : JSON.parse(JSON.stringify(entry));
}
/** 把一行 sessions 记录还原成内存形态。 */
function decodeSessionRow(row) {
    const entry = { updatedAt: Number(row.updated_at ?? 0) };
    if (typeof row.header_created_at === "number")
        entry.headerCreatedAt = row.header_created_at;
    if (typeof row.cwd === "string" && row.cwd.length > 0)
        entry.cwd = row.cwd;
    if (isDeriveModeValue(row.derive_mode))
        entry.deriveMode = row.derive_mode;
    if (isDeriveModeValue(row.derived_mode))
        entry.derivedMode = row.derived_mode;
    if (typeof row.derived_from === "string" && row.derived_from.length > 0)
        entry.derivedFrom = row.derived_from;
    if (typeof row.derived_at === "number")
        entry.derivedAt = row.derived_at;
    if (typeof row.derived_dynamic_json === "string" && row.derived_dynamic_json.length > 0) {
        try {
            const dynamic = sanitizeDynamicInfo(JSON.parse(row.derived_dynamic_json));
            if (dynamic !== undefined)
                entry.derivedDynamic = dynamic;
        }
        catch {
            /* 损坏的派生展示信息忽略（不影响开关） */
        }
    }
    if (typeof row.missing_since === "number")
        entry.missingSince = row.missing_since;
    return entry;
}
/** 全量写一个会话（仅旧 JSON 导入 / 修复时用）。 */
function fullUpsertSession(db, sessionId, entry) {
    upsertSessionMeta(db, sessionId, entry);
    db.prepare("DELETE FROM session_toggles WHERE session_id = ?").run(sessionId);
    const insert = db.prepare("INSERT INTO session_toggles (session_id, domain, toggle_key, enabled) VALUES (?, ?, ?, ?)");
    for (const domain of ["skills", "mcp", "tools"]) {
        const toggles = entry[domain] ?? {};
        for (const [key, enabled] of Object.entries(toggles)) {
            insert.run(sessionId, domain, key, enabled ? 1 : 0);
        }
    }
}
/** UPSERT sessions 行的非开关列。 */
function upsertSessionMeta(db, sessionId, entry) {
    db.prepare(`INSERT INTO sessions (
       session_id, updated_at, header_created_at, cwd, derive_mode, derived_mode,
       derived_from, derived_at, derived_dynamic_json, missing_since
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET
       updated_at = excluded.updated_at,
       header_created_at = excluded.header_created_at,
       cwd = excluded.cwd,
       derive_mode = excluded.derive_mode,
       derived_mode = excluded.derived_mode,
       derived_from = excluded.derived_from,
       derived_at = excluded.derived_at,
       derived_dynamic_json = excluded.derived_dynamic_json,
       missing_since = excluded.missing_since`).run(sessionId, entry.updatedAt ?? 0, entry.headerCreatedAt ?? null, entry.cwd ?? null, entry.deriveMode ?? null, entry.derivedMode ?? null, entry.derivedFrom ?? null, entry.derivedAt ?? null, entry.derivedDynamic !== undefined ? JSON.stringify(entry.derivedDynamic) : null, entry.missingSince ?? null);
}
/** 按行 diff 写一个会话：会话元数据 UPSERT + 只改变化的 toggle 行；undefined = 删除。 */
function writeSessionDiff(db, sessionId, before, after) {
    if (after === undefined) {
        db.prepare("DELETE FROM sessions WHERE session_id = ?").run(sessionId);
        return;
    }
    upsertSessionMeta(db, sessionId, after);
    const upsertToggle = db.prepare(`INSERT INTO session_toggles (session_id, domain, toggle_key, enabled) VALUES (?, ?, ?, ?)
     ON CONFLICT(session_id, domain, toggle_key) DO UPDATE SET enabled = excluded.enabled`);
    const deleteToggle = db.prepare("DELETE FROM session_toggles WHERE session_id = ? AND domain = ? AND toggle_key = ?");
    for (const domain of ["skills", "mcp", "tools"]) {
        const previous = before?.[domain] ?? {};
        const next = after[domain] ?? {};
        for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
            const nextValue = next[key];
            if (nextValue === undefined) {
                if (Object.hasOwn(previous, key))
                    deleteToggle.run(sessionId, domain, key);
            }
            else if (previous[key] !== nextValue) {
                upsertToggle.run(sessionId, domain, key, nextValue ? 1 : 0);
            }
        }
    }
}
/**
 * 构造会话级开关存储。
 *
 * 单实例语义：MCP loader 与 Skills 会话注册表必须共用**同一个** store
 * （组合根注入），否则两个域的内存镜像会互相覆盖。
 *
 * @param deps dsh home / 日志 / 时间源
 */
export function createSessionState(deps = {}) {
    const logger = deps.logger;
    const now = deps.now ?? (() => Date.now());
    const filePath = capabilityDbFile(deps.dshHome);
    const legacyFile = legacySessionStateFile(deps.dshHome);
    /** 内存镜像（数据库 + 本次运行内的改动）。 */
    let image = emptySnapshot();
    /** 懒加载 promise（失败也 resolve，避免每次调用重试）。 */
    let loaded;
    let database;
    let databaseFailed = false;
    /** 本次待落盘的变化：sessionId → 修改前的内存记录（undefined 表示新建）。 */
    const pendingBefore = new Map();
    let disposed = false;
    /** 日志 warn 包装（缺省静默）。 */
    function warn(message) {
        logger?.warn?.(message);
    }
    /** 取（或打开）SQLite 连接；失败只 warn 一次并降级为内存态。 */
    function getDb() {
        if (database !== undefined)
            return database;
        if (databaseFailed)
            return undefined;
        try {
            database = openCapabilityDatabase(deps.dshHome);
            return database;
        }
        catch (error) {
            databaseFailed = true;
            warn(`capability-panel: 无法打开会话能力数据库，本次运行仅内存生效（${errMessage(error)}）`);
            return undefined;
        }
    }
    /** 旧 JSON 一次性导入（幂等；旧文件保留）。 */
    async function importLegacyOnce(db) {
        if (getDbMeta(db, LEGACY_IMPORT_META_KEY) !== undefined)
            return;
        let snapshot = emptySnapshot();
        let imported = false;
        try {
            const raw = await readJsonDocument(legacyFile, "session capabilities");
            if (raw !== undefined) {
                snapshot = sanitizeSnapshot(raw);
                imported = true;
            }
        }
        catch (error) {
            // 旧文件损坏 / 版本不认识：不写导入标记（下次启动再试），也不阻断运行。
            warn(`capability-panel: 旧会话能力文件导入失败，旧文件保留（${errMessage(error)}）`);
            return;
        }
        db.exec("BEGIN IMMEDIATE");
        try {
            // 并发下另一个连接可能已完成导入：锁内复查标记。
            if (getDbMeta(db, LEGACY_IMPORT_META_KEY) !== undefined) {
                db.exec("COMMIT");
                return;
            }
            for (const [sessionId, entry] of Object.entries(snapshot.sessions))
                fullUpsertSession(db, sessionId, entry);
            setDbMeta(db, LEGACY_IMPORT_META_KEY, JSON.stringify({ at: now(), sessions: Object.keys(snapshot.sessions).length, imported }));
            db.exec("COMMIT");
        }
        catch (error) {
            try {
                db.exec("ROLLBACK");
            }
            catch {
                /* ignore */
            }
            throw error;
        }
        if (imported) {
            logger?.info?.(`capability-panel: 已将 ${Object.keys(snapshot.sessions).length} 条会话能力记录从旧 JSON 导入 SQLite（旧文件保留）`);
        }
    }
    /** 从数据库读取完整镜像。 */
    function readAll(db) {
        const next = emptySnapshot();
        const rows = db.prepare("SELECT * FROM sessions").all();
        for (const row of rows)
            next.sessions[row.session_id] = decodeSessionRow(row);
        const toggles = db
            .prepare("SELECT session_id, domain, toggle_key, enabled FROM session_toggles ORDER BY session_id, domain, toggle_key")
            .all();
        for (const row of toggles) {
            const entry = next.sessions[row.session_id];
            if (entry === undefined)
                continue; // 外键保证不该出现；防御孤立行
            const togglesForDomain = entry[row.domain] ?? {};
            togglesForDomain[row.toggle_key] = row.enabled === 1;
            entry[row.domain] = togglesForDomain;
        }
        image = next;
    }
    /** 加载（幂等）：打开数据库 → 旧 JSON 导入 → 读镜像。 */
    async function load() {
        try {
            const db = getDb();
            if (db === undefined) {
                image = emptySnapshot();
                return;
            }
            await importLegacyOnce(db);
            readAll(db);
        }
        catch (error) {
            warn(`capability-panel: 读取会话能力开关失败，按空表继续（${errMessage(error)}）`);
            image = emptySnapshot();
        }
    }
    /** 懒加载（幂等）。 */
    function ready() {
        loaded ??= load();
        return loaded;
    }
    /** 记录修改前的状态（同一事务窗口内只记第一次）。 */
    function markDirty(sessionId) {
        if (!pendingBefore.has(sessionId))
            pendingBefore.set(sessionId, cloneEntry(image.sessions[sessionId]));
    }
    /** 把 pendingBefore 里的会话按行 diff 写入数据库（一个事务）。 */
    function flush() {
        const db = database;
        if (db === undefined || pendingBefore.size === 0) {
            if (db === undefined || disposed)
                pendingBefore.clear();
            return;
        }
        if (disposed) {
            pendingBefore.clear();
            return;
        }
        const entries = [...pendingBefore.entries()];
        pendingBefore.clear();
        try {
            db.exec("BEGIN IMMEDIATE");
            try {
                for (const [sessionId, before] of entries) {
                    writeSessionDiff(db, sessionId, before, image.sessions[sessionId]);
                }
                db.exec("COMMIT");
            }
            catch (error) {
                try {
                    db.exec("ROLLBACK");
                }
                catch {
                    /* ignore */
                }
                throw error;
            }
        }
        catch (error) {
            warn(`capability-panel: 保存会话能力开关失败（仅本次运行内生效，重启后会丢失该次修改）：${errMessage(error)}`);
            // 保留修改前快照，下一次写入时从已落盘状态继续 diff。
            for (const [sessionId, before] of entries) {
                if (!pendingBefore.has(sessionId))
                    pendingBefore.set(sessionId, before);
            }
        }
    }
    /** 取 / 建记录（不落盘）。 */
    function ensureEntry(sessionId, meta) {
        const known = image.sessions[sessionId];
        const entry = known ?? { updatedAt: 0 };
        if (meta?.cwd !== undefined)
            entry.cwd = meta.cwd;
        if (meta?.headerCreatedAt !== undefined)
            entry.headerCreatedAt = meta.headerCreatedAt;
        entry.updatedAt = now();
        image.sessions[sessionId] = entry;
        return entry;
    }
    /** 写 / 清除一个开关键（内存；调用方负责 markDirty + flush）。 */
    function writeToggle(sessionId, field, key, enabled, meta) {
        if (key.length === 0)
            return;
        markDirty(sessionId);
        const entry = ensureEntry(sessionId, meta);
        const toggles = entry[field] ?? {};
        /** Tools 域：规范键 + 旧键镜像双写（可回滚）；未知键原样写。 */
        const keys = (() => {
            if (field !== "tools" || !key.startsWith("plugin:"))
                return [key];
            const unit = canonicalUnitId(key.slice("plugin:".length));
            if (unit === undefined)
                return [key];
            const out = [`plugin:${unit}`];
            const mirror = mirrorKeyFor(unit);
            if (mirror !== undefined)
                out.push(`plugin:${mirror}`);
            return out;
        })();
        for (const writeKey of keys) {
            if (enabled === undefined)
                delete toggles[writeKey];
            else
                toggles[writeKey] = enabled;
        }
        if (Object.keys(toggles).length > 0)
            entry[field] = toggles;
        else
            delete entry[field];
        if (isEmptyEntry(entry)) {
            delete image.sessions[sessionId];
        }
    }
    return {
        filePath,
        ready,
        skills(sessionId) {
            return { ...(image.sessions[sessionId]?.skills ?? {}) };
        },
        mcp(sessionId) {
            return { ...(image.sessions[sessionId]?.mcp ?? {}) };
        },
        tools(sessionId) {
            const raw = image.sessions[sessionId]?.tools ?? {};
            const out = {};
            for (const [key, value] of Object.entries(raw)) {
                if (!key.startsWith("plugin:"))
                    continue;
                if (canonicalUnitId(key.slice("plugin:".length)) === undefined)
                    continue;
                out[key] = value;
            }
            return out;
        },
        deriveMode(sessionId) {
            return image.sessions[sessionId]?.deriveMode ?? DEFAULT_DERIVE_MODE;
        },
        derivedInfo(sessionId) {
            const entry = image.sessions[sessionId];
            if (entry?.derivedMode === undefined)
                return undefined;
            return {
                mode: entry.derivedMode,
                ...(entry.derivedFrom !== undefined ? { from: entry.derivedFrom } : {}),
                ...(entry.derivedAt !== undefined ? { at: entry.derivedAt } : {}),
                ...(entry.derivedDynamic !== undefined ? { dynamic: { ...entry.derivedDynamic, counts: { ...entry.derivedDynamic.counts } } } : {}),
            };
        },
        async setDeriveMode(sessionId, mode, meta) {
            await ready();
            markDirty(sessionId);
            const entry = ensureEntry(sessionId, meta);
            if (mode === undefined)
                delete entry.deriveMode;
            else
                entry.deriveMode = mode;
            if (isEmptyEntry(entry))
                delete image.sessions[sessionId];
            flush();
        },
        async seedDerived(sessionId, from, mode, toggles, meta, dynamic) {
            await ready();
            markDirty(sessionId);
            const entry = ensureEntry(sessionId, meta);
            entry.derivedMode = mode;
            entry.derivedFrom = from;
            entry.derivedAt = now();
            if (dynamic !== undefined)
                entry.derivedDynamic = { ...dynamic, counts: { ...dynamic.counts } };
            else
                delete entry.derivedDynamic;
            if (mode !== "workspace") {
                const skills = { ...(toggles.skills ?? {}) };
                const mcp = { ...(toggles.mcp ?? {}) };
                const tools = { ...(toggles.tools ?? {}) };
                if (Object.keys(skills).length > 0)
                    entry.skills = skills;
                else
                    delete entry.skills;
                if (Object.keys(mcp).length > 0)
                    entry.mcp = mcp;
                else
                    delete entry.mcp;
                if (Object.keys(tools).length > 0)
                    entry.tools = tools;
                else
                    delete entry.tools;
            }
            else {
                // 继承工作区：不复制会话覆盖，让子 agent 从项目 / 全局默认启动。
                delete entry.skills;
                delete entry.mcp;
                delete entry.tools;
            }
            flush();
        },
        async inheritToggles(sessionId, toggles, meta) {
            await ready();
            const skills = { ...(toggles.skills ?? {}) };
            const mcp = { ...(toggles.mcp ?? {}) };
            const tools = { ...(toggles.tools ?? {}) };
            // 三域都没有可复制的显式覆盖 ⇒ 不建记录（新会话按默认值启动即可）。
            if (Object.keys(skills).length === 0 && Object.keys(mcp).length === 0 && Object.keys(tools).length === 0)
                return;
            markDirty(sessionId);
            const entry = ensureEntry(sessionId, meta);
            if (Object.keys(skills).length > 0)
                entry.skills = skills;
            else
                delete entry.skills;
            if (Object.keys(mcp).length > 0)
                entry.mcp = mcp;
            else
                delete entry.mcp;
            if (Object.keys(tools).length > 0)
                entry.tools = tools;
            else
                delete entry.tools;
            flush();
        },
        async migrateToolsUnits() {
            if (disposed)
                return { changed: false, rewritten: 0, unknown: [], mirrors: [] };
            await ready();
            const unknown = [];
            const mirrors = [];
            let rewritten = 0;
            let changed = false;
            for (const [sessionId, entry] of Object.entries(image.sessions)) {
                const raw = entry.tools;
                if (raw === undefined)
                    continue;
                // settled 判定：所有 plugin: 键都是规范形态且镜像齐全。
                let settled = true;
                for (const key of Object.keys(raw)) {
                    if (!key.startsWith("plugin:"))
                        continue;
                    const unit = canonicalUnitId(key.slice("plugin:".length));
                    if (unit === undefined)
                        continue;
                    const canonicalKey = `plugin:${unit}`;
                    if (canonicalKey !== key) {
                        // 旧键镜像：规范键存在且值相等 ⇒ 已迁移（不回写成全量，保证幂等）。
                        if (!Object.hasOwn(raw, canonicalKey) || raw[canonicalKey] !== raw[key]) {
                            settled = false;
                            break;
                        }
                        continue;
                    }
                    const mirror = mirrorKeyFor(unit);
                    if (mirror !== undefined) {
                        const mirrorKey = `plugin:${mirror}`;
                        if (!Object.hasOwn(raw, mirrorKey) || raw[mirrorKey] !== raw[key]) {
                            settled = false;
                            break;
                        }
                    }
                }
                if (settled)
                    continue;
                const next = {};
                for (const [key, value] of Object.entries(raw)) {
                    if (!key.startsWith("plugin:")) {
                        next[key] = value;
                        unknown.push(key);
                        continue;
                    }
                    const unit = canonicalUnitId(key.slice("plugin:".length));
                    if (unit === undefined) {
                        next[key] = value;
                        unknown.push(key);
                        continue;
                    }
                    if (`plugin:${unit}` !== key)
                        rewritten += 1;
                    next[`plugin:${unit}`] = value;
                    const mirror = mirrorKeyFor(unit);
                    if (mirror !== undefined) {
                        next[`plugin:${mirror}`] = value;
                        mirrors.push({ unit, legacy: `plugin:${mirror}` });
                    }
                }
                markDirty(sessionId);
                entry.tools = next;
                changed = true;
            }
            if (changed)
                flush();
            return { changed, rewritten, unknown: [...new Set(unknown)], mirrors };
        },
        verifySession(sessionId, meta) {
            const entry = image.sessions[sessionId];
            if (entry === undefined)
                return false;
            if (meta?.headerCreatedAt !== undefined &&
                entry.headerCreatedAt !== undefined &&
                entry.headerCreatedAt !== meta.headerCreatedAt) {
                // sessionId 复用：旧记录不属于这个会话，丢弃。
                markDirty(sessionId);
                delete image.sessions[sessionId];
                flush();
                return false;
            }
            return true;
        },
        async setSkill(sessionId, name, enabled, meta) {
            await ready();
            writeToggle(sessionId, "skills", name, enabled, meta);
            flush();
        },
        async setMcp(sessionId, toggleKey, enabled, meta) {
            await ready();
            writeToggle(sessionId, "mcp", toggleKey, enabled, meta);
            flush();
        },
        async setTool(sessionId, unitKey, enabled, meta) {
            await ready();
            writeToggle(sessionId, "tools", unitKey, enabled, meta);
            flush();
        },
        async setToggles(sessionId, domain, entries, meta) {
            await ready();
            // 空表 = 不改（不是"清空全部"）：调用方按批给出要写的键。
            const keys = Object.keys(entries);
            if (keys.length === 0)
                return;
            for (const key of keys)
                writeToggle(sessionId, domain, key, entries[key], meta);
            flush();
        },
        async forget(sessionId) {
            await ready();
            if (image.sessions[sessionId] !== undefined) {
                markDirty(sessionId);
                delete image.sessions[sessionId];
                flush();
                return;
            }
            // 内存没有、但数据库可能有（另一个实例刚写入）：显式删除仍然生效。
            const db = database;
            if (db === undefined)
                return;
            try {
                db.prepare("DELETE FROM sessions WHERE session_id = ?").run(sessionId);
            }
            catch (error) {
                warn(`capability-panel: 删除会话能力记录失败（${errMessage(error)}）`);
            }
        },
        async reconcile(input) {
            await ready();
            const timestamp = input.now ?? now();
            const graceMs = input.graceMs ?? SESSION_STATE_GRACE_MS;
            const missing = [];
            const removed = [];
            const retained = [];
            let checked = 0;
            for (const [sessionId, entry] of Object.entries(image.sessions)) {
                checked += 1;
                // live（有 agent / session 对象）⇒ 必然存在。
                if (input.liveIds.has(sessionId)) {
                    retained.push(sessionId);
                    if (entry.missingSince !== undefined) {
                        markDirty(sessionId);
                        delete entry.missingSince;
                    }
                    continue;
                }
                let exists;
                try {
                    exists = await input.persisted(sessionId);
                }
                catch {
                    exists = undefined;
                }
                // 无法判断（服务未就绪 / 快照损坏 / 未知异常）：保留，绝不误删。
                if (exists === undefined) {
                    retained.push(sessionId);
                    continue;
                }
                if (exists) {
                    retained.push(sessionId);
                    if (entry.missingSince !== undefined) {
                        markDirty(sessionId);
                        delete entry.missingSince;
                    }
                    continue;
                }
                missing.push(sessionId);
                if (!input.allowDelete) {
                    // disposed 触发的核对：只标记，交给下一次允许删除的对账。
                    if (entry.missingSince === undefined) {
                        markDirty(sessionId);
                        entry.missingSince = timestamp;
                    }
                    continue;
                }
                if (entry.missingSince === undefined) {
                    // 第一阶段：首次发现缺失，只打标记。
                    markDirty(sessionId);
                    entry.missingSince = timestamp;
                    continue;
                }
                if (timestamp - entry.missingSince >= graceMs) {
                    markDirty(sessionId);
                    delete image.sessions[sessionId];
                    removed.push(sessionId);
                    continue;
                }
            }
            flush();
            return { checked, missing, removed, retained };
        },
        entries() {
            return { ...image.sessions };
        },
        listSessions(limit = 50, offset = 0) {
            const safeLimit = Math.max(0, Math.trunc(limit));
            const safeOffset = Math.max(0, Math.trunc(offset));
            if (safeLimit === 0)
                return [];
            const db = database;
            if (db !== undefined) {
                const rows = db
                    .prepare(`SELECT session_id, updated_at, cwd, missing_since FROM sessions
             ORDER BY updated_at DESC, session_id ASC LIMIT ? OFFSET ?`)
                    .all(safeLimit, safeOffset);
                return rows.map((row) => ({
                    sessionId: row.session_id,
                    updatedAt: Number(row.updated_at ?? 0),
                    ...(typeof row.cwd === "string" && row.cwd.length > 0 ? { cwd: row.cwd } : {}),
                    ...(typeof row.missing_since === "number" ? { missingSince: row.missing_since } : {}),
                }));
            }
            return Object.entries(image.sessions)
                .map(([sessionId, entry]) => ({
                sessionId,
                updatedAt: entry.updatedAt,
                ...(entry.cwd !== undefined ? { cwd: entry.cwd } : {}),
                ...(entry.missingSince !== undefined ? { missingSince: entry.missingSince } : {}),
            }))
                .sort((left, right) => right.updatedAt - left.updatedAt || left.sessionId.localeCompare(right.sessionId))
                .slice(safeOffset, safeOffset + safeLimit);
        },
        sessionCount() {
            if (database !== undefined) {
                const row = database.prepare("SELECT COUNT(*) AS count FROM sessions").get();
                return Number(row?.count ?? 0);
            }
            return Object.keys(image.sessions).length;
        },
        dispose() {
            disposed = true;
        },
    };
}
