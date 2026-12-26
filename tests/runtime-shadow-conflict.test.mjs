/**
 * v1.22.2：同层 runtime 技能导致 apply 回滚 —— 根因回归。
 *
 * 根因：第三方插件（如 browser-skill）在**每个 agent 的 ctx**（精确 scope 层）里
 * 用 `skills.register()` 注册同名 runtime 技能。宿主 `SkillRegistry.register()`
 * 对同层同名 runtime 条目「先到先得」——已有条目时返回 no-op disposer，本插件
 * 再注册 shadow 拿不到效果。旧实现把这类技能当普通可禁用项：apply 时注册
 * shadow → read-after 校验失败 → 整批回滚（apply_failed）。
 *
 * 本文件用**真实宿主 `@deepseek-ai/dsh-skill` 的 SkillRegistry**（+ `createScope`）
 * 构造同样的「agent 层 runtime 注册」，断言：
 *   1. 会话视图标 `runtimeShadowBlocked` / `canToggleInSession=false` / 原因文案；
 *   2. Jev 枚举判 `applicable=false`、`reason="same-scope-runtime"`；
 *   3. 空 plan（关闭全部可应用）apply **成功**（不再回滚），同层 runtime 技能不被关闭，
 *      其余正常技能正常关闭；`runtimeShadowBlocked` 名单可观测；
 *   4. 正常技能仍可禁 / 启（shadow 生效、解除恢复）；
 *   5. 显式选中同层冲突项 → `skipped: same-scope-runtime`（不写、不失败）；
 *   6. 普通写入失败仍正确回滚并报告（`failed` + `errors`）。
 *
 * 运行：`pnpm test`（先 build，再 node --test tests/*.test.mjs）。
 */

import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { Context } from "@deepseek-ai/cordis";
import { SkillRegistry } from "@deepseek-ai/dsh-skill";

import { createJevApplyEngine, enumerateCapabilities } from "../lib/jev/apply.js";
import { capabilityId } from "../lib/jev/rank.js";
import {
  SAME_SCOPE_RUNTIME_REASON,
  SHADOW_DESCRIPTION,
  createSkillRegistryBridge,
} from "../lib/skills/registry.js";
import { createSkillSessionRegistry } from "../lib/skills/session.js";

/** 从 pnpm 布局里取与 dsh-skill 同层的 `@deepseek-ai/dsh-scope`（`createScope`）。 */
async function loadScopeModule() {
  const entry = import.meta.resolve("@deepseek-ai/dsh-skill");
  const sibling = join(dirname(dirname(dirname(new URL(entry).pathname))), "dsh-scope", "lib", "index.js");
  return import(pathToFileURL(sibling).href);
}

/** 极简 MCP 域 stub（enumerate 会枚举 mcp，但本测试只关心 skills）。 */
function emptyMcp() {
  return {
    list: async () => ({ servers: [], errors: [] }),
    runtime: async () => ({ servers: [] }),
    setSessionEnabled: async () => ({ ok: true }),
  };
}

/**
 * 真实宿主 SkillRegistry + 一个 agent scope：
 *   - `browser-skill` 同时在 global 层与 agent 精确层注册（模拟 browser-skill 插件：
 *     它在 plugin ctx 与每个 `agent.ctx` 都 `register({source:"bundled"})`）；
 *   - `normal-a` / `normal-b` 只在 global 层注册（agent 层 shadow 可覆盖）。
 */
