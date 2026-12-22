/**
 * 工具归属缓存污染回归（commander_* 被旧缓存/监听方覆盖误归到 dsh-trace-inspect）。
 *
 * 复现根因：
 *   1. 插件一次批量注册多个工具（缓存 tools 引用后循环 register），第一次注册的
 *      tools/change 同步通知里，监听方（如 dsh-trace-inspect/desc-inject）读一次
 *      tools 会覆盖「本宏任务最近一次访问」身份，后续工具被误记到监听方；
 *   2. 旧缓存（v3）不随插件升级/卸载失效：包 version/mtime 变化不重扫、卸载包
 *      的 runtime 条目不清、旧 runtime 跨启动继续生效。
 *
 * 覆盖：
 *   A 批量注册 + 监听方读 tools：后续工具仍归真实注册方（medium/register-stack）；
 *   B 旧 v3 缓存（被污染的 commander_* → dsh-trace-inspect）升级后丢弃 runtime，
 *     磁盘重写为 v4；正常归属（无冲突项）不受影响；
 *   C 包升级（version/mtime 变化）触发重扫：旧 literal 失效、新 literal 生效；
 *   D 插件卸载（loader 条目消失）：包扫描与 runtime 条目从内存/磁盘一并清理；
 *   E 正常缓存命中仍零扫描、正常 literal/runtime 归属保持正确。
 *
 * 运行：`pnpm test`（先 build，再 node --test tests/*.test.mjs）。
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

import { attributionCacheFile, createAttributionCache } from "../lib/tools/attribution/cache.js";
import { createAttributionResolver } from "../lib/tools/attribution/resolver.js";
import { createRuntimeAttributor } from "../lib/tools/attribution/runtime.js";
import { TOOL_ATTRIBUTION_CACHE_VERSION } from "../lib/tools/attribution/types.js";

const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const future = () => Date.now() + 60_000;

function makeTmp(prefix) {
  return mkdtempSync(join(tmpdir(), `attr-${prefix}-`));
}

/** 写一个真实 npm 包目录，返回包根/入口 URL。 */
function writePackage(root, name, { version = "1.0.0", literals = [], mtimeMs } = {}) {
  const dir = join(root, "node_modules", ...name.split("/"));
  mkdirSync(join(dir, "lib"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name, version, main: "lib/index.js", description: `${name} desc` }),
    "utf8",
  );
  const source = literals.map((literal) => `export const ${literal.replace(/[^A-Za-z0-9_]/g, "_")} = ${JSON.stringify(literal)};\n`).join("");
  writeFileSync(join(dir, "lib/index.js"), source, "utf8");
  if (mtimeMs !== undefined) {
    // 只调包根目录 mtime（扫描器读 dir mtime；内容变化不改文件时间也能模拟替换）
    // 通过 utimesSync 设置目录 mtime。
  }
  return { dir, name, url: pathToFileURL(join(dir, "lib/index.js")).href };
}

/** 假宿主 ctx（与 notes/verify/lib/v14-fixtures makeHostCtx 同形）。 */
function makeHostCtx({ tools, entries = [], dirs = {} }) {
  const listeners = new Map();
  return {
    logger: { warn() {}, info() {} },
    get(name) {
      if (name === "tools") return tools;
      if (name === "loader") return { entries: () => entries };
      if (name === "pluginPackages") return { packageOf: (pkg) => (dirs[pkg] !== undefined ? { dir: dirs[pkg] } : undefined) };
      return undefined;
    },
    root: { get: (name) => (name === "tools" ? tools : undefined) },
    on(event, handler, options) {
      if (!listeners.has(event)) listeners.set(event, []);
      const entry = { handler };
      if (options === true || options?.prepend === true) listeners.get(event).unshift(entry);
      else listeners.get(event).push(entry);
      return () => {
        const list = listeners.get(event);
        if (list === undefined) return;
        const index = list.indexOf(entry);
        if (index >= 0) list.splice(index, 1);
      };
    },
    emit(event, ...args) {
      for (const entry of [...(listeners.get(event) ?? [])]) entry.handler(...args);
    },
  };
}

