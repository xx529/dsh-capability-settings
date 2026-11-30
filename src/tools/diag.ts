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
 *   - 哨兵文件 `<DSH_HOME>/logs/dsh-capability-diag.enable` 存在。
 *
 * 输出：`<DSH_HOME>/logs/dsh-capability-diag.jsonl`，每行一个 JSON 事件，
 * 权限 0600；只记录 sessionId / 工具名 / 单元名 / cwd 等诊断字段，不含凭据。
 *
 * 任何写盘失败都静默吞掉——诊断绝不能让对话或 restrict 失败。
 *
 * @module dsh-capability-settings/tools/diag
 */

import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** 诊断日志器（enabled=false 时 log() 是 no-op）。 */
export interface DiagLogger {
  readonly enabled: boolean;
  /** 实际输出文件（未启用时 undefined）。 */
  readonly file: string | undefined;
  /** 追加一条事件；未启用 / 写盘失败时静默。 */
  log(event: Record<string, unknown>): void;
}

/** 解析 DSH home（与插件其它模块同一缺省）。 */
function dshHomeOf(): string {
  const fromEnv = process.env.DSH_HOME;
  return typeof fromEnv === "string" && fromEnv.length > 0 ? fromEnv : join(homedir(), ".dsh");
}

/** 创建诊断日志器（每次管理器创建时解析一次开关）。 */
export function createDiagLogger(): DiagLogger {
  const dir = join(dshHomeOf(), "logs");
  const file = join(dir, "dsh-capability-diag.jsonl");
  const sentinel = join(dir, "dsh-capability-diag.enable");
  let enabled = false;
  try {
    enabled = process.env.DSH_CAPABILITY_DIAG === "1" || existsSync(sentinel);
    if (enabled) mkdirSync(dir, { recursive: true });
  } catch {
    enabled = false;
  }
  return {
    enabled,
    file: enabled ? file : undefined,
    log(event: Record<string, unknown>): void {
      if (!enabled) return;
      try {
        appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`, { mode: 0o600 });
      } catch {
        /* 诊断失败不影响生产行为 */
      }
    },
  };
}
