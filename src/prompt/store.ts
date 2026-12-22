/**
 * Prompt 域持久化（都在 `<dshHome>/storages/dsh-capability-settings/`）：
 *
 *   1. `prompt-policy.json` —— 策略层（0600）：
 *      - `visibility`：全局 prompt（`user-global` / `agents-global`）的可见范围与
 *        每工作区默认；
 *      - `projects`：按**项目根**记录每个文件的「本项目默认启停」；
 *      - `sessions`：会话首屏的显式选择（未设置 = 跟随默认层 = 全选）。
 *   2. SQLite `capability-settings.sqlite3` 的 `prompt_manifests` +
 *      `prompt_manifest_files` 表 —— 会话冻结清单（会话开始后只读，面板/会话页的
 *      权威来源）；按 sessionId 点查，首轮写一次。旧 `prompt-manifests.json`
 *      首次打开时一次性导入（保留旧文件）。
 *
 * 策略 JSON 写入走 `atomicWriteText` + `withFileLock`；读取损坏时降级为空策略并
 * 回收可读错误（不拖垮面板）。
 *
 * @module dsh-capability-settings/prompt/store
 */

import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { atomicWriteText } from "../shared/atomic-write.js";
import { withFileLock } from "../shared/file-lock.js";
import { errMessage } from "../shared/errors.js";
import { readJsonDocument } from "../shared/json-config.js";
import {
  getDbMeta,
  openCapabilityDatabase,
  setDbMeta,
} from "../shared/capability-db.js";
import { capabilityDbFile } from "../shared/storage-paths.js";
import { legacyPluginDataDir, migrateLegacyConfigFiles, pluginStorageFile } from "../shared/storage-paths.js";
import { PROMPT_MANIFESTS_FILE_NAME, PROMPT_POLICY_FILE_NAME } from "./paths.js";
import type { PromptManifest, PromptVisibility } from "./types.js";

/** 策略文件里的项目级默认集合。 */
export interface PromptProjectPolicy {
  /** 文件绝对路径 → 本项目默认启用。 */
  defaults: Record<string, boolean>;
  updatedAt?: number;
  cwd?: string;
}

/** 策略文件里的会话显式选择。 */
export interface PromptSessionPolicy {
  /** 显式选中的文件绝对路径（按会话；缺省 = 跟随默认层）。 */
  selected: string[];
  updatedAt?: number;
  cwd?: string;
}

/** `prompt-policy.json` 的磁盘形状。 */
export interface PromptPolicyFile {
  version: 1;
  /** 全局逻辑作用域 → 可见性（逻辑键，不随 DSH_HOME 变化）。 */
  visibility: Record<string, PromptVisibility>;
  /** 项目根绝对路径 → 项目级默认。 */
  projects: Record<string, PromptProjectPolicy>;
  /** sessionId → 显式选择。 */
  sessions: Record<string, PromptSessionPolicy>;
}

/** 读取策略的结果（坏数据降级 + errors）。 */
export interface PromptPolicyReadResult {
  policy: PromptPolicyFile;
  errors: string[];
}

/** 空策略。 */
export function emptyPromptPolicy(): PromptPolicyFile {
  return { version: 1, visibility: {}, projects: {}, sessions: {} };
}

/** 策略文件绝对路径：`<dshHome>/storages/dsh-capability-settings/prompt-policy.json`。 */
export function promptPolicyFile(dshHome?: string): string {
  return pluginStorageFile(PROMPT_POLICY_FILE_NAME, dshHome);
}

/** 当前冻结清单存储（SQLite 数据库；保留旧导出名）。 */
export function promptManifestsFile(dshHome?: string): string {
  return capabilityDbFile(dshHome);
}

/** 旧冻结清单 JSON（只读迁移来源 / 回滚备份）：`<dshHome>/dsh-capability-settings/prompt-manifests.json`。 */
export function legacyPromptManifestsFile(dshHome?: string): string {
  return join(legacyPluginDataDir(dshHome), PROMPT_MANIFESTS_FILE_NAME);
}

