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
/** 诊断日志总量硬上限（活动 + 轮转）。 */
export declare const DIAG_LOG_TOTAL_BYTES: number;
/** 单个日志文件上限（总量的一半：活跃 + 一个轮转文件）。 */
export declare const DIAG_LOG_FILE_BYTES: number;
/** 旧诊断日志文件名。 */
export declare const DIAG_LOG_FILE_NAME = "dsh-capability-diag.jsonl";
/** 诊断开关哨兵文件名。 */
export declare const DIAG_SENTINEL_FILE_NAME = "dsh-capability-diag.enable";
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
export declare function diagLogPaths(dshHome?: string): DiagLogPaths;
/** 创建 logger 的可选参数（测试用）。 */
export interface DiagLoggerOptions {
    dshHome?: string;
    /** 总量上限覆盖（测试用；缺省 10MB）。 */
    maxTotalBytes?: number;
    now?: () => Date;
}
/** 强制两个活动日志文件各自不超上限（启动 / 外部改动后调用）。 */
export declare function enforceDiagLogBudget(dshHome?: string, maxTotalBytes?: number): void;
/** 创建诊断日志器（每次管理器创建时解析一次开关）。 */
export declare function createDiagLogger(options?: DiagLoggerOptions): DiagLogger;
/** 旧日志归档结果（诊断 / 测试用）。 */
export interface LegacyDiagMigrationResult {
    /** 旧日志归档后的 gzip 路径（没有旧日志时 undefined）。 */
    archivedTo?: string;
    /** 旧日志原始字节数。 */
    archivedBytes: number;
    /** 从旧日志尾部带入新活动文件的字节数。 */
    seededTailBytes: number;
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
export declare function migrateLegacyDiagLog(dshHome?: string, options?: {
    now?: () => Date;
    maxTotalBytes?: number;
}): Promise<LegacyDiagMigrationResult>;