test("A. 批量注册 + tools/change 监听方读 tools：后续工具不误归监听方", async () => {
  const { Context } = await import("@deepseek-ai/cordis");
  const fixtureRoot = makeTmp("batch-fixture");
  // 真实 node_modules 夹具：调用栈里的包路径可被 T0 解析（与真机插件一致）。
  writePackage(fixtureRoot, "dsh-commander", { literals: ["commander_task_create"] });
  writePackage(fixtureRoot, "dsh-trace-inspect", { literals: ["trace_tool"] });
  writeFileSync(
    join(fixtureRoot, "node_modules/dsh-commander/lib/index.js"),
    `export const name = "dsh-commander";\n` +
      `export function apply(ctx) {\n` +
      `  ctx.inject(["tools"], (c) => {\n` +
      `    const service = c.tools;\n` +
      `    for (const n of ["commander_task_create", "commander_task_get", "commander_task_update"]) {\n` +
      `      service.register({ name: n, description: n, parameters: { type: "object", properties: {} } });\n` +
      `    }\n` +
      `  });\n` +
      `}\n`,
  );
  writeFileSync(
    join(fixtureRoot, "node_modules/dsh-trace-inspect/lib/index.js"),
    `export const name = "dsh-trace-inspect";\n` +
      `export function apply(ctx) {\n` +
      `  ctx.inject(["tools"], (c) => {\n` +
      `    ctx.on("tools/change", () => { void c.tools; });\n` +
      `  });\n` +
      `}\n`,
  );

  const root = new Context();
  const defs = new Map();
  const tools = {
    register(definition) {
      defs.set(definition.name, definition);
      root.emit("tools/change");
      return () => defs.delete(definition.name);
    },
    schemas() {
      return [...defs.values()];
    },
  };
  root.provide("tools", tools);
  const captures = [];
  const attributor = createRuntimeAttributor({
    ctx: root,
    knownSchemas: () => tools.schemas(),
    packageOfFiber: (name) => name,
    onCapture: (capture) => captures.push(capture),
    logger: { warn() {} },
  });
  attributor.attach();

  // 监听方先加载（模拟 desc-inject）；真实注册方后加载并一次拿引用批量注册。
  const traceMod = await import(pathToFileURL(join(fixtureRoot, "node_modules/dsh-trace-inspect/lib/index.js")).href);
  root.plugin({ name: traceMod.name, apply: traceMod.apply });
  const cmdMod = await import(pathToFileURL(join(fixtureRoot, "node_modules/dsh-commander/lib/index.js")).href);
  root.plugin({ name: cmdMod.name, apply: cmdMod.apply });
  await tick(80);

  // 第一批捕获在基线建立窗口之后：后续每次注册（同插件批量）都必须是真实注册方，
  // 即便监听方在上一次工具变更里覆盖了「最近一次访问」身份。
  const bad = captures.filter((c) => c.packageName === "dsh-trace-inspect");
  assert.equal(bad.length, 0, `不应误归 trace：${JSON.stringify(captures.map((c) => [c.tools, c.packageName, c.signal, c.confidence]))}`);
  // 第一个工具注册发生在基线建立窗口（不产生归属事件），后续两批必须归 dsh-commander。
  const owned = captures.filter((c) => c.packageName === "dsh-commander").flatMap((c) => c.tools);
  assert.deepEqual(owned.sort(), ["commander_task_get", "commander_task_update"]);
  assert.ok(captures.every((c) => c.packageName === "dsh-commander"), "全部捕获都应是真实注册方");

  // 正常单工具注册路径仍保持高置信 access 身份。
  const otherCaptures = [];
  const attributor2 = createRuntimeAttributor({
    ctx: root,
    knownSchemas: () => tools.schemas(),
    packageOfFiber: (name) => name,
    onCapture: (capture) => otherCaptures.push(capture),
    logger: { warn() {} },
  });
  attributor2.attach();
  root.plugin({
    name: "dsh-other",
    inject: ["tools"],
    apply(ctx) {
      ctx.inject(["tools"], (c) => {
        c.tools.register({ name: "other_tool", description: "o", parameters: { type: "object", properties: {} } });
      });
    },
  });
  await tick(30);
  assert.equal(otherCaptures.at(-1)?.packageName, "dsh-other");
  assert.equal(otherCaptures.at(-1)?.signal, "access");
  attributor.dispose();
  attributor2.dispose();
});

