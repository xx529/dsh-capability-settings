/**
 * DSH 原生 agent-team 的 Jev 判定维度与自动启用（v1.21）。
 *
 * DSH 0.2.2-rc.3 的 agent-team 是**按根会话选择**的原生能力：
 *   - `@deepseek-ai/dsh-base` 已挂载 `@deepseek-ai/dsh-agent-team`（服务
 *     `ctx.agentTeams`）与 `@deepseek-ai/dsh-tool-agent-team`；没有 Plugins 页
 *     开关，也不需要改 profile；
 *   - 选择保存在根会话日志的 `team/mode` 事件；服务 API
 *     `ctx.agentTeams.isEnabled(rootAgent)` / `setEnabled(rootAgent, enabled)`；
 *   - 根会话下的全部派生（subagent / subagent_fork）自动继承根会话的 Team
 *     模式；没有按 child 单独选择的能力继承选项；
 *   - 配置 `defaultEnabled` 只作用于之后新建的根会话，resume 不套用。
 *
 * 本模块只做三件事（全部在 Jev 能力判定流程内部，使用侧无感）：
 *   1. 识别输入文本是否提到使用 agent-team（draft / capabilityNeeds / prompt）；
 *   2. 命中时让 Jev 在三种派生继承方式（session / workspace / dynamic）中自动
 *      选择一种，并写入本会话的 `deriveMode`；
 *   3. 自动开启根会话的 agent-team（幂等、失败 fail-open、不阻塞能力应用）。
 *
 * 不新增能力项 / 不进入 enumerateCapabilities / 不受可见性白名单与阈值约束。
 *
 * @module dsh-capability-settings/jev/agent-team
 */

import { errMessage } from "../shared/errors.js";
import type { SessionStateStore } from "../session-state.js";
import { parseNoul } from "./rank.js";
import type { SystemOneQuestion } from "./rank.js";
import type {
  AgentTeamActivationStatus,
  AgentTeamDeriveMode,
  JevAgentTeamActivation,
  JevAgentTeamDecision,
  JevAgentTeamStatus,
  JevLogger,
} from "./types.js";

/** 三种派生继承方式（与 `session-state.ts` 的 `DeriveMode` 一致）。 */
export const AGENT_TEAM_DERIVE_MODES: readonly AgentTeamDeriveMode[] = ["session", "workspace", "dynamic"];

/** 缺少 Jev 答案时的派生方式回退（与插件现有默认一致）。 */
export const DEFAULT_AGENT_TEAM_DERIVE_MODE: AgentTeamDeriveMode = "session";

/** 派生方式判定题的 question id 前缀（与能力 id `cap_…~dim` 不冲突）。 */
export const AGENT_TEAM_DERIVE_QUESTION_PREFIX = "agent_team_derive~";

/** 派生方式判定题的共享 guidance（仅在命中 agent-team 时附加到 rank 请求）。 */
export const AGENT_TEAM_DERIVE_GUIDANCE = [
  "The request also asks for one Agent Team decision.",
  "If the task uses Agent Team (multi-agent collaboration), choose which capability inheritance strategy teammates should use.",
  'Answer each agent_team_derive~* question independently with a probability from 0 to 1 for that strategy being the best fit.',
].join(" ");

/** 单条派生方式题的 id。 */
export function agentTeamDeriveQuestionId(mode: AgentTeamDeriveMode): string {
  return `${AGENT_TEAM_DERIVE_QUESTION_PREFIX}${mode}`;
}

