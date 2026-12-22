# AGENTS.md

本仓库是 **DeepSeek Harness（DSH）插件** `dsh-capability-settings`（上游
`@chengdb/capability-panel` 的 fork）：上游 `chengdb/dsh-plugin-capability-panel`，本仓库
origin 为 `xx529/dsh-capability-settings`。作用是在 DSH 的 Web GUI 里浏览/管理项目级与
全局能力（Skills、MCP 服务器、快捷消息），并在输入框提供快捷弹层。

**包名与插件 id 必须成套一致**：`package.json` 的 `name`、`tsdown.config.ts` 的
`pluginId`（客户端 bundle 注册 id，DSH 加载器要求它等于解析后的包名，否则运行时报
`loaded without registering`）、`cordis.patch.yml` 的 `insert[].name` 三者必须相同。
`cordis.patch.yml` 的 `id: capability-panel`（profile patch 覆盖键）与 RPC 通道
`/capability-panel` 与包名无关，保持不动；插件数据目录与包名一致
（`<dshHome>/storages/dsh-capability-settings/`，SQLite 库 + 配置 JSON + 缓存 + `logs/`；旧 `<dshHome>/dsh-capability-settings/` 首次启动复制迁移并保留作回滚备份；更早目录 `capability-panel/` 首次读取时自动迁移）。
改包名还必须同步 profile `dependencies` 键与 `dsh.profile.bundles` 条目并重装。

---

## 常用命令

```bash
pnpm install         # 依赖（Node 22.x，与 DSH 运行时一致）
pnpm typecheck       # tsc --noEmit
pnpm build           # = pnpm host (tsc -p tsconfig.json) + pnpm bundle (tsdown)
pnpm host            # 仅宿主侧 tsc 编译（产物 lib/**.js + lib/types/**.d.ts）
pnpm bundle          # 仅客户端 tsdown 打包（产物 lib/client.js + lib/client.map）
pnpm push:install    # 推送 + 重装当前 profile（= bash scripts/push-and-reinstall.sh）
```

本地回归套件（**已 gitignore，不在版本库**）：`bash notes/verify/run-all.sh`。
它依赖 `notes/verify/tmp/` 里预装的 jsdom 与本地 MCP 测试服务器。**不要随手删
`notes/verify/tmp`**：删了会导致 bug1-e2e / composer-api-cache / probe-connectivity
报模块找不到（不是代码回归）。恢复方式：

```bash
bash notes/verify/setup.sh                     # 重建编译产物 + 本地 MCP 测试服务器
npm i --prefix notes/verify/tmp/env jsdom      # 重装 jsdom（harness 用绝对路径加载它）
```

## 推送 + 重装（一条命令）

改完 `src/` 并提交后，用脚本完成「构建 → push → 重装 profile」，不要再手摸 DSH CLI
路径和 pnpm 语义：

```bash
bash scripts/push-and-reinstall.sh                  # 默认 push master + 重装 desktop
bash scripts/push-and-reinstall.sh --dry-run        # 只打印参数与计划命令，不写入
bash scripts/push-and-reinstall.sh --profile web    # 换 profile
bash scripts/push-and-reinstall.sh --ref feat/x --no-push   # 远端已有分支，只重装
bash scripts/push-and-reinstall.sh --no-build       # 跳过 typecheck/build
pnpm push:install                                   # 等价入口
```

脚本固定做的事（对应当前踩过的坑）：

1. 先打印参数：repo / 包名+版本 / remote+ref / profile 目录 / DSH_HOME / dsh CLI
   路径与版本 / profile 当前 spec / 已安装 commit；
2. 要求工作区干净（`--force` 可跳过）；`pnpm typecheck && pnpm build`，构建后若
   工作区出现变化（`lib/**` 落后于 `src/`）会中止并提示先提交；
3. `git push <remote> <ref>`；
4. 装进 profile：已安装 → `pnpm update <包名>`（**必须 update**；`install` 不会重新
   解析 `github:…#master`，会报 Already up to date）；未安装 → `pnpm add
   github:<owner>/<repo>#<ref>`；`update` 后 commit 没变时打印提示，可加
   `--force-reinstall` 走 remove + add；
5. 校验并补齐 profile `package.json` 的 `dsh.profile.bundles` 条目，最后打印安装后
   commit / 版本 / patch insert 名，并提示**重启 DeepSeek Harness**（只刷新页面不够，
   宿主内存里仍是旧模块）。

要点：**必须用桌面应用自带的 CLI**
`/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`
（脚本默认值；PATH 里的 `dsh` 曾解析到 0.1.2-alpha.2，脚本会直接拒绝 0.1.x）。
写 `~/.dsh` 在 DSH 沙箱里会报 `sandbox: file access denied`，用
danger-full-access 审批重试同一条命令即可。手动兜底通道仍是 `plugin_manager` 的
`remove_bundle` + `install_bundle`（desktop profile 是 `patchReload: live`：宿主
热生效，客户端 UI 需刷新页面）。

---

## 插件市场收录（awesome-dsh-plugin）

市场 <https://awesome-dsh-plugin.com/> 的目录唯一来源是上游仓库
`awesome-dsh-plugin/awesome-dsh-plugin` 的 `data/plugins/<owner>__<repo>.yml`
（一个插件一个文件，README 与站点自动生成）。本仓库条目的副本在
`docs/marketplace/awesome-dsh-plugin.yml`，提交流程 / CI 检查 / PR 模板在
`docs/marketplace/README.md`——要改描述或重新提交时照那份文档走，不要重新探索。

