/**
 * 宿主 `ctx.tools` 服务跨版本适配（DSH 0.2.x / 0.3.0）。
 *
 * 0.2.x 的公开读取接口是 `tools.schemas(scope?)`（返回投影后的
 * `{name, description, parameters}`）；0.3.0 删除了 `schemas()` / `view()` /
 * `definitions()`，改为：
 *
 *   - `tools.getAll(scope?)`：返回 scope 可见的 `ToolDefinition[]`（原生根返回
 *     可见工具，PTC 根只返回 `run_code`）；未传 scope 读 unscoped 根视图；
 *   - `tools.get(name, scope?)`：单工具查询；
 *   - `tools.layers` 仍是运行时字段（`global` + `chainLayers(scope)`），可用于
 *     **restrict 之前**的注册表枚举（0.2.x / 0.3.0 形状一致，但 Table 值形状
 *     不同：0.2.x 是 `{definition}`，0.3.0 直接是 `ToolDefinition`）。
 *
 * 本模块只做形状归一与调用分发：读失败 / 方法缺失返回 `undefined`（`try*`）
 * 或抛错（`read*`）由调用方决定告警与降级，绝不把新 API 的 0.3 形状泄露给
 * 上层（`ToolDefinition` 里的 `execute` / `output` 不进 RPC / UI）。
 *
 * @module dsh-capability-settings/shared/tools-api
 */

/** 上层使用的工具 schema 投影（与 0.2.x `schemas()` 的元素形状一致）。 */
export interface ToolSchemaView {
  name?: unknown;
  description?: unknown;
  parameters?: unknown;
}

/** 宿主 tools 服务是否提供任一版本的读取接口。 */
export function supportsToolSchemas(service: any): boolean {
  return typeof service?.schemas === "function" || typeof service?.getAll === "function";
}

/** 把 0.2.x 投影 / 0.3.0 `ToolDefinition` 归一成上层使用的 schema 投影。 */
export function projectToolSchema(raw: any): ToolSchemaView {
  if (raw === null || typeof raw !== "object") return { name: raw };
  const out: ToolSchemaView = {};
  if ("name" in raw) out.name = raw.name;
  if (raw.description !== undefined) out.description = raw.description;
  if (raw.parameters !== undefined) out.parameters = raw.parameters;
  return out;
}

/**
 * 读取工具 schema 列表（可抛错）。
 *
 * - `scope === undefined`：读全局 / unscoped 视图；
 * - `scope !== undefined`：读该 scope 的可见视图（0.2.x `schemas(scope)` /
 *   0.3.0 `getAll(scope)`）；
 * - 两代接口都缺失：返回 `undefined`；
 * - 返回值不是数组：返回 `undefined`（由调用方按「形状异常」处理）。
 */
export function readToolSchemas(service: any, scope?: unknown): ToolSchemaView[] | undefined {
  if (service === null || service === undefined) return undefined;
  let raw: unknown;
  if (typeof service.schemas === "function") {
    raw = scope === undefined ? service.schemas() : service.schemas(scope);
  } else if (typeof service.getAll === "function") {
    raw = scope === undefined ? service.getAll() : service.getAll(scope);
  } else {
    return undefined;
  }
  if (!Array.isArray(raw)) return undefined;
  return raw.map(projectToolSchema);
}

/** {@link readToolSchemas} 的静默版：任何异常 / 形状不符都返回 `undefined`。 */
export function tryToolSchemas(service: any, scope?: unknown): ToolSchemaView[] | undefined {
  try {
    return readToolSchemas(service, scope);
  } catch {
    return undefined;
  }
}

/**
 * 读取某个 agent 作用域**当前可见**的工具 schema（restrict 之后）。
 *
 * 0.2.x 必须在 `schemas` 的可选 scope 与无参全局视图间保持严格区分：scope key
 * 解析失败时调用方原本就退回无参 `schemas()`（见 `shared/host-scope.ts`）。
 * 0.3.0 的 `getAll(scope)` 接受 Agent 作为 viewing scope，因此 scope key 解析
 * 失败时允许用 `fallbackScope`（真实 agent）兜底，避免误读 unscoped 全局视图。
 */
export function readScopedToolSchemas(
  service: any,
  scope: unknown,
  fallbackScope?: unknown,
): ToolSchemaView[] | undefined {
  if (typeof service?.schemas === "function") return readToolSchemas(service, scope);
  if (typeof service?.getAll === "function") {
    const viewScope = scope !== undefined ? scope : fallbackScope;
    return readToolSchemas(service, viewScope);
  }
  return undefined;
}

/** `readScopedToolSchemas` 的静默版。 */
export function tryScopedToolSchemas(
  service: any,
  scope: unknown,
  fallbackScope?: unknown,
): ToolSchemaView[] | undefined {
  try {
    return readScopedToolSchemas(service, scope, fallbackScope);
  } catch {
    return undefined;
  }
}

/**
 * 一行工具 schema 数组的形状描述（诊断用；兼容两代接口）。
 */
export function toolSchemaOrder(service: any): "schemas" | "getAll" | undefined {
  if (typeof service?.schemas === "function") return "schemas";
  if (typeof service?.getAll === "function") return "getAll";
  return undefined;
}
