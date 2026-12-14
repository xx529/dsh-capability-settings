# Jev 判定支持原生 agent-team · 调研与实现（v1.21）

| 项 | 值 |
|---|---|
| 任务 | 改能力判定支持 agent-team（`task_mxn0p31y518452`） |
| 仓库 | `dsh-capability-settings`（只改本仓库；不改 DSH 本体 / 其它插件） |
| 运行基线 | DeepSeek Harness `0.2.2-rc.3`（Desktop，`DSH_PROFILE=desktop`） |
| 用户拍板 | ① 派生继承方式：自动选择；② dsh-commander 派发时只在 prompt 或 capabilityNeeds 提到使用 agent-team，就自动调用，使用侧无感 |

---

## 1. 调研结论（DSH 原生 agent-team）

以下事实读自本机运行版本 `@deepseek-ai/*@0.2.2-rc.3` 的包 README / `src/`
（`/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/`）。

### 1.1 如何开启

| 维度 | 事实 | 证据 |
|---|---|---|
| 是否要装/切 profile bundle | **不需要**。`@deepseek-ai/dsh-base` 已依赖并挂载 `@deepseek-ai/dsh-agent-team`（服务 `ctx.agentTeams`）与 `@deepseek-ai/dsh-tool-agent-team`（4 个任务板工具 + guidance）；Web bundle 挂载 `@deepseek-ai/dsh-client-ui-agent-team` | `dsh-base/package.json`、`dsh-base/README.md`、`dsh-base/cordis.patch.yml` |
| 有没有全局 feature 开关 / Plugins 页开关 | **没有**。升级指南明确：`The Plugins page has no separate Agent Teams switch`；不需要在 profile 里加 feature | `docs/upgrade-guide/v0.2.1-rc.2/session-team-mode/guide.md` |
| 真正的开关 | **按根 Session 选择的 `team/mode` 会话事件**（`{enabled: boolean}`），保存在根会话日志里；根会话的所有派生（subagent / subagent_fork）共享/继承该选择 | `dsh-agent-team/src/index.ts`（`setEnabled` 追加 `team/mode` 并 flush）、`dsh-agent-team/src/projection.ts` |
| 插件 API | `ctx.agentTeams.isEnabled(caller)` 读取；`ctx.agentTeams.setEnabled(rootAgent, enabled, signal?)` 写入（仅根会话允许，子会话调用抛 `TEAM_LEAD_REQUIRED`）；浏览器侧是 `remote.agentTeams.setEnabled(rootSessionId, enabled)` | `dsh-agent-team/README.md`、`src/index.ts`、`v0.2.1-rc.3/team-mode-menu/guide.md` |
| 配置 `defaultEnabled` | 默认 `false`；设为 `true` 只在**新建根会话**创建前保存 `team/mode`，已有选择优先，**resume 不套用**；它属于 profile 配置，不是按判定动态开关 | `dsh-agent-team/README.md` |
| UI 入口 | 根会话模型/推理菜单里的 **Use Agent Teams** 开关；关闭后保留任务与 subagents，重新开启可恢复已有任务；`/team on/off` 已移除 | `dsh-client-ui-agent-team/README.md`、升级指南 |

结论：**开启方式 = 在目标根会话上调用 `ctx.agentTeams.setEnabled(rootAgent, true)`**；
不需要改 profile、不需要 feature flag、不需要改 DSH 本体。

### 1.2 派生 / 继承方式有哪些可选值

DSH 原生 agent-team 没有「子代理能力继承方式」的独立配置项：

- **Team 模式继承**：根会话的选择对整棵 subagent 树生效（`isEnabled(caller)` 用
  `subagents.rootOf(caller)` 解析根会话）；所有 descendant 自动继承 live root 的模式，
  不能按 child 另设。
- **成员如何派生**：teammate 就是标准 subagent，由 `subagent`（fresh，全新上下文）或
  `subagent_fork`（继承已完成轮次的对话历史）创建；两者都走标准 `list_agents` /
  `send_message` / `wait_agent` 工具。`agent/created` 里 teammate/subagent 的区分只
  影响本插件自己的派生能力快照，不影响 Team 模式继承。
- **技能 / MCP / Tools 等能力继承**：DSH 原生委派继承只覆盖 sandbox / approval /
  permissionPreset；**不含** skills / MCP / Tools。所以「派生继承方式」在本插件内有
  三个既有取值：`session`（派生继承会话）、`workspace`（派生继承工作区）、
  `dynamic`（动态选择，按 child 首条任务跑 Jev 打分）。