- 收录门槛：`dsh.bundle`（本仓库已满足）+ 仓库 `dsh-plugin` topic + 仓库满 1 天 +
  **描述与代码一致**（评审逐条核对，夸大是主要打回原因）；
- 本仓库条目：`data/plugins/xx529__dsh-capability-settings.yml`，分类 `ui`；
- 改包名 / 插件能力时同步改这份 yml（两处：本仓库副本 + 上游 PR），一个 PR 只动自己这一条；
- 未发 npm / Release tarball：源码安装走已提交的 `lib/`，市场条目无需 `tarball:`。

---

## 架构地图（src/）

| 文件 | 职责 |
|---|---|
| `src/index.ts` | 宿主插件入口：导出 `{ name, inject, apply }`，在 `ctx.capabilityPanel` 提供服务；装配 skills / mcp / quickMessages 三个域 + overrides / imports + MCP loader / usage |
| `src/channel.ts` | RPC 通道名唯一来源：`CHANNEL = "/capability-panel"`（两端 import，禁止硬编码） |
| `src/remote.ts` | 宿主 ⇄ 浏览器 RPC：在 `webServer` 挂 `CHANNEL` 前缀路由；endpoint 为 `skills.* / mcp.* / quick.* / overrides.*`（见文件头注释与路由表） |
| `src/client.ts` | 客户端插件入口：注入样式/语言包，注册 `sidebar.panellist` + `main`（面板）与 `conversation.input.*`（composer），构造面板 api 与**每会话** composer api |
| `src/client/*.tsx` | UI：`panel.tsx`（skills/quick 共用列表/详情）、`mcp-panel.tsx`、`quick-messages-panel.tsx`、`detail-shell.tsx`（v22 详情页共用外壳：`DetailPage` 固定头部三段 / `DetailTitleBar` / `DetailStrip` / `ToggleSwitch` / `MoreMenu` / `MetaPanel`）、`composer-*.tsx`、`composer-capability.tsx`（会话能力：首屏 `conversation.hero.options` 行内入口 + 背景模糊配置弹窗 + 顶部「能力」Tab 整页；Tab 打开时隐藏输入框）、`mcp-debug-dialog.tsx`（v25：工具调试弹窗，表单/JSON 双模式 + 结果渲染）、`prompt-panel.tsx`（Prompt 域列表/详情/编辑器/可见范围弹层）、`prompt-tab.tsx`（首屏/会话内 Prompt Tab 卡片网格）、`select.tsx`（自绘下拉）、`panel-entry.tsx`（主区域页面 + 侧栏图标）、`styles.ts` |
| `src/{skills,mcp,quick-messages,overrides,imports}/` | 各域宿主实现（配置读写、CRUD、挂载、探测、声明文件）；`mcp/invoke.ts` = 调试调用（一次性 `callTool` + 结果预算）；`skills/session.ts` = 会话级 Skills 开关（agent 作用域同名 runtime shadow，按会话落盘 + 项目默认投影） |
| `src/prompt/` | **Prompt 域（v23）**：`paths.ts`（宿主语义 home / `.git` 项目根 / 目录链 / 候选）、`store.ts`（`prompt-policy.json` 0600 + 原子写 + 锁；冻结清单入 SQLite `prompt_manifests` / `prompt_manifest_files`，旧 JSON 一次性导入）、`host.ts`（`loader.import` 取宿主 `dsh-agent-instructions`；虚拟 fs 只暴露允许集合 → 拼接/去重/预算/framing 全由宿主完成）、`manager.ts`（列表/读写/策略/冻结清单）、`inject.ts`（root `agent/pre-step` + `prepend`：首轮用宿主渲染结果替换 baseline 正文，之后丢弃增量并清 inbox；resume/compaction 按冻结正文重放；fail-open） |
| `src/session-state.ts` | 会话级开关持久化（SQLite `sessions` / `session_toggles`，WAL + 行级 UPSERT/DELETE + 懒加载 + 两阶段对账；旧 `session-capabilities.json` 一次性导入保留备份；Skills / MCP / Tools / 派生继承（含 `derivedDynamic`）共用一个实例） |
| `src/derive/manager.ts` | 派生继承（spawn-time snapshot）：`agent/created` 且 `source=startup` 时按父会话 `deriveMode`（`session` / `workspace` / `dynamic`）把三域显式覆盖写入 child 记录；动态模式的打分在 `auto-select.ts`，这里消费结果并在失败/空集时回退 `session`；早于三个域注册 |
| `src/derive/auto-select.ts` | **派生动态选择（v24）**：`tools/pre-execute`（被 await）抓 spawn 首条任务 → 工作区基线枚举 + Jev 打分 → pending；`agent/created` 晚期（三域之后）await `setSessionEnabled*` 收敛；失败 fail-open，不阻塞 spawn |
| `src/session-state-reconcile.ts` | 孤儿记录对账调度（启动后 / 每 24h 存在性校验；`session/disposed` 只标记不删；持久化服务缺失/抛错一律保留） |
| `src/shared/` | 通用：原子写、文件锁、工作区根（= 项目根）解析、agents home、JSON 配置、skill 定位/来源；`visibility.ts` = 能力可见性/每工作区默认纯计算（v21）；`tools-api.ts` = 宿主 `tools` 服务 0.2.x `schemas()` / 0.3.0 `getAll()` 跨版本适配与 schema 投影；`context-root.ts` = Cordis 4.1 `ctx.root` / 4.2 `Symbol.for("cordis.root")` 根上下文兼容访问 |

