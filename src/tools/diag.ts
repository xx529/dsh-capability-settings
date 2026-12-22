/**
 * 默认 restrict 收敛的**可选诊断日志**（默认关闭，生产行为不变）。
 *
 * 用途：第 4 轮真机复核发现「重启后仍残留 46 个默认关闭工具」，只读文件无法
 * 区分三种子：
 *   ① `agent/pre-step` 未被宿主调用；
 *   ② 被调用但 `record.defaults` 判定「不需要关」；
 *   ③ 提交被宿主拒绝（工具注册在会话 own-layer，restrict 只过滤继承层）。
 *
 * 开关（默认关闭）：
 *   - 环境变量 `DSH_CAPABILITY_DIAG=1`，或
 *   - 哨兵文件 `<storage>/logs/dsh-capability-diag.enable` 存在
 *     （兼容旧位置 `<dshHome>/logs/dsh-capability-diag.enable`）。
 *
 * 输出：`<dshHome>/storages/dsh-capability-settings/logs/dsh-capability-diag.jsonl`，
 * 每行一个 JSON 事件，权限 0600；只记录 sessionId / 工具名 / 单元名 / cwd 等诊断
 * 字段，不含凭据。
 *
 * **总量硬上限 10MB**：活动文件最多 5MB + 一个轮转文件最多 5MB（`*.jsonl.1`）。
 * 写入前检查大小，超过活动文件上限就先轮转（删最旧轮转 → 活跃改名 `.1` → 新建
 * 活跃文件）；任何时刻两个文件合计 ≤10MB。旧版本留下的 420MB 旧日志由
 * {@link migrateLegacyDiagLog} 在启动时 gzip 归档到 `backups/legacy-logs/` 后移除
 * （保留最近 ≤5MB 尾部到新活动文件）；归档不计入活动日志上限。
 *
 * 任何写盘失败都静默吞掉——诊断绝不能让对话或 restrict 失败。
 *
 * @module dsh-capability-settings/tools/diag
 */

import {
  appendFileSync,
  createReadStream,
  createWriteStream,
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { join } from "node:path";

import {
  legacyLogsDir,
  pluginStorageBackupDir,
  pluginStorageLogsDir,
} from "../shared/storage-paths.js";

/** 诊断日志总量硬上限（活动 + 轮转）。 */
export const DIAG_LOG_TOTAL_BYTES = 10 * 1024 * 1024;

/** 单个日志文件上限（总量的一半：活跃 + 一个轮转文件）。 */
export const DIAG_LOG_FILE_BYTES = DIAG_LOG_TOTAL_BYTES / 2;

/** 旧诊断日志文件名。 */
export const DIAG_LOG_FILE_NAME = "dsh-capability-diag.jsonl";

/** 诊断开关哨兵文件名。 */
export const DIAG_SENTINEL_FILE_NAME = "dsh-capability-diag.enable";

/** 诊断日志器（enabled=false 时 log() 是 no-op）。 */
export interface DiagLogger {
  readonly enabled: boolean;
  /** 实际输出文件（未启用时 undefined）。 */
  readonly file: string | undefined;
  /** 追加一条事件；未启用 / 写盘失败时静默。 */
  log(event: Record<string, unknown>): void;
}

/** 诊断日志路径集合。 */
export interface DiagLogPaths {
  dir: string;
  file: string;
  rotated: string;
  sentinel: string;
  legacyFile: string;
  legacySentinel: string;
  backupDir: string;
}

/** 诊断日志路径（统一存储根 + 旧位置只读来源）。 */
export function diagLogPaths(dshHome?: string): DiagLogPaths {
  const dir = pluginStorageLogsDir(dshHome);
  const file = join(dir, DIAG_LOG_FILE_NAME);
  const legacyDir = legacyLogsDir(dshHome);
  return {
    dir,
    file,
    rotated: `${file}.1`,
    sentinel: join(dir, DIAG_SENTINEL_FILE_NAME),
    legacyFile: join(legacyDir, DIAG_LOG_FILE_NAME),
    legacySentinel: join(legacyDir, DIAG_SENTINEL_FILE_NAME),
    backupDir: join(pluginStorageBackupDir(dshHome), "legacy-logs"),
  };
}

/** 创建 logger 的可选参数（测试用）。 */
export interface DiagLoggerOptions {
  dshHome?: string;
  /** 总量上限覆盖（测试用；缺省 10MB）。 */
  maxTotalBytes?: number;
  now?: () => Date;
}

/** 读文件大小；缺失返回 0。 */
function sizeOf(file: string): number {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}

/** 把超过上限的文件裁成最后 `limit` 字节（丢弃开头半行，保留完整 JSONL 行）。 */
function trimFileTail(file: string, limit: number): void {
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    return;
  }
  if (size <= limit) return;
  if (limit <= 0) {
    try {
      unlinkSync(file);
    } catch {
      /* ignore */
    }
    return;
  }
  const length = Math.min(size, limit);
  const buffer = Buffer.alloc(length);
  const fd = openSync(file, "r");
  try {
    readSync(fd, buffer, 0, length, size - length);
  } finally {
    closeSync(fd);
  }
  let start = buffer.indexOf(0x0a);
  let kept: Buffer;
  if (start >= 0 && start < buffer.length - 1) kept = buffer.subarray(start + 1);
  else if (start === 0) kept = buffer.subarray(1);
  else kept = Buffer.alloc(0); // 没有完整行：不保留半截 JSON
  writeFileSync(file, kept, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* ignore */
  }
}

