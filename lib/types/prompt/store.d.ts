/**
 * Prompt 域持久化（都在 `<dshHome>/storages/dsh-capability-settings/`）：
 *
 *   1. `prompt-policy.json` —— 策略层（0600）：
 *      - `visibility`：全局 prompt（`user-global` / `agents-global`）的可见范围与
 *        每工作区默认；
 *      - `projects`：按**项目根**记录每个文件的「本项目默认启停」；
 *      - `sessions`：会话首屏的显式选择（未设置 = 跟随默认层 = 全选）。
 *   2. SQLite `capability-settings.sqlite3` 的 `prompt_manifests` +
 *      `prompt_manifest_files` 表 —— 会话冻结清单（会话开始后只读，面板/会话页的
 *      权威来源）；按 sessionId 点查，首轮写一次。旧 `prompt-manifests.json`
 *      首次打开时一次性导入（保留旧文件）。
 *
 * 策略 JSON 写入走 `atomicWriteText` + `withFileLock`；读取损坏时降级为空策略并
 * 回收可读错误（不拖垮面板）。
 *
 * @module dsh-capability-settings/prompt/store
 */
import type { PromptManifest, PromptVisibility } from "./types.js";
/** 策略文件里的项目级默认集合。 */
export interface PromptProjectPolicy {
    /** 文件绝对路径 → 本项目默认启用。 */
    defaults: Record<string, boolean>;
    updatedAt?: number;
    cwd?: string;
}
/** 策略文件里的会话显式选择。 */
export interface PromptSessionPolicy {
    /** 显式选中的文件绝对路径（按会话；缺省 = 跟随默认层）。 */
    selected: string[];
    updatedAt?: number;
    cwd?: string;
}
/** `prompt-policy.json` 的磁盘形状。 */
export interface PromptPolicyFile {
    version: 1;
    /** 全局逻辑作用域 → 可见性（逻辑键，不随 DSH_HOME 变化）。 */
    visibility: Record<string, PromptVisibility>;
    /** 项目根绝对路径 → 项目级默认。 */
    projects: Record<string, PromptProjectPolicy>;
    /** sessionId → 显式选择。 */
    sessions: Record<string, PromptSessionPolicy>;
}
/** 读取策略的结果（坏数据降级 + errors）。 */
export interface PromptPolicyReadResult {
    policy: PromptPolicyFile;
    errors: string[];
}
/** 空策略。 */
export declare function emptyPromptPolicy(): PromptPolicyFile;
/** 策略文件绝对路径：`<dshHome>/storages/dsh-capability-settings/prompt-policy.json`。 */
export declare function promptPolicyFile(dshHome?: string): string;
/** 当前冻结清单存储（SQLite 数据库；保留旧导出名）。 */
export declare function promptManifestsFile(dshHome?: string): string;
/** 旧冻结清单 JSON（只读迁移来源 / 回滚备份）：`<dshHome>/dsh-capability-settings/prompt-manifests.json`。 */
export declare function legacyPromptManifestsFile(dshHome?: string): string;
/**
 * 读取策略文件（宽容：缺失/损坏 → 空策略 + errors）。
 *
 * @param dshHome 覆盖（缺省解析）
 * @returns 规范化策略 + 可读错误
 */
export declare function readPromptPolicy(dshHome?: string): Promise<PromptPolicyReadResult>;
/**
 * 读-改-写策略文件（进程内按文件串行）。
 *
 * @param mutate 修改函数（可原地修改并返回新策略）
 * @param dshHome 覆盖
 * @returns 写入后的策略
 */
export declare function mutatePromptPolicy(mutate: (policy: PromptPolicyFile) => PromptPolicyFile | void, dshHome?: string): Promise<PromptPolicyFile>;
/** 预热 / 显式触发旧 `prompt-manifests.json` 一次性导入（插件启动时后台调用）。 */
export declare function ensurePromptManifestsReady(dshHome?: string): Promise<void>;
/**
 * 读取某会话的冻结清单（按 sessionId 主键点查；不再解析整份 JSON）。
 *
 * @param sessionId 会话 id
 * @param dshHome 覆盖
 * @returns 清单或 undefined
 */
export declare function readPromptManifest(sessionId: string, dshHome?: string): Promise<PromptManifest | undefined>;
/**
 * 写入/覆盖某会话冻结清单（会话首轮注入时一次；只写这一会话的行）。
 *
 * @param manifest 冻结清单
 * @param dshHome 覆盖
 */
export declare function writePromptManifest(manifest: PromptManifest, dshHome?: string): Promise<void>;
/** 分页列出冻结清单摘要（按 at 降序；面板维护 / 清理用）。 */
export declare function listPromptManifests(limit?: number, offset?: number, dshHome?: string): Promise<Array<{
    sessionId: string;
    cwd: string;
    at: number;
    fileCount: number;
}>>;
/**
 * 按需清理旧冻结清单（`at < before`；可排除仍需要的会话）。
 *
 * @returns 实际删除的清单数（文件行由外键级联删除）
 */
export declare function prunePromptManifests(options: {
    before: number;
    keepSessionIds?: Iterable<string>;
}, dshHome?: string): Promise<{
    removed: number;
}>;
/** 读取文件的 `{size, mtimeMs, digest?}`；失败返回 undefined。 */
export declare function fileStatSafe(path: string): Promise<{
    size: number;
    mtimeMs: number;
} | undefined>;
/** 读取整个文件（UTF-8）；失败返回 undefined。 */
export declare function readFileSafe(path: string): Promise<string | undefined>;
