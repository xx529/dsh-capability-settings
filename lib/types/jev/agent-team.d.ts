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
import type { SessionStateStore } from "../session-state.js";
import type { SystemOneQuestion } from "./rank.js";
import type { AgentTeamDeriveMode, JevAgentTeamActivation, JevAgentTeamDecision, JevAgentTeamStatus, JevLogger } from "./types.js";
/** 三种派生继承方式（与 `session-state.ts` 的 `DeriveMode` 一致）。 */
export declare const AGENT_TEAM_DERIVE_MODES: readonly AgentTeamDeriveMode[];
/** 缺少 Jev 答案时的派生方式回退（与插件现有默认一致）。 */
export declare const DEFAULT_AGENT_TEAM_DERIVE_MODE: AgentTeamDeriveMode;
/** 派生方式判定题的 question id 前缀（与能力 id `cap_…~dim` 不冲突）。 */
export declare const AGENT_TEAM_DERIVE_QUESTION_PREFIX = "agent_team_derive~";
/** 派生方式判定题的共享 guidance（仅在命中 agent-team 时附加到 rank 请求）。 */
export declare const AGENT_TEAM_DERIVE_GUIDANCE: string;
/** 单条派生方式题的 id。 */
export declare function agentTeamDeriveQuestionId(mode: AgentTeamDeriveMode): string;
/** 构造 agent-team 派生方式判定题（3 条 noul；只在命中提及时加入 rank 请求）。 */
export declare function buildAgentTeamDeriveQuestions(): Record<string, SystemOneQuestion>;
/** 从 Jev 响应里解析派生方式（最高概率；全缺失返回 undefined）。 */
export declare function parseAgentTeamDeriveMode(json: unknown): AgentTeamDeriveMode | undefined;
/**
 * 输入文本是否提到使用 agent-team。
 *
 * 命中规则：出现「agent-team / agent team / agent_teams / 智能体团队 / 团队协作 /
 * 团队模式 / 多 agent 协作」等表述；明确否定（不要/不使用/无需/without…）的命中不算。
 */
export declare function mentionsAgentTeam(text: unknown): boolean;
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
    applyForSession(input: {
        sessionId: string;
        agent?: any;
    }): Promise<JevAgentTeamActivation>;
    /** 只读状态（面板状态标签 + deriveGet）。 */
    status(sessionId: string): JevAgentTeamStatus;
    /** 卸载监听、清理内存表。 */
    dispose(): void;
}
/** 从 pre-step payload.messages 提取用户输入文本（只取 source.kind='user'）。 */
export declare function promptTextFromMessages(messages: unknown): string;
/**
 * 创建 agent-team 自动启用控制器。
 *
 * 注册的监听（都包 try/catch，绝不抛穿宿主事件）：
 *   - `agent/created`：冷会话 apply 排队的启用项在 agent 真正创建时补启用；
 *   - `agent/pre-step`：观察首条/后续用户消息，prompt 里提到 agent-team 时补启用。
 */
export declare function createAgentTeamController(deps: AgentTeamControllerDeps): AgentTeamController;
export {};
