/**
 * Cordis 根上下文访问兼容单测（Cordis 4.1 `ctx.root` / 4.2 `Symbol.for("cordis.root")`）。
 *
 * 覆盖：
 *   1. Cordis 4.2 风格：ctx.root getter 抛 `cannot get property "root" without inject`，
 *      通过 Symbol.for("cordis.root") 取 root；
 *   2. Cordis 4.1 风格：无 symbol，回退 ctx.root；
 *   3. 测试替身 / headless：两者皆无时返回 ctx 本身，不抛错。
 *
 * 运行：`pnpm test`（先 build，再 node --test tests/*.test.mjs）。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { rootContextOf } from "../lib/shared/context-root.js";

test("context-root：Cordis 4.2 用 Symbol.for('cordis.root') 且不被 ctx.root getter 抛错打断", () => {
  const root = { marker: "root" };
  const ctx = {
    [Symbol.for("cordis.root")]: root,
    get root() {
      throw new Error('cannot get property "root" without inject');
    },
  };
  assert.equal(rootContextOf(ctx), root);
});

test("context-root：Cordis 4.1 回退 ctx.root", () => {
  const root = { marker: "root" };
  const ctx = {
    [Symbol.for("cordis.root")]: undefined,
    root,
  };
  assert.equal(rootContextOf(ctx), root);
});

test("context-root：无 root / symbol 的替身退化为 ctx 本身；空值返回 undefined", () => {
  const ctx = { get() {} };
  assert.equal(rootContextOf(ctx), ctx);
  const throwing = {
    get root() {
      throw new Error("no root");
    },
  };
  assert.equal(rootContextOf(throwing), throwing);
  assert.equal(rootContextOf(null), undefined);
  assert.equal(rootContextOf(undefined), undefined);
});
