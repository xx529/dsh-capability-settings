/**
 * 「Jev 判定支持原生 agent-team」单测（v1.21）。
 *
 * 覆盖：
 *   1. 提及识别（agent-team / agent team / 团队协作 / 否定不误判）；
 *   2. Jev 派生方式定义题的选择解析；
 *   3. 提到 agent-team（draft = 任务目标 + capabilityNeeds）→ rank 判定 selected +
 *      自动选择派生方式 → apply 自动开启根会话 agent-team + 写 deriveMode；
 *   4. 未提到 → 不启用、不写 deriveMode、不追加派生方式题；
 *   5. 幂等：已启用 / 重复 apply 不重复 setEnabled；
 *   6. 失败回退：setEnabled 失败不拖垮能力 apply，只记录 additive 结果与 warn，
 *      后续触发可重试；
 *   7. prompt-only 提及：rank 草稿未提到、首条 prompt 提到 → pre-step 补启用并
 *      现场用 Jev 选派生方式；
 *   8. 冷会话 apply：排队等待 agent/created 后补启用；
 *   9. 只读状态：status() 返回 supported/enabled。
 *
 * 运行：`pnpm test`（先 build，再 node --test tests/*.test.mjs）。
 */

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  buildAgentTeamDeriveQuestions,
  createAgentTeamController,
  mentionsAgentTeam,
  parseAgentTeamDeriveMode,
  promptTextFromMessages,
} from "../lib/jev/agent-team.js";
import { saveJevConfig } from "../lib/jev/config-file.js";
import { createJevManager } from "../lib/jev/manager.js";
import { defaultJevConfig } from "../lib/jev/types.js";
import { createSessionState } from "../lib/session-state.js";

const SESSION = "session-agent-team-1";
const CWD = "/tmp/dsh-agent-team-fixture/proj";

async function tempHome() {
  return mkdtemp(join(tmpdir(), "dsh-agent-team-"));
}

function fakeCapabilityService() {
  const writes = [];
  return {
    writes,
    service: {
      skills: {
        sessionList: async () => [
          {
            name: "demo-skill",
            description: "demo skill",
            source: "project-agents",
            enabledInSession: true,
            canToggleInSession: true,
            invocation: { modelInvocable: true, userInvocable: true },
            shadowStub: false,
          },
        ],
        setSessionEnabled: async (input) => {
          writes.push(input);
          return { ok: true };
        },
      },
      mcp: {
        list: async () => ({ servers: [], errors: [] }),
        runtime: async () => ({ servers: [] }),
        setSessionEnabled: async () => ({ ok: true }),
      },
    },
  };
}

function fakeTeam(options = {}) {
  const calls = [];
  let enabled = options.enabled === true;
  const team = {
    calls,
    failNext: false,
    isEnabled: () => enabled,
    async setEnabled(agent, value) {
      calls.push({ agentId: agent?.id, value });
      if (team.failNext) {
        team.failNext = false;
        throw new Error("session flush failed");
      }
      enabled = value;
    },
    get enabled() {
      return enabled;
    },
  };
  return team;
}

function makeAgent(overrides = {}) {
  return {
    id: SESSION,
    session: {
      header: {
        id: SESSION,
        cwd: CWD,
        ...(overrides.header ?? {}),
      },
      snapshotEvents: () => [],
    },
    ...overrides.agent,
  };
}

function fakeCtx(input = {}) {
  const state = {
    agents: input.agent === undefined ? [] : [input.agent],
    team: input.team,
  };
  const handlers = new Map();
  const warnings = [];
  const infos = [];
  const ctx = {
    get(name) {
      if (name === "agents") {
        return {
          get: (id) => state.agents.find((agent) => agent?.id === id),
          list: () => state.agents,
        };
      }
      if (name === "agentTeams") return state.team;
      if (name === "sessions") return { get: () => undefined };
      return undefined;
    },
    on(event, handler) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {
        const current = handlers.get(event) ?? [];
        handlers.set(
          event,
          current.filter((item) => item !== handler),
        );
      };
    },
    logger: {
      info: (message) => infos.push(String(message)),
      warn: (message) => warnings.push(String(message)),
    },
  };
  return {
    ctx,
    state,
    handlers,
    warnings,
    infos,
    async emit(event, payload, next) {
      for (const handler of handlers.get(event) ?? []) {
        await handler(payload, next);
      }
    },
  };
}