/** 强制两个活动日志文件各自不超上限（启动 / 外部改动后调用）。 */
export function enforceDiagLogBudget(dshHome?: string, maxTotalBytes = DIAG_LOG_TOTAL_BYTES): void {
  const paths = diagLogPaths(dshHome);
  const fileLimit = Math.floor(maxTotalBytes / 2);
  trimFileTail(paths.file, fileLimit);
  trimFileTail(paths.rotated, fileLimit);
}

/** 追加一行并保证单文件上限（超限时轮转）。 */
function appendBounded(paths: DiagLogPaths, line: string, fileLimit: number): void {
  const bytes = Buffer.byteLength(line, "utf8");
  if (bytes > fileLimit) return; // 单条事件超过单文件上限：丢弃，绝不写出半截 JSON
  mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
  let size = sizeOf(paths.file);
  if (size > fileLimit) {
    trimFileTail(paths.file, fileLimit);
    size = sizeOf(paths.file);
  }
  if (size + bytes > fileLimit) {
    try {
      unlinkSync(paths.rotated);
    } catch {
      /* 尚无轮转文件 */
    }
    try {
      renameSync(paths.file, paths.rotated);
    } catch {
      /* 活动文件不存在（首次写入） */
    }
    size = 0;
  }
  appendFileSync(paths.file, line, { mode: 0o600 });
}