/** 宽松校验：非对象/坏值一律丢弃并记 errors（读路径绝不抛）。 */
function normalizePolicy(raw: Record<string, unknown>, errors: string[]): PromptPolicyFile {
  const policy = emptyPromptPolicy();
  const visibility = raw.visibility;
  if (visibility !== undefined) {
    if (visibility !== null && typeof visibility === "object" && !Array.isArray(visibility)) {
      for (const [scope, value] of Object.entries(visibility as Record<string, unknown>)) {
        const v = value as Record<string, unknown> | null;
        if (v === null || typeof v !== "object") {
          errors.push(`prompt-policy: visibility.${scope} 不是对象，已忽略`);
          continue;
        }
        const mode = v.mode;
        if (mode !== "all" && mode !== "selected" && mode !== "none") {
          errors.push(`prompt-policy: visibility.${scope}.mode 非法，按 all 降级`);
        }
        const workspaces: PromptVisibility["workspaces"] = {};
        if (v.workspaces !== null && typeof v.workspaces === "object" && !Array.isArray(v.workspaces)) {
          for (const [ws, entry] of Object.entries(v.workspaces as Record<string, unknown>)) {
            if (entry === null || typeof entry !== "object") continue;
            const e = entry as Record<string, unknown>;
            workspaces[ws] = {
              ...(typeof e.visible === "boolean" ? { visible: e.visible } : {}),
              ...(typeof e.defaultEnabled === "boolean" ? { defaultEnabled: e.defaultEnabled } : {}),
            };
          }
        }
        policy.visibility[scope] = { mode: mode === "selected" || mode === "none" ? mode : "all", workspaces };
      }
    } else {
      errors.push("prompt-policy: visibility 不是对象，已忽略");
    }
  }
  const readBooleanMap = (value: unknown, label: string): Record<string, boolean> => {
    const out: Record<string, boolean> = {};
    if (value === undefined) return out;
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      errors.push(`prompt-policy: ${label} 不是对象，已忽略`);
      return out;
    }
    for (const [key, flag] of Object.entries(value as Record<string, unknown>)) {
      if (typeof flag === "boolean") out[key] = flag;
    }
    return out;
  };
  const projects = raw.projects;
  if (projects !== null && typeof projects === "object" && !Array.isArray(projects)) {
    for (const [root, value] of Object.entries(projects as Record<string, unknown>)) {
      if (value === null || typeof value !== "object") continue;
      const v = value as Record<string, unknown>;
      policy.projects[root] = {
        defaults: readBooleanMap(v.defaults, `projects[${root}].defaults`),
        ...(typeof v.updatedAt === "number" ? { updatedAt: v.updatedAt } : {}),
        ...(typeof v.cwd === "string" ? { cwd: v.cwd } : {}),
      };
    }
  }
  const sessions = raw.sessions;
  if (sessions !== null && typeof sessions === "object" && !Array.isArray(sessions)) {
    for (const [sid, value] of Object.entries(sessions as Record<string, unknown>)) {
      if (value === null || typeof value !== "object") continue;
      const v = value as Record<string, unknown>;
      if (!Array.isArray(v.selected) || v.selected.some((item) => typeof item !== "string")) continue;
      policy.sessions[sid] = {
        selected: [...new Set((v.selected as string[]).map((item) => item.trim()).filter((item) => item.length > 0))],
        ...(typeof v.updatedAt === "number" ? { updatedAt: v.updatedAt } : {}),
        ...(typeof v.cwd === "string" ? { cwd: v.cwd } : {}),
      };
    }
  }
  return policy;
}

/**
 * 读取策略文件（宽容：缺失/损坏 → 空策略 + errors）。
 *
 * @param dshHome 覆盖（缺省解析）
 * @returns 规范化策略 + 可读错误
 */
