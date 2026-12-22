/**
 * Prompt 域的路径解析：**按宿主 `@deepseek-ai/dsh-agent-instructions` 的语义**
 *（不是本插件其它域的「项目根 = 工作区目录本身」语义）。
 *
 * 关键差异（实现时不要换成 `shared/project-root.ts`）：
 *
 *   - 项目根从会话 cwd **向上找第一个含 `.git` 的目录**，找不到才回落 cwd；
 *   - 指令链 = 项目根 → cwd 的**每一级目录**（含端点）；
 *   - 全局根只有两处：`$DSH_HOME/AGENTS.md`（默认 `~/.dsh`）与
 *     `$DSH_AGENTS_HOME/AGENTS.md`（默认 `~/.agents`）；不做 `~/.claude` 兼容。
 *
 * @module dsh-capability-settings/prompt/paths
 */
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { resolveDshHome } from "@deepseek-ai/dsh-home-paths";
import { pluginStorageFile } from "../shared/storage-paths.js";
/** 宿主默认的项目根标记。 */
export const PROMPT_ROOT_MARKERS = [".git"];
/** 每层目录的基础候选（顺序即宿主顺序）。 */
export const PROMPT_BASE_CANDIDATES = ["AGENTS.md", "CLAUDE.md"];
/** 每层目录的本地覆盖候选（在基础候选之后）。 */
export const PROMPT_LOCAL_CANDIDATES = ["AGENTS.local.md", "CLAUDE.local.md"];
/** 所有候选文件名（用于虚拟 fs 的「未启用即不可见」判断）。 */
export const PROMPT_ALL_CANDIDATES = [...PROMPT_BASE_CANDIDATES, ...PROMPT_LOCAL_CANDIDATES];
/** 全局指令文件名（宿主固定为 AGENTS.md，与候选配置无关）。 */
export const PROMPT_GLOBAL_FILE = "AGENTS.md";
/** 插件数据目录名（与包名一致）。 */
export const PROMPT_DATA_DIR_NAME = "dsh-capability-settings";
/** 策略文件名。 */
export const PROMPT_POLICY_FILE_NAME = "prompt-policy.json";
/** 冻结清单文件名。 */
export const PROMPT_MANIFESTS_FILE_NAME = "prompt-manifests.json";
/** 展开 `~` / `~/` / `~\`。 */
function expandHome(path) {
    if (path === "~")
        return homedir();
    if (path.startsWith("~/") || path.startsWith("~\\"))
        return join(homedir(), path.slice(2));
    return path;
}
/**
 * 与宿主 `rootDisplay` 同构：默认根显示 `~/<name>`，显式配置显示 `$ENV`。
 */
function rootDisplay(resolved, defaultRoot, defaultDisplay, envName) {
    return resolve(resolved) === resolve(defaultRoot) ? defaultDisplay : `$${envName}`;
}
/**
 * 解析宿主语义的 dsh home / agents home。
 *
 * @param dshHomeOverride 显式覆盖（测试用；manager 不传）
 * @param agentsHomeOverride 显式覆盖（测试用；manager 不传）
 * @returns 绝对路径 + 显示形式
 */
export function resolvePromptHomes(dshHomeOverride, agentsHomeOverride) {
    const dshHome = resolveDshHome(dshHomeOverride);
    const agentsHome = resolve(expandHome(agentsHomeOverride ?? process.env.DSH_AGENTS_HOME ?? join(homedir(), ".agents")));
    return {
        dshHome,
        dshHomeDisplay: rootDisplay(dshHome, join(homedir(), ".dsh"), "~/.dsh", "DSH_HOME"),
        agentsHome,
        agentsHomeDisplay: rootDisplay(agentsHome, join(homedir(), ".agents"), "~/.agents", "DSH_AGENTS_HOME"),
    };
}
/**
 * 从 cwd 向上找第一个含项目根标记的目录（宿主 `findProjectRoot` 同语义）。
 *
 * @param cwd 会话工作目录（绝对路径）
 * @param markers 标记名（缺省 `.git`）
 * @returns 项目根绝对路径；找不到回落 cwd
 * @throws 标记探测遇到 EACCES 等非「不存在」错误时抛出（与宿主一致，不猜祖先）
 */