function fakeFetch(probabilities = {}) {
  const requests = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    requests.push(body);
    const answers = {};
    for (const id of Object.keys(body.questions ?? {})) {
      if (id.startsWith("agent_team_derive~")) {
        const mode = id.slice("agent_team_derive~".length);
        answers[id] = { noul: probabilities[mode] ?? 0.5 };
      } else {
        answers[id] = { noul: 0.5 };
      }
    }
    return new Response(
      JSON.stringify({ model: "jev-test", answers, usage: { input_tokens: 1, output_tokens: 1 } }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  return { fetchImpl, requests };
}

async function setup(options = {}) {
  const home = await tempHome();
  await saveJevConfig(home, {
    ...defaultJevConfig(),
    baseURL: "http://127.0.0.1:9",
    model: "jev-test",
    apiKey: "sk-test",
  });
  const agent = options.agent === null ? undefined : makeAgent(options.agent);
  const team = options.team ?? fakeTeam();
  const host = fakeCtx({ agent, team });
  const state = createSessionState({ dshHome: home, logger: host.ctx.logger });
  const controller = createAgentTeamController({
    ctx: host.ctx,
    state,
    logger: host.ctx.logger,
  });
  const { service, writes } = fakeCapabilityService();
  const fetchState = fakeFetch(options.probabilities ?? { session: 0.1, workspace: 0.8, dynamic: 0.95 });
  const jev = createJevManager({
    ctx: host.ctx,
    dshHome: home,
    service: () => service,
    fetchImpl: fetchState.fetchImpl,
    agentTeam: controller,
  });
  return {
    home,
    agent,
    team,
    host,
    state,
    controller,
    jev,
    requests: fetchState.requests,
    writes,
    async cleanup() {
      jev.dispose();
      controller.dispose();
      state.dispose();
      await rm(home, { recursive: true, force: true });
    },
  };
}

// ---------------------------------------------------------------------------
// 1. 纯函数
// ---------------------------------------------------------------------------

test("提及识别：agent-team / agent team / 团队协作 命中；普通文本与明确否定不命中", () => {
  for (const text of [
    "请使用 agent-team 完成这个任务",
    "use Agent Teams for this",
    "用 agent_team 拆一下",
    "需要团队协作",
    "用智能体团队并行处理",
    "多 agent 协作完成",
  ]) {
    assert.equal(mentionsAgentTeam(text), true, `should match: ${text}`);
  }
  for (const text of ["实现一个发布脚本", "普通任务", "不要使用 agent-team", "不需要团队协作", "avoid agent team", "without agent-team"]) {
    assert.equal(mentionsAgentTeam(text), false, `should not match: ${text}`);
  }
  // 前一句的否定不误伤后一句。
  assert.equal(mentionsAgentTeam("不要做 X。请使用 agent-team"), true);
});

test("派生方式题：3 条 noul；解析取最高概率，缺失返回 undefined", () => {
  const questions = buildAgentTeamDeriveQuestions();
  assert.deepEqual(Object.keys(questions).sort(), [
    "agent_team_derive~dynamic",
    "agent_team_derive~session",
    "agent_team_derive~workspace",
  ]);
  assert.ok(Object.values(questions).every((question) => question.type === "noul"));

  assert.equal(
    parseAgentTeamDeriveMode({
      answers: {
        "agent_team_derive~session": { noul: 0.1 },
        "agent_team_derive~workspace": { noul: 0.4 },
        "agent_team_derive~dynamic": { noul: 0.9 },
      },
    }),
    "dynamic",
  );
  assert.equal(parseAgentTeamDeriveMode({ answers: {} }), undefined);
});

test("prompt 文本提取：只取 source.kind=user 的 text 块", () => {
  const text = promptTextFromMessages([
    { role: "user", source: { kind: "user" }, content: [{ type: "text", text: "请用 agent-team" }] },
    { role: "user", source: { kind: "agent-instructions" }, content: [{ type: "text", text: "不要用团队协作" }] },
  ]);
  assert.equal(text, "请用 agent-team");
});

// ---------------------------------------------------------------------------
// 2. 判定 + 自动启用 + 派生方式
// ---------------------------------------------------------------------------

test("提到 agent-team（draft 含 capabilityNeeds）→ rank 选中并选派生方式，apply 自动开启且幂等", async () => {
  const s = await setup();
  try {
    assert.equal(s.state.deriveMode(SESSION), "session");

    const ranked = await s.jev.rank({ sessionId: SESSION, cwd: CWD, draft: "写发布说明\n能力需求：需要 agent-team 团队协作" });
    assert.equal(ranked.ok, true);
    assert.equal(ranked.agentTeam?.selected, true);
    assert.equal(ranked.agentTeam?.deriveMode, "dynamic");
    assert.equal(ranked.agentTeam?.deriveModeSource, "jev");
    // 命中才追加 3 条派生方式题。
    const questionKeys = Object.keys(s.requests[0].questions);
    assert.equal(questionKeys.filter((key) => key.startsWith("agent_team_derive~")).length, 3);

    const applied = await s.jev.apply({ sessionId: SESSION, cwd: CWD, plan: [] });
    assert.equal(applied.ok, true);
    assert.equal(applied.agentTeam?.selected, true);
    assert.equal(applied.agentTeam?.status, "enabled");
    assert.equal(applied.agentTeam?.deriveMode, "dynamic");
    assert.equal(applied.agentTeam?.deriveModeApplied, true);
    assert.equal(s.team.calls.length, 1);
    assert.equal(s.team.calls[0].value, true);
    assert.equal(s.team.enabled, true);
    assert.equal(s.state.deriveMode(SESSION), "dynamic");

    // 第二次 apply：已开启不重复 setEnabled；派生方式相同也不重复写。
    const again = await s.jev.apply({ sessionId: SESSION, cwd: CWD, plan: [] });
    assert.equal(again.ok, true);
    assert.equal(again.agentTeam?.status, "already-enabled");
    assert.equal(again.agentTeam?.deriveModeApplied, false);
    assert.equal(s.team.calls.length, 1);

    const status = s.controller.status(SESSION);
    assert.deepEqual({ supported: status.supported, enabled: status.enabled }, { supported: true, enabled: true });
  } finally {
    await s.cleanup();
  }
});

test("未提到 agent-team → rank 不选中、不追加派生题，apply 不启用也不改 deriveMode", async () => {
  const s = await setup();
  try {
    await s.state.ready();
    await s.state.setDeriveMode(SESSION, "workspace");

    const ranked = await s.jev.rank({ sessionId: SESSION, cwd: CWD, draft: "实现一个发布脚本" });
    assert.equal(ranked.ok, true);
    assert.equal(ranked.agentTeam?.selected, false);
    assert.equal(ranked.agentTeam?.deriveMode, undefined);
    assert.equal(
      Object.keys(s.requests[0].questions).some((key) => key.startsWith("agent_team_derive~")),
      false,
    );

    const applied = await s.jev.apply({ sessionId: SESSION, cwd: CWD, plan: [] });
    assert.equal(applied.ok, true);
    assert.equal(applied.agentTeam?.selected, false);
    assert.equal(applied.agentTeam?.status, "skipped");
    assert.equal(s.team.calls.length, 0);
    assert.equal(s.team.enabled, false);
    assert.equal(s.state.deriveMode(SESSION), "workspace");
  } finally {
    await s.cleanup();
  }
});

test("用户已手动开启 agent-team → 判定命中仍自动选派生方式，但不重复 setEnabled", async () => {
  const s = await setup({ team: fakeTeam({ enabled: true }) });
  try {
    await s.jev.rank({ sessionId: SESSION, cwd: CWD, draft: "用 agent-team 并行处理" });
    const applied = await s.jev.apply({ sessionId: SESSION, cwd: CWD, plan: [] });
    assert.equal(applied.ok, true);
    assert.equal(applied.agentTeam?.status, "already-enabled");
    assert.equal(applied.agentTeam?.deriveMode, "dynamic");
    assert.equal(s.team.calls.length, 0);
    assert.equal(s.state.deriveMode(SESSION), "dynamic");
  } finally {
    await s.cleanup();
  }
});

test("失败回退：setEnabled 抛错不拖垮能力 apply；记录 failed + warn，后续可重试", async () => {
  const s = await setup();
  try {
    await s.jev.rank({ sessionId: SESSION, cwd: CWD, draft: "需要团队协作" });
    s.team.failNext = true;

    const applied = await s.jev.apply({ sessionId: SESSION, cwd: CWD, plan: [] });
    assert.equal(applied.ok, true);
    assert.equal(applied.agentTeam?.selected, true);
    assert.equal(applied.agentTeam?.status, "failed");
    assert.match(applied.agentTeam?.errors?.[0] ?? "", /session flush failed/);
    assert.equal(s.team.enabled, false);
    assert.equal(s.host.warnings.some((line) => line.includes("自动开启 agent-team 失败")), true);
    // 能力应用本身成功（demo-skill 关闭写入）。
    assert.equal(s.writes.some((write) => write.name === "demo-skill"), true);

    const retried = await s.jev.apply({ sessionId: SESSION, cwd: CWD, plan: [] });
    assert.equal(retried.ok, true);
    assert.equal(retried.agentTeam?.status, "enabled");
    assert.equal(s.team.calls.length, 2);
    assert.equal(s.team.enabled, true);
  } finally {
    await s.cleanup();
  }
});

test("prompt-only 提到 agent-team：rank 未命中 → pre-step 补启用并现场用 Jev 选派生方式", async () => {
  const s = await setup({ probabilities: { session: 0.1, workspace: 0.9, dynamic: 0.2 } });
  try {
    const ranked = await s.jev.rank({ sessionId: SESSION, cwd: CWD, draft: "整理发布清单" });
    assert.equal(ranked.agentTeam?.selected, false);
    assert.equal(s.team.calls.length, 0);

    const before = s.requests.length;
    let nextCalled = false;
    await s.host.emit(
      "agent/pre-step",
      {
        agent: s.agent,
        messages: [{ role: "user", source: { kind: "user" }, content: [{ type: "text", text: "这次请用团队协作推进" }] }],
      },
      () => {
        nextCalled = true;
        return "next";
      },
    );
    assert.equal(nextCalled, true);
    assert.equal(s.team.enabled, true);
    assert.equal(s.team.calls.length, 1);
    assert.equal(s.state.deriveMode(SESSION), "workspace");
    // 现场派生方式请求只含 3 条派生题。
    assert.equal(s.requests.length, before + 1);
    const promptRequest = s.requests[s.requests.length - 1];
    assert.deepEqual(Object.keys(promptRequest.questions).sort(), [
      "agent_team_derive~dynamic",
      "agent_team_derive~session",
      "agent_team_derive~workspace",
    ]);

    // 再次 pre-step 已开启 → 不重复。
    await s.host.emit(
      "agent/pre-step",
      {
        agent: s.agent,
        messages: [{ role: "user", source: { kind: "user" }, content: [{ type: "text", text: "继续 agent-team" }] }],
      },
      () => "next",
    );
    assert.equal(s.team.calls.length, 1);
  } finally {
    await s.cleanup();
  }
});

test("冷会话 apply：先排队待 agent/created 补启用", async () => {
  const s = await setup({ agent: null });
  try {
    await s.jev.rank({ sessionId: SESSION, cwd: CWD, draft: "用 agent-team 做这个" });
    const applied = await s.jev.apply({ sessionId: SESSION, cwd: CWD, plan: [] });
    assert.equal(applied.ok, true);
    assert.equal(applied.pending, true);
    assert.equal(applied.agentTeam?.status, "pending");
    assert.equal(s.team.calls.length, 0);

    const agent = makeAgent();
    s.host.state.agents.push(agent);
    await s.host.emit("agent/created", { agent, source: "startup" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(s.team.calls.length, 1);
    assert.equal(s.team.enabled, true);
    assert.equal(s.state.deriveMode(SESSION), "dynamic");
  } finally {
    await s.cleanup();
  }
});

test("非根会话（子 agent）prompt 提到 agent-team 不越权开启", async () => {
  const child = makeAgent({
    agent: { id: SESSION, session: { header: { id: SESSION, cwd: CWD, parentSession: "session-parent", origin: "subagent" }, snapshotEvents: () => [] } },
  });
  const s = await setup({ agent: child });
  try {
    await s.host.emit(
      "agent/pre-step",
      {
        agent: child,
        messages: [{ role: "user", source: { kind: "user" }, content: [{ type: "text", text: "请用 agent-team" }] }],
      },
      () => "next",
    );
    assert.equal(s.team.calls.length, 0);
    assert.equal(s.team.enabled, false);
  } finally {
    await s.cleanup();
  }
});