async function makeHost() {
  const { createScope, scopeOf } = await loadScopeModule();
  const root = new Context();
  await root.plugin(SkillRegistry);
  const skills = root.get("skills");
  const cwd = "/tmp/dsh-runtime-shadow-conflict";
  const agent = { id: "sess-runtime-conflict", session: { header: { cwd } } };
  const scope = createScope(root, agent);
  agent.ctx = scope.ctx;
  assert.equal(scopeOf(scope.ctx), agent, "scope key 必须就是 agent 对象（与 skills.snapshot({scope}) 同源）");

  // browser-skill 插件：global + 每个 agent 的 ctx 都注册同名 runtime 技能。
  root.get("skills").register({
    name: "browser-skill",
    description: "browser automation skill",
    content: "browser-skill body",
    source: "bundled",
  });
  agent.ctx.get("skills").register({
    name: "browser-skill",
    description: "browser automation skill",
    content: "browser-skill body",
    source: "bundled",
  });
  // 正常技能：只在 global 层（agent 层 shadow 会按「最近层赢」覆盖）。
  root.get("skills").register({
    name: "normal-a",
    description: "normal skill a",
    content: "a",
    source: "runtime",
  });
  root.get("skills").register({
    name: "normal-b",
    description: "normal skill b",
    content: "b",
    source: "runtime",
  });

  const bridge = createSkillRegistryBridge({
    ctx: root,
    agentOf: (id) => (id === agent.id ? agent : undefined),
  });
  const sessions = createSkillSessionRegistry(root, { registry: bridge });
  sessions.trackAgent(agent);

  const service = {
    skills: {
      sessionList: (listCwd, sessionId) => sessions.list(async () => [], listCwd, sessionId),
      setSessionEnabled: (input) => sessions.setEnabled(input),
      setSessionEnabledBatch: (input) => sessions.setEnabledBatch(input),
    },
    mcp: emptyMcp(),
  };
  const hostCtx = {
    get(name) {
      if (name === "agents") return { list: () => [agent] };
      return undefined;
    },
    on() {
      return () => {};
    },
  };
  return { root, skills, agent, cwd, bridge, sessions, service, hostCtx };
}

test("同层 runtime 冲突：视图 / 枚举阶段判为不可禁用（可观测）", async () => {
  const host = await makeHost();
  try {
    // —— 1) 会话视图（skills.sessionList → SkillSessionView）——
    const rows = await host.sessions.list(async () => [], host.cwd, host.agent.id);
    const browser = rows.find((row) => row.name === "browser-skill");
    const normal = rows.find((row) => row.name === "normal-a");
    assert.ok(browser !== undefined, "browser-skill 必须出现在会话视图");
    assert.ok(normal !== undefined, "normal-a 必须出现在会话视图");

    assert.equal(browser.runtimeShadowBlocked, true, "同层 runtime 冲突必须显式标记（不能静默）");
    assert.equal(browser.runtimeShadowBlockedReason, SAME_SCOPE_RUNTIME_REASON);
    assert.equal(browser.canToggleInSession, false, "同层 runtime 冲突行不可切换");
    assert.equal(browser.enabledInSession, true, "runtime 条目实际生效（无法被 shadow 关闭）");
    assert.match(SAME_SCOPE_RUNTIME_REASON, /同层|同作用域/);
    assert.match(SAME_SCOPE_RUNTIME_REASON, /runtime/);

    assert.equal(normal.runtimeShadowBlocked, undefined, "正常技能不应被标冲突");
    assert.equal(normal.canToggleInSession, true);
    assert.equal(normal.enabledInSession, true);

    // —— 2) registry 桥：精确 scope 层的 runtime 表（只读）——
    assert.deepEqual([...host.bridge.sameScopeRuntimeConflicts(host.agent)], ["browser-skill"]);

    // —— 3) Jev 枚举：applicable=false + 新 reason（不再当可关闭项）——
    const caps = await enumerateCapabilities({
      service: () => host.service,
      cwd: host.cwd,
      sessionId: host.agent.id,
      live: true,
    });
    const browserCap = caps.find((cap) => cap.kind === "skill" && cap.name === "browser-skill");
    const normalCap = caps.find((cap) => cap.kind === "skill" && cap.name === "normal-a");
    assert.ok(browserCap !== undefined && normalCap !== undefined);
    assert.equal(browserCap.applicable, false);
    assert.equal(browserCap.reason, "same-scope-runtime");
    assert.equal(browserCap.enabledInSession, true);
    assert.equal(normalCap.applicable, true);
    assert.equal(normalCap.reason, undefined);
  } finally {
    host.sessions.dispose();
    host.bridge.dispose();
  }
});

