/**
 * 自动归属（resolver）的共享类型与缓存文件契约。
 *
 * 设计：`docs/architecture/plugin-attribution-auto.md` §4.3 / §7 / §8
 * （字段名是契约，不得改名）。
 *
 * @module dsh-capability-settings/tools/attribution/types
 */
/**
 * 当前缓存版本。
 *
 * v3：丢弃 <3 的 `runtime` / `interceptors`。v2 的运行时归属可能被
 * `tools/change` 监听顺序污染（本机 `dsh-trace-inspect/desc-inject` 在监听里
 * 读 tools 服务，导致 `rw_*` 被记到 trace-inspect 名下）；`packages` 扫描结果
 * 继续复用，省一次全量扫描。
 *
 * v4：丢弃 <4 中 v3 的 `runtime` / `interceptors`。v3 只修正了 prepend 顺序，
 * 但插件一次批量注册多个工具（如 dsh-commander 10 个 commander_*）时，第一次
 * 捕获之后监听方（trace-inspect desc-inject）读 tools 会覆盖「本宏任务最近一次
 * 访问」身份，后续几次注册仍会记到监听方名下；且旧缓存跨插件升级不失效。
 * v4 迁移保留 `packages`（随后按 version/mtime 重扫变化包），runtime 重新学习。
 */
export const TOOL_ATTRIBUTION_CACHE_VERSION = 4;
/** 缓存文件名。 */
export const TOOL_ATTRIBUTION_CACHE_FILE = "tool-attribution.json";
