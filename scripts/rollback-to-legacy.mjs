#!/usr/bin/env node
/**
 * 回滚到统一存储之前的旧布局（1.21.3 及更早版本）。
 *
 * 用法（先停止 DSH，避免旧进程与新版本同时写）：
 *   node scripts/rollback-to-legacy.mjs [--dsh-home <path>]
 *
 * 做三件事：
 *   1. 把当前旧目录 ~/.dsh/dsh-capability-settings/ 里的文件备份到
 *      <storage>/backups/rollback-<timestamp>/；
 *   2. 从 SQLite 导出
 *      - session-capabilities.json（sessions + session_toggles）
 *      - prompt-manifests.json（prompt_manifests + prompt_manifest_files）
 *      写回旧目录；
 *   3. 把新的配置 JSON（jev/overrides/policy/tools-global/attribution cache）
 *      复制回旧目录。
 * 然后安装旧版本（1.21.3 或更早）并重启 DSH 即可。
 */

import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { createSessionState } from "../lib/session-state.js";
import { listPromptManifests, readPromptManifest } from "../lib/prompt/store.js";
import {
  LEGACY_CONFIG_FILES,
  legacyPluginDataDir,
  pluginStorageBackupDir,
  pluginStorageDir,
} from "../lib/shared/storage-paths.js";
import { closeAllCapabilityDatabases } from "../lib/shared/capability-db.js";

const argv = process.argv.slice(2);
let dshHome = process.env.DSH_HOME || join(homedir(), ".dsh");
const flag = argv.indexOf("--dsh-home");
if (flag >= 0 && argv[flag + 1]) dshHome = argv[flag + 1];

const storageDir = pluginStorageDir(dshHome);
const legacyDir = legacyPluginDataDir(dshHome);
if (!existsSync(join(storageDir, "capability-settings.sqlite3"))) {
  console.error(`未找到 SQLite 数据库：${join(storageDir, "capability-settings.sqlite3")}，无需回滚。`);
  process.exit(1);
}
mkdirSync(legacyDir, { recursive: true, mode: 0o700 });

// 1) 先备份旧目录现有文件。
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupDir = join(pluginStorageBackupDir(dshHome), `rollback-${stamp}`);
mkdirSync(backupDir, { recursive: true, mode: 0o700 });
for (const entry of readdirSync(legacyDir)) {
  const from = join(legacyDir, entry);
  try {
    if (statSync(from).isFile()) copyFileSync(from, join(backupDir, entry));
  } catch {
    /* 忽略不可读的旧条目 */
  }
}
console.log(`已备份旧目录文件到 ${backupDir}`);

// 2) 导出 SQLite → 旧 JSON。
const store = createSessionState({ dshHome });
await store.ready();
const sessions = store.entries();
const sessionsFile = join(legacyDir, "session-capabilities.json");
writeFileSync(sessionsFile, `${JSON.stringify({ version: 1, sessions }, null, 2)}\n`, { mode: 0o600 });
chmodSync(sessionsFile, 0o600);
console.log(`已导出 ${Object.keys(sessions).length} 条会话记录 → ${sessionsFile}`);

const manifestSessions = {};
const summaries = await listPromptManifests(1_000_000, 0, dshHome);
for (const summary of summaries) {
  const manifest = await readPromptManifest(summary.sessionId, dshHome);
  if (manifest !== undefined) manifestSessions[summary.sessionId] = manifest;
}
const manifestsFile = join(legacyDir, "prompt-manifests.json");
writeFileSync(manifestsFile, `${JSON.stringify({ version: 1, sessions: manifestSessions }, null, 2)}\n`, { mode: 0o600 });
chmodSync(manifestsFile, 0o600);
console.log(`已导出 ${Object.keys(manifestSessions).length} 条 Prompt 冻结清单 → ${manifestsFile}`);

// 3) 配置 JSON 复制回旧目录（旧版本从旧路径读取）。
let copied = 0;
for (const name of LEGACY_CONFIG_FILES) {
  const from = join(storageDir, name);
  if (!existsSync(from)) continue;
  const to = join(legacyDir, name);
  copyFileSync(from, to);
  chmodSync(to, 0o600);
  copied += 1;
}
console.log(`已复制 ${copied} 个配置 JSON 回 ${legacyDir}`);
closeAllCapabilityDatabases();
console.log("回滚数据准备完成。下一步：停止 DSH → 安装旧版本（1.21.3 或更早）→ 重启 DSH。");
