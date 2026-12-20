/**
 * T1/T2/T3 的静态侧：包根发现 + 源码字面量索引 + 名字相似度。
 *
 * 设计：`docs/architecture/plugin-attribution-auto.md` §6（T1/T2）与 §5 相似度阈值；
 * 证据 §3（本机 26 个第三方 bundle 扫描 0.46s / 23k 字面量，跳 artifacts 与大文件）。
 *
 * 安全：**只读文本、绝不执行**被测插件的代码；跳过 node_modules/artifacts/test
 * 与大文件；单包/总量 deadline 到点放弃（记 failures），不阻塞事件循环。
 *
 * @module dsh-capability-settings/tools/attribution/scan
 */

import { readdir, readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

import { normalizePackageId, SELF_PACKAGE } from "./unit-id.js";
import { isHostOwnedPackage } from "../../shared/host-injected.js";

/** 一个可扫描的插件包根。 */
export interface PackageRoot {
  /** 规范包名（= 候选 unit id）。 */
  packageId: string;
  /** 包根绝对路径（只在内存使用，**不写缓存**）。 */
  dir: string;
  version: string;
  mtimeMs: number;
  /**
   * 包 `package.json` 的 `description`（additive）。
   *
   * 只留在内存（不写缓存），用于 Tools 单元的「插件用途」描述；与 version
   * 同一次读取，因此即使包源码扫描超时失败也仍然可用。
   */
  description?: string;
  /**
   * true = 宿主包（`@deepseek-ai/*`）。
   *
   * 宿主包也会被扫描：它们的工具不进入普通插件归属，而是单独索引为
   * 「宿主注入」单元（只读展示、不可开关）。扫描范围仍只取 loader 条目，
   * 不扫 profile 依赖全集。
   */
  host?: boolean;
}

/** 扫描限额（D8 性能预算）。 */
export interface ScanLimits {
  /** 单文件字节上限。 */
  fileBytes: number;
  /** 单包文件数上限。 */
  filesPerPackage: number;
  /** 单包 deadline（毫秒）。 */
  deadlineMs: number;
  /** 单包累计读入字节上限。 */
  totalBytes: number;
}

/** 默认限额（证据 §3.2 / §10 R6）。 */
export const DEFAULT_SCAN_LIMITS: ScanLimits = {
  fileBytes: 2 * 1024 * 1024,
  filesPerPackage: 3000,
  deadlineMs: 300,
  totalBytes: 64 * 1024 * 1024,
};

/** 扫描产物（可写入缓存；不含绝对路径）。 */
export interface PackageScanResult {
  version: string;
  mtimeMs: number;
  literals: string[];
  namespaceHints: string[];
  /**
   * 工具**定义点**的 name 字面量（`defineTool({name})` / `ctx.tools.register({name})` /
   * `new PtcToolRegistry(…, {name})`）。
   *
   * 普通 literals 把 UI / 文档 / API 目录里的同名提及也算进去；官方工具名往往同时
   * 出现在别的官方包（聊天视图按名字分图标、typert API 说明…），于是「字面量唯一」
   * 判不出来。这里只收定义点，供宿主包归属在 literals 多候选时消歧（旧缓存没有
   * 这个字段，refresh 会为宿主包补扫一次）。
   */
  definitionNames?: string[];
}

/** 扫描汇总。 */
export interface ScanReport {
  packages: Map<string, PackageScanResult>;
  files: number;
  bytes: number;
  ms: number;
  /** 包名 → 失败原因（超时/读失败；诊断）。 */
  failures: Record<string, string>;
}

/** 宿主/框架包：永不作为插件归属（app.asar 与 profile 内的 @deepseek-ai/* 包）。 */
export function isHostPackage(packageId: string): boolean {
  const id = normalizePackageId(packageId);
  return id.startsWith("@deepseek-ai/") || id === "dsh-mcp-client" || id === SELF_PACKAGE;
}

/** 扫描时跳过的目录名（测试/构建产物/嵌套依赖）。 */
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".hg",
  "artifacts",
  "artifact",
  "test",
  "tests",
  "__tests__",
  "coverage",
  ".cache",
  ".turbo",
  ".venv",
  "venv",
]);

/** 只扫这些扩展名（设计：.js/.mjs/.cjs；.d.ts 天然不在内）。 */
const SCAN_EXTENSIONS = [".js", ".mjs", ".cjs"];