实现口径：Jev 判定命中 agent-team 时，**由 Jev 在这三个既有派生方式中自动选择一种**
写入本会话 `deriveMode`，不新增用户按钮 / 参数 / 选择项。

### 1.3 与 dsh-commander 派发的输入边界

dsh-commander `0.4.0` 的 `capabilityDraft(task, capabilityNeeds)` 构造的 rank draft 是：

```
<task.title>
<task.goal>
能力需求：<capabilityNeeds.join('；')>   // 有 needs 时
```

**draft 不含派发 `prompt`**；`prompt` 是 `controller.prompt({ content:[{type:'text',text}] })`
原样投给新会话的首条用户消息。因此本插件分两路识别：

1. **draft / capabilityNeeds**：`jev.rank` 直接对 draft 做提及检测；
2. **prompt**：对通过 `agent/pre-step` 观察到的用户消息（`source.kind === 'user'`
   的 text 块）做提及检测；这条路径发生在首轮工具表已解析之后，Team 工具与
   guidance 从**下一步**起可见（`subagent` 等标准工具本身一直可用）。

---

## 2. 判定输入

- **提及识别**（`mentionsAgentTeam`）：命中 `agent-team` / `agent team` /
  `agent_team` / `agent teams` / `智能体团队` / `团队协作` / `团队模式` /
  `多 agent 协作` 等表述；同句内紧邻的明确否定（不要 / 不使用 / 无需 / 禁止 /
  avoid / without / don't …）不计命中。普通文本不命中。
- **未提到**：`rank` 不追加派生方式题、`selected=false`；`apply` 不调用
  `setEnabled`，也不改 `deriveMode`。
- 判定结果以 **additive 字段** `agentTeam` 出现在 `jev.rank` / `jev.apply` 成功
  响应中（`dsh-commander` 的旧解析忽略未知字段，零改动）。
- agent-team **不是能力项**：不进入 `enumerateCapabilities()`，不占 `items`，
  不能被面板勾选，不计入 `capabilitiesTotal`，不受 `decisionThreshold` 影响。

---

## 3. 自动启用与派生方式自动选择

### 3.1 派生方式由 Jev 决定

命中 agent-team 时，在 `jev.rank` 的同一批 systemone 请求里追加 3 条 `noul`
定义题（`agent_team_derive~session|workspace|dynamic`），分别描述三种既有派生方式；
取概率最高者为本次 `deriveMode`。仅命中时追加，常规请求体积不变。

- 派生方式解析失败 / 无答案 → 回退默认 `session`（`deriveModeSource: "default"`）。
- prompt-only 路径（rank 草稿未命中、首条 prompt 命中）现场用同一组 3 题问一次
  Jev（单次上限 8s）；选择成功则写 `deriveMode`；若 Jev 不可用/超时，则**不覆盖**
  会话现有派生方式（保持用户/默认设置），只自动开启 agent-team。

### 3.2 开启时机与顺序

| 触发点 | 时机 | 行为 |
|---|---|---|
| `jev.apply`（live 会话） | 能力写入完成后（`dsh-commander` 新会话 `controller.create` 后 agent 通常已 live） | 写 `deriveMode`（若有）→ `isEnabled` 已 true 则跳过；否则 `setEnabled(root, true)` 并 flush |
| `jev.apply`（冷会话） | 会话尚无 live agent | 先写 `deriveMode`；agent-team 进入 pending 队列，`agent/created` 时补启用（监听器 await 完成） |
| `agent/pre-step`（prompt 命中） | 首条/后续用户消息提到 agent-team 且当前未启用 | 写派生方式（有 Jev 选择时）→ `setEnabled(root, true)` |

- **幂等**：`isEnabled(root) === true` 时直接返回 `already-enabled`，不重复追加
  `team/mode`；`deriveMode` 与现值相同不重复写；同一 pre-step 已开启时不再触发。
- **只作用于根会话**：子会话（`parentSession` / `origin=subagent`）上检测到提及
  不会越权调用 `setEnabled`（原生 API 也拒绝非根调用）；Team 模式由根会话自动继承。
