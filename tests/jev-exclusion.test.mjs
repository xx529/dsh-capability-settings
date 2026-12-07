/**
 * 「能力 × 工作区不参与 Jev 判断」设置侧单测（v1.20）。
 *
 * 只测**设置侧**：数据字段 / 默认值 / 切换 / 持久化 / 老数据兼容 / 非法输入 /
 * 对外 API 形状。Jev 侧的候选过滤在 dsh-commander，本仓库不实现，也不在这里断言。
 *
 * 运行：`pnpm test`（先 `pnpm run host` 编译到 lib/，再跑 node:test）。
 * 直接跑：`pnpm run host && node --test tests/`
 */

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createOverridesManager } from "../lib/overrides/manager.js";
import { globalOverridesFile } from "../lib/overrides/paths.js";
import { handleEndpoint } from "../lib/remote.js";
import {
  jevExcludedIn,
  normalizeVisibilitySets,
  normalizeWorkspaceVisibility,
} from "../lib/shared/visibility.js";

/** 建一个独立 dshHome 临时目录（测试结束由调用方清理）。 */
async function tempHome() {
  return mkdtemp(join(tmpdir(), "dsh-jev-exclusion-"));
}

function managerFor(dshHome) {
  return createOverridesManager({ dshHome, isHostKey: () => false });
}

/** 读全局覆盖文件的原始 JSON（不存在返回 undefined）。 */
async function readGlobalFile(dshHome) {
  const file = globalOverridesFile(dshHome);
  if (!existsSync(file)) return undefined;
  return JSON.parse(await readFile(file, "utf8"));
}

/** 写一份全局覆盖文件（自动建目录）。 */
async function writeGlobalFile(dshHome, body) {
  const file = globalOverridesFile(dshHome);
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, `${JSON.stringify(body, null, 2)}\n`, "utf8");
  return file;
}

const WORKSPACE_A = "/tmp/dsh-jev-fixture/proj-a";
const WORKSPACE_B = "/tmp/dsh-jev-fixture/proj-b";

// ---------------------------------------------------------------------------
// 1. 纯归一化 / 默认值
// ---------------------------------------------------------------------------

test("默认值：工作区条目缺省 / 旧字段 ⇒ 参与 Jev（false）", () => {
  assert.deepEqual(normalizeWorkspaceVisibility({ visible: true }), { visible: true });
  assert.equal(normalizeWorkspaceVisibility({ visible: true }).jevExcluded, undefined);

  const { sets, errors } = normalizeVisibilitySets({
    skills: { pdf: { mode: "all", workspaces: { [WORKSPACE_A]: { visible: true } } } },
  });
  assert.deepEqual(errors, []);
  assert.equal(sets.skills.pdf.workspaces[WORKSPACE_A].jevExcluded, undefined);
  assert.equal(
    jevExcludedIn(sets, "skills", "pdf", { projectRoot: WORKSPACE_A, cwd: WORKSPACE_A }),
    false,
  );
});

test("默认值：jevExcluded 显式 true/false 原样保留", () => {
  assert.deepEqual(normalizeWorkspaceVisibility({ jevExcluded: true }), { jevExcluded: true });
  assert.deepEqual(normalizeWorkspaceVisibility({ jevExcluded: false }), { jevExcluded: false });
});

test("归一化：jevExcluded 非布尔值报错并丢弃该字段", () => {
  const errors = [];
  const normalized = normalizeWorkspaceVisibility({ visible: true, jevExcluded: "yes" }, errors, "skills.pdf");
  assert.deepEqual(normalized, { visible: true });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /jevExcluded/);
  assert.match(errors[0], /boolean/);
});

test("匹配口径：projectRoot 精确 / cwd 最长前缀 / 无上下文恒参与", () => {
  const { sets } = normalizeVisibilitySets({
    skills: {
      pdf: {
        mode: "all",
        workspaces: {
          [WORKSPACE_A]: { visible: true, jevExcluded: true },
          [WORKSPACE_B]: { visible: true },
        },
      },
    },
  });
  assert.equal(jevExcludedIn(sets, "skills", "pdf", { projectRoot: WORKSPACE_A, cwd: WORKSPACE_A }), true);
  // 子目录 cwd 命中最长前缀 key。
  assert.equal(jevExcludedIn(sets, "skills", "pdf", { cwd: `${WORKSPACE_A}/src/app` }), true);
  assert.equal(jevExcludedIn(sets, "skills", "pdf", { projectRoot: WORKSPACE_B, cwd: WORKSPACE_B }), false);
  // 全局视图 / 没有匹配工作区 ⇒ 参与。
  assert.equal(jevExcludedIn(sets, "skills", "pdf", undefined), false);
  assert.equal(jevExcludedIn(sets, "skills", "pdf", { projectRoot: "/tmp/other", cwd: "/tmp/other" }), false);
});

