/**
 * 统一存储根 + SQLite 会话数据迁移 + 诊断日志 10MB 硬上限。
 *
 * 覆盖：
 *   A 旧配置 JSON 复制到 storages 根（幂等、旧文件保留），各域路径都指向新根；
 *   B session-capabilities.json 一次性导入 SQLite（WAL、user_version=1），
 *     点查/写/删除只改对应行，分页列表、级联删除、二次启动不重复导入；
 *   C prompt-manifests.json 导入 SQLite，按 sessionId 点查、列表分页、按需清理；
 *   D 旧 420MB 风格诊断日志 gzip 归档到 backups/legacy-logs，活动日志尾部落入
 *     新位置；轮转后活动 + 轮转文件合计不超过硬上限。
 *
 * 运行：`pnpm test`（先 build，再 node --test tests/*.test.mjs）。
 */

import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { gunzipSync } from "node:zlib";

import {
  capabilityDbFile,
  migrateLegacyConfigFiles,
  pluginStorageDir,
} from "../lib/shared/storage-paths.js";
import { closeAllCapabilityDatabases, capabilityDbSchemaVersion, openCapabilityDatabase } from "../lib/shared/capability-db.js";
import { createSessionState, sessionStateFile } from "../lib/session-state.js";
import {
  listPromptManifests,
  promptManifestsFile,
  promptPolicyFile,
  prunePromptManifests,
  readPromptManifest,
  readPromptPolicy,
  writePromptManifest,
} from "../lib/prompt/store.js";
import { attributionCacheFile } from "../lib/tools/attribution/cache.js";
import { toolsGlobalFile, createToolsGlobalStore } from "../lib/tools/global-state.js";
import { readJevConfig } from "../lib/jev/config-file.js";
import { jevConfigFile } from "../lib/jev/paths.js";
import {
  DIAG_LOG_TOTAL_BYTES,
  createDiagLogger,
  diagLogPaths,
  migrateLegacyDiagLog,
} from "../lib/tools/diag.js";

const tmp = (prefix) => mkdtempSync(join(tmpdir(), `cap-storage-${prefix}-`));
const writeLegacy = (home, name, value) => {
  const dir = join(home, "dsh-capability-settings");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), typeof value === "string" ? value : JSON.stringify(value), "utf8");
  return join(dir, name);
};

test.afterEach(() => {
  closeAllCapabilityDatabases();
  delete process.env.DSH_CAPABILITY_DIAG;
});

test("A 统一存储根：路径、旧配置复制幂等且旧文件保留", async () => {
  const home = tmp("paths");
  assert.equal(pluginStorageDir(home), join(home, "storages", "dsh-capability-settings"));
  assert.equal(capabilityDbFile(home), join(home, "storages", "dsh-capability-settings", "capability-settings.sqlite3"));
  assert.equal(attributionCacheFile(home), join(home, "storages", "dsh-capability-settings", "tool-attribution.json"));
  assert.equal(toolsGlobalFile(home), join(home, "storages", "dsh-capability-settings", "tools-global.json"));
  assert.equal(jevConfigFile(home), join(home, "storages", "dsh-capability-settings", "jev.json"));
  assert.equal(promptPolicyFile(home), join(home, "storages", "dsh-capability-settings", "prompt-policy.json"));
  assert.equal(promptManifestsFile(home), join(home, "storages", "dsh-capability-settings", "capability-settings.sqlite3"));
  assert.equal(sessionStateFile(home), join(home, "storages", "dsh-capability-settings", "capability-settings.sqlite3"));

  const legacyJev = writeLegacy(home, "jev.json", { version: 1, apiKeyEnv: "MY_KEY", timeoutMs: 4321 });
  const legacyPolicy = writeLegacy(home, "prompt-policy.json", {
    version: 1,
    visibility: {},
    projects: { "/p": { defaults: { "/p/AGENTS.md": false }, updatedAt: 1, cwd: "/p" } },
    sessions: { s1: { selected: ["/p/AGENTS.md"], updatedAt: 1, cwd: "/p" } },
  });
  const legacyTools = writeLegacy(home, "tools-global.json", { version: 1, disabled: ["demo-plugin"] });
  const before = readFileSync(legacyJev, "utf8");

  // 各域读取路径都能触发旧配置复制（无需先调用全局迁移）。
  const policy = await readPromptPolicy(home);
  assert.equal(policy.errors.length, 0);
  assert.deepEqual(policy.policy.sessions.s1.selected, ["/p/AGENTS.md"]);
  assert.ok(existsSync(promptPolicyFile(home)));

  const tools = createToolsGlobalStore({ dshHome: home });
  await tools.ready();
  assert.deepEqual([...tools.disabled()], ["demo-plugin"]);
  assert.ok(existsSync(toolsGlobalFile(home)));

  const jev = await readJevConfig(home);
  assert.equal(jev.timeoutMs, 4321);
  assert.ok(existsSync(jevConfigFile(home)));
  assert.equal(readFileSync(legacyJev, "utf8"), before, "旧文件内容不得修改");
  assert.ok(existsSync(legacyPolicy));
  assert.ok(existsSync(legacyTools));

  const second = migrateLegacyConfigFiles(home);
  assert.deepEqual(second.migrated, [], "已经迁移过则不再复制");
});