RPC 返回形状有硬约束（见 `src/remote.ts` 文件头）：传输层恒为 `{ ok: true, value }`；
业务失败必须包成 `value: { ok: false, errors: [...] }`，**不能**直接返回通道层失败信封，
否则连接服务的 zod 校验会把响应判为非法。

`src/client.ts` 的 `export const inject` 是**服务名**（`connection`/`slots`/`locale`/
`workspaces`），`package.json` 的 `dsh.client.inject` 是**包名**列表，两者语义不同，
改之前先看注释。

---

## 作用域与配置（数据落在哪）

- **agents home**：显式配置 → `DSH_AGENTS_HOME` → `~/.agents`（旧位置 `~/.dsh`、
  `~/.claude` 只读兼容）。见 `src/shared/agents-home.ts`。
- **项目根 = 工作区目录本身**（v2.0 起）：不再向上探测 `.git` / `.dsh` / `.agents` /
  `.claude` / `dsh.json`；项目级配置全部落在当前工作区目录，同根祖先目录的旧配置
  **不再读取、不迁移**。见 `src/shared/project-root.ts`。
- **配置文件**：全局 `~/.agents/mcp.json`、项目 `<工作区>/.mcp.json`；skills 目录；
  `quick-messages.json`；项目级「全局能力引用」`capability-imports.json`（导入/引用）。
- **能力全局默认 + 可见性（v20.1 B2 / v20.2 MCP / v21 三域）**：
  `<dshHome>/storages/dsh-capability-settings/capability-global-overrides.json`
  （v2：`skills[]` / `mcp[]` / `tools[]` 兜底默认关闭 + `visibility{skills,mcp,tools}`：
  `{mode: all|selected|none, workspaces: {<workspace path>: {visible?, defaultEnabled?}}}`；
  原子写 + 0600 + 文件锁；不改技能文件 / 注入方配置）。读取兼容 v1（全部可见）。
  优先级：**可见性 > 每工作区全局默认 > 工作区覆盖 > 会话显式**；工作区用
  `enabledSkills` / `enabledMcp` / `enabledTools` 重新打开；项目自己的条目
  （`.mcp.json` / 项目技能 / 项目引用）**不做可见性**。
- **项目级「默认关闭」统一存储**：`<dshHome>/storages/dsh-capability-settings/capability-overrides.json`
  （`src/overrides/*`；一个文件按**工作区目录**分 key：`projects.<工作区>.mcp` /
  `.skills`（禁用）/ `.enabledSkills`（重新打开），条目带 `updatedAt` / 最近 `cwd`；
  文件权限 0600）。旧项目内 `.agents/capability-overrides.json`（兼容 `.dsh` / `.claude`）
  **只读兼容**，首次写入时并入统一存储并删除旧文件；**不要把声明再写回项目仓库**。
- **会话级开关持久化**：SQLite `<dshHome>/storages/dsh-capability-settings/capability-settings.sqlite3` 的 `sessions` + `session_toggles`（旧 `~/.dsh/dsh-capability-settings/session-capabilities.json` 一次性导入并保留备份）
  （`src/session-state.ts`；按 sessionId 记录 Skills/MCP/Tools 显式覆盖 + 派生继承
  `deriveMode` / `derivedMode` / `derivedFrom` / `derivedAt`，目录 0700 / 文件 0600）。
  与 `jev.json` 同目录。宿主重启 / resume 后恢复；孤儿记录由
  `src/session-state-reconcile.ts` 两阶段清理。**不要删**：它是「当前对话」开关
  跨重启保持的唯一来源。
- 写入必须走 `src/shared/atomic-write.ts` + `src/shared/file-lock.ts` 的既有封装，
  不要直接 `fs.writeFile`（并发写与半写文件会破坏配置）。

---

## MCP 关键模型（改这里之前必读 `mcp/loader.ts` 顶部注释）

1. **全局条目 = 全应用一份实例**：挂在**插件自己的 ctx**（`scopeOf(ctx)` 为空 ⇒
   serverName 按 `ctx.root` 预留）；**项目条目 = 每会话一份**：挂在 `agent.ctx`
   （按 agent scope 预留）。二者 owner 不同，互不冲突。
2. **必须用宿主那份 `@deepseek-ai/dsh-mcp-client`**（通过 `ctx.get("loader")` 取）。
   插件自带副本的 `@deepseek-ai/dsh-scope` 里 `kScope` 是普通 `Symbol`（非
   `Symbol.for`），读不到宿主打在 agent ctx 上的 scope tag ⇒ 恒回落 `ctx.root`，
   项目级每会话隔离失效。
3. **写路径不要 `await` 重挂**：`manager.reloadFor` 是 fire-and-forget。全局换代要
   逐条起进程 + MCP 握手（本机 npx/bunx 冷启动数秒），await 会把「删除/保存/启停」
   RPC 卡住数秒——这正是历史 bug「删除后列表不消失」的根因。挂载状态由
   `status().settling` + 面板静默轮询收敛。
   **例外：`agent/created` 只 await「首轮快速收敛」**（`primeSessionRestrictions`：
   hydrate 开关 → 解析屏蔽名单 → `restrict` + 指令段影子），项目层挂载仍排在其后
   后台执行。宿主 serial await 该事件后才会组装首轮请求；不 await prime 会让首屏
   关掉的能力在第一条消息里失效（v1.19.3 修复，见 CHANGELOG）。prime 之后第一次
   `remount` 靠 `primeHandoff` 跳过「先解除」步骤，避免首轮窗口出现空档。