/** 源码字面量正则（证据 §13 参数：长度 3–64 的普通标识符形态）。 */
const LITERAL_PATTERN = /["'`]([A-Za-z][A-Za-z0-9_.\-]{2,63})["'`]/g;

/** `mcp__<ns>__` 命名空间字面量。 */
const NAMESPACE_PATTERN = /^mcp__([A-Za-z0-9_-]+)__/;

/** 文件名是否要扫描。 */
function shouldScanFile(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower.endsWith(".d.ts") || lower.endsWith(".d.mts") || lower.endsWith(".d.cts")) return false;
  return SCAN_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** 让出事件循环（避免大扫描阻塞 RPC）。 */
function yieldLoop(): Promise<void> {
  return new Promise((wait) => setImmediate(wait));
}

/** baseUrl（URL 或路径）→ 文件系统路径；不可用时 undefined。 */
function baseUrlToPath(baseUrl: unknown): string | undefined {
  if (typeof baseUrl !== "string" || baseUrl.length === 0) return undefined;
  let value = baseUrl.trim();
  if (value.startsWith("file://")) {
    try {
      value = decodeURIComponent(new URL(value).pathname);
    } catch {
      return undefined;
    }
  }
  if (!value.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(value)) return undefined;
  return value;
}

/** 读包根下的 package.json（version + description；读失败给 "unknown"/undefined）。 */
async function readPackageMeta(dir: string): Promise<{ version: string; description?: string }> {
  try {
    const raw = await readFile(join(dir, "package.json"), "utf8");
    const parsed = JSON.parse(raw) as { version?: unknown; description?: unknown };
    const version = typeof parsed.version === "string" && parsed.version.length > 0 ? parsed.version : "unknown";
    const description =
      typeof parsed.description === "string" && parsed.description.trim().length > 0
        ? parsed.description.trim()
        : undefined;
    return description !== undefined ? { version, description } : { version };
  } catch {
    return { version: "unknown" };
  }
}

/** 目录 mtime（探测不到 0；用于缓存失效键）。 */
async function readDirMtime(dir: string): Promise<number> {
  try {
    const info = await stat(dir);
    return typeof info.mtimeMs === "number" ? Math.trunc(info.mtimeMs) : 0;
  } catch {
    return 0;
  }
}

/**
 * 发现可扫描的包根（内部实现；`hostOnly` 区分宿主包 / 第三方插件）。
 *
 * 首选宿主 `pluginPackages.packageOf(name, baseUrl)?.dir`（官方消费范例
 * `dsh-tool-cordis`）；拿不到的条目回退 `createRequire(baseUrl).resolve.paths(name)`
 * 探测；仍拿不到 → 跳过该包（仅 T0/T3 覆盖）。
 *
 * - `hostOnly=false`：第三方插件包（排除自身 / mcp 桥接 / `@deepseek-ai/*`）；
 * - `hostOnly=true`：只收 `@deepseek-ai/*` 宿主包，用于「宿主注入」只读单元。
 */
async function resolveRoots(ctx: any, hostOnly: boolean): Promise<PackageRoot[]> {
  const roots = new Map<string, PackageRoot>();
  let entries: any[] = [];
  try {
    const loader = ctx?.loader ?? ctx?.get?.("loader");
    if (typeof loader?.entries === "function") {
      const raw = loader.entries();
      entries = Array.isArray(raw) ? raw : typeof raw?.[Symbol.iterator] === "function" ? [...raw] : [];
    }
  } catch {
    entries = [];
  }
  let packages: any;
  try {
    packages = ctx?.get?.("pluginPackages");
  } catch {
    packages = undefined;
  }
  const requireFrom = (baseUrl: string): NodeRequire | undefined => {
    const path = baseUrlToPath(baseUrl);
    if (path === undefined) return undefined;
    try {
      const anchor = path.endsWith("/") || /[\\/]$/.test(path) ? join(path, "package.json") : path;
      return createRequire(anchor);
    } catch {
      return undefined;
    }
  };
  for (const entry of entries) {
    const name = typeof entry?.options?.name === "string" ? entry.options.name : "";
    if (name.length === 0) continue;
    const packageId = normalizePackageId(name);
    const host = isHostOwnedPackage(packageId);
    if (host !== hostOnly) continue;
    // 自身 / mcp 桥接层没有面板工具：无论哪种模式都跳过。
    if (!host && isHostPackage(packageId)) continue;
    if (roots.has(packageId)) continue;
    const baseUrl: unknown = entry?.ctx?.baseUrl ?? entry?.baseUrl ?? entry?.options?.baseUrl;
    let dir: string | undefined;
    try {
      const found = typeof packages?.packageOf === "function" ? packages.packageOf(name, baseUrl) : undefined;
      if (typeof found?.dir === "string" && found.dir.length > 0) dir = found.dir;
    } catch {
      dir = undefined;
    }
    if (dir === undefined) {
      const req = requireFrom(typeof baseUrl === "string" ? baseUrl : "");
      try {
        const paths = req?.resolve.paths(name) ?? [];
        for (const nodeModules of paths) {
          const candidate = join(nodeModules, name);
          try {
            await stat(candidate);
            dir = candidate;
            break;
          } catch {
            /* 继续找 */
          }
        }
      } catch {
        /* 解析失败：跳过该包 */
      }
    }
    if (dir === undefined) continue;
    const meta = await readPackageMeta(dir);
    roots.set(packageId, {
      packageId,
      dir: resolve(dir),
      version: meta.version,
      mtimeMs: await readDirMtime(dir),
      ...(meta.description !== undefined ? { description: meta.description } : {}),
      ...(host ? { host: true } : {}),
    });
  }
  return [...roots.values()];
}

/**
 * 发现可扫描的第三方插件包根（D6）。
 *
 * 自身包与宿主包（`@deepseek-ai/*`）一律排除；宿主包另见
 * {@link resolveHostPackageRoots}。
 */
export async function resolvePackageRoots(ctx: any): Promise<PackageRoot[]> {
  return resolveRoots(ctx, false);
}

/**
 * 发现宿主包根（`@deepseek-ai/*`，只读识别用）。
 *
 * 只从 loader 条目里取，不扫 profile 依赖全集；宿主包的工具会单独索引为
 * 「宿主注入」单元，不参与第三方插件归属 / 相似度。
 */
export async function resolveHostPackageRoots(ctx: any): Promise<PackageRoot[]> {
  return resolveRoots(ctx, true);
}

/** 递归收集一个包根下的待扫文件（跳过 SKIP_DIRS）。 */
async function collectFiles(dir: string, out: string[], filesLimit: number): Promise<void> {
  if (out.length >= filesLimit) return;
  let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= filesLimit) return;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await collectFiles(full, out, filesLimit);
      continue;
    }
    if (entry.isFile() && shouldScanFile(entry.name)) out.push(full);
  }
}