test("同层 runtime 冲突不再导致 apply 回滚：空 plan 关闭正常技能、冲突项不参与失败", async () => {
  const host = await makeHost();
  try {
    const engine = createJevApplyEngine({ ctx: host.hostCtx, service: () => host.service });
    const caps = await enumerateCapabilities({
      service: () => host.service,
      cwd: host.cwd,
      sessionId: host.agent.id,
      live: true,
    });
    const browserCap = caps.find((cap) => cap.kind === "skill" && cap.name === "browser-skill");
    assert.ok(browserCap !== undefined);

    // 空 plan = 目标集合为空 = 关闭全部可应用能力。
    // 修复前：browser-skill 被当作可应用 → 注册 shadow 拿 no-op → read-after 失败 →
    // 整批回滚（applied=0、failed 1 项、errors 提到同作用域 runtime）。
    const applied = await engine.apply({ sessionId: host.agent.id, cwd: host.cwd, plan: [] });
    assert.equal(applied.ok, true);
    assert.equal(applied.pending, false);
    assert.equal(applied.failed, undefined, "同层 runtime 冲突不得再进失败名单");
    assert.equal(applied.errors, undefined, "不再产生回滚错误");
    assert.equal(applied.applied, 2, "normal-a / normal-b 两个正常技能被关闭");
    assert.equal(applied.disabled, 2);
    assert.equal(applied.enabled, 0);
    assert.deepEqual(applied.runtimeShadowBlocked, [
      { id: browserCap.id, name: "browser-skill" },
    ], "apply 结果必须显式列出因同层 runtime 冲突不参与禁用的项");
    assert.deepEqual(applied.skipped, [], "未选中的不可应用项不进 skipped（沿用既有契约）");

    // 实际状态：正常技能已关闭；browser-skill 仍启用且标注冲突。
    const after = await host.sessions.list(async () => [], host.cwd, host.agent.id);
    assert.equal(after.find((row) => row.name === "normal-a").enabledInSession, false);
    assert.equal(after.find((row) => row.name === "normal-b").enabledInSession, false);
    const browserAfter = after.find((row) => row.name === "browser-skill");
    assert.equal(browserAfter.enabledInSession, true);
    assert.equal(browserAfter.runtimeShadowBlocked, true);
    assert.equal(browserAfter.canToggleInSession, false);

    // 正常技能仍可启用（解除 shadow → read-after 确认胜者不再是 shadow）。
    const normalIds = caps
      .filter((cap) => cap.kind === "skill" && (cap.name === "normal-a" || cap.name === "normal-b"))
      .map((cap) => ({ id: cap.id, kind: "skill", name: cap.name, enabled: true }));
    const enabled = await engine.apply({ sessionId: host.agent.id, cwd: host.cwd, plan: normalIds });
    assert.equal(enabled.ok, true);
    assert.equal(enabled.failed, undefined);
    assert.equal(enabled.applied, 2, "normal-a / normal-b 重新启用");
    assert.equal(enabled.enabled, 2);
    assert.deepEqual(enabled.runtimeShadowBlocked, [{ id: browserCap.id, name: "browser-skill" }]);

    const reenabled = await host.sessions.list(async () => [], host.cwd, host.agent.id);
    assert.equal(reenabled.find((row) => row.name === "normal-a").enabledInSession, true);
    assert.equal(reenabled.find((row) => row.name === "normal-b").enabledInSession, true);

    // 本插件自己的 shadow 也在这张 runtime 表里，但不算冲突（只报真正的外部 runtime 注册）。
    assert.deepEqual([...host.bridge.sameScopeRuntimeConflicts(host.agent)], ["browser-skill"]);

    // 显式选中同层冲突项 → skipped 给明确 reason，不写、不失败。
    const withBlockedSelected = await engine.apply({
      sessionId: host.agent.id,
      cwd: host.cwd,
      plan: [{ id: browserCap.id, kind: "skill", name: "browser-skill", enabled: true }],
    });
    assert.equal(withBlockedSelected.ok, true);
    assert.equal(withBlockedSelected.failed, undefined);
    assert.ok(
      withBlockedSelected.skipped.some((item) => item.id === browserCap.id && item.reason === "same-scope-runtime"),
      "显式选中的同层冲突项必须带 same-scope-runtime skip reason",
    );
    assert.ok(
      !withBlockedSelected.skipped.some((item) => item.reason === "already-applied" && item.id === browserCap.id),
      "不能把同层冲突项误报为 already-applied",
    );
    engine.dispose();
  } finally {
    host.sessions.dispose();
    host.bridge.dispose();
  }
});