4. **「默认关闭」= 项目级 overrides**：面板每行的「默认」开关写统一存储
   `<dshHome>/storages/dsh-capability-settings/capability-overrides.json` 里
   `projects.<工作区>.mcp` 列表（旧项目内 `.agents/capability-overrides.json` 只读
   兼容，首次写入时迁移删除）；新建对话按它来。
   **「当前对话」开关按会话落盘**：内存镜像 `loader.sessionToggles`（键
   `project:<key>` / `server:<serverName>`），磁盘在
   `session-capabilities.json`（`src/session-state.ts`），agent 重建时在
   `remount` 前 hydrate → 重启 / resume 后恢复；优先级：显式会话开关 > 项目默认 >
   配置里的 `disabled` 硬关闭。**不要把 `agent/disposed` / `session/disposed` 当
   删除信号**：关机时会对所有 live 会话成批发 disposed；记录删除只由
   `session-state-reconcile.ts` 的「存在性校验 + 24h 宽限期」决定。
5. **全局实例无法按项目卸载**，所以「关掉」一律用 `tools.restrict({ deny })` 按
   agent 作用域屏蔽 `mcp__<serverName>__*`。契约：空名单 / 未知名字 / scope-local
   名字会**失败** ⇒ 必须先用 `ctx.root.get("tools").schemas()` 取确切工具名，
   找不到时**不要**再当作「已收敛」：状态记 **`pending`**（注册表未稳定，等
   `tools/change` / 每轮 `agent/pre-step` 自动重试），绝不调用空 filter；只有
   宿主没有 `restrict` / 名字被拒绝才是 `skipped`，提交后仍可见（scoped 注册）
   是 `failed`。**`appliedDeny` 短路只代表「名单没变」，不代表「配置要求关闭的
   工具已经不在表里」**——`src/mcp/loader.ts` 与 `src/tools/manager.ts` 都有
   `verifyRestrictions` / `verifyRecord`：每轮 `agent/pre-step` 读
   `agent.ctx.get("tools").schemas(agent)` 的真实可见表求差集，发现残留补提交；
   会话重建（resume / 重启）时同一 sessionId 的新 agent ctx 会重绑记录并重新
   prime / remount，不能因「sessions 里已有记录」直接返回。
   **同时必须遮蔽「服务器指令」系统提示词段**：`tools.restrict` 只过滤工具表，宿主
   `@deepseek-ai/dsh-mcp-client` 的 `registerServerContext()` 还会把 server 的
   `instructions` 注册成系统提示词段（`name: "mcp:<serverName>"`、`order =
   getSectionOrder("MCP_SERVERS")`；全局实例挂在插件 ctx ⇒ 全局作用域），不遮蔽
   的话「关掉」的 server 仍把整段指令塞进系统提示词。做法与契约：
   `applyPromptShadows` 在 `agent.ctx.get("systemPrompt")` 上注册**同名、空文本**
   的 scoped 段（system-prompt 契约：A scoped section shadows a global section
   with the same name；空文本在 `renderPrompt` 阶段丢弃），dispose 即恢复。
   四条硬边界：① **本会话自己挂载的项目层同名 server 不遮蔽**——桥接层会在同一
   agent 作用域注册同名段，重复注册抛 `prompt section ... is already registered in
   this scope`，可能拖垮该 server 挂载（按本代实际挂载的 `serverName` 排除）；
   ② **只遮蔽「确定挂在 root 侧」的 server**（`globalMounts` 条目，或全局工具
   注册表里按 `mcp__<serverName>__*` 认出来的外部实例——与面板 `restrictable`
   同一判据；`rootSideServerNames`），认不出来的名字可能是按会话注入的实例、
   影子段会抢注册；③ 外部按会话注入实例已占同名段时逐条 catch + warning；
   ④ 宿主无 `systemPrompt.section` 时整组降级为一次性 warning，**绝不抛穿
   session 挂载**。收敛点：`remount` 挂载后、`remountGlobal` 完成后、
   `tools/change`（`refreshPromptShadows`）。
   资源清单补充：`dsh-mcp-resources` 的 `mcp-resource-servers` 段（服务器名 JSON
   清单）由宿主按 provider 注册表现算，段影子影响不到它，所以在会话的
   `system-prompt/assemble` 钩子里做**最小文本手术**（`installResourceListFilter`
   / `filterResourceListNames`）：只剔除本会话已关闭的 server 名，顺序不变、
   全剔时保留段写 `[]`、解析失败 fail-open 原样返回；不整段删、不碰其它段。
   这是与宿主持久文案的耦合点（宿主改格式只会退化为不隐藏，不影响装配），
   长期方案仍需上游 `dsh-mcp-resources` 提案「按作用域抑制 / 从受限工具视图
   派生清单」。
   剩余残留：三个资源工具（`list_mcp_resources` / `list_mcp_resource_templates`
   / `read_mcp_resource`）仍能访问被关 server 的 resources（宿主无按名字移除
   provider 的 API）。完整跟踪（问题拆解 / 宿主源码行号 / 上游 discussion /
   退出条件）见 `docs/architecture/mcp-resource-suppression.md`（改这里前先读）。
6. **外部注入的 MCP**（其它插件/profile 运行时挂的 mcp-client，不在本插件配置文件里）：
   通过 cordis `ctx.registry` 的 `Plugin.Runtime.fibers` 发现（`Fiber.name` =
   最近具名祖先插件 = 注入方），或 cordis `loader.entries()`（profile `insert:` 条目）；
   工具/参数从全局工具注册表反推。按 agent 作用域注入的实例**无法** restrict
   （开关置灰），这是 `tools.restrict` 契约决定的上限。