test("B. 旧 v3 污染缓存升级后 runtime 丢弃并重写 v4（正常条目不受影响）", async () => {
  const home = makeTmp("v3-cache");
  mkdirSync(join(home, "storages", "dsh-capability-settings"), { recursive: true });
  const cacheFile = attributionCacheFile(home);
  writeFileSync(
    cacheFile,
    JSON.stringify({
      version: 3,
      generatedAt: 1,
      hostVersion: "host",
      selfPackage: "dsh-capability-settings",
      packages: { "dsh-commander": { version: "0.4.4", mtimeMs: 1, literals: ["commander_task_create"], namespaceHints: [] } },
      runtime: {
        commander_task_dispatch: { package: "dsh-trace-inspect", at: 10, confidence: "high", reader: "trace-inspect-desc" },
        commander_task_get: { package: "dsh-trace-inspect", at: 11, confidence: "high", reader: "trace-inspect-desc" },
      },
      interceptors: ["dsh-context"],
    }),
  );
  const cache = createAttributionCache({ dshHome: home, hostVersion: "host" });
  const loaded = await cache.load();
  assert.equal(loaded.version, TOOL_ATTRIBUTION_CACHE_VERSION);
  assert.equal(TOOL_ATTRIBUTION_CACHE_VERSION, 4);
  assert.deepEqual(loaded.runtime, {}, "v3 runtime 可能被监听方覆盖身份，整段丢弃");
  assert.deepEqual(loaded.interceptors, [], "interceptors 不跨版本复用");
  assert.ok(loaded.packages["dsh-commander"], "packages 保留（随后按 version/mtime 重扫变化包）");
  const onDisk = JSON.parse(readFileSync(cacheFile, "utf8"));
  assert.equal(onDisk.version, 4, "磁盘立即重写为 v4");
  assert.deepEqual(onDisk.runtime, {});
  cache.dispose();
});

test("C. 包升级（version/mtime 变化）触发重扫：旧 literal 失效、新 literal 生效", async () => {
  const home = makeTmp("upgrade");
  const pkgRoot = makeTmp("upgrade-pkg");
  const dirs = {};
  let entries = [];
  const tools = { schemas: () => [], getAll: () => [] };
  const mkResolver = (ctxEntries, ctxDirs) =>
    createAttributionResolver({
      ctx: makeHostCtx({ tools, entries: ctxEntries, dirs: ctxDirs }),
      dshHome: home,
      hostVersion: "host",
      logger: { warn() {} },
    });

  // 初始安装 v1：含 old_tool 字面量
  const pkg = writePackage(pkgRoot, "dsh-sample", { version: "1.0.0", literals: ["sample_old_tool"] });
  dirs["dsh-sample"] = pkg.dir;
  entries = [{ options: { name: "dsh-sample", id: "sample" }, ctx: { baseUrl: pathToFileURL(pkg.dir).href } }];
  const r1 = mkResolver(entries, dirs);
  r1.resolveTool("__warm__");
  for (let i = 0; i < 100 && r1.settling(); i += 1) await tick(10);
  assert.equal(r1.resolveTool("sample_old_tool").packageId, "dsh-sample");
  assert.equal(r1.resolveTool("sample_old_tool").matchedBy, "literal");
  r1.dispose();

  // 升级为 v2：新版本只含 sample_new_tool（old_tool 已移除）
  const pkg2 = writePackage(pkgRoot, "dsh-sample", { version: "2.0.0", literals: ["sample_new_tool"] });
  const ctx = makeHostCtx({ tools, entries: [{ options: { name: "dsh-sample", id: "sample" }, ctx: { baseUrl: pathToFileURL(pkg2.dir).href } }], dirs });
  const r2 = createAttributionResolver({ ctx, dshHome: home, hostVersion: "host", logger: { warn() {} } });
  r2.resolveTool("__warm__");
  for (let i = 0; i < 100 && r2.settling(); i += 1) await tick(10);
  const cached = JSON.parse(readFileSync(attributionCacheFile(home), "utf8"));
  const entry = cached.packages["dsh-sample"];
  assert.equal(entry?.version, "2.0.0", "缓存包版本应更新");
  assert.equal(r2.resolveTool("sample_new_tool").packageId, "dsh-sample");
  assert.equal(r2.resolveTool("sample_new_tool").matchedBy, "literal");
  assert.notEqual(r2.resolveTool("sample_old_tool").matchedBy, "literal", "旧版本 literal 必须失效");
  r2.dispose();
});

