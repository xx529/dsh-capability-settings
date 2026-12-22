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
import { DatabaseSync } from "node:sqlite";
/** 当前 schema 版本。 */
export declare const CAPABILITY_DB_SCHEMA_VERSION = 1;
/** 打开（或取缓存的）数据库并完成 schema 迁移。 */
export declare function openCapabilityDatabase(dshHome?: string): DatabaseSync;
/** 当前 schema 版本（诊断 / 测试）。 */
export declare function capabilityDbSchemaVersion(db: DatabaseSync): number;
/** 读 meta 键（缺失 undefined）。 */
export declare function getDbMeta(db: DatabaseSync, key: string): string | undefined;
/** 写 meta 键（UPSERT）。 */
export declare function setDbMeta(db: DatabaseSync, key: string, value: string): void;
/** 关闭所有缓存的连接（测试清理用；正常插件进程不调用）。 */
export declare function closeAllCapabilityDatabases(): void;
