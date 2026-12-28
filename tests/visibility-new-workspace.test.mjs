/**
 * 新工作区默认策略（v1.22.3）。
 *
 * 用户期望：**新增加的工作区 ⇒ 所有能力默认可见、默认开、默认参与 Jev 判断**；
 * 已有工作区的显式用户配置（visible:false / defaultEnabled:false / jevExcluded:true）
 * 必须原样保持。
 *
 * 覆盖：
 *   1. 纯函数：mode=all/selected/none 快照里未列出的新工作区默认可见；显式隐藏保持；
 *      默认开/关与 Jev 标记按工作区隔离（新工作区走兜底默认、参与 Jev）。
 *   2. manager：capabilityDefaultsMany 对新工作区给出 visible/effectiveDefaultEnabled=true、
 *      jevExcluded=false；对既有显式关闭工作区仍为 false。
 *   3. 客户端同构：isWorkspaceVisible / effectiveVisibilityModeOf / isRowInvisible
 *      与新工作区缺省一致（旧 selected/none 快照不能覆盖缺省）。
 *   4. 回归：显式 defaultEnabled:false、jevExcluded:true 不被新缺省打开。
 *
 * 运行：`pnpm test`（先 build）；或 `node --test tests/visibility-new-workspace.test.mjs`。
 */

import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import test from "node:test";

import {
  jevExcludedIn,
  invisibleKeysForWorkspace,
  normalizeVisibilitySets,
  perWorkspaceDefault,
  visibleIn,
} from "../lib/shared/visibility.js";
import { createOverridesManager } from "../lib/overrides/manager.js";
import { globalOverridesFile } from "../lib/overrides/paths.js";
import {
  effectiveVisibilityModeOf,
  isInvisibleCapability,
  isRowInvisible,
  isWorkspaceVisible,
  visibleWorkspaceCountOf,
} from "../lib/client/visibility.js";

const OLD = "/tmp/dsh-visibility-new-workspace/old";
const HIDDEN = "/tmp/dsh-visibility-new-workspace/hidden";
const NEW = "/tmp/dsh-visibility-new-workspace/newly-added";
const targetOf = (path) => ({ projectRoot: path, cwd: path });

function threeDomainSets() {
  return normalizeVisibilitySets({
    skills: {
      "host-skill": {
        mode: "selected",
        workspaces: {
          [OLD]: { visible: true, defaultEnabled: false, jevExcluded: true },
          [HIDDEN]: { visible: false, defaultEnabled: false, jevExcluded: true },
        },
      },
    },
    mcp: {
      "none-mcp": {
        // 旧快照：保存时全部已勾选工作区都不可见（mode=none）
        mode: "none",
        workspaces: { [OLD]: { visible: false }, [HIDDEN]: { visible: false } },
      },
    },
    tools: {
      "host-preset-tool": {
        mode: "selected",
        workspaces: {
          [OLD]: { visible: true, defaultEnabled: false, jevExcluded: true },
          [HIDDEN]: { visible: false },
        },
      },
    },
  }).sets;
}

test("纯函数：selected 快照里未列出的新工作区默认可见；显式 visible:false 保持", () => {
  const sets = threeDomainSets();
  assert.equal(visibleIn(sets, "skills", "host-skill", targetOf(NEW)), true);
  assert.equal(visibleIn(sets, "tools", "host-preset-tool", targetOf(NEW)), true);
  assert.equal(visibleIn(sets, "skills", "host-skill", targetOf(HIDDEN)), false);
  assert.equal(visibleIn(sets, "tools", "host-preset-tool", targetOf(HIDDEN)), false);
  assert.equal(visibleIn(sets, "tools", "host-preset-tool", targetOf(OLD)), true);
});

test("纯函数：mode=none 的旧快照下，新工作区仍默认可见，既有显式隐藏保持", () => {
  const sets = threeDomainSets();
  assert.equal(visibleIn(sets, "mcp", "none-mcp", targetOf(NEW)), true);
  assert.equal(visibleIn(sets, "mcp", "none-mcp", targetOf(OLD)), false);
  assert.equal(visibleIn(sets, "mcp", "none-mcp", targetOf(HIDDEN)), false);
  assert.deepEqual(invisibleKeysForWorkspace(sets, "tools", targetOf(NEW)), []);
  assert.deepEqual(invisibleKeysForWorkspace(sets, "mcp", targetOf(NEW)), []);
});

test("纯函数：新工作区默认开（走兜底）、参与 Jev；既有显式关/排除保持", () => {
  const sets = threeDomainSets();
  // 新工作区：未单独配置 defaultEnabled ⇒ 走兜底（未全局关闭 ⇒ 默认开）
  assert.equal(perWorkspaceDefault(sets, "skills", "host-skill", targetOf(NEW), []), true);
  assert.equal(perWorkspaceDefault(sets, "tools", "host-preset-tool", targetOf(NEW), []), true);
  // 既有工作区的显式默认关闭保持
  assert.equal(perWorkspaceDefault(sets, "skills", "host-skill", targetOf(OLD), []), false);
  assert.equal(perWorkspaceDefault(sets, "tools", "host-preset-tool", targetOf(OLD), []), false);
  // Jev：新工作区默认参与（false = 未排除）；既有工作区显式排除保持；标记不跨工作区泄漏
  assert.equal(jevExcludedIn(sets, "skills", "host-skill", targetOf(NEW)), false);
  assert.equal(jevExcludedIn(sets, "tools", "host-preset-tool", targetOf(NEW)), false);
  assert.equal(jevExcludedIn(sets, "skills", "host-skill", targetOf(OLD)), true);
  assert.equal(jevExcludedIn(sets, "skills", "host-skill", targetOf(HIDDEN)), true);
  // 全局兜底默认仍生效（不因「新工作区」把全局关闭项打开）
  assert.equal(perWorkspaceDefault(sets, "tools", "host-preset-tool", targetOf(NEW), ["host-preset-tool"]), false);
});