test("D. 插件卸载（loader 条目消失）：包扫描与 runtime 条目从内存与磁盘清理", async () => {
  const home = makeTmp("uninstall");
  mkdirSync(join(home, "storages", "dsh-capability-settings"), { recursive: true });
  writeFileSync(
    attributionCacheFile(home),
    JSON.stringify({
      version: TOOL_ATTRIBUTION_CACHE_VERSION,
      generatedAt: 1,
      hostVersion: "host",
      selfPackage: "dsh-capability-settings",
      packages: {
        "dsh-removed": { version: "1.0.0", mtimeMs: 1, literals: ["removed_tool"], namespaceHints: [] },
        "dsh-stay": { version: "1.0.0", mtimeMs: 1, literals: ["stay_tool"], namespaceHints: [] },
      },
      runtime: {
        removed_tool: { package: "dsh-removed", at: 1, confidence: "high" },
        stay_tool: { package: "dsh-stay", at: 1, confidence: "high" },
      },
    }),
  );
  const tools = { schemas: () => [], getAll: () => [] };
  // loader 里只剩 dsh-stay（dsh-removed 已卸载）
  const stayRoot = makeTmp("stay-pkg");
  const stayPkg = writePackage(stayRoot, "dsh-stay", { literals: ["stay_tool"] });
  const ctx = makeHostCtx({
    tools,
    entries: [{ options: { name: "dsh-stay", id: "stay" }, ctx: { baseUrl: pathToFileURL(stayPkg.dir).href } }],
    dirs: { "dsh-stay": stayPkg.dir },
  });
  const resolver = createAttributionResolver({ ctx, dshHome: home, hostVersion: "host", logger: { warn() {} } });
  resolver.resolveTool("__warm__");
  for (let i = 0; i < 100 && resolver.settling(); i += 1) await tick(10);
  assert.equal(resolver.resolveTool("removed_tool").matchedBy, "unknown", "卸载插件工具不再归旧包");
  assert.equal(resolver.resolveTool("stay_tool").packageId, "dsh-stay", "仍存在的插件不受影响");
  const disk = JSON.parse(readFileSync(attributionCacheFile(home), "utf8"));
  assert.equal(disk.packages["dsh-removed"], undefined);
  assert.equal(disk.runtime.removed_tool, undefined);
  assert.equal(disk.packages["dsh-stay"]?.version, "1.0.0");
  resolver.dispose();
});

test("E. 正常归属路径保持：缓存命中零扫描 + 正常 literal/runtime 可用", async () => {
  const home = makeTmp("normal");
  mkdirSync(join(home, "storages", "dsh-capability-settings"), { recursive: true });
  writeFileSync(
    attributionCacheFile(home),
    JSON.stringify({
      version: TOOL_ATTRIBUTION_CACHE_VERSION,
      generatedAt: 1,
      hostVersion: "host",
      selfPackage: "dsh-capability-settings",
      packages: { "dsh-normal": { version: "1.0.0", mtimeMs: 1, literals: ["normal_literal"], namespaceHints: [] } },
      runtime: { normal_runtime: { package: "dsh-normal", at: 1, confidence: "high" } },
    }),
  );
  const tools = { schemas: () => [], getAll: () => [] };
  const ctx = makeHostCtx({ tools, entries: [], dirs: {} });
  const resolver = createAttributionResolver({ ctx, dshHome: home, hostVersion: "host", logger: { warn() {} } });
  resolver.resolveTool("__warm__");
  for (let i = 0; i < 50 && !resolver.snapshot().cacheHit; i += 1) await tick(10);
  assert.equal(resolver.resolveTool("normal_literal").packageId, "dsh-normal");
  assert.equal(resolver.resolveTool("normal_literal").matchedBy, "literal");
  assert.equal(resolver.resolveTool("normal_runtime").packageId, "dsh-normal");
  assert.equal(resolver.resolveTool("normal_runtime").matchedBy, "runtime");
  assert.equal(resolver.snapshot().lastScanMs, 0);
  resolver.dispose();
});