test("正常技能仍可禁 / 启：会话开关 → shadow 生效 → 解除恢复", async () => {
  const host = await makeHost();
  try {
    const off = await host.sessions.setEnabled({ sessionId: host.agent.id, name: "normal-a", enabled: false });
    assert.equal(off.ok, true, "正常技能可以禁用");
    let rows = await host.sessions.list(async () => [], host.cwd, host.agent.id);
    assert.equal(rows.find((row) => row.name === "normal-a").enabledInSession, false);
    assert.equal(rows.find((row) => row.name === "normal-a").runtimeShadowBlocked, undefined);
    // 宿主 scoped snapshot 的胜者应为本插件的 shadow。
    const snapOff = await host.skills.snapshot({ cwd: host.cwd, scope: host.agent });
    const winner = snapOff.skills.find((entry) => entry.name === "normal-a");
    assert.equal(winner?.description, SHADOW_DESCRIPTION, "shadow 应成为该名字的胜者");

    const on = await host.sessions.setEnabled({ sessionId: host.agent.id, name: "normal-a", enabled: true });
    assert.equal(on.ok, true, "正常技能可以恢复启用");
    rows = await host.sessions.list(async () => [], host.cwd, host.agent.id);
    assert.equal(rows.find((row) => row.name === "normal-a").enabledInSession, true);
    const snapOn = await host.skills.snapshot({ cwd: host.cwd, scope: host.agent });
    const restored = snapOn.skills.find((entry) => entry.name === "normal-a");
    assert.equal(restored?.description, "normal skill a", "解除 shadow 后恢复原条目");
  } finally {
    host.sessions.dispose();
    host.bridge.dispose();
  }
});

test("同层 runtime 冲突：显式关闭直接业务失败，不注册 shadow、不产生回滚", async () => {
  const host = await makeHost();
  try {
    const result = await host.sessions.setEnabled({
      sessionId: host.agent.id,
      name: "browser-skill",
      enabled: false,
    });
    assert.equal(result.ok, false);
    assert.deepEqual(result.errors, [SAME_SCOPE_RUNTIME_REASON]);

    const batch = await host.sessions.setEnabledBatch({
      sessionId: host.agent.id,
      entries: [
        { name: "browser-skill", enabled: false },
        { name: "normal-a", enabled: false },
      ],
    });
    assert.equal(batch.ok, true, "整批不失败；逐项给出结果");
    const browserOutcome = batch.outcomes.find((item) => item.name === "browser-skill");
    const normalOutcome = batch.outcomes.find((item) => item.name === "normal-a");
    assert.equal(browserOutcome?.ok, false);
    assert.deepEqual(browserOutcome?.errors, [SAME_SCOPE_RUNTIME_REASON]);
    assert.equal(normalOutcome?.ok, true, "同批其它正常技能照常关闭");

    // 冲突项仍启用；正常项已关闭。
    const rows = await host.sessions.list(async () => [], host.cwd, host.agent.id);
    assert.equal(rows.find((row) => row.name === "browser-skill").enabledInSession, true);
    assert.equal(rows.find((row) => row.name === "normal-a").enabledInSession, false);
  } finally {
    host.sessions.dispose();
    host.bridge.dispose();
  }
});