// ---------------------------------------------------------------------------
// 2. 切换 / 持久化 / 读 API
// ---------------------------------------------------------------------------

test("切换 + 持久化：写 true 后新实例仍读到；写 false 删除字段", async () => {
  const home = await tempHome();
  try {
    const manager = managerFor(home);
    const written = await manager.setJevExcluded({
      domain: "skills",
      key: "pdf",
      workspace: WORKSPACE_A,
      excluded: true,
    });
    assert.deepEqual(written, { ok: true });

    // 同实例读。
    assert.equal(await manager.isJevExcluded("skills", "pdf", WORKSPACE_A), true);
    assert.equal(await manager.isJevExcluded("skills", "pdf", WORKSPACE_B), false);
    assert.equal(await manager.isJevExcluded("skills", "pdf", undefined), false);

    // 新实例（模拟重启）读同一文件。
    const reopened = managerFor(home);
    assert.equal(await reopened.isJevExcluded("skills", "pdf", WORKSPACE_A), true);

    // 对外 state（overrides.globalGet）。
    const view = await reopened.globalGet();
    assert.equal(view.visibility.skills.pdf.mode, "all");
    assert.equal(view.visibility.skills.pdf.workspaces[WORKSPACE_A].jevExcluded, true);

    // 对外只读 API（overrides.jevExcluded）。
    assert.deepEqual(await reopened.jevExcluded({ domain: "skills", key: "pdf", cwd: WORKSPACE_A }), {
      ok: true,
      excluded: true,
    });

    // 落盘形状：version 2 + 字段。
    const raw = await readGlobalFile(home);
    assert.equal(raw.version, 2);
    assert.equal(raw.visibility.skills.pdf.workspaces[WORKSPACE_A].jevExcluded, true);

    // 关掉 = 删除字段（同一工作区只有该字段 ⇒ 条目/能力条目一并最小化）。
    const cleared = await reopened.setJevExcluded({
      domain: "skills",
      key: "pdf",
      workspace: WORKSPACE_A,
      excluded: false,
    });
    assert.deepEqual(cleared, { ok: true });
    assert.equal(await reopened.isJevExcluded("skills", "pdf", WORKSPACE_A), false);
    const after = await readGlobalFile(home);
    assert.equal(after.visibility?.skills?.pdf, undefined);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("切换只动 jevExcluded：保留同工作区的 visible / defaultEnabled", async () => {
  const home = await tempHome();
  try {
    const manager = managerFor(home);
    const saved = await manager.setVisibility({
      domain: "skills",
      key: "pdf",
      mode: "all",
      workspaces: { [WORKSPACE_A]: { visible: true, defaultEnabled: false } },
    });
    assert.deepEqual(saved, { ok: true });

    await manager.setJevExcluded({ domain: "skills", key: "pdf", workspace: WORKSPACE_A, excluded: true });
    const raw = await readGlobalFile(home);
    assert.deepEqual(raw.visibility.skills.pdf.workspaces[WORKSPACE_A], {
      visible: true,
      defaultEnabled: false,
      jevExcluded: true,
    });

    await manager.setJevExcluded({ domain: "skills", key: "pdf", workspace: WORKSPACE_A, excluded: false });
    const after = await readGlobalFile(home);
    assert.deepEqual(after.visibility.skills.pdf.workspaces[WORKSPACE_A], {
      visible: true,
      defaultEnabled: false,
    });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("能力默认态快照暴露 jevExcluded（按当前工作区）", async () => {
  const home = await tempHome();
  try {
    const manager = managerFor(home);
    const before = await manager.capabilityDefaultsMany("skills", ["pdf"], WORKSPACE_A);
    assert.equal(before.get("pdf").jevExcluded, false);

    await manager.setJevExcluded({ domain: "skills", key: "pdf", workspace: WORKSPACE_A, excluded: true });

    const atA = await manager.capabilityDefaultsMany("skills", ["pdf"], WORKSPACE_A);
    const atB = await manager.capabilityDefaultsMany("skills", ["pdf"], WORKSPACE_B);
    const global = await manager.capabilityDefaultsMany("skills", ["pdf"], undefined);
    assert.equal(atA.get("pdf").jevExcluded, true);
    assert.equal(atB.get("pdf").jevExcluded, false);
    assert.equal(global.get("pdf").jevExcluded, false);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 3. 老数据迁移 / 兼容
// ---------------------------------------------------------------------------

test("老数据：v2 文件没有 jevExcluded ⇒ 默认参与，切换后补字段且不丢旧字段", async () => {
  const home = await tempHome();
  try {
    await writeGlobalFile(home, {
      version: 2,
      skills: ["other"],
      visibility: {
        skills: { pdf: { mode: "all", workspaces: { [WORKSPACE_A]: { visible: true, defaultEnabled: false } } } },
      },
    });
    const manager = managerFor(home);
    assert.equal(await manager.isJevExcluded("skills", "pdf", WORKSPACE_A), false);
    const view = await manager.globalGet();
    assert.equal(view.visibility.skills.pdf.workspaces[WORKSPACE_A].jevExcluded, undefined);

    await manager.setJevExcluded({ domain: "skills", key: "pdf", workspace: WORKSPACE_A, excluded: true });
    const raw = await readGlobalFile(home);
    assert.deepEqual(raw.visibility.skills.pdf.workspaces[WORKSPACE_A], {
      visible: true,
      defaultEnabled: false,
      jevExcluded: true,
    });
    // 旧名单不受影响。
    assert.deepEqual(raw.skills, ["other"]);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("老数据：v1 文件（无 visibility）⇒ 全部参与；首次写 Jev 后升 v2", async () => {
  const home = await tempHome();
  try {
    await writeGlobalFile(home, { version: 1, skills: ["legacy"] });
    const manager = managerFor(home);
    const view = await manager.globalGet();
    assert.deepEqual(view.errors, undefined);
    assert.deepEqual(view.visibility, { skills: {}, mcp: {}, tools: {} });
    assert.equal(await manager.isJevExcluded("skills", "pdf", WORKSPACE_A), false);

    await manager.setJevExcluded({ domain: "skills", key: "pdf", workspace: WORKSPACE_A, excluded: true });
    const raw = await readGlobalFile(home);
    assert.equal(raw.version, 2);
    assert.equal(raw.visibility.skills.pdf.workspaces[WORKSPACE_A].jevExcluded, true);
    assert.deepEqual(raw.skills, ["legacy"]);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 4. 非法输入
// ---------------------------------------------------------------------------

test("非法输入：excluded 非布尔 / workspace 非法 / 未知域 / 空 key 全部拒绝且不写盘", async () => {
  const home = await tempHome();
  try {
    const manager = managerFor(home);
    const base = { domain: "skills", key: "pdf", workspace: WORKSPACE_A };
    const invalid = [
      { ...base, excluded: "true" },
      { ...base, excluded: 1 },
      { ...base, excluded: null },
      { ...base },
      { ...base, workspace: "" },
      { ...base, workspace: "   " },
      { ...base, workspace: 42 },
      { domain: "unknown", key: "pdf", workspace: WORKSPACE_A, excluded: true },
      { domain: "skills", key: "", workspace: WORKSPACE_A, excluded: true },
    ];
    for (const input of invalid) {
      const result = await manager.setJevExcluded(input);
      assert.equal(result.ok, false, `should reject ${JSON.stringify(input)}`);
      assert.ok(Array.isArray(result.errors) && result.errors.length > 0);
    }
    // 一次都没有落盘。
    assert.equal(await readGlobalFile(home), undefined);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("非法输入：setVisibility 里 jevExcluded 非布尔 ⇒ 拒绝且不写盘", async () => {
  const home = await tempHome();
  try {
    const manager = managerFor(home);
    const result = await manager.setVisibility({
      domain: "skills",
      key: "pdf",
      mode: "all",
      workspaces: { [WORKSPACE_A]: { visible: true, jevExcluded: "yes" } },
    });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((line) => line.includes("jevExcluded")));
    assert.equal(await readGlobalFile(home), undefined);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("非法输入：读 API 的未知域 / 空 key 走业务失败", async () => {
  const home = await tempHome();
  try {
    const manager = managerFor(home);
    assert.equal((await manager.jevExcluded({ domain: "unknown", key: "pdf" })).ok, false);
    assert.equal((await manager.jevExcluded({ domain: "skills", key: "  " })).ok, false);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 5. RPC 对外暴露形状
// ---------------------------------------------------------------------------

test("RPC：overrides.jevExcluded / overrides.setJevExcluded 路由到服务并保持信封", async () => {
  const calls = [];
  const service = {
    overrides: {
      jevExcluded: async (payload) => {
        calls.push(["read", payload]);
        return { ok: true, excluded: true };
      },
      setJevExcluded: async (payload) => {
        calls.push(["write", payload]);
        return { ok: true };
      },
    },
  };
  const read = await handleEndpoint(service, "overrides.jevExcluded", { domain: "skills", key: "pdf", cwd: WORKSPACE_A });
  assert.deepEqual(read, { ok: true, value: { ok: true, excluded: true } });
  const write = await handleEndpoint(service, "overrides.setJevExcluded", {
    domain: "mcp",
    key: "figma",
    workspace: WORKSPACE_A,
    excluded: true,
  });
  assert.deepEqual(write, { ok: true, value: { ok: true } });
  assert.deepEqual(calls, [
    ["read", { domain: "skills", key: "pdf", cwd: WORKSPACE_A }],
    ["write", { domain: "mcp", key: "figma", workspace: WORKSPACE_A, excluded: true }],
  ]);
});
