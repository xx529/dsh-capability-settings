/**
 * 工具服务跨版本适配单测（DSH 0.2.x `tools.schemas()` / 0.3.0 `tools.getAll()`）。
 *
 * 覆盖：
 *   1. 形状归一：0.3.0 ToolDefinition 的 execute/output 不外泄，只保留
 *      name/description/parameters；
 *   2. 作用域读取：0.2.x 保持无 scope 时读全局；0.3.0 getAll 在 scope key
 *      缺失时用 fallbackScope（agent）兜底；
 *   3. Tools 域枚举：仅提供 getAll() 的 0.3.0 风格 tools 服务仍能列出工具、
 *      详情保留完整 parameters；
 *   4. Cordis 4.2：ctx.root getter 抛错时仍经 Symbol.for("cordis.root") 取 tools；
 *   5. 0.3.0 预设工具枚举：layers 中 ToolDefinition 直存 + include 的
 *      AgentToolRegistry 都能被采集，不依赖已删除的 schemas/view。
 *
 * 运行：`pnpm test`（先 build，再 node --test tests/*.test.mjs）。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  projectToolSchema,
  readScopedToolSchemas,
  readToolSchemas,
  supportsToolSchemas,
  toolSchemaOrder,
} from "../lib/shared/tools-api.js";
import { createToolsManager } from "../lib/tools/manager.js";

const definition = (name, extra = {}) => ({
  name,
  description: `${name} desc`,
  parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  execute: async () => ({}),
  output: { schema: { type: "object" }, render: () => [] },
  ...extra,
});

test("tools-api：0.2 schemas / 0.3 getAll 统一投影且不泄露 execute/output", () => {
  assert.equal(supportsToolSchemas({}), false);
  assert.equal(toolSchemaOrder({ schemas() {} }), "schemas");
  assert.equal(toolSchemaOrder({ getAll() {} }), "getAll");
  assert.deepEqual(projectToolSchema(definition("a")), {
    name: "a",
    description: "a desc",
    parameters: definition("a").parameters,
  });

  const seen = [];
  const old = {
    schemas(scope) {
      seen.push(scope);
      return [{ name: "old", description: "d", parameters: { type: "object" } }];
    },
  };
  assert.deepEqual(readToolSchemas(old), [{ name: "old", description: "d", parameters: { type: "object" } }]);
  assert.deepEqual(readScopedToolSchemas(old, "SCOPE"), [{ name: "old", description: "d", parameters: { type: "object" } }]);
  assert.deepEqual(seen, [undefined, "SCOPE"]);

  const got = readToolSchemas({ getAll: () => [definition("new")] });
  assert.equal(got.length, 1);
  assert.deepEqual(Object.keys(got[0]).sort(), ["description", "name", "parameters"]);
  assert.equal(got[0].name, "new");
  assert.equal("execute" in got[0], false);
  assert.equal("output" in got[0], false);
});

test("tools-api：0.3 getAll 作用域读取与 fallback 语义", () => {
  const scopes = [];
  const svc = {
    getAll(scope) {
      scopes.push(scope);
      return [definition("t")];
    },
  };
  const agent = { id: "agent-1" };
  assert.equal(readScopedToolSchemas(svc, undefined, agent)?.[0]?.name, "t");
  assert.equal(readScopedToolSchemas(svc, "KEY", agent)?.[0]?.name, "t");
  assert.equal(readScopedToolSchemas(svc, undefined)?.[0]?.name, "t");
  assert.deepEqual(scopes, [agent, "KEY", undefined]);
  assert.equal(readToolSchemas({}), undefined);
  assert.equal(readToolSchemas({ getAll: () => "bad" }), undefined);
});

function fakeCtx({ tools, agents }) {
  return {
    logger: { warn() {}, info() {} },
    get(name) {
      if (name === "tools") return tools;
      if (name === "agents") return { list: () => agents };
      return undefined;
    },
    root: { get: (name) => (name === "tools" ? tools : undefined) },
    on() {
      return () => {};
    },
  };
}

const resolver = {
  resolveTool: (name) =>
    name.startsWith("skp_")
      ? { packageId: "skp-plugin", display: "SKP Plugin", matchedBy: "table", confidence: "high" }
      : { matchedBy: "unknown", confidence: "low" },
  hostUnitOf: () => undefined,
  packageDescription: () => undefined,
  settling: () => false,
};

test("Tools 域：仅提供 getAll() 的 0.3 风格服务可列出工具并查看完整 schema", async () => {
  const tools = {
    getAll: () => [definition("skp_read"), definition("skp_write")],
  };
  const manager = createToolsManager(fakeCtx({ tools, agents: [] }), { resolver });
  try {
    const view = await manager.list();
    assert.deepEqual(view.errors, []);
    const unit = view.units.find((item) => item.unit === "skp-plugin");
    assert.ok(unit, "应归属到 skp-plugin 单元");
    assert.equal(unit.toolCount, 2);
    assert.deepEqual(unit.tools.map((tool) => tool.name).sort(), ["skp_read", "skp_write"]);

    const inspected = await manager.inspect({ unit: "skp-plugin" });
    assert.equal("ok" in inspected, false, "inspect 成功形状无 ok 字段");
    assert.equal(inspected.unit, "skp-plugin");
    const read = inspected.tools.find((tool) => tool.name === "skp_read");
    assert.equal(read.parameters.properties.path.type, "string");
  } finally {
    manager.dispose();
  }
});

test("Tools 域：Cordis 4.2 的 ctx.root getter 抛错时仍能经 root symbol 取到 tools 服务", async () => {
  const tools = {
    getAll: () => [definition("skp_read")],
  };
  const rootCtx = { get: (name) => (name === "tools" ? tools : undefined) };
  const ctx = {
    logger: { warn() {}, info() {} },
    [Symbol.for("cordis.root")]: rootCtx,
    get root() {
      throw new Error('cannot get property "root" without inject');
    },
    get(name) {
      if (name === "agents") return { list: () => [] };
      return undefined;
    },
    on() {
      return () => {};
    },
  };
  const manager = createToolsManager(ctx, { resolver });
  try {
    const view = await manager.list();
    assert.deepEqual(view.errors, []);
    assert.equal(view.units.some((unit) => unit.unit === "skp-plugin"), true);
  } finally {
    manager.dispose();
  }
});

test("Tools 域：0.3 预设层 layers（直存 ToolDefinition）与 include 的 AgentToolRegistry 均可枚举", async () => {
  const agents = [];
  const tools = {
    getAll: () => [definition("working_directory")],
  };
  const manager = createToolsManager(fakeCtx({ tools, agents }), { resolver });
  try {
    const agent = { id: "agent-preset", ctx: {} };
    const layer = {
      tools: new Map([["bash", definition("bash")]]),
      includes: {
        values: () => [{
          getAll: (scope) => (scope === agent ? [definition("web_search")] : []),
        }],
      },
    };
    tools.layers = {
      global: { tools: new Map(), includes: { values: () => [] } },
      chainLayers: (scope) => (scope === agent ? [layer] : []),
    };
    tools.view = undefined;
    tools.schemas = undefined;
    agents.push(agent);

    const view = await manager.list();
    assert.deepEqual(view.errors, []);
    const names = view.units.flatMap((unit) => unit.tools.map((tool) => tool.name));
    assert.ok(names.includes("bash"), "预设层 own 注册应被枚举");
    assert.ok(names.includes("web_search"), "include 的按 Agent 工具应被枚举");
  } finally {
    manager.dispose();
  }
});