7. **「使用记录」**：`tools.guard` 旁路记录 `mcp__*` 调用（同步、**永远返回
   `undefined` 放行**、记录异常一律吞掉），内存环形缓冲，**不落盘**；不要把它改成
   会拒绝执行或写文件的实现。
8. **会话标题只能客户端解析**：宿主 `SessionHeader` 只有 id/cwd 等、没有标题；
   使用记录只带 `sessionId`，由 `src/client.ts` 的 `sessionTitleOf`（客户端 sessions
   快照的 `displayTitle`）在适配器里投影。
9. 探测（「测试连接」/「查看工具与参数」）走 `src/mcp/probe.ts`：一次性 Client +
   transport、`finally` 关闭、不注册工具、不留子进程；不要用它挂载/缓存连接。
10. **「调试调用」（v25）走 `src/mcp/invoke.ts`**：配置条目复用 `openMcpSession`
    起一次性连接 `callTool`（不挂载、不注册工具、不写使用记录）；外部注入实例没有配置
    可读，改走**已挂载** `tools.execute`（公共名从 `tools.schemas()` 反查，仅全局可见
    实例可调）。`callId` 必须带 `capability-panel-debug` 前缀（`MCP_DEBUG_CALL_ID`），
    使用记录 guard 据此跳过——调试不是对话里的真实调用，不要让它进「使用记录」。
    结果有 200k 字符预算（超长截断）；超时默认/上限 60s。

---

## 平台契约（UI / 外壳）

- **槽位必须成对**：`main` keyed 槽（`key: "capability-panel"`）与
  `sidebar.panellist` list 槽（`id: "capability-panel"`）必须同时注册——外壳对
  「选择未注册 main 的 id」会抛错。注册都要包在 `ctx.slots.inject(...)` 里，disposer
  收进 `disposers`。
- **Prompt 注入接管（v23）**：`src/prompt/inject.ts` 在 root ctx 以
  `ctx.on("agent/pre-step", handler, { prepend: true })` 注册（`next()` 返回后处理宿主
  post-processing 后的 decision）。四条硬边界：① **不自行渲染/拼接/去重/算预算**——调用
  宿主导出的 `loadBaselineInstructions(options, virtualFs)`，虚拟 fs 对未启用文件 `stat`
  返回 absent；② 首轮把宿主 baseline 正文替换为宿主渲染结果（保留 `source` /
  `baselineIdentity`，宿主走 `keepVisibleBaseline` 便宜路径），之后每个 pre-step 丢弃
  `source.kind="agent-instructions"` 的增量并清 `agent.inbox`；③ resume / compaction 后宿主
  重建 baseline 时，用 `prompt-manifests.json` 里的冻结正文重放（不能丢弃）；④ 宿主渲染器
  不可用 / 渲染失败 → **fail-open 原样放行**，绝不拖垮对话，面板显示「开关暂不生效」。
  宿主模块必须经 `ctx.get("loader").import("@deepseek-ai/dsh-agent-instructions")` 取（与宿主
  注入器同一实例）；**不要**在插件内复刻渲染逻辑或另装一份宿主包。
- **composer 槽是 session 作用域**：`conversation.input.left` / `conversation.input.overlay`
  的 standardProps 直接提供 `sessionId`；composer 的 api 必须用
  `composerApiFor(props.sessionId)`（项目作用域只跟随所在会话，禁止掺入面板钉选或退回
  「工作区列表第一项」）。**首屏能力入口注册在 `conversation.hero.options`**
  （首屏行 workspace chip /「标准模式」那一行右端；list · session 槽，外壳固定右对齐，
  `order: 60`），不再用 `conversation.input.dock` 零高锚点 + fixed 面板；入口点击打开
  fixed 全屏弹窗，active 相位随首屏行整行消失。
- **外壳版本 ≥ 0.2.0-rc.2**：`sidebar.panellist` 在更早的 `0.1.2-alpha.2` 里不存在
  （那时只有 `sidebar.footer.action`），用它验证会把"注册没生效"误判成缺陷。
  运行时已验证到 **0.2.2-rc.1**（见 `package.json` 的 `engines.dsh`）；0.2.2 给 `main`
  outlet 加了 `.mainPanel` 包裹层（`flex:1;min-height:0;flex-direction:column`），
  `.skp-main{height:100%}` 仍能全高、列表内部滚动，无需额外样式。**已在 DSH 0.3.0-rc3
  隔离 profile 实机验证通过（2026-12-19）**：临时 Node 24.22.3 + 临时
  `@deepseek-ai/dsh@0.3.0-rc.3` + 临时 `DSH_HOME`/web profile + 无头 Chromium（未触碰
  desktop profile）；Skills/Tools/MCP 页面、`/capability-panel` 鉴权（未认证 401 /
  owner 200 / 非 owner 403）、MCP 发现/限制/调试与 tools 限制路径均通过，无 `ctx.root`
  致命异常（工具枚举走 `src/shared/tools-api.ts`，root 走 `src/shared/context-root.ts`）。
- **客户端 bundle 协议**：tsdown 输出 lazy-CJS（`window.__ModuleLoader__.load({ id, factory })`），
  `react` / `react-dom` / `react/jsx-runtime` 必须 external（`deps.neverBundle: true`）；
  打进第二份 React 会让 hooks 崩。改 `tsdown.config.ts` 前先读注释里的历史坑。
