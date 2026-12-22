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

import { chmodSync, constants, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { resolveDshHome } from "@deepseek-ai/dsh-home-paths";

/** 插件在共享存储根下的目录名（与包名一致）。 */
export const PLUGIN_STORAGE_DIR_NAME = "dsh-capability-settings";

/** DSH 共享存储根目录名。 */
export const STORAGE_CATEGORY = "storages";

/** 旧布局下的插件目录名（只读迁移来源，保留备份）。 */
export const LEGACY_DATA_DIR_NAME = "dsh-capability-settings";

/** 备份子目录。 */
export const STORAGE_BACKUP_DIR_NAME = "backups";

/** 日志子目录。 */
export const STORAGE_LOGS_DIR_NAME = "logs";

/** SQLite 数据库文件名。 */
export const CAPABILITY_DB_FILE_NAME = "capability-settings.sqlite3";

/** 共享存储根：`<dshHome>/storages`。 */
export function dshStoragesRoot(dshHome?: string): string {
  return join(resolveDshHome(dshHome), STORAGE_CATEGORY);
}

/** 插件统一存储目录：`<dshHome>/storages/dsh-capability-settings`。 */
export function pluginStorageDir(dshHome?: string): string {
  return join(dshStoragesRoot(dshHome), PLUGIN_STORAGE_DIR_NAME);
}

/** 旧插件数据目录：`<dshHome>/dsh-capability-settings`。 */
export function legacyPluginDataDir(dshHome?: string): string {
  return join(resolveDshHome(dshHome), LEGACY_DATA_DIR_NAME);
}

/** 统一存储目录内的文件。 */
export function pluginStorageFile(fileName: string, dshHome?: string): string {
  return join(pluginStorageDir(dshHome), fileName);
}

/** SQLite 数据库文件：`<storage>/capability-settings.sqlite3`。 */
export function capabilityDbFile(dshHome?: string): string {
  return pluginStorageFile(CAPABILITY_DB_FILE_NAME, dshHome);
}

/** 日志目录：`<storage>/logs`。 */
export function pluginStorageLogsDir(dshHome?: string): string {
  return join(pluginStorageDir(dshHome), STORAGE_LOGS_DIR_NAME);
}

/** 备份目录：`<storage>/backups`。 */
export function pluginStorageBackupDir(dshHome?: string): string {
  return join(pluginStorageDir(dshHome), STORAGE_BACKUP_DIR_NAME);
}

/** 旧诊断日志目录：`<dshHome>/logs`（只读迁移来源）。 */
export function legacyLogsDir(dshHome?: string): string {
  return join(resolveDshHome(dshHome), "logs");
}

/** 旧配置文件名（从旧插件目录原样复制到统一存储根）。 */
export const LEGACY_CONFIG_FILES = [
  "jev.json",
  "capability-overrides.json",
  "capability-global-overrides.json",
  "tools-global.json",
  "prompt-policy.json",
  "tool-attribution.json",
] as const;

/** 确保统一存储目录存在（0700）。 */
export function ensurePluginStorageDir(dshHome?: string): string {
  const dir = pluginStorageDir(dshHome);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* 权限收敛失败不影响读写 */
  }
  return dir;
}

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
export function migrateLegacyConfigFiles(dshHome?: string): LegacyConfigMigrationResult {
  const migrated: string[] = [];
  const skipped: string[] = [];
  const legacyDir = legacyPluginDataDir(dshHome);
  const nextDir = pluginStorageDir(dshHome);
  for (const fileName of LEGACY_CONFIG_FILES) {
    const legacy = join(legacyDir, fileName);
    const next = join(nextDir, fileName);
    if (!existsSync(legacy) || existsSync(next)) {
      skipped.push(fileName);
      continue;
    }
    try {
      ensurePluginStorageDir(dshHome);
      copyFileSync(legacy, next, constants.COPYFILE_EXCL);
      try {
        chmodSync(next, 0o600);
      } catch {
        /* ignore */
      }
      migrated.push(fileName);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") skipped.push(fileName);
      else throw error;
    }
  }
  return { migrated, skipped };
}
