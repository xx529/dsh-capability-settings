/**
 * DSH 0.3.0-rc.3 官方运行时注册工具的归属回归（cua_run_code / timeline_tasks → 来源未识别）。
 *
 * 根因：宿主包字面量「唯一才采信」的 T1。rc3 中：
 *   - cua_run_code 由 @deepseek-ai/dsh-cua 的 PtcToolRegistry(consumer,{name:'cua_run_code'})
 *     注册，但同一个名字又出现在 cordis-host-runner / client-ui-* 等 6 个宿主包；
 *   - timeline_tasks 由 @deepseek-ai/dsh-timeline 的 defineTool({name}) 注册，但
 *     dsh-cordis-client-runner 的 client.js 也有同名 UI 映射（名字确实在 dsh-timeline 的
 *     字面量里，缺的不是字面量本身）；cua 还外加 per-agent scope + PTC include。
 *
 * 修复：additive definitionNames = 定义点 name（defineTool / tools.register / PtcToolRegistry），
 * 仅在宿主字面量多候选时消歧；仍唯一才采信（不按名字前缀猜）。
 * 同时验证旧 v4 缓存（无 definitionNames）宿主包触发一次补扫；第三方/人工表不被改变。
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { attributionCacheFile } from "../lib/tools/attribution/cache.js";
import { createAttributionResolver } from "../lib/tools/attribution/resolver.js";
import { extractDefinitionNames } from "../lib/tools/attribution/scan.js";

const tick = (ms) => new Promise((r) => setTimeout(r, ms));

function writePkg(root, name, { version = "0.3.0-rc.3", source = "export const x = 1;" } = {}) {
  const dir = join(root, "node_modules", ...name.split("/"));
  mkdirSync(join(dir, "lib"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version, main: "lib/index.js" }));
  writeFileSync(join(dir, "lib/index.js"), source);
  return dir;
}

function ctxFor(entries, dirs) {
  return {
    logger: { warn() {}, info() {} },
    get(name) {
      if (name === "loader") return { entries: () => entries };
      if (name === "pluginPackages") return { packageOf: (p) => (dirs[p] !== undefined ? { dir: dirs[p] } : undefined) };
      return undefined;
    },
    root: { get: () => undefined },
    on() { return () => {}; },
    emit() {},
  };
}

test("extractDefinitionNames：只认定义点 name 字面量，忽略 UI/文档提及与普通字面量", () => {
  const src = [
    'export function apply(ctx) {',
    '  ctx.tools.register(defineTool({',
    '    name: "timeline_tasks",',
    '    description: "Patch tasks",',
    '    parameters: { type: "object" },',
    '  }));',
    '  const registry = new PtcToolRegistry(consumer, {',
    '    name: "cua_run_code",',
    '    description: "Run a program",',
    '  });',
    '  ctx.tools.register({ name: "plain_registered_tool", description: "x" });',
    '  const label = "cua_run_code"; // UI mapping / mention, not a definition',
    '  const meta = { name: "not_a_tool", value: 1 };',
    '}',
  ].join("\n");
  const names = extractDefinitionNames(src);
  assert.ok(names.includes("timeline_tasks"));
  assert.ok(names.includes("cua_run_code"));
  assert.ok(names.includes("plain_registered_tool"));
  assert.ok(!names.includes("not_a_tool"));
  // 只字面量出现、无定义调用点的名字不应进入（只有 string literal）
  assert.deepEqual(extractDefinitionNames('const a = "cua_run_code"; const b = { name: "cua_run_code", other: 1 };'), []);
});

test("rc3 归属：「字面量多候选 + 定义点唯一」→ dsh-cua / dsh-timeline，不是来源未识别；歧义仍不猜", async () => {
  const root = mkdtempSync(join(tmpdir(), "attr-def-"));
  const cuaSrc = 'export function apply(ctx) { const r = new PtcToolRegistry(consumer, { name: "cua_run_code", description: "Run a program", runtime: x }); consumer.effect(() => r.register(tool)); }\n';
  const cua2Src = 'export const name = "cua"; export function apply(ctx) { ctx.tools.register({ name: "cua", description: "native cua" }); }\n';
  const timelineSrc = 'export function apply(ctx) { ctx.effect(() => { const tool = defineTool({ name: "timeline_tasks", description: "Patch tasks", parameters: { type: "object" } }); return ctx.tools.register(tool) }); }\n';
  const uiSrc = 'export const row = { "cua_run_code": "span", "timeline_tasks": "span" }; export const hint = "cua_run_code";\n';
  const d1 = writePkg(root, "@deepseek-ai/dsh-cua", { source: cuaSrc });
  const d2 = writePkg(root, "@deepseek-ai/dsh-cua/runtime-group", { source: cuaSrc });
  const d3 = writePkg(root, "@deepseek-ai/dsh-timeline", { source: timelineSrc });
  const d4 = writePkg(root, "@deepseek-ai/dsh-client-ui-tool", { source: uiSrc });
  const d5 = writePkg(root, "@deepseek-ai/dsh-cordis-host-runner", { source: uiSrc });
  // 两个宿主包都“定义”同一个名字 → 仍不猜
  const d6 = writePkg(root, "@deepseek-ai/dsh-cua-macos", { source: 'ctx.tools.register({ name: "cua_run_code", description: "dup" });' });
  const entries = ["@deepseek-ai/dsh-cua", "@deepseek-ai/dsh-cua/runtime-group", "@deepseek-ai/dsh-timeline", "@deepseek-ai/dsh-client-ui-tool", "@deepseek-ai/dsh-cordis-host-runner", "@deepseek-ai/dsh-cua-macos"].map((name) => ({ options: { name } }));
  const dirs = { "@deepseek-ai/dsh-cua": d1, "@deepseek-ai/dsh-cua/runtime-group": d2, "@deepseek-ai/dsh-timeline": d3, "@deepseek-ai/dsh-client-ui-tool": d4, "@deepseek-ai/dsh-cordis-host-runner": d5, "@deepseek-ai/dsh-cua-macos": d6 };
  const resolver = createAttributionResolver({ ctx: ctxFor(entries, dirs), dshHome: join(root, "home"), hostVersion: "0.3.0-rc.3", logger: { warn() {}, info() {} } });
  try {
    await resolver.refresh({ force: true });
    const cua = resolver.resolveTool("cua_run_code");
    // dsh-cua-macos 的同名定义造成第二候选 → 不猜（宁缺勿错）
    assert.equal(cua.matchedBy, "unknown", JSON.stringify(cua));
    // timeline_tasks 只有一个宿主定义点（客户端 UI 仅提及不算）→ dsh-timeline
    const tl = resolver.resolveTool("timeline_tasks");
    assert.equal(tl.packageId, "@deepseek-ai/dsh-timeline");
    assert.equal(tl.matchedBy, "literal");
    assert.equal(tl.hostInjected, true);
    // 第三方同名不计入宿主消歧；人工表仍可用（此处只验宿主）
    assert.equal(resolver.resolveTool("cua_run_code").confidence, "low");
  } finally {
    resolver.dispose();
  }
});

test("rc3 归属：无歧义时 cua_run_code → dsh-cua；generic 工具不被 host 前缀乱抢", async () => {
  const root = mkdtempSync(join(tmpdir(), "attr-def2-"));
  const cuaSrc = 'export function apply(ctx) { const r = new PtcToolRegistry(consumer, { name: "cua_run_code", description: "Run a program", runtime: x }); }\n';
  const timelineSrc = 'export function apply(ctx) { ctx.effect(() => ctx.tools.register(defineTool({ name: "timeline_tasks", description: "Patch tasks", parameters: { type: "object" } }))); }\n';
  const uiSrc = 'export const row = { "cua_run_code": "x", "timeline_tasks": "y" };\n';
  const d1 = writePkg(root, "@deepseek-ai/dsh-cua", { source: cuaSrc });
  const d3 = writePkg(root, "@deepseek-ai/dsh-timeline", { source: timelineSrc });
  const d4 = writePkg(root, "@deepseek-ai/dsh-client-ui-tool", { source: uiSrc });
  const entries = ["@deepseek-ai/dsh-cua", "@deepseek-ai/dsh-timeline", "@deepseek-ai/dsh-client-ui-tool"].map((name) => ({ options: { name } }));
  const dirs = { "@deepseek-ai/dsh-cua": d1, "@deepseek-ai/dsh-timeline": d3, "@deepseek-ai/dsh-client-ui-tool": d4 };
  const resolver = createAttributionResolver({ ctx: ctxFor(entries, dirs), dshHome: join(root, "home"), hostVersion: "0.3.0-rc.3", logger: { warn() {}, info() {} } });
  try {
    await resolver.refresh({ force: true });
    const cua = resolver.resolveTool("cua_run_code");
    assert.equal(cua.packageId, "@deepseek-ai/dsh-cua");
    assert.equal(cua.hostInjected, true);
    assert.equal(cua.confidence, "high");
    const tl = resolver.resolveTool("timeline_tasks");
    assert.equal(tl.packageId, "@deepseek-ai/dsh-timeline");
    assert.equal(tl.hostInjected, true);
    // 普通字符串字面量不能冒充定义（unknown 不因噪音被归到官方包）
    assert.equal(resolver.resolveTool("client-side-only").packageId, undefined);
    // 未知名字不会因宿主候选就被乱归属
    assert.equal(resolver.resolveTool("cua_not_a_tool").packageId, undefined);
  } finally {
    resolver.dispose();
  }
});

test("旧 v4 缓存没有 definitionNames：宿主包补扫并落盘，第三方 literal 仍可用", async () => {
  const root = mkdtempSync(join(tmpdir(), "attr-def-cache-"));
  const home = join(root, "home");
  mkdirSync(join(home, "storages", "dsh-capability-settings"), { recursive: true });
  const cuaDir = writePkg(root, "@deepseek-ai/dsh-cua", { source: 'const r = new PtcToolRegistry(c, { name: "cua_run_code", description: "d" });' });
  const tlDir = writePkg(root, "@deepseek-ai/dsh-timeline", { source: 'ctx.tools.register(defineTool({ name: "timeline_tasks", description: "d", parameters: {} }));' });
  const uiDir = writePkg(root, "@deepseek-ai/dsh-client-ui-tool", { source: 'const x = "cua_run_code";' });
  const thirdDir = writePkg(root, "dsh-third", { source: 'const t = "third_tool";' });
  const oldCache = {
    version: 4, generatedAt: Date.now() - 10000, hostVersion: "0.3.0-rc.3", selfPackage: "dsh-capability-settings",
    packages: {
      "@deepseek-ai/dsh-cua": { version: "0.3.0-rc.3", mtimeMs: 0, literals: ["cua_run_code"], namespaceHints: [] },
      "@deepseek-ai/dsh-timeline": { version: "0.3.0-rc.3", mtimeMs: 0, literals: ["timeline_tasks"], namespaceHints: [] },
      "@deepseek-ai/dsh-client-ui-tool": { version: "0.3.0-rc.3", mtimeMs: 0, literals: ["cua_run_code"], namespaceHints: [] },
      "dsh-third": { version: "0.3.0-rc.3", mtimeMs: 0, literals: ["third_tool"], namespaceHints: [] },
    }, runtime: {},
  };
  // 用真实目录 mtime 避免第一次就被判为 stale
  for (const [key, dir] of [["@deepseek-ai/dsh-cua", cuaDir], ["@deepseek-ai/dsh-timeline", tlDir], ["@deepseek-ai/dsh-client-ui-tool", uiDir], ["dsh-third", thirdDir]]) {
    oldCache.packages[key].mtimeMs = Math.trunc(statSync(dir).mtimeMs);
  }
  writeFileSync(attributionCacheFile(home), JSON.stringify(oldCache));
  const entries = Object.keys(oldCache.packages).map((name) => ({ options: { name } }));
  const dirs = { "@deepseek-ai/dsh-cua": cuaDir, "@deepseek-ai/dsh-timeline": tlDir, "@deepseek-ai/dsh-client-ui-tool": uiDir, "dsh-third": thirdDir };
  const resolver = createAttributionResolver({ ctx: ctxFor(entries, dirs), dshHome: home, hostVersion: "0.3.0-rc.3", logger: { warn() {}, info() {} } });
  try {
    resolver.resolveTool("__warm__");
    for (let i = 0; i < 60 && resolver.settling(); i += 1) await tick(15);
    await tick(50);
    const saved = JSON.parse(readFileSync(attributionCacheFile(home), "utf8"));
    assert.equal(saved.version, 4);
    assert.ok(saved.packages["@deepseek-ai/dsh-cua"].definitionNames.includes("cua_run_code"), "host package rescanned");
    assert.equal(resolver.resolveTool("cua_run_code").packageId, "@deepseek-ai/dsh-cua");
    // 同名 UI 包的 literals 多候选，但其 definitionNames 没这个名 → 由唯一宿主定义点消歧
    assert.equal(saved.packages["@deepseek-ai/dsh-client-ui-tool"].definitionNames.includes("cua_run_code"), false);
    // 第三方 literal 仍走原归属，不受 host 定义点影响
    assert.equal(resolver.resolveTool("third_tool").packageId, "dsh-third");
    assert.equal(resolver.resolveTool("third_tool").matchedBy, "literal");
  } finally {
    resolver.dispose();
  }
});