- **自绘 UI**：不引入外部 CSS/组件库；样式全部在 `src/client/styles.ts`（`SKP_CSS`
  字符串，由客户端插件注入 `<style>`），优先用宿主 CSS token。`select.tsx` 的下拉
  已做视口钳制/向上弹/内部滚动放行，别改回朴素的 `left/top` 锚定。

---

## Figma 原型（dsh-to-figma 本地桥）

- **设计源**：Figma 本地文档 **`dsh`**。**当前基线**：
  - `Capability Panel · 能力中心整改 v20.1`（page `169:2`）：7 帧（全局作用域 `171:351` /
    工作区作用域 `171:72` / 从列表添加 Skills `171:634` / MCP 工作区 `171:974` /
    设计规范 `171:1256` / 添加 MCP 表单 `177:1648` / JSON 粘贴 `177:1979`）+ 页内诊断；
    预览图 `docs/figma/preview/v20-*`。对应实现：面板默认全局 + 列表标题栏添加 +
    两段作用域链 + B2 全局默认；scene JSON 未导出。
  - `Capability Panel · MCP 全局默认 v20.2`（page `190:2`）：3 块（全局视图 · 外部注入
    行尾开关可写 `190:7` / 工作区视图 · 继承·已覆盖全局默认 `190:79` / 优先级与落点
    规范 `190:153`）。对应实现：MCP 全局默认层（`capability-global-overrides.json` 的
    `mcp` 名单 + 项目 `enabledMcp` 三态）。
  - `Capability Panel · Prompt 指令域 v23（草案，已落代码 Unreleased）`（page `207:2`）：7 帧
  （`209:743` 面板全局 / `209:837` 面板项目链 / `207:214` 编辑态 / `207:289` 可见范围弹层 /
  `210:946` 首屏 Prompt Tab / `210:1071` 会话内只读 / `207:632` 规范）。语义：全局与项目
  **叠加注入**（不是覆盖）、每个文件独立开关、首屏默认全选、会话开始后冻结只读、不进入
  Jev/批量三域。预览图 `docs/figma/preview/v23-01..07-*.png`；对应实现 `src/prompt/*` +
  `src/client/prompt-panel.tsx` / `prompt-tab.tsx`。
  - `Capability Panel · 详情页内容优先 v22 草案`（page `201:2`）：**详情页布局基线（已落代码）**——
    头部压缩为「标题行 / 状态条 / 内容工具条」三段 + 长元数据收进可展开面板；MCP 用
    方案 B 主从分栏（左 262px 工具列表 + 右常驻参数详情），Skills **目录树常驻**（单文件也显示）。
    6 帧 1194×878：MCP 备选 A 手风琴 `201:224` / A + 元数据 `201:466` / **MCP 定稿 B `201:763`** /
    Skills 单文件 `201:1108` / Skills 多文件 + 元数据 `201:1303` / 规范 `201:1654`；待确认清单
    `201:1744`。预览图 `docs/figma/preview/v22-*`；对应实现 `src/client/detail-shell.tsx`、
    `mcp-panel.tsx`、`panel.tsx`、`skill-content.tsx`、`styles.ts`。
  - `Capability Panel · 可见性与默认 v21 草案`（page `192:2`）：5 块（全局可见性标签/每工作区
    默认 `193:35` / 可见范围弹层 `193:152` / 工作区只列可见 `193:323` / 首屏复用既有弹窗
    `194:645` / 规范 `193:550`）。对应实现：v21 能力可见性（`visibility` v2 + 三域
    每工作区默认 + Tools 域）；预览图 `docs/figma/preview/v21-*`。
  - `Capability Dock · 首屏入口 v18（实现基线）`（page `155:13148`）：3 帧 `155:13149`（默认 ·
    入口在首屏行右端）/ `155:13275`（hover 计数项）/ `155:13396`（配置弹窗 · 沿用 v14）。
    对应代码：`src/client.ts` 的 `conversation.hero.options` 注册 + `src/client/styles.ts` 的
    `.skp-dock-entry*` + `composer-capability.tsx` 的 E 图标（书 / MCP 官方标 / 扳手）。预览图
    `docs/figma/preview/v18-*`；scene JSON 待导出（VECTOR 图标会缺，见 README）。
  - `Capability Panel · 派生继承 v19（实现定稿）`（page `158:13728`）：派生继承下拉
    （`派生继承会话` 默认 / `派生继承工作区`）+ 派生会话只读页；首屏 `158:14971` /
    `158:15092` / `158:15213`，能力页 `158:13729` / `158:13847`，派生页 `158:13965`，
    状态板 `158:15383`；预览图 `docs/figma/preview/v19-*`。
  - `Capability Panel · 派生动态选择 v24（草案，已落代码 Unreleased）`（page `225:2`）：第三种派生模式
    「动态选择」——spawn 时用首条任务在**工作区默认能力**上逐项打分，≥ 阈值才启用；空集 /
    Jev 不可用 / 超时回退「派生继承会话」（复制父会话显式能力）。6 帧（含规范板）：首屏下拉三项
    `225:3` / 菜单收起 `225:134` / 派生会话成功 `225:257` / 回退 `225:374` / 能力页 rail
    `225:562` / 规范板 `225:504`；预览图 `docs/figma/preview/v24-*`。实现：
    `src/derive/auto-select.ts` + `src/derive/manager.ts` + `src/session-state.ts`（`derivedDynamic`）
    + `src/client/composer-capability.tsx`。
  - `Capability Panel · MCP 工具调试 v25（定稿，已实现）`（page `240:2`）：
    工具「▶ 调试」弹窗——入口只在右栏当前选中工具标题右侧；参数按 `inputSchema` 生成
    （表单 / JSON 双模式），执行后结果在参数下方滚动展示；object 带 properties 时递归
    成缩进子表单（最多 3 层；内层 required 同样校验）；array 的 items 逐项成行
    （基础类型一项一控件、object 一项一张子卡片，可增删）；**只按 schema 渲染，不做
    schema 之外的推断**——items 只声明 object / items 是数组 / 无 items 时每项用 JSON，
    格式不对提示「输入格式不正确」。9 帧：`240:5` 右栏入口 / `240:500` 页面上下文 / `240:272` 参数表单 /
    `240:355` 执行成功 / `240:406` 失败 / `240:453` JSON 模式 / `240:769` 规范板 /
    `242:1055` 嵌套对象子表单。预览图 `docs/figma/preview/v25-*.png`。
    实现：`src/mcp/invoke.ts` + `src/mcp/manager.ts` 的 `invoke` + `src/client/mcp-debug-dialog.tsx`。
  - `Capability Dock · 首屏入口 v14`（page `134:8699`）：**旧实现基线**（工具行 icon+计数胶囊）：
    4 帧 `134:8700` / `134:8942` / `134:9184` / `134:9426`；预览图 `docs/figma/preview/v14-*`；
    4 帧 scene JSON 已导出（`docs/figma/scenes/v14-*.scene.json`，97/283/205/97 节点，
    可逐帧 `import_scene`；VECTOR 图标会缺，见 README）。
  - `Capability Panel · 能力决策 v11`（page `56:7043`）：5 帧 `56:7046` / `56:7257` / `56:7468` /
    `56:7679` / `56:7890`，与代码「能力决策」实现对齐（默认关闭 + 双阈值 + 新密钥路径）；
    5 帧可重导入 scene JSON 已导出（`docs/figma/scenes/v11-*.scene.json`）。
  - `Capability Panel · 终稿 v8`（page `42:3373`）：面板列表/详情/手风琴终稿，可重导入 scene 保留。
  - 历史页面（按序保留，不要删）：`Capability Dock · 终稿 v5`（page `4:2`：画板 `4:3`、首屏 hero
    `4:7`、会话内「能力」Tab `4:223`）、`Capability Panel · 升级原型 v6`（`10:2`）、
    `Capability Panel · 交互原型 v7`（`21:2353`）、`Capability Panel · Jev 模型 v9`（`49:4455`）、
    `Capability Panel · 自主决策 v10`（`51:5711`）、`Capability Panel · Skill 来源 v12`（`88:8519`）、
    `Capability Panel · 全局开关与派生 v13`（`106:2`）、`Capability Dock · 交互原型` v1–v4（page `1:2`）、
    `Capability Dock · 首屏入口 v15（落位研究）`（`155:10657`）、`v16（统一样式）`（`155:11488`）、
    `v17（图标套系）`（`155:12016`）。