test("普通写入失败仍正确回滚并报告（failed + errors）", async () => {
  const sessionId = "sess-fail-rollback";
  const state = new Map([
    ["normal-a", true],
    ["normal-b", true],
  ]);
  const calls = [];
  const service = {
    skills: {
      sessionList: async () =>
        [...state.entries()].map(([name, enabled]) => ({
          name,
          description: name,
          invocation: { modelInvocable: true, userInvocable: true },
          source: "user-agents",
          format: "flat",
          readOnly: false,
          enabledInSession: enabled,
          canToggleInSession: true,
        })),
      setSessionEnabled: async () => ({ ok: true }),
      setSessionEnabledBatch: async ({ entries }) => {
        calls.push(entries.map((entry) => ({ ...entry })));
        const outcomes = entries.map((entry) => {
          // 仅「关闭 normal-b」失败；回滚（enabled=true）与其它项都成功。
          if (entry.name === "normal-b" && entry.enabled === false) {
            return { name: entry.name, ok: false, errors: ["simulated write failure (normal-b)"] };
          }
          state.set(entry.name, entry.enabled === true);
          return { name: entry.name, ok: true };
        });
        return { ok: true, errors: [], outcomes };
      },
    },
    mcp: emptyMcp(),
  };
  const hostCtx = {
    get(name) {
      if (name === "agents") return { list: () => [{ id: sessionId }] };
      return undefined;
    },
    on() {
      return () => {};
    },
  };
  const engine = createJevApplyEngine({ ctx: hostCtx, service: () => service });
  const result = await engine.apply({ sessionId, cwd: "/tmp/ws", plan: [] });
  assert.equal(result.ok, true);
  assert.equal(result.applied, 0, "失败后回滚，applied 归零");
  assert.equal(result.disabled, 0);
  assert.equal(result.failed?.length, 1);
  assert.equal(result.failed?.[0]?.reason, "write-failed");
  assert.equal(result.failed?.[0]?.id, capabilityId("skill:normal-b"));
  assert.ok((result.errors ?? []).some((text) => text.includes("simulated write failure")), "errors 必须保留具体原因");
  assert.equal(result.runtimeShadowBlocked, undefined, "没有同层冲突时不应带该字段");

  // 回滚：已成功关闭的 normal-a 被恢复启用（同一批里出现 enabled=true 的回滚调用）。
  assert.equal(state.get("normal-a"), true, "已写入项按前态回滚");
  const rollbackCall = calls.find((entries) => entries.some((entry) => entry.enabled === true));
  assert.ok(rollbackCall !== undefined, "必须发起回滚写入");
  engine.dispose();
});

test("降级：宿主内部 layers 不可用 ⇒ sameScopeRuntimeConflicts 返回 undefined（不改旧行为）", () => {
  const fakeSkills = {
    snapshot: async () => ({ skills: [] }),
    list: async () => [],
    get: async () => undefined,
  };
  const bridge = createSkillRegistryBridge({
    ctx: {
      get(name) {
        return name === "skills" ? fakeSkills : undefined;
      },
      on() {
        return () => {};
      },
    },
    skillsService: () => fakeSkills,
  });
  assert.equal(bridge.sameScopeRuntimeConflicts({ id: "agent" }), undefined);

  // 有 layers 形状时：只读精确 scope 层，排除本插件自己的 shadow。
  const agent = { id: "agent" };
  const layersSkills = {
    ...fakeSkills,
    layers: {
      peek: (scope) =>
        scope === agent
          ? {
              runtime: new Map([
                ["external-runtime", { provider: "runtime", description: "external" }],
                ["own-shadow", { provider: "runtime", description: SHADOW_DESCRIPTION }],
              ]),
            }
          : undefined,
    },
  };
  const bridge2 = createSkillRegistryBridge({
    ctx: {
      get(name) {
        return name === "skills" ? layersSkills : undefined;
      },
      on() {
        return () => {};
      },
    },
    skillsService: () => layersSkills,
  });
  assert.deepEqual([...bridge2.sameScopeRuntimeConflicts(agent)], ["external-runtime"]);
  assert.deepEqual([...bridge2.sameScopeRuntimeConflicts({ id: "other" })], []);
  bridge.dispose();
  bridge2.dispose();
});