/** 创建诊断日志器（每次管理器创建时解析一次开关）。 */
export function createDiagLogger(options: DiagLoggerOptions = {}): DiagLogger {
  const paths = diagLogPaths(options.dshHome);
  const fileLimit = Math.floor((options.maxTotalBytes ?? DIAG_LOG_TOTAL_BYTES) / 2);
  let enabled = false;
  try {
    enabled =
      process.env.DSH_CAPABILITY_DIAG === "1" ||
      existsSync(paths.sentinel) ||
      existsSync(paths.legacySentinel);
    if (enabled) {
      mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
      // 旧哨兵保留；在新位置补一份，后续读取不再依赖旧目录。
      if (!existsSync(paths.sentinel) && existsSync(paths.legacySentinel)) {
        try {
          copyFileSync(paths.legacySentinel, paths.sentinel);
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    enabled = false;
  }
  return {
    enabled,
    file: enabled ? paths.file : undefined,
    log(event: Record<string, unknown>): void {
      if (!enabled) return;
      try {
        const stamp = (options.now?.() ?? new Date()).toISOString();
        const line = `${JSON.stringify({ at: stamp, ...event })}\n`;
        appendBounded(paths, line, fileLimit);
      } catch {
        /* 诊断失败不影响生产行为 */
      }
    },
  };
}

/** 旧日志归档结果（诊断 / 测试用）。 */
export interface LegacyDiagMigrationResult {
  /** 旧日志归档后的 gzip 路径（没有旧日志时 undefined）。 */
  archivedTo?: string;
  /** 旧日志原始字节数。 */
  archivedBytes: number;
  /** 从旧日志尾部带入新活动文件的字节数。 */
  seededTailBytes: number;
}

/** 读文件尾部并去掉开头半行（用于迁移最近日志）。 */
function readTailCompleteLines(file: string, limit: number): Buffer {
  const size = sizeOf(file);
  if (size === 0 || limit <= 0) return Buffer.alloc(0);
  const length = Math.min(size, limit);
  const buffer = Buffer.alloc(length);
  const fd = openSync(file, "r");
  try {
    readSync(fd, buffer, 0, length, size - length);
  } finally {
    closeSync(fd);
  }
  let start = buffer.indexOf(0x0a);
  if (start >= 0) return buffer.subarray(start + 1);
  return size <= limit ? buffer : Buffer.alloc(0);
}

/**
 * 处理旧版本留下的 `~/.dsh/logs/dsh-capability-diag.jsonl`：
 *   1. gzip 归档到 `<storage>/backups/legacy-logs/dsh-capability-diag-<ts>.jsonl.gz`
 *      （先写临时文件，成功后改名，再删除旧日志）；
 *   2. 把旧日志最近 ≤5MB 的完整行带入新活动日志（仅当新活动日志为空）；
 *   3. 强制当前活动 / 轮转文件满足 10MB 总上限；
 *   4. 复制旧哨兵文件到新 logs 目录。
 *
 * 幂等：旧日志不存在时只做预算收敛。归档失败时旧日志保持原样并抛错，绝不
 * 在没有成功归档前删除。
 */
export async function migrateLegacyDiagLog(
  dshHome?: string,
  options: { now?: () => Date; maxTotalBytes?: number } = {},
): Promise<LegacyDiagMigrationResult> {
  const paths = diagLogPaths(dshHome);
  const fileLimit = Math.floor((options.maxTotalBytes ?? DIAG_LOG_TOTAL_BYTES) / 2);
  const result: LegacyDiagMigrationResult = { archivedBytes: 0, seededTailBytes: 0 };
  try {
    mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
    if (existsSync(paths.legacySentinel) && !existsSync(paths.sentinel)) {
      copyFileSync(paths.legacySentinel, paths.sentinel);
    }
    if (!existsSync(paths.legacyFile)) {
      enforceDiagLogBudget(dshHome, options.maxTotalBytes);
      return result;
    }
    const legacySize = sizeOf(paths.legacyFile);
    if (legacySize === 0) {
      // 空旧文件：直接移除（没有数据需要归档）。
      unlinkSync(paths.legacyFile);
      enforceDiagLogBudget(dshHome, options.maxTotalBytes);
      return result;
    }
    mkdirSync(paths.backupDir, { recursive: true, mode: 0o700 });
    const stamp = (options.now?.() ?? new Date()).toISOString().replace(/[:.]/g, "-");
    const archive = join(paths.backupDir, `dsh-capability-diag-${stamp}.jsonl.gz`);
    const temp = `${archive}.tmp`;
    await pipeline(createReadStream(paths.legacyFile), createGzip({ level: 6 }), createWriteStream(temp, { mode: 0o600 }));
    if (sizeOf(temp) === 0) throw new Error("legacy diag archive is empty");
    renameSync(temp, archive);
    result.archivedTo = archive;
    result.archivedBytes = legacySize;

    // 新活动日志为空时，用旧日志尾部（完整行，≤5MB）延续最近的诊断信息。
    if (sizeOf(paths.file) === 0 && sizeOf(paths.rotated) === 0) {
      const tail = readTailCompleteLines(paths.legacyFile, fileLimit);
      if (tail.length > 0) {
        writeFileSync(paths.file, tail, { mode: 0o600 });
        result.seededTailBytes = tail.length;
      }
    }
    unlinkSync(paths.legacyFile);
  } finally {
    enforceDiagLogBudget(dshHome, options.maxTotalBytes);
  }
  return result;
}
