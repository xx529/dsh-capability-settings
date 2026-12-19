/**
 * 运行时探测：**不是本插件配置文件**里的 MCP 实例（其它插件 / profile 注入）。
 *
 * 这类实例有三种存在形态，本模块都尝试识别：
 *
 *  1. **loader 条目**：profile 的 `cordis.patch.yml` 里 `insert:` 的
 *     `@deepseek-ai/dsh-mcp-client` 条目（cordis loader 的 entry tree）。可直接读
 *     `entry.options.id / name / config`，来源标为条目 id。
 *  2. **动态 fiber**：别的插件在自己的 `apply()` 里 `ctx.plugin(await loader.import(
 *     '@deepseek-ai/dsh-mcp-client'), config)` 挂的实例（例如 `dsh-to-figma` 挂的
 *     `figma`）。这类**不在 loader 条目里**，只能从 cordis 的插件注册表反推：
 *     `ctx.registry` 是「map-like inspection over active plugin callbacks」
 *     （每个 `Plugin.Runtime` 有 `name` 与 `fibers`），而 `Fiber.name` 的语义是
 *     「inherited from the nearest named ancestor」——因此该 fiber 的 `name`
 *     就是**注入它的插件**，这正是"来源插件"。
 *  3. **工具命名空间（R4 新增）**：插件**直接** `ctx.tools.register` 注册
 *     `mcp__<ns>__*`、却没有 mcp-client 实例（本机活例 `dsh-to-figma` 的
 *     `figma`）。两条实例发现路径都看不到它，只能从**全局工具视图**反推：
 *     `mcp__<ns>__*` 出现但没有任何实例 ⇒ 合成一条 `origin:"namespace"` 的
 *     外部行（无 `config`、`synthesized:true`）。
 *
 * 三条路都是**只读**的：不修改任何注册表、不挂载/卸载任何东西。任何一步失败都
 * 静默降级（识别不到就少一条信息），绝不影响面板其它功能。
 *
 * @module dsh-capability-settings/mcp/runtime
 */

import { attributeMcpNamespace } from "../shared/plugin-attribution.js";
import { parseMcpToolName } from "./usage.js";
import { isHostOwnedPackage, isHostOwnedSource } from "../shared/host-injected.js";
import { tryToolSchemas } from "../shared/tools-api.js";
import { rootContextOf } from "../shared/context-root.js";

/** 桥接层包名（loader 条目 name / fiber runtime name 都按它匹配）。 */
const BRIDGE_PACKAGE = "dsh-mcp-client";

/** 从运行时发现的一个注入实例（字段都可能缺失，取决于发现路径）。 */
export interface InjectedMcpInstance {
  /** 桥接层实例的 serverName（工具命名空间 `mcp__<serverName>__*` 的那段）。 */
  serverName: string;
  /** 来源：注入它的插件显示名 / loader 条目 id；识别不到时缺省。 */
  source?: string;
  /**
   * 发现路径：loader 条目 / 动态 fiber / 工具命名空间合成。
   *
   * `"namespace"` = 没有 mcp-client 实例、由全局工具视图合成的行（R4）。
   */
  origin: "entry" | "fiber" | "namespace";
  /** 桥接层配置原样（`{transport, serverName, command, args, env, url, headers…}`）。 */
  config?: Record<string, unknown>;
  /**
   * true = 注入方是宿主（`@deepseek-ai/*` 包 / 宿主 fiber）：只读展示，不可开关。
   * 识别不到来源时缺省（保持旧的可开关行为）。
   */
  hostInjected?: boolean;
}

/** 是否像 `@deepseek-ai/dsh-mcp-client` 这个桥接层。 */
function isBridgeName(value: unknown): boolean {
  return typeof value === "string" && value.includes(BRIDGE_PACKAGE);
}

/** 把 `DisposableList` / Set / 数组等统一成可遍历数组（失败给空数组）。 */
function toArray<T>(value: unknown): T[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value as T[];
  try {
    if (typeof (value as Iterable<T>)[Symbol.iterator] === "function") return [...(value as Iterable<T>)];
  } catch {
    /* 不可遍历：放弃 */
  }
  return [];
}