- **失败回退与提示**：`setEnabled` 失败只记 warning 并返回
  `agentTeam.status = "failed"` + `errors`（`unavailable` 表示宿主没有
  `agentTeams` 服务）；**能力 apply 本身仍返回 ok**，不写失败、不回滚能力开关。
  后续 apply / prompt 命中可重试。面板会话能力页显示只读状态标签：
  已开启显示「Agent Team 已开启」，最近一次失败/不可用显示「Agent Team 未开启」
  并带错误 tooltip（`session.deriveGet` 的 additive `agentTeam` 字段）。
- **不提供关闭**：判定只会自动开启，不会自动关闭；用户仍可用宿主菜单的
  **Use Agent Teams** 手动关闭，之后没有新的命中输入/apply 时不会被重新打开。

---

## 4. 使用侧无感与面板关系

- 不是新能力项：面板不新增勾选行 / 不新增按钮 / 不新增参数 / 不新增下拉；
  使用侧只需在 prompt 或 capabilityNeeds 里提到 agent-team（「agent-team」「团队协作」
  等）。
- 与能力可见性 / 白名单（`visibility`）、`jevExcluded`、阈值（`decisionThreshold`）、
  项目默认关闭声明**均无关**：它属于 DSH 原生能力，base bundle 始终挂载；本插件不
  对它做 restrict / shadow / 白名单过滤。
- 能力面板体现：**只展示只读状态**——会话能力页筛选行的 `Agent Team 已开启` /
  `Agent Team 未开启` 标签（来自 `session.deriveGet.agentTeam`），无开关控件；
  主面板三域计数与 Jev 结果列表不包含 agent-team。
- 派生继承下拉仍保留（用户可手动改）；Jev 命中 agent-team 时会按判定覆盖本会话
  `deriveMode`，与手动修改共用同一个 `session-capabilities.json` 字段。

---

## 5. 改动文件

| 文件 | 改动 |
|---|---|
| `src/jev/agent-team.ts`（新） | 提及检测、3 条派生方式题构造/解析、自动启用控制器（`deriveMode` 写入、`setEnabled` 幂等、冷会话排队、pre-step prompt 观察、状态与失败记录） |
| `src/jev/types.ts` | additive 类型：`AgentTeamDeriveMode` / `JevAgentTeamDecision` / `JevAgentTeamActivation` / `JevAgentTeamStatus`；`JevRankResult.agentTeam`、`JevApplyResult.agentTeam`；`JevLogger.info?` |
| `src/jev/manager.ts` | 命中时追加派生方式题并解析、记录判定；`apply` 收尾调用控制器；提供 prompt-only 的派生方式 Jev 选择器；`agentTeam` 依赖可选 |
| `src/index.ts` | 创建控制器、传入 Jev 管理器；`session.deriveGet` 增加只读 `agentTeam`；卸载清理；导出纯函数 |
| `src/client/api.ts` / `api-adapter.ts` | `DeriveGetResult.agentTeam`、`JevRankResult/JevApplyResult.agentTeam` 类型与解析 |
| `src/client/composer-capability.tsx` / `styles.ts` | 会话能力页只读状态标签；apply 后刷新派生状态 |
| `tests/agent-team.test.mjs`（新） | 提及/否定、派生题解析、命中启用+派生自动选择、未命中不启用、幂等、失败回退、prompt-only、冷会话、子会话不越权 |

## 6. 边界与待确认

- **不改 DSH 本体**：原生 agent-team 已由 base bundle 提供，本插件只调用公开服务
  `ctx.agentTeams`；不需要改 `dsh-commander`（draft 已含 capabilityNeeds，prompt 由
  pre-step 路径覆盖）。
- **首轮时序限制**：prompt-only 命中在 `agent/pre-step` 才可观测到文本，而该步的
  `tools.resolve()` 发生在 pre-step 之前，因此 Team 任务工具/guidance 从下一模型
  step 可见；draft / capabilityNeeds 命中在 `apply` 时已开启，首轮即生效。
- **Jev 派生方式题的实际选择质量**：沿用 systemone `noul` 题型（与现有能力题同构），
  真实模型上的三种派生方式区分度需真机用真实 key 复核（单测使用 fake Jev）。
- **冷会话排队 TTL**：判定结论保留 30 分钟；pending 激活 10 分钟，超时丢弃（只影响
  极少见的「rank 后长时间不创建 agent」场景）。
- **历史会话**：本机制只对发生 Jev rank/apply 或出现提及 prompt 的会话生效；
  不回溯已开启的旧会话。