export async function readPromptPolicy(dshHome?: string): Promise<PromptPolicyReadResult> {
  try {
    migrateLegacyConfigFiles(dshHome);
  } catch {
    /* 迁移失败不阻断读取（新路径缺失按空策略降级） */
  }
  const file = promptPolicyFile(dshHome);
  const errors: string[] = [];
  try {
    const raw = await readJsonDocument(file, "prompt policy");
    if (raw === undefined) return { policy: emptyPromptPolicy(), errors };
    return { policy: normalizePolicy(raw, errors), errors };
  } catch (error) {
    errors.push(errMessage(error));
    return { policy: emptyPromptPolicy(), errors };
  }
}

/**
 * 读-改-写策略文件（进程内按文件串行）。
 *
 * @param mutate 修改函数（可原地修改并返回新策略）
 * @param dshHome 覆盖
 * @returns 写入后的策略
 */
export async function mutatePromptPolicy(
  mutate: (policy: PromptPolicyFile) => PromptPolicyFile | void,
  dshHome?: string,
): Promise<PromptPolicyFile> {
  try {
    migrateLegacyConfigFiles(dshHome);
  } catch {
    /* 迁移失败时仍继续读新路径 */
  }
  const file = promptPolicyFile(dshHome);
  return withFileLock(file, async () => {
    const { policy } = await readPromptPolicy(dshHome);
    const next = mutate(policy) ?? policy;
    await atomicWriteText(file, `${JSON.stringify(next, null, 2)}\n`, "prompt-policy", { mode: 0o600 });
    return next;
  });
}

/** 旧 JSON 导入标记（meta 表键）。 */
const MANIFEST_IMPORT_META_KEY = "migration.prompt-manifests.v1";

/** 把一条旧 JSON 里的清单清洗成 PromptManifest（非法条目返回 undefined）。 */
function sanitizeManifest(sessionId: string, entry: unknown): PromptManifest | undefined {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return undefined;
  const m = entry as Record<string, unknown>;
  if (typeof m.at !== "number" || !Array.isArray(m.files)) return undefined;
  return {
    sessionId,
    cwd: typeof m.cwd === "string" ? m.cwd : "",
    at: m.at,
    renderer: "host",
    files: m.files
      .filter((item): item is Record<string, unknown> => item !== null && typeof item === "object")
      .map((item, index) => ({
        id: typeof item.id === "string" ? item.id : "",
        path: typeof item.path === "string" ? item.path : "",
        displayPath: typeof item.displayPath === "string" ? item.displayPath : "",
        scope: item.scope === "user-global" || item.scope === "agents-global" ? item.scope : "project",
        order: typeof item.order === "number" ? item.order : index + 1,
        bytes: typeof item.bytes === "number" ? item.bytes : 0,
        digest: typeof item.digest === "string" ? item.digest : "",
      })),
    omitted: Array.isArray(m.omitted)
      ? m.omitted
          .filter((item): item is Record<string, unknown> => item !== null && typeof item === "object")
          .map((item) => ({ displayPath: typeof item.displayPath === "string" ? item.displayPath : "" }))
      : [],
    truncated: Array.isArray(m.truncated)
      ? m.truncated
          .filter((item): item is Record<string, unknown> => item !== null && typeof item === "object")
          .map((item) => ({
            displayPath: typeof item.displayPath === "string" ? item.displayPath : "",
            originalBytes: typeof item.originalBytes === "number" ? item.originalBytes : 0,
            includedBytes: typeof item.includedBytes === "number" ? item.includedBytes : 0,
          }))
      : [],
    ...(typeof m.text === "string" ? { text: m.text } : {}),
  };
}

