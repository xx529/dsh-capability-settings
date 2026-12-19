/**
 * Cordis 根上下文访问（兼容 Cordis 4.1 / 4.2）。
 *
 * - DSH 0.2.x（Cordis 4.1）通过 `ctx.root` 暴露应用根上下文；
 * - DSH 0.3.0（Cordis 4.2）移除 `ctx.root`：读取会抛
 *   `cannot get property "root" without inject`，改由
 *   `ctx[Context.root]`（即 `Symbol.for("cordis.root")`）返回根上下文。
 *
 * 本插件多处需要从插件/agent 的 scoped ctx 反查 root 侧的 `tools` / `registry`
 * 服务，必须走这里，禁止直接写 `ctx.root`（可选链也挡不住 getter 抛错）。
 *
 * @module dsh-capability-settings/shared/context-root
 */
/**
 * 取 `ctx` 所属的应用根上下文（版本安全）。
 *
 * 顺序：Cordis 4.2 symbol → 旧版 `ctx.root` → 退化为 `ctx` 本身（headless /
 * 测试替身等没有 root 概念的上下文，调用方仍可继续用 `ctx.get(...)`）。
 * 任何 getter 抛错都被吞掉并继续回退，绝不把「取 root 失败」抛给宿主。
 *
 * @param ctx 任意 Cordis 上下文（插件 ctx / agent ctx / 测试替身）
 * @returns 根上下文，或退化的 `ctx`；`ctx` 为空时返回 `undefined`
 */
export declare function rootContextOf(ctx: any): any;
