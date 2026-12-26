/**
 * Jev 能力决策：宿主与客户端共用的类型、默认值与错误码。
 *
 * 契约来源：`docs/architecture/jev-capability-decision.md` §3.4 / §5.2。
 *
 * 本文件**不**引用任何宿主服务，保证可以被客户端类型镜像与单元测试直接
 * import。宿主内部使用的 `JevCapability` 等类型也放在这里，避免
 * `rank.ts` / `apply.ts` 之间循环依赖。
 *
 * @module dsh-capability-settings/jev/types
 */

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------

/** 自动触发的门槛（全部由前端调度器消费；宿主只负责存取与校验）。 */
export interface JevAutoTrigger {
  /** 自动触发总开关，默认 false（默认关闭）。 */
  enabled: boolean;
  /** 停顿阈值 300–3000（步长 100），默认 1000。 */
  pauseMs: number;
  /** 最少触发字数 1–200，默认 10。 */
  minChars: number;
  /** 最少修改间隔字符数 1–100，默认 4。 */
  minEditChars: number;
}

/** 落盘的完整配置（`<dshHome>/storages/dsh-capability-settings/jev.json`）。 */
export interface JevConfig {
  /** 根地址，不含 `/v1/systemone`；默认 `https://api.typesafe.ai`。 */
  baseURL: string;
  /** 模型名，默认 `jev-latest`。 */
  model: string;
  /** 直接填写的 key（落盘；文件 0600）。env 优先于它。 */
  apiKey?: string;
  /** 读取 key 的环境变量名，默认 `TYPESAFE_API_KEY`。 */
  apiKeyEnv?: string;
  autoTrigger: JevAutoTrigger;
  /**
   * 「✦ 能力决策」结果面板的**初始相关度阈值**（0–1），默认 0.50。
   *
   * additive：旧配置缺省时回落默认值；只决定面板打开时的滑杆初值，用户在
   * 首屏拖动滑杆仍只在本次面板内生效（不回写配置）。
   */
  decisionThreshold: number;
  /** 单次 HTTP 尝试超时（毫秒），默认 30000。 */
  timeoutMs: number;
}

/** `jev.setConfig` 的入参（字段均可选；`autoTrigger` 若提供必须是完整对象）。 */
export type JevConfigInput = Partial<Omit<JevConfig, "autoTrigger">> & { autoTrigger?: JevAutoTrigger };

/** 一次默认配置（每次返回新对象，避免调用方改到共享引用）。 */
export function defaultJevConfig(): JevConfig {
  return {
    baseURL: "https://api.typesafe.ai",
    model: "jev-latest",
    apiKeyEnv: "TYPESAFE_API_KEY",
    autoTrigger: { enabled: false, pauseMs: 1000, minChars: 10, minEditChars: 4 },
    decisionThreshold: 0.5,
    timeoutMs: 30000,
  };
}

/** `jev.getConfig` 的视图：**绝不含明文 key**。 */
export interface JevConfigView {
  baseURL: string;
  model: string;
  hasApiKey: boolean;
  apiKeySource: JevKeySource;
  apiKeyLast4: string | null;
  autoTrigger: JevAutoTrigger;
  /** 「✦ 能力决策」结果面板的初始相关度阈值（0–1，默认 0.50）。 */
  decisionThreshold: number;
  timeoutMs: number;
  /**
   * 已保存的密钥环境变量名（默认 `TYPESAFE_API_KEY`）。
   *
   * additive（task-19 / AC-CFG-10）：只回**变量名**，不回任何密钥内容；
   * 供配置表单回显「环境变量名」输入框。
   */
  apiKeyEnv: string;
}

/** 密钥来源：环境变量 > 配置文件 > 无。 */
export type JevKeySource = "env" | "file" | "none";

// ---------------------------------------------------------------------------
// 校验
// ---------------------------------------------------------------------------

/** 一条字段级校验错误（`message` 为中文可读文案）。 */
export interface JevConfigIssue {
  field: string;
  code: string;
  message: string;
}

/** 校验结果：成功时给出规范化后的完整配置。 */
export type JevConfigValidation =
  | { ok: true; value: JevConfig }
  | { ok: false; issues: JevConfigIssue[]; errors: string[] };

// ---------------------------------------------------------------------------
// RPC 错误码与错误支
// ---------------------------------------------------------------------------

/** rank / test 的业务错误码（§5.4）。 */
export type JevErrorCode =
  | "no-config"
  | "auth"
  | "rate-limit"
  | "overloaded"
  | "timeout"
  | "context-too-long"
  | "network"
  | "bad-request"
  | "empty-capabilities";

/** setConfig 的业务错误码。 */
export type JevSetConfigErrorCode = "invalid-config" | "write-failed";