- **工具前提**：Figma 桌面打开该文件并运行伴生插件「DSH to Figma · Local」，保持窗口常开。
  先 `figma_status`；断连或多文档时 `figma_select_document <connectionId>` 显式重新绑定，
  然后才用 `use_figma` / `get_screenshot` / `import_scene` / `download_assets`。画布工具报
  `unknown tool` 时按「关闭并重开 Figma 伴生插件 → `figma_status`/`figma_select_document`
  重新绑定 → 仍不行则重启 DSH 会话」排查；连不上时不要拿旧截图冒充新设计。
- **可重导入的设计源在仓库**：`docs/figma/scenes/*.scene.json`（**含 v5、v8 各帧与 v11 五帧**
  `scenes/v11-*.scene.json`；`import_scene` 契约，可直接 `import_scene({ nodes: scene.nodes })`
  重建可编辑图层）+ `docs/figma/preview/*.png`（视觉对照）。v11 单帧节点数
  170/97/131/158/324，**合计 880 > 500，需逐帧或分三次导入**（v11 导入方法见 README §3.1.2）。
  **v9/v10 只有预览图 `preview/v9|v10-*` 与建稿脚本 `docs/figma/prototype/v9|v10/`，
  scene JSON 未导出**；要重建这两页按 `docs/figma/README.md` §3.1 的脚本顺序在 Figma 内执行。
  重新导出用 `docs/figma/tools/export-scene.js`（`use_figma` 脚本，按 `TARGET_NODE_ID` 与
  `SERIALIZE_RANGE` 分片）。完整流程与已知限制见 `docs/figma/README.md`。
- **已知限制**：scene 契约不含 VECTOR 图标（导入后图标为空）、只保留 SOLID 填充/描边与圆角/自动布局，
  渐变/阴影/图片不导出；文字字体为 `PingFang SC`。
- **变更纪律**：用户可见 UI/交互改动 → 先改代码并跑验证 → 同步 Figma 基线节点（当前首屏交互 = v18，
  能力决策 = v11；面板结构改动同时同步 v8）→ 重新导出预览图 + 更新对应 scene JSON（v11 变更时重导
  `scenes/v11-*.scene.json`；v14 首屏帧见 `docs/figma/README.md`；v9/v10 暂无 scene；v5/v8 变更时
  一并更新）→ 与代码一起提交（CHANGELOG 里注明设计变更）。

## 构建产物 `lib/`（重要）