const DERIVE_MODE_SPECS: Record<AgentTeamDeriveMode, { name: string; description: string; task: string; yes: string; no: string }> = {
  session: {
    name: "派生继承会话（session）",
    description:
      "When teammates are spawned, copy the lead session's current explicit capability switches and project its visible skill catalog into each child session. All teammates start with the same capability scope as the lead.",
    task: "If Agent Team is used, should teammates inherit the lead session's current capability scope (session inheritance)?",
    yes: "The task needs teammates to work with the same capabilities the lead session already has.",
    no: "Teammates do not need to inherit the lead session's capability set.",
  },
  workspace: {
    name: "派生继承工作区（workspace）",
    description:
      "When teammates are spawned, do not copy the lead session's switches; each child starts from the workspace / project default capabilities only.",
    task: "If Agent Team is used, should teammates start from workspace / project default capabilities (workspace inheritance) instead of copying the lead session's switches?",
    yes: "The task is best served by workspace defaults and teammates should not copy the lead session's capability scope.",
    no: "Workspace defaults alone are not enough; teammates should not ignore the lead session's capability scope.",
  },
  dynamic: {
    name: "动态选择（dynamic）",
    description:
      "When each teammate is spawned, score the workspace default capabilities against that teammate's first task with Jev and enable only those above the decision threshold; on empty / unavailable fall back to session inheritance.",
    task: "If Agent Team is used, should each teammate's capabilities be selected dynamically by Jev from its own first task (dynamic selection)?",
    yes: "Teammates have distinct sub-tasks, so each one should receive only the capabilities relevant to its own task.",
    no: "A per-teammate dynamic selection is unnecessary or would waste budget; a uniform inheritance strategy is enough.",
  },
};

/** 构造 agent-team 派生方式判定题（3 条 noul；只在命中提及时加入 rank 请求）。 */
export function buildAgentTeamDeriveQuestions(): Record<string, SystemOneQuestion> {
  const questions: Record<string, SystemOneQuestion> = {};
  for (const mode of AGENT_TEAM_DERIVE_MODES) {
    const spec = DERIVE_MODE_SPECS[mode];
    questions[agentTeamDeriveQuestionId(mode)] = {
      type: "noul",
      instructions: {
        task: spec.task,
        capability: {
          kind: "tool",
          name: `agent-team derive mode: ${mode}`,
          description: spec.description,
        },
      },
      criteria: { true: spec.yes, false: spec.no },
    };
  }
  return questions;
}