/** apply 的业务错误码。 */
export type JevApplyErrorCode = "bad-request" | "write-failed";

/** 服务端返回的 token 用量（缺失记 0，不伪造估算）。 */
export interface JevUsage {
  input_tokens: number;
  output_tokens: number;
}

// ---------------------------------------------------------------------------
// test
// ---------------------------------------------------------------------------

/**
 * `jev.test` 的可选入参（additive，task-19 / AC-CFG-11）。
 *
 * 带 `config` 时用「已保存配置 + 本次表单值」合并出的**临时配置**做探针
 * （不落盘、不缓存）；缺省 / `{}` 时沿用已保存配置（旧行为）。
 */
export interface JevTestInput {
  config?: JevConfigInput;
}

export type JevTestResult =
  | { ok: true; model: string; latencyMs: number }
  | { ok: false; code: JevErrorCode; errors: string[] };

// ---------------------------------------------------------------------------
// agent-team（Jev 判定维度；不属于可勾选能力项）
// ---------------------------------------------------------------------------

/** 派生继承方式（与 `session-state.ts` 的 `DeriveMode` 同一组取值）。 */
export type AgentTeamDeriveMode = "session" | "workspace" | "dynamic";

/** Jev 判定对「是否使用 DSH 原生 agent-team」的结论（rank 结果 additive 字段）。 */
export interface JevAgentTeamDecision {
  /** 是否判定为使用 agent-team（输入文本命中提及）。 */
  selected: boolean;
  /** 输入文本是否提及 agent-team（与 selected 同源；保留便于诊断）。 */
  mentioned: boolean;
  /** 判定选中的派生/继承方式（仅 selected=true 时给出）。 */
  deriveMode?: AgentTeamDeriveMode;
  /** 派生方式的来源：Jev 选择 / 缺省回退（仅 selected=true 时给出）。 */
  deriveModeSource?: "jev" | "default";
}

/** agent-team 自动启用的结果状态。 */
export type AgentTeamActivationStatus =
  | "enabled"
  | "already-enabled"
  | "pending"
  | "skipped"
  | "unavailable"
  | "failed";

/** apply / 自动启用流程对 agent-team 的处理结果（additive 字段）。 */
export interface JevAgentTeamActivation {
  selected: boolean;
  status: AgentTeamActivationStatus;
  /** 本次选定的派生继承方式（若有）。 */
  deriveMode?: AgentTeamDeriveMode;
  /** 本次是否真的写入了会话派生模式。 */
  deriveModeApplied?: boolean;
  /** 状态原因码（诊断）。 */
  reason?: string;
  /** 失败/降级细节（脱敏文本）。 */
  errors?: string[];
}

/** `session.deriveGet` 返回的 agent-team 只读状态（面板状态标签用）。 */
export interface JevAgentTeamStatus {
  /** 宿主是否提供 `agentTeams` 服务。 */
  supported: boolean;
  /** 本会话（根会话）是否已开启 Team 模式。 */
  enabled: boolean;
  /** 最近一次自动启用结果状态（仅本进程内有效）。 */
  lastStatus?: AgentTeamActivationStatus;
  /** 最近一次失败/降级细节。 */
  errors?: string[];
}

// ---------------------------------------------------------------------------
// rank
// ---------------------------------------------------------------------------

export interface JevRankInput {
  cwd?: string;
  sessionId: string;
  draft: string;
}

/** 一条能力在会话里的可应用原因（不可应用时写进 `reason`）。 */
export type JevApplySkipReason =
  | "unknown-id"
  | "hard-disabled"
  | "not-restrictable"
  | "not-toggleable"
  | "host-injected"
  | "shadowed"
  /** v1.22.2：同层 runtime 注册冲突（同层同名 runtime 先到先得，shadow 无法覆盖）→ 不参与禁用。 */
  | "same-scope-runtime"
  | "already-applied";

/**
 * 注入来源的展示字段（additive；磁盘行不带）。
 *
 * 与面板 `SkillSummaryView` 的注入字段同源（`skills/registry.ts` 单一事实源），
 * 只用于前端角标 / 诊断，不参与 `capabilityId`（id 仍是 `skill:<name>`）。
 */
export interface JevCapabilitySourceFields {
  /** 注入来源类别；磁盘行缺省。 */
  origin?: "bundled" | "plugin" | "preset";
  /** 展示用注入方名（与面板 channel 同源）。 */
  channel?: string;
  /** registry provider id（诊断用）。 */
  provider?: string;
  /** true = 内容只读（启用/禁用仍可）。 */
  contentReadOnly?: boolean;
  /** true = 宿主注入（`@deepseek-ai/*` / 随包 / 宿主预设）：只读展示，不可开关。 */
  hostInjected?: boolean;
}

