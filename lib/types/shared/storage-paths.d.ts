/**
 * 插件的统一存储根：`<dshHome>/storages/dsh-capability-settings/`。
 *
 * 所有自有数据都收在这里（与 DSH 其它插件一致，不再散落 `<dshHome>/<插件名>`
 * 或 `<dshHome>/logs`）：
 *
 *   - `capability-settings.sqlite3`（+ WAL/SHM）：会话级业务数据；
 *   - `jev.json` / `capability-overrides.json` / `capability-global-overrides.json`
 *     / `tools-global.json` / `prompt-policy.json` / `tool-attribution.json`：纯配置与缓存；
 *   - `logs/dsh-capability-diag.jsonl`：诊断日志（总量硬上限 10MB，见 tools/diag.ts）；
 *   - `backups/`：旧日志归档等用户数据备份。
 *
 * 旧布局 `<dshHome>/dsh-capability-settings/` 由 `migrateLegacyConfigFiles`
 * 复制到新根：**只复制不删除**，旧文件原样保留作为回滚备份。
 *
 * @module dsh-capability-settings/shared/storage-paths
 */
/** 插件在共享存储根下的目录名（与包名一致）。 */
export declare const PLUGIN_STORAGE_DIR_NAME = "dsh-capability-settings";
/** DSH 共享存储根目录名。 */
export declare const STORAGE_CATEGORY = "storages";
/** 旧布局下的插件目录名（只读迁移来源，保留备份）。 */
export declare const LEGACY_DATA_DIR_NAME = "dsh-capability-settings";
/** 备份子目录。 */
export declare const STORAGE_BACKUP_DIR_NAME = "backups";
/** 日志子目录。 */
export declare const STORAGE_LOGS_DIR_NAME = "logs";
/** SQLite 数据库文件名。 */
export declare const CAPABILITY_DB_FILE_NAME = "capability-settings.sqlite3";
/** 共享存储根：`<dshHome>/storages`。 */
export declare function dshStoragesRoot(dshHome?: string): string;
/** 插件统一存储目录：`<dshHome>/storages/dsh-capability-settings`。 */
export declare function pluginStorageDir(dshHome?: string): string;
/** 旧插件数据目录：`<dshHome>/dsh-capability-settings`。 */
export declare function legacyPluginDataDir(dshHome?: string): string;
/** 统一存储目录内的文件。 */
export declare function pluginStorageFile(fileName: string, dshHome?: string): string;
/** SQLite 数据库文件：`<storage>/capability-settings.sqlite3`。 */
export declare function capabilityDbFile(dshHome?: string): string;
/** 日志目录：`<storage>/logs`。 */
export declare function pluginStorageLogsDir(dshHome?: string): string;
/** 备份目录：`<storage>/backups`。 */
export declare function pluginStorageBackupDir(dshHome?: string): string;
/** 旧诊断日志目录：`<dshHome>/logs`（只读迁移来源）。 */
export declare function legacyLogsDir(dshHome?: string): string;
/** 旧配置文件名（从旧插件目录原样复制到统一存储根）。 */
export declare const LEGACY_CONFIG_FILES: readonly ["jev.json", "capability-overrides.json", "capability-global-overrides.json", "tools-global.json", "prompt-policy.json", "tool-attribution.json"];
/** 确保统一存储目录存在（0700）。 */
export declare function ensurePluginStorageDir(dshHome?: string): string;
/** 一次旧配置迁移的结果（诊断 / 测试用）。 */
export interface LegacyConfigMigrationResult {
    /** 本次从旧目录复制过来的文件名。 */
    migrated: string[];
    /** 旧文件不存在，或新文件已存在（保持新位置当前值）的文件名。 */
    skipped: string[];
}
/**
 * 把旧插件目录的配置/缓存文件复制到统一存储根。
 *
 * 幂等：目标已存在时**不覆盖**（避免把新版本写入的内容回滚成旧值）；旧文件不动，
 * 作为回滚备份保留。用 `COPYFILE_EXCL` 防止并发复制互相覆盖。
 */
export declare function migrateLegacyConfigFiles(dshHome?: string): LegacyConfigMigrationResult;
