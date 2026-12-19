/**
 * 解析**宿主的** `scopeOf(ctx)`（agent scope key），供 restrict 复核使用。
 *
 * 为什么不能传 agent 对象：宿主 `tools.schemas(scope)` 的 `scope` 是
 * `@deepseek-ai/dsh-scope` 的 scope key（`AgentLoop` 实例 / createScope 的 key），
 * `ScopedLayers.chainLayers(scope)` 用 `Map.get(scope)` 取层。传 agent 对象会得到
 * 空链 + 空 own，`view()` 退回 **global 视图且不应用 restrictions**——复核会把
 * global 工具误当成会话泄漏（第 6/7 轮 `still=46` 的根因）。
 *
 * 本插件的 `@deepseek-ai/dsh-scope` 副本与宿主不是同一模块实例（`kScope` 是普通
 * Symbol），必须经宿主 loader import 同一份模块，与 `dsh-mcp-client` 同法。
 *
 * 解析失败（headless / 旧外壳）时返回 undefined，调用方在 0.2.x 退回无参
 * `schemas()`（行为与修复前一致），0.3.0 的 `getAll()` 允许以真实 agent 作为
 * viewing scope 兜底；并在诊断里标注 `scopeKeyResolved:false`。
 *
 * @module dsh-capability-settings/shared/host-scope
 */

/** 宿主 scope key 解析器（懒加载一次）。 */
export interface HostScopeResolver {
  /** 等待宿主 `@deepseek-ai/dsh-scope` 解析完成（幂等；失败也 resolve）。 */
  ready(): Promise<void>;
  /** 取 agent ctx 的 scope key；未解析/不适用时 undefined。 */
  scopeOf(agentCtx: any): any | undefined;
  /** 取 scope key 的父 key（诊断用；未解析/无父时 undefined）。 */
  scopeParentOf(key: any): any | undefined;
  /** 取 scope key 的完整链（诊断用；未解析时 undefined）。 */
  scopeChainOf(key: any): any[] | undefined;
}

/** 创建解析器；`ctx` 是插件根 ctx（需要 `get("loader")`）。 */
export function createHostScopeResolver(ctx: any): HostScopeResolver {
  let resolved: ((value: any) => any) | undefined;
  let resolvedParent: ((value: any) => any) | undefined;
  let resolvedChain: ((value: any) => any[]) | undefined;
  let pending: Promise<void> | undefined;
  const ensure = (): Promise<void> => {
    pending ??= (async () => {
      try {
        const loader = ctx?.get?.("loader");
        if (typeof loader?.import !== "function") return;
        const mod = await loader.import("@deepseek-ai/dsh-scope");
        const unwrapped = typeof loader.unwrapExports === "function" ? loader.unwrapExports(mod) : mod;
        // 兼容 named export / default / unwrapExports 包装三种形状。
        for (const candidate of [unwrapped, (unwrapped as any)?.default, mod, (mod as any)?.default]) {
          if (typeof candidate?.scopeOf === "function") {
            resolved = candidate.scopeOf as (value: any) => any;
            if (typeof candidate.scopeParentOf === "function") resolvedParent = candidate.scopeParentOf as (value: any) => any;
            if (typeof candidate.scopeChainOf === "function") resolvedChain = candidate.scopeChainOf as (value: any) => any[];
            return;
          }
        }
      } catch {
        /* 宿主没有 loader / dsh-scope：调用方退回无参 schemas() */
      }
    })();
    return pending;
  };
  return {
    ready: ensure,
    scopeOf(agentCtx: any): any | undefined {
      if (resolved === undefined) return undefined;
      try {
        return resolved(agentCtx);
      } catch {
        return undefined;
      }
    },
    scopeParentOf(key: any): any | undefined {
      if (resolvedParent === undefined) return undefined;
      try {
        return resolvedParent(key);
      } catch {
        return undefined;
      }
    },
    scopeChainOf(key: any): any[] | undefined {
      if (resolvedChain === undefined) return undefined;
      try {
        return resolvedChain(key);
      } catch {
        return undefined;
      }
    },
  };
}
