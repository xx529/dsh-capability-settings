/**
 * 插件会话级业务数据的 SQLite 存储核心（`node:sqlite`，WAL）。
 *
 * 数据库：`<dshHome>/storages/dsh-capability-settings/capability-settings.sqlite3`
 * （同目录产生 `-wal` / `-shm`）。所有连接共享同一份进程内实例；`busy_timeout`
 * 使多个连接（或另一个 DSH 进程）按行级写锁串行，不再整文件重写。
 *
 * 版本与迁移：`PRAGMA user_version` 记录 schema 版本，`MIGRATIONS` 逐版本顺序
 * 执行（每版一个事务）。遇到比当前代码更新的版本直接抛错，不猜测结构。
 *
 * 实体：
 *   - `sessions`：会话元数据 / 派生继承 / 对账标记（PK `session_id`）；
 *   - `session_toggles`：三域显式开关（PK `session_id, domain, toggle_key`，级联删除）；
 *   - `prompt_manifests`：会话冻结清单头部（PK `session_id`）；
 *   - `prompt_manifest_files`：冻结清单的文件行（PK `session_id, file_id`，级联删除）；
 *   - `meta`：导入标记等键值（PK `key`）。
 *
 * @module dsh-capability-settings/shared/capability-db
 */

import { chmodSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { capabilityDbFile, ensurePluginStorageDir } from "./storage-paths.js";

/** 当前 schema 版本。 */
export const CAPABILITY_DB_SCHEMA_VERSION = 1;

interface SqliteMigration {
  version: number;
  sql: string;
}

const MIGRATIONS: readonly SqliteMigration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      ) WITHOUT ROWID;

      CREATE TABLE sessions (
        session_id TEXT PRIMARY KEY,
        updated_at INTEGER NOT NULL DEFAULT 0,
        header_created_at INTEGER,
        cwd TEXT,
        derive_mode TEXT CHECK (derive_mode IS NULL OR derive_mode IN ('session','workspace','dynamic')),
        derived_mode TEXT CHECK (derived_mode IS NULL OR derived_mode IN ('session','workspace','dynamic')),
        derived_from TEXT,
        derived_at INTEGER,
        derived_dynamic_json TEXT,
        missing_since INTEGER
      ) WITHOUT ROWID;
      CREATE INDEX idx_sessions_updated_at ON sessions(updated_at);
      CREATE INDEX idx_sessions_missing_since ON sessions(missing_since);

      CREATE TABLE session_toggles (
        session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
        domain TEXT NOT NULL CHECK (domain IN ('skills','mcp','tools')),
        toggle_key TEXT NOT NULL,
        enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
        PRIMARY KEY (session_id, domain, toggle_key)
      ) WITHOUT ROWID;
      CREATE INDEX idx_session_toggles_domain_key ON session_toggles(domain, toggle_key);

      CREATE TABLE prompt_manifests (
        session_id TEXT PRIMARY KEY,
        cwd TEXT NOT NULL DEFAULT '',
        at INTEGER NOT NULL,
        renderer TEXT NOT NULL DEFAULT 'host',
        text TEXT,
        omitted_json TEXT NOT NULL DEFAULT '[]',
        truncated_json TEXT NOT NULL DEFAULT '[]'
      ) WITHOUT ROWID;
      CREATE INDEX idx_prompt_manifests_at ON prompt_manifests(at);

      CREATE TABLE prompt_manifest_files (
        session_id TEXT NOT NULL REFERENCES prompt_manifests(session_id) ON DELETE CASCADE,
        file_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        path TEXT NOT NULL,
        display_path TEXT NOT NULL,
        scope TEXT NOT NULL,
        file_order INTEGER NOT NULL,
        bytes INTEGER NOT NULL,
        digest TEXT NOT NULL,
        PRIMARY KEY (session_id, file_id)
      ) WITHOUT ROWID;
      CREATE INDEX idx_prompt_manifest_files_session_order ON prompt_manifest_files(session_id, position);
    `,
  },
];

const databases = new Map<string, DatabaseSync>();

/** 打开（或取缓存的）数据库并完成 schema 迁移。 */
export function openCapabilityDatabase(dshHome?: string): DatabaseSync {
  const file = capabilityDbFile(dshHome);
  const cached = databases.get(file);
  if (cached !== undefined) return cached;

  ensurePluginStorageDir(dshHome);
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
    db.exec("PRAGMA wal_autocheckpoint = 1000");
    migrateSchema(db);
    try {
      chmodSync(file, 0o600);
    } catch {
      /* 权限收敛失败不影响使用 */
    }
  } catch (error) {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    throw error;
  }
  databases.set(file, db);
  return db;
}

/** 逐版本迁移 schema（事务内完成；失败回滚并抛出）。 */
function migrateSchema(db: DatabaseSync): void {
  const row = db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
  const current = Number(row?.user_version ?? 0);
  if (current > CAPABILITY_DB_SCHEMA_VERSION) {
    throw new Error(`capability-settings database schema v${current} is newer than supported v${CAPABILITY_DB_SCHEMA_VERSION}`);
  }
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migration.sql);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec("COMMIT");
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* ignore */
      }
      throw error;
    }
  }
}

/** 当前 schema 版本（诊断 / 测试）。 */
export function capabilityDbSchemaVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
  return Number(row?.user_version ?? 0);
}

/** 读 meta 键（缺失 undefined）。 */
export function getDbMeta(db: DatabaseSync, key: string): string | undefined {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value?: string } | undefined;
  return typeof row?.value === "string" ? row.value : undefined;
}

/** 写 meta 键（UPSERT）。 */
export function setDbMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}

/** 关闭所有缓存的连接（测试清理用；正常插件进程不调用）。 */
export function closeAllCapabilityDatabases(): void {
  for (const db of databases.values()) {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
  databases.clear();
}