/** 读取 fiber 上挂载时的配置（不同 cordis 版本字段名略有差异，逐个兜底）。 */
function fiberConfig(fiber: any): Record<string, unknown> | undefined {
  for (const candidate of [fiber?.config, fiber?._config, fiber?.runtime?.config]) {
    if (candidate !== null && typeof candidate === "object" && typeof (candidate as { serverName?: unknown }).serverName === "string") {
      return candidate as Record<string, unknown>;
    }
  }
  return undefined;
}

/**
 * 扫 cordis 插件注册表，找出**动态挂载**的 mcp-client fiber。
 *
 * `ctx.registry` 在 cordis 里是 `ctx.registry`（RegistryService，Map-like）；每个
 * `Plugin.Runtime` 带 `name` 和 `fibers`。我们只认 runtime.name 含
 * `dsh-mcp-client` 的记录，再逐个 fiber 读配置里的 `serverName`。
 */
export function scanInjectedMcpFibers(ctx: any): InjectedMcpInstance[] {
  const found: InjectedMcpInstance[] = [];
  let runtimes: unknown[] = [];
  try {
    const registry = rootContextOf(ctx)?.registry ?? ctx?.registry;
    if (registry === undefined) return found;
    runtimes = typeof (registry as Map<unknown, unknown>).values === "function" ? toArray((registry as Map<unknown, unknown>).values()) : toArray(registry);
  } catch {
    return found;
  }
  for (const runtime of runtimes) {
    const record = runtime as { name?: unknown; fibers?: unknown };
    if (!isBridgeName(record?.name)) continue;
    for (const fiber of toArray<any>(record?.fibers)) {
      const config = fiberConfig(fiber);
      const serverName = config?.serverName;
      if (typeof serverName !== "string" || serverName.length === 0) continue;
      // Fiber.name = 继承自最近具名祖先的插件显示名 → 注入方；若它就是桥接层本身
      // （例如宿主直接以 root 挂载、没有具名祖先），则视为来源未知。
      const name = typeof fiber?.name === "string" ? fiber.name : undefined;
      found.push({
        serverName,
        origin: "fiber",
        ...(name !== undefined && !isBridgeName(name) ? { source: name } : {}),
        ...(isHostOwnedSource(name) ? { hostInjected: true } : {}),
        config,
      });
    }
  }
  return found;
}

/**
 * 扫 cordis loader 的条目目录，找出 `insert:` 进 profile 的 mcp-client 条目。
 *
 * 只读：`ctx.loader.entries()` 是 cordis Loader 的公开方法（「Service that owns a
 * loader entry tree and imports configured plugins」）。条目 `options.id` 作为来源
 * 文案（如 `mcp-figma`），`options.config` 即桥接层配置。
 */
export function scanInjectedMcpEntries(ctx: any): InjectedMcpInstance[] {
  const found: InjectedMcpInstance[] = [];
  try {
    const loader = ctx?.loader ?? ctx?.get?.("loader");
    if (typeof loader?.entries !== "function") return found;
    for (const entry of toArray<any>(loader.entries())) {
      const options = entry?.options;
      if (options === undefined || options.disabled === true) continue;
      if (!isBridgeName(options.name)) continue;
      const config = options.config;
      const serverName = config?.serverName;
      if (typeof serverName !== "string" || serverName.length === 0) continue;
      const id = typeof options.id === "string" ? options.id : undefined;
      const fiberName = entry?.ctx?.fiber?.name ?? entry?.fiber?.name;
      found.push({
        serverName,
        origin: "entry",
        ...(id !== undefined ? { source: id } : {}),
        ...(isHostOwnedSource(fiberName) ? { hostInjected: true } : {}),
        config,
      });
    }
  } catch {
    /* loader 不可用：只靠 fiber 扫描 */
  }
  return found;
}