/** 从 Jev 响应里解析派生方式（最高概率；全缺失返回 undefined）。 */
export function parseAgentTeamDeriveMode(json: unknown): AgentTeamDeriveMode | undefined {
  let best: AgentTeamDeriveMode | undefined;
  let bestScore = -1;
  for (const mode of AGENT_TEAM_DERIVE_MODES) {
    const score = parseNoul(json, agentTeamDeriveQuestionId(mode));
    if (score !== null && score > bestScore) {
      best = mode;
      bestScore = score;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// 提及识别
// ---------------------------------------------------------------------------

/** 正面提及 agent-team 的模式（「agent-team」「agent team」「团队协作」等）。 */
const AGENT_TEAM_MENTION_PATTERNS: readonly RegExp[] = [
  /agent[\s_-]*teams?/gi,
  /智能体团队/g,
  /团队协作/g,
  /团队模式/g,
  /(?:多|多个)\s*(?:agent|代理|智能体)\s*(?:协作|团队)/gi,
];

/** 明确否定前缀（同句内紧邻提及之前）：不要把「不要用 agent-team」判定为使用。 */
const AGENT_TEAM_NEGATION =
  /(?:不(?:要|用|使用|需要|需|必|启用|开启)|无需|禁止|避免|别(?:用|使用|启用|开启)?|without|avoid|\bdon['’]?t\b|\bdo\s+not\b|\bno\b)\s*(?:使用|启用|开启|用|with|use)?\s*$/i;

/** 取匹配点之前同一句/同一行内的前缀（跨句的否定不误伤）。 */
function clausePrefixBefore(text: string, index: number): string {
  const start = Math.max(0, index - 32);
  let prefix = text.slice(start, index);
  const lastBreak = Math.max(
    prefix.lastIndexOf("\n"),
    prefix.lastIndexOf("。"),
    prefix.lastIndexOf("！"),
    prefix.lastIndexOf("？"),
    prefix.lastIndexOf(";"),
    prefix.lastIndexOf("；"),
    prefix.lastIndexOf("."),
    prefix.lastIndexOf("!"),
    prefix.lastIndexOf("?"),
  );
  if (lastBreak >= 0) prefix = prefix.slice(lastBreak + 1);
  return prefix.trimEnd();
}

/**
 * 输入文本是否提到使用 agent-team。
 *
 * 命中规则：出现「agent-team / agent team / agent_teams / 智能体团队 / 团队协作 /
 * 团队模式 / 多 agent 协作」等表述；明确否定（不要/不使用/无需/without…）的命中不算。
 */
export function mentionsAgentTeam(text: unknown): boolean {
  if (typeof text !== "string" || text.trim().length === 0) return false;
  for (const pattern of AGENT_TEAM_MENTION_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const index = typeof match.index === "number" ? match.index : 0;
      if (!AGENT_TEAM_NEGATION.test(clausePrefixBefore(text, index))) return true;
      if (match[0].length === 0) pattern.lastIndex += 1;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// 自动启用控制器
// ---------------------------------------------------------------------------

/** 控制器依赖（宿主 ctx 结构子集）。 */
export interface AgentTeamControllerDeps {
  ctx: any;
  /** 会话状态存储（写 `deriveMode`）。 */
  state?: Pick<SessionStateStore, "ready" | "deriveMode" | "setDeriveMode">;
  logger?: JevLogger;
  now?: () => number;
}

/** 判定选中的派生方式（供 prompt 触发的补选回调用）。 */
export interface AgentTeamDeriveChoice {
  deriveMode: AgentTeamDeriveMode;
  deriveModeSource: "jev" | "default";
}

type DeriveChooser = (text: string) => Promise<AgentTeamDeriveChoice>;

interface StoredDecision extends JevAgentTeamDecision {
  at: number;
}

interface PendingActivation {
  decision: StoredDecision;
  at: number;
}

/** 自动启用控制器（宿主生命周期单例）。 */
export interface AgentTeamController {
  /** rank 成功时记录本会话的判定结论（覆盖旧值）。 */
  recordDecision(input: {
    sessionId: string;
    mentioned: boolean;
    deriveMode?: AgentTeamDeriveMode;
    deriveModeSource?: "jev" | "default";
  }): JevAgentTeamDecision;
  /** 读取本会话最近一次判定结论（诊断 / 测试用）。 */
  decision(sessionId: string): JevAgentTeamDecision | undefined;
  /** 注入 prompt-only 路径的派生方式选择器（由 Jev 管理器提供）。 */
  setDeriveChooser(chooser: DeriveChooser): void;
  /** Jev apply 收尾：按判定结论自动启用 agent-team + 写入派生模式。 */
  applyForSession(input: { sessionId: string; agent?: any }): Promise<JevAgentTeamActivation>;
  /** 只读状态（面板状态标签 + deriveGet）。 */
  status(sessionId: string): JevAgentTeamStatus;
  /** 卸载监听、清理内存表。 */
  dispose(): void;
}

/** 判定结论表的 TTL（覆盖 rank → apply → 首条 prompt 的时间窗）。 */
const DECISION_TTL_MS = 30 * 60 * 1000;

/** 每个根会话最多保留的等待激活项。 */
const PENDING_TTL_MS = 10 * 60 * 1000;

/** 从 agent 对象读 sessionId。 */
function sessionIdOf(agent: any): string | undefined {
  const id = agent?.session?.header?.id ?? agent?.id;
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

/** 是否根会话（Team 模式只允许在根会话上选择；子会话自动继承）。 */
function isRootAgent(agent: any): boolean {
  const header = agent?.session?.header;
  const parent = header?.parentSession;
  if (typeof parent === "string" && parent.length > 0) return false;
  if (header?.origin === "subagent") return false;
  return agent !== null && typeof agent === "object";
}

/** 从 pre-step payload.messages 提取用户输入文本（只取 source.kind='user'）。 */
export function promptTextFromMessages(messages: unknown): string {
  if (!Array.isArray(messages)) return "";
  const parts: string[] = [];
  for (const raw of messages) {
    if (raw === null || typeof raw !== "object") continue;
    const message = raw as { role?: unknown; source?: { kind?: unknown }; content?: unknown };
    const sourceKind = message.source?.kind;
    const isUser = sourceKind === "user" || (sourceKind === undefined && message.role === "user");
    if (!isUser) continue;
    const content = message.content;
    if (typeof content === "string") {
      parts.push(content);
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block === null || typeof block !== "object") continue;
      const text = (block as { type?: unknown; text?: unknown });
      if (text.type === "text" && typeof text.text === "string") parts.push(text.text);
    }
  }
  return parts.join("\n");
}

/** 读取最近一次 `team/mode` 事件（无 live agent 时的只读回退）。 */
function teamEnabledFromSessionEvents(ctx: any, sessionId: string): boolean | undefined {
  try {
    const session = ctx?.get?.("sessions")?.get?.(sessionId);
    const events = typeof session?.snapshotEvents === "function" ? session.snapshotEvents() : undefined;
    if (!Array.isArray(events)) return undefined;
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index];
      if (event?.type !== "team/mode") continue;
      const enabled = event?.data?.enabled;
      return enabled === true;
    }
    return false;
  } catch {
    return undefined;
  }
}

/**
 * 创建 agent-team 自动启用控制器。
 *
 * 注册的监听（都包 try/catch，绝不抛穿宿主事件）：
 *   - `agent/created`：冷会话 apply 排队的启用项在 agent 真正创建时补启用；
 *   - `agent/pre-step`：观察首条/后续用户消息，prompt 里提到 agent-team 时补启用。
 */
export function createAgentTeamController(deps: AgentTeamControllerDeps): AgentTeamController {
  const { ctx, logger, state } = deps;
  const now = deps.now ?? (() => Date.now());
  const decisions = new Map<string, StoredDecision>();
  const pendingActivations = new Map<string, PendingActivation>();
  const lastOutcomes = new Map<string, JevAgentTeamActivation>();
  const unavailableWarned = new Set<string>();
  const listeners: Array<() => void> = [];
  let chooser: DeriveChooser | undefined;
  let disposed = false;

  function prune(): void {
    const current = now();
    for (const [id, decision] of decisions) {
      if (current - decision.at > DECISION_TTL_MS) decisions.delete(id);
    }
    for (const [id, pending] of pendingActivations) {
      if (current - pending.at > PENDING_TTL_MS) pendingActivations.delete(id);
    }
  }

  function teamService(): any {
    try {
      return ctx?.get?.("agentTeams");
    } catch {
      return undefined;
    }
  }

  function serviceSupported(): boolean {
    const teams = teamService();
    return (
      teams !== null &&
      typeof teams === "object" &&
      typeof teams.setEnabled === "function" &&
      typeof teams.isEnabled === "function"
    );
  }

  function liveAgentOf(sessionId: string): any | undefined {
    try {
      const agents = ctx?.get?.("agents");
      const direct = agents?.get?.(sessionId);
      if (direct !== undefined && direct !== null) return direct;
      const list = agents?.list?.() ?? [];
      if (Array.isArray(list)) {
        const hit = list.find((agent: any) => agent?.id === sessionId || agent?.session?.header?.id === sessionId);
        if (hit !== undefined) return hit;
      }
    } catch {
      /* agents 服务缺失：按无 live agent 处理 */
    }
    return undefined;
  }

  function recordOutcome(sessionId: string, activation: JevAgentTeamActivation): JevAgentTeamActivation {
    lastOutcomes.set(sessionId, activation);
    // 有界：最多保留 128 条最近结果，防止长期运行内存增长。
    while (lastOutcomes.size > 128) {
      const oldest = lastOutcomes.keys().next().value;
      if (oldest === undefined) break;
      lastOutcomes.delete(oldest);
    }
    return activation;
  }

  async function applyDeriveMode(
    sessionId: string,
    mode: AgentTeamDeriveMode,
    activation: JevAgentTeamActivation,
  ): Promise<void> {
    if (state === undefined) return;
    try {
      await state.ready();
      const current = state.deriveMode(sessionId);
      if (current === mode) {
        activation.deriveMode = mode;
        activation.deriveModeApplied = false;
        return;
      }
      await state.setDeriveMode(sessionId, mode);
      activation.deriveMode = mode;
      activation.deriveModeApplied = true;
    } catch (error) {
      activation.deriveMode = mode;
      activation.errors = [...(activation.errors ?? []), `deriveMode: ${errMessage(error)}`];
      logger?.warn?.(`capability-panel: 写入 agent-team 派生方式失败（session ${sessionId}）：${errMessage(error)}`);
    }
  }

  async function activate(input: {
    sessionId: string;
    decision?: StoredDecision;
    agent?: any;
    text?: string;
    forceSelected?: boolean;
    signal?: AbortSignal;
  }): Promise<JevAgentTeamActivation> {
    const { sessionId, decision } = input;
    const selected = input.forceSelected === true || decision?.selected === true;
    if (!selected) {
      return { selected: false, status: "skipped", reason: "not-mentioned" };
    }
    const activation: JevAgentTeamActivation = { selected: true, status: "pending" };

    // 1) 派生继承方式：优先 rank 判定结果；prompt-only 路径现场问一次 Jev。
    let deriveMode = decision?.deriveMode;
    let deriveSource = decision?.deriveModeSource;
    if (deriveMode === undefined && input.text !== undefined && chooser !== undefined) {
      try {
        const choice = await chooser(input.text);
        deriveMode = choice.deriveMode;
        deriveSource = choice.deriveModeSource;
      } catch (error) {
        logger?.warn?.(`capability-panel: agent-team 派生方式判定失败（session ${sessionId}）：${errMessage(error)}`);
      }
    }
    if (deriveMode !== undefined) {
      const shouldApply = deriveSource === "jev" || decision?.selected === true;
      if (shouldApply) await applyDeriveMode(sessionId, deriveMode, activation);
    }

    // 2) 原生 agent-team 开启（幂等）。
    if (!serviceSupported()) {
      activation.status = "unavailable";
      activation.reason = "agentTeams service unavailable";
      activation.errors = [...(activation.errors ?? []), "agentTeams service unavailable"];
      if (!unavailableWarned.has(sessionId)) {
        unavailableWarned.add(sessionId);
        logger?.warn?.(
          `capability-panel: 检测到 agent-team 但宿主未提供 agentTeams 服务（session ${sessionId}）；agent-team 未开启`,
        );
      }
      if (input.agent !== undefined) recordOutcome(sessionId, activation);
      return activation;
    }
    const teams = teamService();
    const agent = input.agent ?? liveAgentOf(sessionId);
    if (agent === undefined || agent === null) {
      activation.status = "pending";
      activation.reason = "session not live";
      return activation;
    }
    if (!isRootAgent(agent)) {
      activation.status = "skipped";
      activation.reason = "not-root";
      return activation;
    }
    let already = false;
    try {
      already = teams.isEnabled(agent) === true;
    } catch {
      already = false;
    }
    if (already) {
      activation.status = "already-enabled";
      recordOutcome(sessionId, activation);
      return activation;
    }
    try {
      await teams.setEnabled(agent, true, input.signal);
      activation.status = "enabled";
      recordOutcome(sessionId, activation);
      logger?.info?.(
        `capability-panel: 已按 Jev 判定自动开启 agent-team（session ${sessionId}，派生方式 ${
          activation.deriveMode ?? "保持现有"
        }）`,
      );
    } catch (error) {
      activation.status = "failed";
      activation.reason = "setEnabled failed";
      activation.errors = [...(activation.errors ?? []), errMessage(error)];
      recordOutcome(sessionId, activation);
      logger?.warn?.(
        `capability-panel: 自动开启 agent-team 失败（session ${sessionId}，能力应用不受影响）：${errMessage(error)}`,
      );
    }
    return activation;
  }

  // —— 生命周期监听 ——

  async function onAgentCreated(payload: any): Promise<void> {
    if (disposed) return;
    try {
      const agent = payload?.agent;
      const sessionId = sessionIdOf(agent);
      if (sessionId === undefined) return;
      const pending = pendingActivations.get(sessionId);
      if (pending === undefined) return;
      pendingActivations.delete(sessionId);
      await activate({ sessionId, decision: pending.decision, agent });
    } catch (error) {
      logger?.warn?.(`capability-panel: agent-team 冷会话补启用失败：${errMessage(error)}`);
    }
  }

  async function onPreStep(payload: any, next: any): Promise<any> {
    if (!disposed) {
      try {
        const agent = payload?.agent;
        const sessionId = sessionIdOf(agent);
        if (sessionId !== undefined && isRootAgent(agent)) {
          const text = promptTextFromMessages(payload?.messages);
          if (text.length > 0 && mentionsAgentTeam(text)) {
            const teams = teamService();
            let already = false;
            if (serviceSupported()) {
              try {
                already = teams.isEnabled(agent) === true;
              } catch {
                already = false;
              }
            }
            if (!already) {
              const decision = decisions.get(sessionId);
              const activation = await activate({
                sessionId,
                ...(decision !== undefined ? { decision } : {}),
                agent,
                text,
                forceSelected: true,
                ...(payload?.signal !== undefined ? { signal: payload.signal } : {}),
              });
              if (activation.status !== "skipped") recordOutcome(sessionId, activation);
            }
          }
        }
      } catch (error) {
        logger?.warn?.(`capability-panel: agent-team prompt 检测失败（fail-open）：${errMessage(error)}`);
      }
    }
    return typeof next === "function" ? next() : undefined;
  }

  if (typeof ctx?.on === "function") {
    const offCreated = ctx.on("agent/created", (payload: any) => onAgentCreated(payload));
    if (typeof offCreated === "function") listeners.push(offCreated as () => void);
    const offPreStep = ctx.on("agent/pre-step", (payload: any, next: any) => onPreStep(payload, next));
    if (typeof offPreStep === "function") listeners.push(offPreStep as () => void);
  }

  return {
    recordDecision(input) {
      prune();
      const decision: StoredDecision = {
        selected: input.mentioned === true,
        mentioned: input.mentioned === true,
        ...(input.mentioned === true && input.deriveMode !== undefined
          ? { deriveMode: input.deriveMode, deriveModeSource: input.deriveModeSource ?? "default" }
          : {}),
        at: now(),
      };
      decisions.set(input.sessionId, decision);
      return {
        selected: decision.selected,
        mentioned: decision.mentioned,
        ...(decision.deriveMode !== undefined ? { deriveMode: decision.deriveMode } : {}),
        ...(decision.deriveModeSource !== undefined ? { deriveModeSource: decision.deriveModeSource } : {}),
      };
    },

    decision(sessionId) {
      prune();
      const decision = decisions.get(sessionId);
      if (decision === undefined) return undefined;
      return {
        selected: decision.selected,
        mentioned: decision.mentioned,
        ...(decision.deriveMode !== undefined ? { deriveMode: decision.deriveMode } : {}),
        ...(decision.deriveModeSource !== undefined ? { deriveModeSource: decision.deriveModeSource } : {}),
      };
    },

    setDeriveChooser(next) {
      chooser = next;
    },

    async applyForSession(input) {
      if (disposed) return { selected: false, status: "skipped", reason: "disposed" };
      prune();
      const decision = decisions.get(input?.sessionId ?? "");
      if (decision === undefined || decision.selected !== true) {
        return { selected: false, status: "skipped", reason: decision === undefined ? "no-decision" : "not-mentioned" };
      }
      const sessionId = input.sessionId;
      const activation = await activate({
        sessionId,
        decision,
        ...(input.agent !== undefined ? { agent: input.agent } : {}),
      });
      if (activation.status === "pending") {
        pendingActivations.set(sessionId, { decision, at: now() });
      }
      return recordOutcome(sessionId, activation);
    },

    status(sessionId) {
      const supported = serviceSupported();
      let enabled = false;
      if (supported) {
        const agent = liveAgentOf(sessionId);
        if (agent !== undefined && isRootAgent(agent)) {
          try {
            enabled = teamService()?.isEnabled?.(agent) === true;
          } catch {
            enabled = false;
          }
        } else {
          enabled = teamEnabledFromSessionEvents(ctx, sessionId) === true;
        }
      }
      const last = lastOutcomes.get(sessionId);
      const status: JevAgentTeamStatus = { supported, enabled };
      if (last !== undefined) {
        status.lastStatus = last.status as AgentTeamActivationStatus;
        if (last.errors !== undefined && last.errors.length > 0) status.errors = [...last.errors];
      }
      return status;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const off of listeners) {
        try {
          off();
        } catch {
          /* 监听移除失败不阻断卸载 */
        }
      }
      listeners.length = 0;
      decisions.clear();
      pendingActivations.clear();
      lastOutcomes.clear();
      unavailableWarned.clear();
    },
  };
}
