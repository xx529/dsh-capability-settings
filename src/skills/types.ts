/**
 * skills 域的共享类型。
 *
 * 这些类型描述 skill 元数据**在磁盘上的样子**（YAML frontmatter 字段），
 * 确保本插件写出的文件能被文件系统 provider（`dsh-skill-filesystem`）原样解析。
 * provider 通过两个扁平布尔键来表达调用策略：
 *
 *   - `disable-model-invocation`（boolean）：缺省 ⇒ modelInvocable = true
 *   - `user-invocable`（boolean）：缺省 ⇒ userInvocable = true
 *
 * registry 内存里的 `invocation: { modelInvocable, userInvocable }` 只是这两个
 * 扁平键的**投影**；写入 frontmatter 时不会写嵌套的 `invocation` 对象
 * （见 disk.ts 的序列化逻辑）。
 *
 * @module dsh-capability-settings/skills/types
 */

/** 本版本支持的两个可写作用域（custom / bundled 保持只读）。 */
export type WritableScope = "project" | "global";

/** registry 已知的完整来源集合（rank 100..600）。 */
export type SkillSource =
  | "project-dsh"
  | "project-agents"
  | "custom"
  | "user-dsh"
  | "user-agents"
  | "bundled"
  /** 只读兼容根：Claude Code 生态的项目/全局技能目录（见 skills/roots.ts）。 */
  | "project-claude"
  | "user-claude"
  /**
   * 宿主 registry 注入的条目（不是面板受管磁盘根）：宿主内置 / 插件注册 /
   * preset 层条目。见 `skills/registry.ts`。
   */
  | "external";

/** 项目 skill 所在的物理子目录（.claude 为只读兼容根，见 skills/manager.ts）。 */
export type ProjectTargetDir = ".dsh" | ".agents" | ".claude";

/** 磁盘上扁平的调用策略键（两者都可省略；省略视为启用）。 */
export interface InvocationFrontmatter {
  "disable-model-invocation"?: boolean;
  "user-invocable"?: boolean;
}

/** registry 与面板模型使用的内存态调用策略投影。 */
export interface InvocationPolicy {
  modelInvocable: boolean;
  userInvocable: boolean;
}

/** skill 元数据 spec，与磁盘 YAML frontmatter 一一对应。 */
export interface SkillSpec {
  /** 技能名（kebab-case，命名语法见 validate.ts）。 */
  name: string;
  /** 技能职责的一句话描述。 */
  description: string;
  /** 何时使用该技能的指引（可选）。 */
  whenToUse?: string;
  /** frontmatter 里的扁平调用策略键。 */
  invocation: InvocationFrontmatter;
  /** 任意附加元数据（可选，原样往返写回）。 */
  metadata?: Record<string, unknown>;
}

/** 磁盘布局分类：flat = <name>.md；directory = <name>/SKILL.md。 */
export type SkillFormat = "flat" | "directory";

/**
 * 把 frontmatter 的扁平调用键投影成 registry 的内存形态。
 *
 * 缺省语义：`disable-model-invocation` 非 true ⇒ 模型可调用；
 * `user-invocable` 非 false ⇒ 用户可调用。
 *
 * @param frontmatter 从磁盘解析出的扁平调用键
 * @returns 投影后的内存态策略
 */
export function invocationPolicy(frontmatter: InvocationFrontmatter): InvocationPolicy {
  return {
    modelInvocable: frontmatter["disable-model-invocation"] !== true,
    userInvocable: frontmatter["user-invocable"] !== false,
  };
}

/**
 * 注入条目的来源类别（仅 `injected` 行携带）。
 *
 * - `bundled`：DSH 随包提供的技能（Office provider / 随包技能目录）；
 * - `plugin`：插件或宿主部署级 provider 在运行时注入；
 * - `preset`：只在该 preset 绑定的会话里可见（preset 层 provider）。
 *
 * 注意：磁盘受管行**不带** `origin`（其来源仍由 `source` 表达）。
 */
export type SkillOrigin = "bundled" | "plugin" | "preset";

/** registry 资源基准类别（决定能否浏览资源文件，见 `skills/registry.ts`）。 */
export type RegistryResourceBaseKind = "directory" | "url" | "opaque";

/**
 * 叠加在 {@link SkillSummaryView} 上的「宿主 registry 注入条目」字段。
 *
 * 全部可选、全部 additive：磁盘行不出现任何字段，旧客户端忽略即可。
 */