test("B session-capabilities：导入 SQLite、行级写入、分页、级联删除、幂等", async () => {
  const home = tmp("sessions");
  const legacy = writeLegacy(home, "session-capabilities.json", {
    version: 1,
    sessions: {
      s1: {
        updatedAt: 1000,
        cwd: "/one",
        skills: { a: true },
        mcp: { "server:x": false },
        deriveMode: "workspace",
      },
      s2: {
        updatedAt: 2000,
        cwd: "/two",
        tools: { "plugin:foo": true },
        derivedMode: "dynamic",
        derivedFrom: "s1",
        derivedAt: 1500,
        derivedDynamic: {
          status: "ok",
          threshold: 0.5,
          selected: 1,
          total: 2,
          counts: { skills: 1, mcp: 0, tools: 0 },
          at: 1500,
        },
      },
      s3: { updatedAt: 3000, skills: { b: false } },
    },
  });
  const legacyBefore = readFileSync(legacy, "utf8");

  const store = createSessionState({ dshHome: home });
  await store.ready();
  assert.equal(store.sessionCount(), 3);
  assert.deepEqual(store.skills("s1"), { a: true });
  assert.deepEqual(store.mcp("s1"), { "server:x": false });
  assert.equal(store.deriveMode("s1"), "workspace");
  assert.equal(store.derivedInfo("s2")?.mode, "dynamic");
  assert.equal(store.derivedInfo("s2")?.from, "s1");
  assert.equal(store.derivedInfo("s2")?.dynamic?.counts.skills, 1);
  assert.equal(store.deriveMode("s3"), "session");

  const dbFile = capabilityDbFile(home);
  assert.ok(existsSync(dbFile), "SQLite 数据库应建在 storages 根");
  assert.equal(readFileSync(legacy, "utf8"), legacyBefore, "旧 JSON 保留且未被修改");
  const db = new DatabaseSync(dbFile, { readOnly: true });
  assert.equal(db.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
  assert.equal(capabilityDbSchemaVersion(db), 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM sessions").get().c, 3);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM session_toggles").get().c, 4);
  db.close();

  // 只改一个开关键：同会话其它键与其它会话保持不变；新增键行数 +1。
  await store.setSkill("s1", "new", false, { cwd: "/one" });
  assert.deepEqual(store.skills("s1"), { a: true, new: false });
  assert.deepEqual(store.skills("s3"), { b: false });
  assert.equal(store.sessionCount(), 3);
  let check = new DatabaseSync(dbFile, { readOnly: true });
  assert.equal(check.prepare("SELECT COUNT(*) AS c FROM session_toggles WHERE session_id = 's1'").get().c, 3);
  assert.equal(
    check.prepare("SELECT enabled FROM session_toggles WHERE session_id='s1' AND domain='mcp' AND toggle_key='server:x'").get().enabled,
    0,
  );

  // 清除一个开关：只删对应行；清除 s3 唯一开关后整条记录删除。
  await store.setSkill("s1", "a", undefined);
  assert.deepEqual(store.skills("s1"), { new: false });
  check.close();
  check = new DatabaseSync(dbFile, { readOnly: true });
  assert.equal(check.prepare("SELECT COUNT(*) AS c FROM session_toggles WHERE session_id='s1' AND toggle_key='a'").get().c, 0);
  check.close();
  await store.setSkill("s3", "b", undefined);
  assert.equal(store.sessionCount(), 2);

  // 分页（按 updatedAt 降序、sessionId 兜底）且两页不重复。
  const page1 = store.listSessions(2, 0);
  const all = store.listSessions(10, 0);
  assert.equal(all.length, 2);
  assert.equal(page1.length, 2);
  assert.equal(store.listSessions(1, 0).length, 1);

  // 显式删除：sessions + session_toggles 级联清理。
  await store.forget("s2");
  assert.equal(store.sessionCount(), 1);
  check = new DatabaseSync(dbFile, { readOnly: true });
  assert.equal(check.prepare("SELECT COUNT(*) AS c FROM session_toggles WHERE session_id='s2'").get().c, 0);
  check.close();

  // 二次启动：旧 JSON 仍在，但导入标记阻止复活被删除的 s2/s3。
  const second = createSessionState({ dshHome: home });
  await second.ready();
  assert.equal(second.sessionCount(), 1);
  assert.deepEqual(second.skills("s1"), { new: false });
  assert.equal(second.skills("s2")["server:x"], undefined);
});