test("manager：新工作区 capabilityDefaultsMany ⇒ visible/effectiveDefaultEnabled=true、jevExcluded=false", async () => {
  const home = await mkdtemp(join(tmpdir(), "dsh-vis-new-workspace-"));
  try {
    const file = globalOverridesFile(home);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(
      file,
      JSON.stringify({
        version: 2,
        visibility: {
          skills: {
            "host-skill": {
              mode: "selected",
              workspaces: {
                [OLD]: { visible: true, defaultEnabled: false, jevExcluded: true },
                [HIDDEN]: { visible: false },
              },
            },
          },
          mcp: {},
          tools: {
            "host-preset-tool": {
              mode: "selected",
              workspaces: {
                [OLD]: { visible: true, defaultEnabled: false, jevExcluded: true },
                [HIDDEN]: { visible: false },
              },
            },
          },
        },
      }),
      "utf8",
    );
    const manager = createOverridesManager({ dshHome: home, isHostKey: () => false });

    for (const [domain, key] of [
      ["skills", "host-skill"],
      ["tools", "host-preset-tool"],
    ]) {
      const atNew = (await manager.capabilityDefaultsMany(domain, [key], NEW)).get(key);
      assert.equal(atNew.visible, true, `${domain}/${key} 新工作区应可见`);
      assert.equal(atNew.effectiveDefaultEnabled, true, `${domain}/${key} 新工作区应默认开`);
      assert.equal(atNew.jevExcluded, false, `${domain}/${key} 新工作区应参与 Jev`);

      const atOld = (await manager.capabilityDefaultsMany(domain, [key], OLD)).get(key);
      assert.equal(atOld.visible, true);
      assert.equal(atOld.workspaceDefaultEnabled, false, "既有工作区显式默认关闭保持");
      assert.equal(atOld.effectiveDefaultEnabled, false);
      assert.equal(atOld.jevExcluded, true, "既有工作区显式 Jev 排除保持");

      const atHidden = (await manager.capabilityDefaultsMany(domain, [key], HIDDEN)).get(key);
      assert.equal(atHidden.visible, false, "既有工作区显式 visible:false 保持");
      assert.equal(atHidden.effectiveDefaultEnabled, false);
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("客户端同构：新工作区可见并计入有效模式/摘要；显式隐藏保持", () => {
  const entry = {
    mode: "selected",
    workspaces: {
      [OLD]: { visible: true, defaultEnabled: false, jevExcluded: true },
      [HIDDEN]: { visible: false },
    },
  };
  const workspaces = [{ path: OLD, title: "old", sessionIds: [] }, { path: HIDDEN, title: "hidden", sessionIds: [] }, { path: NEW, title: "new", sessionIds: [] }];
  assert.equal(isWorkspaceVisible(entry, NEW), true);
  assert.equal(isWorkspaceVisible(entry, HIDDEN), false);
  assert.equal(isWorkspaceVisible(entry, OLD), true);
  assert.equal(visibleWorkspaceCountOf(entry, workspaces), 2);
  assert.equal(effectiveVisibilityModeOf(entry, workspaces), "selected");
  assert.equal(isInvisibleCapability(entry, workspaces), false);
  // 宿主旧投影（mode=selected, count=1）不能把新工作区的缺省可见判成不可见
  assert.equal(isRowInvisible({ visibilityMode: "selected", visibleWorkspaceCount: 1 }, entry, workspaces), false);

  const noneEntry = { mode: "none", workspaces: { [OLD]: { visible: false }, [HIDDEN]: { visible: false } } };
  assert.equal(isWorkspaceVisible(noneEntry, NEW), true);
  assert.equal(effectiveVisibilityModeOf(noneEntry, workspaces), "selected");
  assert.equal(isInvisibleCapability(noneEntry, workspaces), false);
  assert.equal(isRowInvisible({ visibilityMode: "none", visibleWorkspaceCount: 0 }, noneEntry, workspaces), false);

  // 所有已知工作区都显式隐藏（包括新工作区）才是真不可见
  const allHidden = { mode: "none", workspaces: { [OLD]: { visible: false }, [HIDDEN]: { visible: false }, [NEW]: { visible: false } } };
  assert.equal(effectiveVisibilityModeOf(allHidden, workspaces), "none");
  assert.equal(isInvisibleCapability(allHidden, workspaces), true);
  assert.equal(isRowInvisible({ visibilityMode: "none", visibleWorkspaceCount: 0 }, allHidden, workspaces), true);
});