/** 从源码文本提取字面量（纯字符串正则，不执行代码）。 */
export function extractLiterals(source: string): { literals: string[]; namespaces: string[] } {
  const literals = new Set<string>();
  const namespaces = new Set<string>();
  LITERAL_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LITERAL_PATTERN.exec(source)) !== null) {
    const value = match[1] ?? "";
    literals.add(value);
    const ns = NAMESPACE_PATTERN.exec(value)?.[1];
    if (ns !== undefined && ns.length > 0) namespaces.add(ns);
  }
  return { literals: [...literals], namespaces: [...namespaces] };
}

/**
 * 提取工具**定义点**的 name（只认定义调用里的 name 字面量，不认 UI / 文档提及）：
 *   - `defineTool({ name: "x", description: … })`
 *   - `ctx.tools.register({ name: "x", description: … })`
 *   - `new PtcToolRegistry(ctx, { name: "x", description: … })`（rc3 dsh-cua 的 cua_run_code）
 *
 * name 之后最多 160 字符内必须有另一个工具定义字段（description/parameters/execute…），
 * 且 name 之前紧邻上述调用点（最多 260 字符上下文）。纯字符串正则、不执行代码；
 * 误判只会让该名字多一个「定义点候选」——候选不唯一时不猜（仍回落后续层）。
 */