/** rank 结果里的一行（前端勾选/排序用）。 */
export interface JevRankItem extends JevCapabilitySourceFields {
  /** `cap_<36 位小写 hex>`。 */
  id: string;
  /**
   * 能力种类：skill / MCP server / Tools 插件单元。
   *
   * v13 additive：`"tool"` = 一个插件（插件级开关，一个插件 = 一个评分/应用单元）。
   */
  kind: "skill" | "mcp" | "tool";
  name: string;
  /**
   * 能力作用域（additive）：项目 / 全局 / 注入（external）。
   *
   * 旧宿主没有该字段，前端需按缺省回落（注入行由 `origin` 判定）。
   */
  source?: "project" | "global" | "external";
  /** 已按 200 码点截断。 */
  description: string;
  /** 0..1，`noul`；无答案记 0。 */
  score: number;
  /** 能力本身是否允许启用（与会话是否 live 无关，见架构 §7.3）。 */
  applicable: boolean;
  /** `applicable=false` 时的原因；否则可能为 `no-answer`。 */
  reason?: string;
  /** 当前会话启用态（前端勾选初值/回显）。 */
  enabledInSession: boolean;
  /** Tools 单元的工具数（additive；`kind==="tool"` 时必有）。 */
  toolCount?: number;
}

export type JevRankResult =
  | {
      ok: true;
      items: JevRankItem[];
      model: string;
      usage: JevUsage;
      elapsedMs: number;
      /** 逻辑批量请求数（重试不累加）。 */
      requestCount: 1;
      capabilitiesTotal: number;
      pendingOutcome?: JevPendingOutcome;
      /** additive：agent-team 判定结论（只在接入 agent-team 判定时返回）。 */
      agentTeam?: JevAgentTeamDecision;
    }
  | { ok: false; code: JevErrorCode; errors: string[] };

// ---------------------------------------------------------------------------
// apply
// ---------------------------------------------------------------------------

export interface JevApplyInput {
  cwd?: string;
  sessionId: string;
  /**
   * 已勾选能力（只传勾选项）。
   *
   * **允许空数组 `[]`**（task-52）：表示目标集合为空 —— 关闭当前会话全部
   * **可应用**能力（不可应用项不动）；响应 `enabled=0`、`disabled=实际关闭数`。
   * 非数组或超过 500 条仍返回 `bad-request`。
   */
  plan: JevApplyPlanItem[];
}

/**
 * 客户端提交的计划项（**只含勾选项**；宿主只信 `id`，`name`/`target` 仅用于诊断）。
 *
 * 筛选语义（task-42）：宿主把 plan 当「选中集合」——选中项目标 enable，
 * 当前会话里其余**可应用**能力目标 disable（未勾选 = 关闭），只改会话开关。
 * plan 为空数组时表示「一个都不勾选」，即关闭全部可应用能力（task-52）。
 */
export interface JevApplyPlanItem {
  id: string;
  kind: "skill" | "mcp" | "tool";
  name: string;
  target?: string;
  /** 本期客户端只提交勾选项，恒为 true。 */
  enabled: true;
}

export interface JevApplySkipped {
  id: string;
  reason: JevApplySkipReason;
}

export interface JevApplyFailed {
  id: string;
  reason: string;
}

/** 冷会话排队结果回执：读取即消费，附在下一次 rank/apply 成功响应里。 */
export interface JevPendingOutcome {
  /** 激活后实际写入条数（筛选语义下 = 启用数 + 关闭数）。 */
  applied: number;
  failed: number;
  errors: string[];
  /** epoch ms。 */
  at: number;
}

export type JevApplyResult =
  | {
      ok: true;
      /** 本次实际写入条数 = `enabled + disabled`（回滚 = 0）。 */
      applied: number;
      /**
       * 本次实际**启用**的条数（筛选语义：勾选项里当前关闭 → 打开）。
       *
       * additive（task-42）：客户端旧版本忽略该字段即可；`applied` 语义不变。
       */
      enabled: number;
      /** 本次实际**关闭**的条数（筛选语义：可应用但未勾选、当前开启 → 关闭）。 */
      disabled: number;
      skipped: JevApplySkipped[];
      /** true = 冷会话排队，尚未写入（此时 enabled/disabled/applied 均为 0）。 */
      pending: boolean;
      failed?: JevApplyFailed[];
      /** additive：回滚细节/诊断（脱敏）。 */
      errors?: string[];
      /**
       * additive（v1.22.2）：因「同层 runtime 注册冲突」而**不参与禁用**的技能。
       *
       * 这些技能名在 agent 的精确 scope 层已有非本插件的 runtime 注册（宿主同层
       * 同名 runtime 先到先得，本插件的 shadow 无法覆盖），枚举阶段已判
       * `applicable=false` / `reason="same-scope-runtime"`，因此不会进入关闭计划，
       * 也不会进 `failed`。仅在非空时出现（旧客户端忽略即可）。
       */
      runtimeShadowBlocked?: Array<{ id: string; name: string }>;
      /**
       * additive（task-47）：宿主测得的 apply 总耗时（枚举 + 批量写入，毫秒）。
       *
       * 仅成功支返回；客户端可忽略（用于排查「应用中…」过长）。
       */
      elapsedMs?: number;
      pendingOutcome?: JevPendingOutcome;
      /** additive：agent-team 自动启用/派生选择结果。 */
      agentTeam?: JevAgentTeamActivation;
    }
  | { ok: false; code: JevApplyErrorCode; errors: string[] };

