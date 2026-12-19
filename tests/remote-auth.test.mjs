/**
 * /capability-panel 通道鉴权兼容单测（DSH 0.2.x requestRejection / 0.3.0 owner Peer）。
 *
 * 覆盖：
 *   1. 0.3.0：connection 无 requestRejection 时仍挂载路由，注册 auth:'required'；
 *      handler 缺 peer → 401，非 owner → 403，owner → 通过鉴权进入路由逻辑；
 *   2. 0.2.x：connection.requestRejection 存在时继续作为栅栏（401/403/放行），
 *      保持旧行为。
 *
 * 运行：`pnpm test`（先 build，再 node --test tests/*.test.mjs）。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { mountRpcChannel, CHANNEL } from "../lib/remote.js";

function makeRes() {
  return {
    status: 200,
    headers: {},
    body: "",
    writeHead(status, headers = {}) {
      this.status = status;
      this.headers = headers;
    },
    end(chunk) {
      if (chunk !== undefined) this.body += String(chunk);
    },
  };
}

function mountWith({ connection }) {
  const routes = [];
  const warnings = [];
  const webServer = {
    register(route) {
      routes.push(route);
      return () => {};
    },
  };
  const hostCtx = {
    connection,
    webServer,
    effect(fn) {
      return fn();
    },
  };
  const ctx = {
    logger: { warn: (message) => warnings.push(String(message)) },
    inject(_deps, callback) {
      callback(hostCtx);
      return () => {};
    },
  };
  const dispose = mountRpcChannel(ctx, {});
  return { routes, warnings, dispose };
}

const req401 = { url: `${CHANNEL}/skills.list`, method: "GET", headers: {} };

test("remote-auth：0.3.0 无 requestRejection 仍挂载，auth:'required'，缺 peer 401 / 非 owner 403 / owner 放行", async () => {
  const { routes, warnings, dispose } = mountWith({ connection: {} });
  assert.equal(warnings.length, 0, "不应因缺少 requestRejection 跳过挂载");
  assert.equal(routes.length, 1);
  const route = routes[0];
  assert.equal(route.kind, "prefix");
  assert.equal(route.path, CHANNEL);
  assert.equal(route.auth, "required");

  const res401 = makeRes();
  await route.handler(req401, res401, undefined);
  assert.equal(res401.status, 401);
  assert.equal(res401.body, "unauthorized");

  const res403 = makeRes();
  await route.handler(req401, res403, { principal: { kind: "client" } });
  assert.equal(res403.status, 403);
  assert.equal(res403.body, "forbidden");

  const resNoPrincipal = makeRes();
  await route.handler(req401, resNoPrincipal, {});
  assert.equal(resNoPrincipal.status, 403);

  const resOwner = makeRes();
  await route.handler(req401, resOwner, { principal: { kind: "owner" } });
  assert.equal(resOwner.status, 404, "owner 应通过鉴权并进入 endpoint/method 校验");
  dispose();
});

test("remote-auth：0.2.x 保留 connection.requestRejection 栅栏", async () => {
  const calls = [];
  let decision;
  const connection = {
    requestRejection(req) {
      calls.push(req);
      return decision;
    },
  };
  const { routes } = mountWith({ connection });
  assert.equal(routes.length, 1);
  const route = routes[0];
  assert.equal(route.auth, "required");

  decision = 401;
  const res401 = makeRes();
  await route.handler(req401, res401, undefined);
  assert.equal(res401.status, 401);
  assert.equal(res401.body, "unauthorized");

  decision = 403;
  const res403 = makeRes();
  await route.handler(req401, res403, undefined);
  assert.equal(res403.status, 403);
  assert.equal(res403.body, "forbidden");

  decision = undefined;
  const resOk = makeRes();
  await route.handler(req401, resOk, undefined);
  assert.equal(resOk.status, 404, "legacy 放行后进入路由校验（GET → 404）");
  assert.equal(calls.length, 3);
  assert.equal(calls[0], req401);
});