export function extractDefinitionNames(source: string): string[] {
  const names = new Set<string>();
  const pattern = /\bname\s*:\s*(['"`])([A-Za-z_][A-Za-z0-9_]{2,63})\1\s*,\s*[\s\S]{0,160}?\b(?:description|parameters|execute|guidance|output|host)\s*:/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const name = match[2] ?? "";
    if (name.length === 0) continue;
    const before = source.slice(Math.max(0, match.index - 260), match.index);
    const isDefinition =
      /defineTool\s*\(\s*\{?\s*$/.test(before) ||
      /(?:\.|\)\s*)register\s*\(\s*\{\s*$/.test(before) ||
      /new\s+PtcToolRegistry\s*\([^{}]{0,160}\{\s*$/.test(before);
    if (isDefinition) names.add(name);
  }
  return [...names];
}

/**
 * 扫描一个包（异步、限额、让出事件循环）。返回 undefined = 超时/失败。
 */
export async function scanPackage(
  root: PackageRoot,
  limits: ScanLimits = DEFAULT_SCAN_LIMITS,
): Promise<PackageScanResult | undefined> {
  const startedAt = Date.now();
  const files: string[] = [];
  await collectFiles(root.dir, files, limits.filesPerPackage);
  const literals = new Set<string>();
  const namespaces = new Set<string>();
  const definitionNames = new Set<string>();
  let bytes = 0;
  for (let index = 0; index < files.length; index += 1) {
    if (Date.now() - startedAt > limits.deadlineMs || bytes > limits.totalBytes) return undefined;
    if (index % 20 === 0) await yieldLoop();
    const file = files[index];
    if (file === undefined) continue;
    try {
      const info = await stat(file);
      if (info.size > limits.fileBytes) continue;
      const source = await readFile(file, "utf8");
      bytes += source.length;
      const found = extractLiterals(source);
      for (const literal of found.literals) literals.add(literal);
      for (const namespace of found.namespaces) namespaces.add(namespace);
      for (const name of extractDefinitionNames(source)) definitionNames.add(name);
    } catch {
      /* 单文件读失败：忽略 */
    }
  }
  return {
    version: root.version,
    mtimeMs: root.mtimeMs,
    literals: [...literals],
    namespaceHints: [...namespaces],
    definitionNames: [...definitionNames],
  };
}

/** 批量扫描（串行；单包超时记 failures）。 */
export async function scanPackages(
  roots: readonly PackageRoot[],
  limits: ScanLimits = DEFAULT_SCAN_LIMITS,
  logger?: { warn?: (message: string) => void },
): Promise<ScanReport> {
  const startedAt = Date.now();
  const packages = new Map<string, PackageScanResult>();
  const failures: Record<string, string> = {};
  let files = 0;
  let bytes = 0;
  for (const root of roots) {
    try {
      const result = await scanPackage(root, limits);
      if (result === undefined) {
        failures[root.packageId] = "deadline-or-size-limit";
        logger?.warn?.(`capability-panel: 归属扫描超时/超限，跳过 ${root.packageId}`);
        continue;
      }
      packages.set(root.packageId, result);
      files += result.literals.length;
    } catch (error) {
      failures[root.packageId] = String(error);
    }
  }
  return { packages, files, bytes, ms: Date.now() - startedAt, failures };
}

/** 名字分词（小写、按非字母数字切、去停用词/过短 token）。 */
const STOPWORDS = new Set(["dsh", "plugin", "plugins", "tool", "tools", "mcp", "manager", "local", "npm", "the", "and", "for", "with", "lib", "src", "index", "main"]);

/** 分词。 */
export function tokenizeName(value: string): string[] {
  const lower = value.toLowerCase();
  const stripped = lower.startsWith("@") && lower.includes("/") ? lower.slice(lower.indexOf("/") + 1) : lower;
  const tokens = stripped.split(/[^a-z0-9]+/gu).filter((token) => token.length >= 2 && !STOPWORDS.has(token));
  return [...new Set(tokens)];
}

/**
 * T3 相似度：包名 token ∩ 工具名 token / min(token 数)。
 *
 * 阈值由 resolver 决定（设计：score ≥0.5 且 margin ≥0.3 才采用）。
 */
export function similarityScore(packageId: string, toolName: string): number {
  const packageTokens = tokenizeName(packageId);
  const toolTokens = tokenizeName(toolName);
  if (packageTokens.length === 0 || toolTokens.length === 0) return 0;
  let overlap = 0;
  for (const token of packageTokens) if (toolTokens.includes(token)) overlap += 1;
  return overlap / Math.min(packageTokens.length, toolTokens.length);
}

/** 计算最佳/次佳相似度（供 margin 判定）。 */
export function rankSimilarity(
  packageIds: Iterable<string>,
  toolName: string,
): Array<{ packageId: string; score: number }> {
  const ranked: Array<{ packageId: string; score: number }> = [];
  for (const packageId of packageIds) {
    if (isHostPackage(packageId)) continue;
    const score = similarityScore(packageId, toolName);
    if (score > 0) ranked.push({ packageId, score });
  }
  ranked.sort((a, b) => b.score - a.score || a.packageId.localeCompare(b.packageId));
  return ranked;
}

/** 包名归一工具（re-export 方便调用方一处 import）。 */
export { normalizePackageId };