/** 当前 session 的 manifest 写入（只改这一会话的行；事务内）。 */
function writeManifestRows(db: DatabaseSync, manifest: PromptManifest): void {
  db.prepare(
    `INSERT INTO prompt_manifests (session_id, cwd, at, renderer, text, omitted_json, truncated_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET
       cwd = excluded.cwd,
       at = excluded.at,
       renderer = excluded.renderer,
       text = excluded.text,
       omitted_json = excluded.omitted_json,
       truncated_json = excluded.truncated_json`,
  ).run(
    manifest.sessionId,
    manifest.cwd ?? "",
    manifest.at,
    "host",
    manifest.text ?? null,
    JSON.stringify(manifest.omitted ?? []),
    JSON.stringify(manifest.truncated ?? []),
  );
  db.prepare("DELETE FROM prompt_manifest_files WHERE session_id = ?").run(manifest.sessionId);
  const insertFile = db.prepare(
    `INSERT INTO prompt_manifest_files
       (session_id, file_id, position, path, display_path, scope, file_order, bytes, digest)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  manifest.files.forEach((file, index) => {
    insertFile.run(
      manifest.sessionId,
      file.id,
      index,
      file.path,
      file.displayPath,
      file.scope,
      file.order,
      file.bytes,
      file.digest,
    );
  });
}

/**
 * 首次读取/写入前：必要时把旧 `prompt-manifests.json` 导入 SQLite（幂等，
 * 旧文件保留）。并发安全：BEGIN IMMEDIATE 锁内复查导入标记。
 */
async function ensureManifestImport(db: DatabaseSync, dshHome?: string): Promise<void> {
  if (getDbMeta(db, MANIFEST_IMPORT_META_KEY) !== undefined) return;
  let manifests: PromptManifest[] = [];
  let imported = false;
  try {
    const raw = await readJsonDocument(legacyPromptManifestsFile(dshHome), "prompt manifests");
    if (raw !== undefined) {
      const sessions = raw.sessions;
      if (sessions !== null && typeof sessions === "object" && !Array.isArray(sessions)) {
        for (const [sessionId, value] of Object.entries(sessions as Record<string, unknown>)) {
          const manifest = sanitizeManifest(sessionId, value);
          if (manifest !== undefined) manifests.push(manifest);
        }
        imported = true;
      }
    }
  } catch {
    // 旧文件损坏：不写标记（下次重试），也不影响现有数据库内容。
    return;
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    if (getDbMeta(db, MANIFEST_IMPORT_META_KEY) !== undefined) {
      db.exec("COMMIT");
      return;
    }
    for (const manifest of manifests) writeManifestRows(db, manifest);
    setDbMeta(
      db,
      MANIFEST_IMPORT_META_KEY,
      JSON.stringify({ at: Date.now(), sessions: manifests.length, imported }),
    );
    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* ignore */
    }
    throw error;
  }
}

/** 预热 / 显式触发旧 `prompt-manifests.json` 一次性导入（插件启动时后台调用）。 */
export async function ensurePromptManifestsReady(dshHome?: string): Promise<void> {
  const db = openCapabilityDatabase(dshHome);
  await ensureManifestImport(db, dshHome);
}

/**
 * 读取某会话的冻结清单（按 sessionId 主键点查；不再解析整份 JSON）。
 *
 * @param sessionId 会话 id
 * @param dshHome 覆盖
 * @returns 清单或 undefined
 */
export async function readPromptManifest(sessionId: string, dshHome?: string): Promise<PromptManifest | undefined> {
  let db: DatabaseSync;
  try {
    db = openCapabilityDatabase(dshHome);
    await ensureManifestImport(db, dshHome);
  } catch {
    return undefined;
  }
  const row = db
    .prepare("SELECT cwd, at, text, omitted_json, truncated_json FROM prompt_manifests WHERE session_id = ?")
    .get(sessionId) as
    | { cwd?: string; at?: number; text?: string | null; omitted_json?: string; truncated_json?: string }
    | undefined;
  if (row === undefined || typeof row.at !== "number") return undefined;
  const files = db
    .prepare(
      `SELECT file_id, path, display_path, scope, file_order, bytes, digest
       FROM prompt_manifest_files WHERE session_id = ? ORDER BY position ASC`,
    )
    .all(sessionId) as unknown as Array<{
    file_id: string;
    path: string;
    display_path: string;
    scope: string;
    file_order: number;
    bytes: number;
    digest: string;
  }>;
  const parseArray = <T>(text: unknown, fallback: T[]): T[] => {
    if (typeof text !== "string") return fallback;
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? (parsed as T[]) : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    sessionId,
    cwd: typeof row.cwd === "string" ? row.cwd : "",
    at: row.at,
    renderer: "host",
    files: files.map((file) => ({
      id: file.file_id,
      path: file.path,
      displayPath: file.display_path,
      scope: file.scope === "user-global" || file.scope === "agents-global" ? file.scope : "project",
      order: file.file_order,
      bytes: file.bytes,
      digest: file.digest,
    })),
    omitted: parseArray(row.omitted_json, []),
    truncated: parseArray(row.truncated_json, []),
    ...(typeof row.text === "string" ? { text: row.text } : {}),
  };
}

/**
 * 写入/覆盖某会话冻结清单（会话首轮注入时一次；只写这一会话的行）。
 *
 * @param manifest 冻结清单
 * @param dshHome 覆盖
 */
export async function writePromptManifest(manifest: PromptManifest, dshHome?: string): Promise<void> {
  const db = openCapabilityDatabase(dshHome);
  await ensureManifestImport(db, dshHome);
  db.exec("BEGIN IMMEDIATE");
  try {
    writeManifestRows(db, manifest);
    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* ignore */
    }
    throw error;
  }
}

/** 分页列出冻结清单摘要（按 at 降序；面板维护 / 清理用）。 */
export async function listPromptManifests(
  limit = 50,
  offset = 0,
  dshHome?: string,
): Promise<Array<{ sessionId: string; cwd: string; at: number; fileCount: number }>> {
  const db = openCapabilityDatabase(dshHome);
  await ensureManifestImport(db, dshHome);
  const safeLimit = Math.max(0, Math.trunc(limit));
  const safeOffset = Math.max(0, Math.trunc(offset));
  if (safeLimit === 0) return [];
  const rows = db
    .prepare(
      `SELECT m.session_id, m.cwd, m.at,
              (SELECT COUNT(*) FROM prompt_manifest_files f WHERE f.session_id = m.session_id) AS file_count
       FROM prompt_manifests m ORDER BY m.at DESC, m.session_id ASC LIMIT ? OFFSET ?`,
    )
    .all(safeLimit, safeOffset) as unknown as Array<{
    session_id: string;
    cwd: string;
    at: number;
    file_count: number;
  }>;
  return rows.map((row) => ({
    sessionId: row.session_id,
    cwd: row.cwd,
    at: row.at,
    fileCount: Number(row.file_count ?? 0),
  }));
}

/**
 * 按需清理旧冻结清单（`at < before`；可排除仍需要的会话）。
 *
 * @returns 实际删除的清单数（文件行由外键级联删除）
 */
export async function prunePromptManifests(
  options: { before: number; keepSessionIds?: Iterable<string> },
  dshHome?: string,
): Promise<{ removed: number }> {
  const db = openCapabilityDatabase(dshHome);
  await ensureManifestImport(db, dshHome);
  const keep = [...new Set(options.keepSessionIds ?? [])];
  db.exec("BEGIN IMMEDIATE");
  try {
    let removed = 0;
    if (keep.length === 0) {
      removed = Number(
        db.prepare("DELETE FROM prompt_manifests WHERE at < ?").run(options.before).changes ?? 0,
      );
    } else {
      const placeholders = keep.map(() => "?").join(",");
      removed = Number(
        db
          .prepare(`DELETE FROM prompt_manifests WHERE at < ? AND session_id NOT IN (${placeholders})`)
          .run(options.before, ...keep).changes ?? 0,
      );
    }
    db.exec("COMMIT");
    return { removed };
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* ignore */
    }
    throw error;
  }
}

/** 读取文件的 `{size, mtimeMs, digest?}`；失败返回 undefined。 */
export async function fileStatSafe(path: string): Promise<{ size: number; mtimeMs: number } | undefined> {
  try {
    const info = await stat(path);
    if (!info.isFile()) return undefined;
    return { size: info.size, mtimeMs: info.mtimeMs };
  } catch {
    return undefined;
  }
}

/** 读取整个文件（UTF-8）；失败返回 undefined。 */
export async function readFileSafe(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}