- `lib/**` 是 `tsc` + `tsdown` 的产物，**不要手改**；评审 diff 时忽略它
  （用 `git diff -- src README.md CHANGELOG.md package.json` 之类）。
- 但 `package.json` 的 `files` 只有 `lib` 与 `cordis.patch.yml`，以 git 方式安装时
  用的就是仓库里的 `lib` ⇒ **改完 `src/` 必须 `pnpm build`，并把 `lib/**` 一起提交**，
  否则装进 profile 的行为与源码不符。
- tsdown 会覆盖 tsc 产出的 `lib/client.js`；`lib/client.map` 是刻意改的名字（规避
  旧 map 文件句柄冲突导致构建失败），不要改回默认名。

---

## 变更纪律

- **提交信息**：中文，`feat|fix|docs|chore(scope): 摘要`；正文写清根因/方案，并附
  **验证命令与真实输出**（本仓库历史提交都是这个风格）。
- **文档同步**：用户可见行为改动要同时更新 `README.md`（行为说明）与
  `CHANGELOG.md` 的 `[Unreleased]`（按 新增 / 修复 / 变更 / 内部 分节，写清语义边界
  与降级路径）。跨版本旧截图不覆盖新 UI 时，在 README 里注明。
- **提交前**：`pnpm typecheck` + `pnpm build` 必须过；有条件再跑
  `bash notes/verify/run-all.sh`。验证脚本放 `notes/`（已 gitignore），不要污染 `src/`。
- **包名 / 插件 id / 槽位 id 已成套固定**（见文首）：`package.json` `name`、
  `tsdown.config.ts` `pluginId`、`cordis.patch.yml` `insert[].name` 必须一致，改名要
  同步 profile 依赖键与 bundles 并重装；槽位 id（`capability-panel`）不要动，数据目录
  与包名一致改（旧目录由代码自动迁移，见 `src/jev/config-file.ts`）。
- **不要动用户正在使用的 `~/.dsh` profile**（安装/卸载/改配置需用户明确同意）。
  需要真机验收时用独立环境：独立 `DSH_HOME`（如 `.verify-home/`）+ 独立端口 +
  与桌面应用同版本的外壳（本地 `npm i @deepseek-ai/dsh@0.2.0-rc.2`），
  profile bundles = `@deepseek-ai/dsh-base` + `@deepseek-ai/dsh-web-app` + `link:<本仓库>`。
  **不落盘、免安装的等价做法**：直接用桌面应用自带运行时跑 web 实例——
  `ELECTRON_RUN_AS_NODE=1 DSH_HOME=$PWD/.verify-home "<app>/Contents/MacOS/DeepSeek Harness" --expose-internals "<app>/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js" --profile web --no-open --port <port>`；
  启动日志会打印带 token 的 `dsh web: http://127.0.0.1:<port>/?token=…`，再用
  Playwright（`notes/verify/live-gui-*.mjs`）复核。0.2.2-rc.1 下的复核结论与
  命令见 CHANGELOG `[1.16.0]`。
- **T0 归属调用栈交叉校验**：`internal/get` 身份只在身份包出现在本次注册调用栈里（或栈里无第三方包）时采信；批量注册被监听方覆盖身份时退回注册栈最后一个第三方帧（medium/register-stack）。缓存 v4 迁移丢弃 v1/v3 runtime（v2 只留与人工表不冲突项），保留 packages 并按 version/mtime 重扫；loader 条目消失的包会清出 packages + runtime。改动前先看 `src/tools/attribution/{runtime,resolver,cache}.ts`。
- **宿主兼容版本声明**：`package.json` 的 `engines.dsh` 是运行时兼容范围的**单一事实源**
  （0.2.1+ 的 loader 有它时只认它、忽略 `@deepseek-ai/dsh*` peer；0.2.0 无此字段支持时
  回退 peer 校验，所以 `peerDependencies` 里的 dsh 范围仍要保留且自洽）。
  当前声明 `>=0.2.0-rc.2 <0.4.0`（覆盖 0.2.x 与 0.3.x 含 0.3.0-rc.3 / 0.3.0 正式版）；
  升级并验证新宿主版本后同步改这里（`semver` 判定用 `includePrerelease: true`，
  预发布版本都算满足）。`@deepseek-ai/cordis` 不在校验范围（loader 只过滤
  `@deepseek-ai/dsh*`），peer 写 `>=4.0.4 <5.0.0` 即可；`peerDependencies` 里的
  `@deepseek-ai/dsh*` 范围同步放宽到 `<0.4.0` 保持自洽。
- **推送 + 重装优先用脚本**：`bash scripts/push-and-reinstall.sh`（或 `pnpm push:install`，
  默认 desktop/master，`--dry-run` 先看参数与计划）；细节见上文「推送 + 重装（一条命令）」。
  手动兜底通道才是 `plugin_manager` 的 `remove_bundle` + `install_bundle`
  （desktop profile 是 `patchReload: live`：宿主热生效，客户端 UI 需刷新页面）。

---

## 本地目录（均已 gitignore，不进版本库）

| 目录 | 用途 |
|---|---|
| `notes/` | 本地验证脚本、报告、真机证据（`notes/verify/`、`notes/real-gui-evidence/` 等） |
| `.verify-home/` | 隔离验收用的独立 DSH_HOME（profile / 夹具 / 本地 dsh 外壳） |
| `.profile-backup/` | 改动用户 profile 依赖/patch 前留的备份 |
| `.mcp.json` / `.agents` / `.dsh` | 本机项目级配置（含本机路径） |