test("B2 会话派生快照与对账标记可持久化", async () => {
  const home = tmp("derive");
  const store = createSessionState({ dshHome: home });
  await store.ready();
  await store.seedDerived(
    "child",
    "parent",
    "dynamic",
    { skills: { a: true }, mcp: { "server:x": true } },
    { cwd: "/w" },
    {
      status: "ok",
      threshold: 0.6,
      selected: 2,
      total: 4,
      counts: { skills: 1, mcp: 1, tools: 0 },
      at: 123,
    },
  );
  const second = createSessionState({ dshHome: home });
  await second.ready();
  assert.equal(second.deriveMode("child"), "session");
  assert.equal(second.skills("child").a, true);
  const info = second.derivedInfo("child");
  assert.equal(info?.mode, "dynamic");
  assert.equal(info?.dynamic?.selected, 2);
  assert.equal(info?.dynamic?.at, 123);
});

test("C prompt-manifests：SQLite 点查、分页、按需清理、旧 JSON 保留", async () => {
  const home = tmp("prompts");
  const legacy = writeLegacy(home, "prompt-manifests.json", {
    version: 1,
    sessions: {
      old: {
        at: 100,
        cwd: "/old",
        files: [{ id: "/old/AGENTS.md", path: "/old/AGENTS.md", displayPath: "AGENTS.md", scope: "project", order: 1, bytes: 9, digest: "aa" }],
        omitted: [{ displayPath: "x" }],
        truncated: [{ displayPath: "y", originalBytes: 10, includedBytes: 4 }],
        text: "hello old",
      },
      keep: {
        at: 300,
        cwd: "/keep",
        files: [
          { id: "/k/a", path: "/k/a", displayPath: "a", scope: "agents-global", order: 1, bytes: 1, digest: "bb" },
          { id: "/k/b", path: "/k/b", displayPath: "b", scope: "project", order: 2, bytes: 2, digest: "cc" },
        ],
        omitted: [],
        truncated: [],
      },
    },
  });
  const before = readFileSync(legacy, "utf8");
  const first = await readPromptManifest("old", home);
  assert.equal(first?.text, "hello old");
  assert.deepEqual(first?.files[0], {
    id: "/old/AGENTS.md",
    path: "/old/AGENTS.md",
    displayPath: "AGENTS.md",
    scope: "project",
    order: 1,
    bytes: 9,
    digest: "aa",
  });
  assert.deepEqual(first?.omitted, [{ displayPath: "x" }]);
  assert.deepEqual(first?.truncated, [{ displayPath: "y", originalBytes: 10, includedBytes: 4 }]);
  assert.equal(await readPromptManifest("missing", home), undefined);

  const listed = await listPromptManifests(10, 0, home);
  assert.deepEqual(listed.map((item) => item.sessionId), ["keep", "old"]);
  assert.equal(listed[0].fileCount, 2);
  const page = await listPromptManifests(1, 1, home);
  assert.equal(page[0].sessionId, "old");

  await writePromptManifest(
    {
      sessionId: "new",
      cwd: "/new",
      at: 400,
      renderer: "host",
      files: [{ id: "/n/AGENTS.md", path: "/n/AGENTS.md", displayPath: "AGENTS.md", scope: "project", order: 1, bytes: 3, digest: "dd" }],
      omitted: [],
      truncated: [],
      text: "new text",
    },
    home,
  );
  assert.equal((await readPromptManifest("new", home))?.text, "new text");

  // 清理 at < 350，但排除 keep（at=300）。
  const pruned = await prunePromptManifests({ before: 350, keepSessionIds: ["keep"] }, home);
  assert.deepEqual(pruned, { removed: 1 });
  assert.equal(await readPromptManifest("old", home), undefined);
  assert.ok(await readPromptManifest("keep", home));
  assert.ok(await readPromptManifest("new", home));
  assert.deepEqual((await listPromptManifests(10, 0, home)).map((item) => item.sessionId), ["new", "keep"]);

  assert.equal(readFileSync(legacy, "utf8"), before, "旧 prompt-manifests.json 仍保留");
  const db = new DatabaseSync(capabilityDbFile(home), { readOnly: true });
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM prompt_manifests WHERE session_id='old'").get().c, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM prompt_manifest_files WHERE session_id='old'").get().c, 0);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  db.close();
});

