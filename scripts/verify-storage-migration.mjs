#!/usr/bin/env node
/**
 * 升级后快速核对：旧 JSON 条数 vs SQLite 条数（只读）。
 *
 * 用法：node scripts/verify-storage-migration.mjs [--dsh-home <path>]
 * 退出码 0 = 一致（或旧文件已不存在）；1 = 发现不一致。
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createSessionState } from "../lib/session-state.js";
import { ensurePromptManifestsReady } from "../lib/prompt/store.js";
import { closeAllCapabilityDatabases } from "../lib/shared/capability-db.js";

const argv = process.argv.slice(2);
let dshHome = process.env.DSH_HOME || join(homedir(), ".dsh");
const flag = argv.indexOf("--dsh-home");
if (flag >= 0 && argv[flag + 1]) dshHome = argv[flag + 1];

const legacyDir = join(dshHome, "dsh-capability-settings");
const dbFile = join(dshHome, "storages", "dsh-capability-settings", "capability-settings.sqlite3");

// 触发尚未发生的惰性导入（幂等），让核对反映迁移后的真实状态。
try {
  const store = createSessionState({ dshHome });
  await store.ready();
  await ensurePromptManifestsReady(dshHome);
  closeAllCapabilityDatabases();
} catch (error) {
  console.error(`触发迁移失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
if (!existsSync(dbFile)) {
  console.error(`未找到 SQLite 数据库：${dbFile}`);
  process.exit(1);
}
const db = new DatabaseSync(dbFile, { readOnly: true });
let ok = true;

const countLegacySessions = (file) => {
  if (!existsSync(file)) return undefined;
  const raw = JSON.parse(readFileSync(file, "utf8"));
  return raw && raw.sessions && typeof raw.sessions === "object" ? Object.keys(raw.sessions).length : 0;
};
const legacySessions = countLegacySessions(join(legacyDir, "session-capabilities.json"));
const legacyManifests = countLegacySessions(join(legacyDir, "prompt-manifests.json"));
const dbSessions = db.prepare("SELECT COUNT(*) AS c FROM sessions").get().c;
const dbManifests = db.prepare("SELECT COUNT(*) AS c FROM prompt_manifests").get().c;
const dbSchema = db.prepare("PRAGMA user_version").get().user_version;
const journal = db.prepare("PRAGMA journal_mode").get().journal_mode;

console.log(`schema version: ${dbSchema}  journal_mode: ${journal}`);
console.log(`sessions: legacy=${legacySessions ?? "(旧文件已不存在)"} db=${dbSessions}`);
console.log(`prompt_manifests: legacy=${legacyManifests ?? "(旧文件已不存在)"} db=${dbManifests}`);
if (legacySessions !== undefined && legacySessions !== dbSessions) {
  console.error("✗ sessions 条数不一致（若升级后已有新写入或清理，条数变化属正常）");
  ok = false;
}
if (legacyManifests !== undefined && legacyManifests !== dbManifests) {
  console.error("✗ prompt_manifests 条数不一致（若升级后已有新写入或清理，条数变化属正常）");
  ok = false;
}
db.close();
if (ok) console.log("✓ 条数核对通过（或旧文件已不存在）");
process.exit(ok ? 0 : 1);