export async function findInstructionProjectRoot(cwd, markers = PROMPT_ROOT_MARKERS) {
    let current = resolve(cwd);
    for (;;) {
        for (const marker of markers) {
            try {
                await stat(join(current, marker));
                return current;
            }
            catch (error) {
                const code = error.code;
                if (code === "ENOENT" || code === "ENOTDIR")
                    continue;
                throw error;
            }
        }
        const parent = dirname(current);
        if (parent === current)
            return resolve(cwd);
        current = parent;
    }
}
/**
 * 构造「项目根 → cwd」的目录链（从宽泛到具体，含两端）。
 *
 * @param root 项目根绝对路径
 * @param cwd 会话工作目录绝对路径
 * @returns 目录绝对路径列表
 */
export function instructionDirectoryChain(root, cwd) {
    const chain = [];
    let current = resolve(cwd);
    const target = resolve(root);
    while (current !== target) {
        chain.push(current);
        const parent = dirname(current);
        if (parent === current)
            break;
        current = parent;
    }
    chain.push(target);
    return chain.reverse();
}
/** 宿主默认渲染配置（当拿不到 baselineIdentity 时退化使用）。 */
export function defaultRenderConfig(projectRoot) {
    return {
        projectRoot,
        projectRootMarkers: [...PROMPT_ROOT_MARKERS],
        instructionFileCandidates: [...PROMPT_BASE_CANDIDATES],
        localInstructionFileCandidates: [...PROMPT_LOCAL_CANDIDATES],
        maxBytes: 65536,
        maxSourceBytes: 1048576,
    };
}
/**
 * 全局根的候选（两处固定文件，仅当文件存在时进入列表）。
 *
 * @param homes 宿主语义 home
 * @returns 候选列表（顺序：dsh home → agents home）
 */
export function globalPromptCandidates(homes) {
    return [
        {
            id: join(homes.dshHome, PROMPT_GLOBAL_FILE),
            path: join(homes.dshHome, PROMPT_GLOBAL_FILE),
            displayPath: `${homes.dshHomeDisplay}/${PROMPT_GLOBAL_FILE}`,
            directory: homes.dshHome,
            name: PROMPT_GLOBAL_FILE,
            scope: "user-global",
            kind: "base",
        },
        {
            id: join(homes.agentsHome, PROMPT_GLOBAL_FILE),
            path: join(homes.agentsHome, PROMPT_GLOBAL_FILE),
            displayPath: `${homes.agentsHomeDisplay}/${PROMPT_GLOBAL_FILE}`,
            directory: homes.agentsHome,
            name: PROMPT_GLOBAL_FILE,
            scope: "agents-global",
            kind: "base",
        },
    ];
}
/** 把绝对路径转成模型可见路径（全局根 → `~/.dsh` / `$DSH_HOME`；项目内 → 项目根相对）。 */
export function promptDisplayPath(path, projectRoot, homes) {
    if (path === join(homes.dshHome, PROMPT_GLOBAL_FILE))
        return `${homes.dshHomeDisplay}/${PROMPT_GLOBAL_FILE}`;
    if (path === join(homes.agentsHome, PROMPT_GLOBAL_FILE))
        return `${homes.agentsHomeDisplay}/${PROMPT_GLOBAL_FILE}`;
    const rel = path.startsWith(projectRoot.endsWith("/") ? projectRoot : `${projectRoot}/`)
        ? path.slice(projectRoot.length + 1)
        : path;
    return rel;
}
/**
 * 项目链上的候选（项目根 → cwd 每层 × 基础候选 + 本地覆盖）。
 *
 * @param projectRoot 项目根绝对路径
 * @param cwd 会话 cwd 绝对路径
 * @param config 渲染配置（候选名可被宿主配置覆盖）
 * @param homes 宿主 home（用于 displayPath）
 * @returns 候选列表（宽泛 → 具体）
 */
export function projectPromptCandidates(projectRoot, cwd, config, homes) {
    const out = [];
    for (const directory of instructionDirectoryChain(projectRoot, cwd)) {
        for (const [names, kind] of [
            [config.instructionFileCandidates, "base"],
            [config.localInstructionFileCandidates, "local"],
        ]) {
            for (const name of names) {
                const path = join(directory, name);
                out.push({
                    id: path,
                    path,
                    displayPath: promptDisplayPath(path, projectRoot, homes),
                    directory,
                    name,
                    scope: "project",
                    kind,
                });
            }
        }
    }
    return out;
}
/** 数据文件绝对路径：`<dshHome>/storages/dsh-capability-settings/<fileName>`。 */
export function promptDataFile(fileName, dshHome) {
    return pluginStorageFile(fileName, dshHome);
}