export interface InjectedSkillFields {
  /** true = 该行来自宿主 registry 注入，不是面板受管磁盘根。 */
  injected?: true;
  /** 来源类别（仅 injected 行）。 */
  origin?: SkillOrigin;
  /** 展示用注入方名（「DSH 内置（Office）」/ `dsh-to-figma` / preset id / 「插件运行时注入」）。 */
  channel?: string;
  /** registry `SkillSummary.provider`（runtime / filesystem / dsh-figma / dsh-office …）。 */
  provider?: string;
  /** registry `SkillSummary.source` 原值（bundled / custom / runtime / 插件自定义 source）。 */
  registrySource?: string;
  /** registry `SkillSummary.resourceBase.kind`；缺省 = 该技能无资源基准。 */
  resourceBaseKind?: RegistryResourceBaseKind;
  /** true = 正文/资源只读（不提供创建/编辑/删除/调用方向修改；启停仍可）。 */
  contentReadOnly?: true;
  /** 仅 injected 行：本项目默认是否禁用（来自 overrides；含全局默认层的有效语义）。 */
  disabledInProject?: boolean;
  /**
   * true = 宿主注入（DSH 随包 `bundled` / 宿主预制 `preset` / `@deepseek-ai/*`
   * 插件运行时注册）。
   *
   * 语义：所有工作区默认需要，只读展示；全局默认 / 每工作区默认 / 当前对话
   * 都不可写，Jev / 派生动态选择也不把它当作可开关候选。
   */
  hostInjected?: boolean;
  // -------------------------------------------------------------------------
  // 默认态四列（v20.1 B2，契约 §2.2；磁盘行与注入行都带）
  // -------------------------------------------------------------------------
  /** 名字在全局默认关闭名单（`capability-global-overrides.json` 的 `skills`）里。 */
  globalDefaultDisabled?: boolean;
  /** 名字在本项目 `enabledSkills` 里（工作区重新打开，覆盖全局默认）。 */
  projectDefaultEnabled?: boolean;
  /** 名字在本项目 `skills` 里（工作区关闭）。 */
  projectDefaultDisabled?: boolean;
  /** 按契约 §1.3 计算的有效默认（面板开关显示用）。 */
  effectiveDefaultEnabled?: boolean;
  // -------------------------------------------------------------------------
  // 全局开关可写性（v20.1 B2，契约 §2.2）
  // -------------------------------------------------------------------------
  /**
   * 全局开关是否可写。缺省 / true = 可写；false = 该名字无法通过能力面板
   * 全局关闭（目前只有「preset 自带 provider 注入」的行会为 false，原因见
   * {@link globalToggleBlockedReason}）。
   */
  canToggleGlobal?: boolean;
  /** 不可全局切换的可读原因（`canToggleGlobal === false` 时给 UI 的禁用提示）。 */
  globalToggleBlockedReason?: string;
  // -------------------------------------------------------------------------
  // 同层 runtime 冲突（v1.22.2，仅会话视图可判定）
  // -------------------------------------------------------------------------
  /**
   * true = 该技能名在 agent 的**精确 scope 层**已有非本插件的 runtime 注册
   * （`ctx.skills.register()`）。宿主对同层同名 runtime 条目「先到先得」，本插件
   * 的 shadow 注册拿不到效果 ⇒ 本会话无法禁用。
   *
   * 同时 `canToggleInSession=false`、`enabledInSession=true`（runtime 条目实际
   * 生效）；Jev 枚举把它判为 `applicable=false`，`reason="same-scope-runtime"`。
   * 仅 `skills.sessionList`（live agent 的会话视图）会带；全局 / 工作区视图缺省。
   */
  runtimeShadowBlocked?: true;
  /** `runtimeShadowBlocked=true` 时的可读原因（UI tooltip / 诊断文案）。 */
  runtimeShadowBlockedReason?: string;
}

/** 面板列表中的一行摘要（受管根目录磁盘视图 + 宿主 registry 注入条目的合并结果）。 */
export interface SkillSummaryView extends InjectedSkillFields {
  /** 技能名。 */
  name: string;
  /** 一句话描述。 */
  description: string;
  /** 使用指引（可选）。 */
  whenToUse?: string;
  /** 调用策略投影。 */
  invocation: InvocationPolicy;
  /** 来源分类（决定作用域归属与是否可写）。 */
  source: SkillSource;
  /** 磁盘布局（flat / directory）。 */
  format: SkillFormat;
  /** 为 true 表示只读（`.claude` 兼容根的条目）。 */
  readOnly: boolean;
  /** skill 文件的绝对路径（directory 为 SKILL.md，flat 为 <name>.md）。 */
  path?: string;
  /** directory 布局时资源基准目录的绝对路径。 */
  resourceDirectory?: string;
  /** 可写条目所属的受管根目录（客户端写回/导出/导入时按 root 精确寻址）。 */
  root?: string;
  /**
   * 为 true 表示本条目是「项目内禁用全局」生成的屏蔽占位（shadow stub，
   * 见 skills/shadow.ts）：frontmatter 双向禁用 + metadata 标记，按宿主
   * rank 遮蔽同名全局条目。
   */
  shadowStub?: boolean;
  /**
   * 仅全局条目携带：当前项目对它的遮蔽状态。
   * `stub` = 项目区已有屏蔽占位（本项目内已禁用，可「恢复」）；
   * `skill` = 项目区已有同名真实条目（项目副本遮蔽全局）。
   */
  projectShadow?: "stub" | "skill";
  /**
   * v21 可见性：可见范围模式（`all` / `selected` / `none`；缺省 all）。
   * 面板「可见性」标签与详情分段用。
   */
  visibilityMode?: "all" | "selected" | "none";
  /** v21：显式配置为可见的工作区数量（「指定 N」标签）。 */
  visibleWorkspaceCount?: number;
  /** v21：当前工作区（list 的 cwd）是否可见；仅工作区视图给出。 */
  visibleInWorkspace?: boolean;
  /** v21：为 true = 本工作区不可见 ⇒ 运行时强制关（工作区 / 会话视图不展示）。 */
  disabledByVisibility?: boolean;
  /** v21：该工作区**每工作区全局默认**（工作区重开前）；面板「跟随全局设置」展示用。 */
  globalDefaultEnabled?: boolean;
  /** v21：项目显式覆盖（true=显式开 / false=显式关 / 缺省=跟随全局）。 */
  projectDefaultEnabledByOverride?: boolean;
  /** v21：项目覆盖后的工作区默认（行尾默认开关的 checked 依据）。 */
  workspaceDefaultEnabled?: boolean;
}