test("D 诊断日志：10MB 总量硬上限（活动 + 轮转）、超限裁剪、旧日志归档", async () => {
  const home = tmp("diag");
  const paths = diagLogPaths(home);
  assert.equal(paths.file, join(home, "storages", "dsh-capability-settings", "logs", "dsh-capability-diag.jsonl"));
  assert.ok(paths.file.startsWith(pluginStorageDir(home)));

  // 1) 小上限验证轮转 + 总量。
  process.env.DSH_CAPABILITY_DIAG = "1";
  const maxTotal = 1200;
  const logger = createDiagLogger({ dshHome: home, maxTotalBytes: maxTotal, now: () => new Date("2026-01-01T00:00:00Z") });
  assert.equal(logger.enabled, true);
  assert.equal(logger.file, paths.file);
  for (let i = 0; i < 300; i += 1) logger.log({ i, msg: "x".repeat(30) });
  const logFiles = readdirSync(paths.dir).filter((name) => name.startsWith("dsh-capability-diag.jsonl"));
  assert.ok(logFiles.includes("dsh-capability-diag.jsonl"));
  assert.ok(logFiles.includes("dsh-capability-diag.jsonl.1"), "应产生轮转文件");
  const total = logFiles.reduce((sum, name) => sum + statSync(join(paths.dir, name)).size, 0);
  assert.ok(total <= maxTotal, `活动 + 轮转合计 ${total} 应 ≤ ${maxTotal}`);
  for (const name of logFiles) assert.ok(statSync(join(paths.dir, name)).size <= maxTotal / 2);
  const activeLines = readFileSync(paths.file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.ok(activeLines.some((line) => line.i === 299), "最新事件必须在活动日志");
  const allText = logFiles.map((name) => readFileSync(join(paths.dir, name), "utf8")).join("");
  assert.ok(!allText.includes('"i":0,'), "最早的日志应已被轮转淘汰");
  // 每行都是完整 JSON。
  for (const name of logFiles) {
    for (const line of readFileSync(join(paths.dir, name), "utf8").trim().split("\n")) JSON.parse(line);
  }

  // 2) 旧 420MB 风格日志：gzip 归档 + 只带 ≤5MB 尾部到新活动文件。
  const home2 = tmp("diag-legacy");
  const oldDir = join(home2, "logs");
  mkdirSync(oldDir, { recursive: true });
  const oldLog = join(oldDir, "dsh-capability-diag.jsonl");
  const oldSentinel = join(oldDir, "dsh-capability-diag.enable");
  writeFileSync(oldSentinel, "");
  const big = `${JSON.stringify({ at: "old", msg: "y".repeat(200) })}\n`.repeat(60_000); // ~12MB
  writeFileSync(oldLog, big);
  const oldBytes = statSync(oldLog).size;
  assert.ok(oldBytes > DIAG_LOG_TOTAL_BYTES);

  const migrated = await migrateLegacyDiagLog(home2, { now: () => new Date("2026-01-02T00:00:00Z") });
  assert.equal(migrated.archivedBytes, oldBytes);
  assert.ok(migrated.archivedTo && existsSync(migrated.archivedTo));
  assert.ok(migrated.archivedTo.includes("backups/legacy-logs"));
  assert.ok(statSync(migrated.archivedTo).size < oldBytes, "归档应为压缩后的 gzip");
  assert.equal(gunzipSync(readFileSync(migrated.archivedTo)).length, oldBytes);
  assert.equal(existsSync(oldLog), false, "归档成功后旧日志移走");
  const newPaths = diagLogPaths(home2);
  assert.ok(existsSync(newPaths.sentinel), "旧哨兵复制到新位置");
  assert.ok(statSync(newPaths.file).size <= DIAG_LOG_TOTAL_BYTES / 2);
  assert.ok(migrated.seededTailBytes > 0 && migrated.seededTailBytes <= DIAG_LOG_TOTAL_BYTES / 2);
  const newLines = readFileSync(newPaths.file, "utf8").trim().split("\n");
  for (const line of newLines) JSON.parse(line);
  const budget = readdirSync(newPaths.dir)
    .filter((name) => name.startsWith("dsh-capability-diag.jsonl"))
    .reduce((sum, name) => sum + statSync(join(newPaths.dir, name)).size, 0);
  assert.ok(budget <= DIAG_LOG_TOTAL_BYTES, `迁移后活动日志合计 ${budget} ≤ ${DIAG_LOG_TOTAL_BYTES}`);

  // 再次调用幂等（旧文件不在，不影响活动日志）。
  const again = await migrateLegacyDiagLog(home2);
  assert.equal(again.archivedBytes, 0);
  assert.equal(again.archivedTo, undefined);

  // 3) 外部把活动/轮转文件撑爆：enforceDiagLogBudget 会裁到每文件 ≤5MB。
  const home3 = tmp("diag-trim");
  const p3 = diagLogPaths(home3);
  mkdirSync(p3.dir, { recursive: true });
  writeFileSync(p3.file, `${JSON.stringify({ at: "big" })}\n`.repeat(200_000));
  writeFileSync(p3.rotated, `${JSON.stringify({ at: "big2" })}\n`.repeat(200_000));
  const { enforceDiagLogBudget } = await import("../lib/tools/diag.js");
  enforceDiagLogBudget(home3);
  assert.ok(statSync(p3.file).size <= DIAG_LOG_TOTAL_BYTES / 2);
  assert.ok(statSync(p3.rotated).size <= DIAG_LOG_TOTAL_BYTES / 2);
});

test("E schema 版本高于当前代码时拒绝打开", () => {
  const home = tmp("schema");
  const dbFile = capabilityDbFile(home);
  mkdirSync(join(home, "storages", "dsh-capability-settings"), { recursive: true });
  const raw = new DatabaseSync(dbFile);
  raw.exec("PRAGMA user_version = 99");
  raw.close();
  assert.throws(() => openCapabilityDatabase(home), /newer than supported/);
});