// ---------------------------------------------------------------------------
// setConfig
// ---------------------------------------------------------------------------

export interface JevSetConfigInput {
  config: JevConfigInput;
}

export type JevSetConfigResult =
  | { ok: true }
  | { ok: false; code: JevSetConfigErrorCode; errors: string[]; issues?: JevConfigIssue[] };

// ---------------------------------------------------------------------------
// 宿主内部类型（不跨 RPC）
// ---------------------------------------------------------------------------

/**
 * 一条可评分/可应用能力（宿主内部）。
 *
 * 与 `JevRankItem` 的差异：多了写回目标（`write`）、当前会话是否可切换的
 * 原始快照（`canToggleInSession`，冷会话重试就绪用）、MCP 显式会话覆盖
 * （`mcpExplicitToggle`，回滚用）。
 */
export interface JevCapability extends JevCapabilitySourceFields {
  id: string;
  kind: "skill" | "mcp" | "tool";
  name: string;
  /** 已按 200 码点截断（发模型用）。 */
  description: string;
  /** 已按 120 码点截断；空则不带。 */
  whenToUse?: string;
  source: "project" | "global" | "external";
  applicable: boolean;
  reason?: JevApplySkipReason;
  enabledInSession: boolean;
  /** 仅 skill：`skills.sessionList` 的原始 `canToggleInSession`（冷会话为 false）。 */
  canToggleInSession?: boolean;
  /** 仅 MCP：是否存在显式会话覆盖；undefined = 跟随项目默认。 */
  mcpExplicitToggle?: boolean;
  /**
   * 仅 Tools：是否存在显式会话覆盖；undefined = 跟随默认（开启）。
   *
   * 与 `mcpExplicitToggle` 同构，回滚前态用（`JevPrevState` tools 分支）。
   */
  toolsExplicitToggle?: boolean;
  /** 仅 Tools：插件单元的工具数（Diagnostics / rank 结果 `toolCount` 来源）。 */
  toolCount?: number;
  /**
   * MCP / Tools：工具名 + 简述（Tools 为插件单元的工具清单）。
   *
   * 用于 `jev.rank` 让模型知道该 server 实际能做什么（配置条目走宿主
   * `mcpTools(serverName)`，外部注入实例取 `mcp.runtime` 的 `view.tools`）。
   * 只用于 prompt，不跨 RPC 下发。
   */
  tools?: Array<{ name: string; description?: string }>;
  /** 写回目标（不发给模型）。 */
  write: JevCapabilityWrite;
}

/**
 * 写回目标：skills 按 name；MCP 按 config key / serverName；Tools 按插件单元 id
 * （**插件级**：选中 = 该插件全部工具在本会话开启）。
 */
export type JevCapabilityWrite =
  | { type: "skills"; name: string }
  | { type: "mcp"; target: string; targetKind: "project" | "server"; serverName: string }
  | { type: "tools"; unit: string; unitName: string };

/** 写入前的状态快照（回滚用）。 */
export type JevPrevState =
  | { type: "skills"; enabled: boolean }
  | { type: "mcp"; enabled: boolean | undefined }
  | { type: "tools"; enabled: boolean | undefined };

/** 宿主日志接口（`ctx.logger` 的结构子集；缺省时静默）。 */
export interface JevLogger {
  info?(message: string): void;
  warn?(message: string): void;
  error?(message: string): void;
}

/** 宿主 ctx 的结构子集：只用到 get / on / logger。 */
export interface JevHostContext {
  get?: (name: string) => any;
  on?: (event: string, handler: (payload: any) => void) => unknown;
  logger?: JevLogger;
}

/** rank 成功支的收窄别名。 */
export type JevRankSuccess = Extract<JevRankResult, { ok: true }>;

/** apply 成功支的收窄别名。 */
export type JevApplySuccess = Extract<JevApplyResult, { ok: true }>;