/**
 * 扫全局工具视图，找出**没有 mcp-client 实例**的 `mcp__<ns>__*` 命名空间（R4）。
 *
 * 这是第三条发现路径：插件可以自己 `ctx.tools.register(createMcpToolDefinition(...))`
 * 注册 `mcp__<ns>__*`（本机 `dsh-to-figma` 的 `figma`），此时没有实例、没有配置，
 * 前两条路径都看不到它，但它的工具确实在全局视图里。
 *
 * 只读：全局工具视图（0.2.x `schemas()` / 0.3.0 `getAll()`，与 `mcp/loader.ts`
 * 的取数口径一致）；任何异常静默降级为空数组。
 *
 * @param ctx 宿主插件上下文
 * @param exclude 已被 fiber / loader 条目 / 本插件配置占用的 serverName（不重复合成）
 */
export function scanInjectedMcpNamespaces(
  ctx: any,
  exclude: ReadonlySet<string>,
  resolveNamespace?: (namespace: string) => { display?: string; packageId?: string } | undefined,
): InjectedMcpInstance[] {
  const found: InjectedMcpInstance[] = [];
  const tools = rootContextOf(ctx)?.get?.("tools") ?? ctx?.get?.("tools");
  const schemas = tryToolSchemas(tools);
  if (schemas === undefined) return found;
  const namespaces = new Set<string>();
  for (const schema of schemas) {
    const name = schema?.name;
    const parsed = parseMcpToolName(typeof name === "string" ? name : "");
    if (parsed === undefined) continue;
    if (exclude.has(parsed.serverName)) continue;
    namespaces.add(parsed.serverName);
  }
  for (const serverName of [...namespaces].sort((left, right) => left.localeCompare(right))) {
    // 动态 resolver（T0' 运行时命名空间 / T2 包扫描 / 表兜底）；缺省退回人工表。
    const resolved = resolveNamespace?.(serverName);
    const display = resolved?.display ?? attributeMcpNamespace(serverName)?.display;
    // 命中宿主包（`@deepseek-ai/*`）→ 只读展示；无法识别保持旧行为。
    const hostInjected = isHostOwnedPackage(resolved?.packageId) || isHostOwnedPackage(display);
    // 命中 → source 直接放展示名（视图层据此出「插件 + 名称」两枚标签）；
    // 未命中 → 不带 source（视图层标「未识别」，不猜）。
    found.push({
      serverName,
      origin: "namespace",
      ...(display !== undefined ? { source: display } : {}),
      ...(hostInjected ? { hostInjected: true } : {}),
    });
  }
  return found;
}

/**
 * 三条发现路径的并集：fiber → loader 条目 → namespace（仅缺失名字）。
 *
 * 合并顺序保证「已有实例的命名空间不会被 namespace 路径覆盖」（方案 §7.2-5）。
 * 同一 serverName 优先保留 loader 条目那条（带来源 id）。
 */
export function scanInjectedMcpInstances(
  ctx: any,
  resolveNamespace?: (namespace: string) => { display?: string; packageId?: string } | undefined,
): Map<string, InjectedMcpInstance> {
  const merged = new Map<string, InjectedMcpInstance>();
  for (const instance of scanInjectedMcpFibers(ctx)) merged.set(instance.serverName, instance);
  for (const instance of scanInjectedMcpEntries(ctx)) {
    const previous = merged.get(instance.serverName);
    merged.set(instance.serverName, {
      ...instance,
      // 任一发现路径确认宿主注入 ⇒ 保持只读，不被后到路径覆盖掉。
      ...(previous?.hostInjected === true ? { hostInjected: true } : {}),
    });
  }
  for (const instance of scanInjectedMcpNamespaces(ctx, new Set(merged.keys()), resolveNamespace)) {
    const previous = merged.get(instance.serverName);
    merged.set(instance.serverName, {
      ...instance,
      ...(previous?.hostInjected === true ? { hostInjected: true } : {}),
    });
  }
  return merged;
}
