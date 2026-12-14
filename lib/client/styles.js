/**
 * 客户端插件注入的纯 CSS（自包含，不依赖未验证的原语组件）。
 * 所有类名以 `skp-` 前缀避免与外层样式冲突。
 *
 * 设计语言：现代 / 扁平 / 简约。
 *   - 颜色集中在 `.skp-panel` 上的一组 `--skp-*` 设计令牌（全部回退到
 *     `--dsw-alias-*` 主题变量，外壳未定义时用中性色兜底）；
 *   - 控件一律扁平：无渐变、无重阴影，边界用 8% 透明度的细线；
 *   - 强调色只出现在主按钮、选中态与 project 标签上，其余界面保持中性灰；
 *   - 下拉框（SkpSelect，见 select.tsx）完全自绘：按钮 + fixed 弹出列表，
 *     不使用原生 <select>（其选项列表不可定制样式）。
 *
 * 注意：样式正文是一个整体模板字符串。为避免向注入样式里混入无效内容，
 * 模板字符串内部不要写注释；需要说明某段样式时，加在本文件 JS 层
 * （字符串外）即可。
 *
 * @module dsh-capability-settings/client/styles
 */
// 设计令牌：颜色 / 圆角 / 缓动，全部可在 .skp-panel 一层覆盖。
// 交互控件（按钮、输入框、下拉框）统一的过渡曲线。
// 下拉按钮与弹出列表共享同一套描边 / 圆角 / 层级约定（z-index 120 高于
// 模态框 95）。面板本体不再是浮层（占据主区域，见 panel-entry.tsx），
// popover/footer 相关规则已随入口迁移删除；.skp-backdrop 保留备用。
//
// .skp-main 是主区域页面包装（panel-entry.tsx 的 CapabilityPanelPage）：
// 撑满 layout 主区域的 flex 列，并把内部滚动限制在页面内。
//
// .skp-nav-glyph 是侧栏 `sidebar.panellist` 入口的**图标本体**（同样见
// panel-entry.tsx）：该子树在 .skp-panel 之外，拿不到 --skp-* 令牌，只能
// 用宿主 --dsw-alias-*，颜色默认继承侧栏按钮的 currentColor。
//
// skp-composer-* 是输入框工具行的 MCP 快捷开关与 Skills 快捷输入
// （见 composer-mcp.tsx / composer-skills.tsx）：按钮与弹层都注册在输入区
// 槽位（conversation.input.left / .overlay），
// 不在 .skp-panel 子树内，因此这组规则不复用 --skp-* 令牌，一律直接用
// 宿主的 --dsw-alias-* 主题变量（加中性色兜底），跟随宿主主题/明暗切换。
// 弹层层级 119 低于下拉弹出列表 120。
// 注意：.skp-composer-pop 的 left:0 只是无锚点时的退化位；JSX 内联改用
// right 定位时必须同时写 left:"auto" 解除它——fixed + 定宽元素同时带
// left/right 属于过度约束，LTR 下浏览器会忽略 right 采用 left:0，
// 弹层会被钉到视口左缘（盖住侧边栏）。
//
// skp-jev-* 是能力面板第三 Tab「Jev 模型」的配置页（见 jev-panel.tsx）：
// 内容区是独立滚动容器，并作为容器查询的容器（container-type:inline-size），
// 居中 820 卡片；颜色一律复用 .skp-panel 上的 --skp-* 令牌（跟随宿主明暗），
// 窄容器（<900 / <720）只收窄留白、不横向滚动。
export const SKP_CSS = `
.skp-panel{--skp-accent:var(--dsw-alias-state-business-primary,#4176e6);--skp-accent-hover:var(--dsw-alias-button-info-hover,color-mix(in srgb,var(--skp-accent) 88%,#000));--skp-accent-soft:var(--dsw-alias-state-business-tertiary,color-mix(in srgb,var(--skp-accent) 10%,transparent));--skp-on-accent:var(--dsw-alias-label-primary-foreground,#fff);--skp-success-soft:var(--dsw-alias-state-success-tertiary,color-mix(in srgb,var(--dsw-alias-state-success-primary,#189a52) 12%,transparent));--skp-warn-soft:var(--dsw-alias-state-warn-tertiary,color-mix(in srgb,var(--dsw-alias-state-warn-primary,#c26a0a) 12%,transparent));--skp-mask:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.45));--skp-text:var(--dsw-alias-label-primary,#1b1f26);--skp-text-2:var(--dsw-alias-label-secondary,#5b6472);--skp-text-3:var(--dsw-alias-label-tertiary,#8b95a1);--skp-border:var(--dsw-alias-border-l2,rgba(20,28,40,.08));--skp-border-strong:var(--dsw-alias-border-l3,rgba(20,28,40,.16));--skp-fill:var(--dsw-alias-bg-module-platform,#f2f4f7);--skp-hover:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));--skp-surface:var(--dsw-alias-bg-layer-1,#fff);--skp-success:var(--dsw-alias-state-success-primary,#189a52);--skp-warn:var(--dsw-alias-state-warn-primary,#c26a0a);--skp-error:var(--dsw-alias-state-error-primary,#d64545);--skp-radius:10px;--skp-radius-sm:8px;--skp-ease:cubic-bezier(.2,.8,.3,1);display:flex;flex-direction:column;height:100%;box-sizing:border-box;font:15px/1.55 var(--dsw-font-family,system-ui,sans-serif);color:var(--skp-text);background:var(--skp-surface);--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.16));--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2,rgba(0,0,0,.28));}
.skp-panel *{box-sizing:border-box;}
.skp-main{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;}
.skp-main>.skp-panel{flex:1 1 auto;min-height:0;background:var(--dsw-alias-bg-base,var(--skp-surface));}
.skp-header{flex:none;display:flex;flex-direction:column;gap:14px;padding:18px 20px 14px;border-bottom:1px solid var(--skp-border);}
.skp-header-row{display:flex;align-items:center;gap:12px;min-width:0;}
.skp-header-row>.skp-tabs{flex:0 0 360px;min-width:280px;}
.skp-header-search{flex:0 1 420px;min-width:160px;width:auto;margin-left:auto;height:34px;}
.skp-title-row{display:flex;align-items:center;justify-content:space-between;gap:12px;}
.skp-title-main{display:flex;align-items:baseline;gap:10px;min-width:0;}
.skp-title-main h2{margin:0;font-size:17px;font-weight:600;letter-spacing:.01em;}
.skp-title-tools{display:flex;align-items:center;gap:10px;flex:none;min-width:0;}
.skp-workspace{font-size:12.5px;color:var(--skp-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-backdrop{position:fixed;z-index:89;inset:0;background:var(--skp-mask);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);}
.skp-tabs{display:flex;gap:2px;padding:3px;background:var(--skp-fill);border-radius:var(--skp-radius);}
.skp-tab{flex:1;background:none;border:none;border-radius:var(--skp-radius-sm);padding:7px 16px;font:inherit;font-size:13px;font-weight:500;cursor:pointer;color:var(--skp-text-3);white-space:nowrap;transition:color .15s var(--skp-ease),background-color .15s var(--skp-ease),box-shadow .15s var(--skp-ease);}
.skp-tab:hover{color:var(--skp-text);}
.skp-tab-active{background:var(--skp-surface);color:var(--skp-text);box-shadow:0 1px 2px rgba(20,28,40,.08),0 0 0 1px var(--skp-border);}
.skp-search{width:100%;height:36px;padding:0 12px 0 36px;border:1px solid var(--skp-border);border-radius:var(--skp-radius-sm);font:inherit;font-size:13.5px;background:var(--skp-surface) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='%238b95a1' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='m21 21-4.3-4.3'/%3E%3C/svg%3E") no-repeat 11px center/15px 15px;color:var(--skp-text);outline:none;transition:border-color .15s var(--skp-ease),box-shadow .15s var(--skp-ease);}
.skp-search::placeholder{color:var(--skp-text-3);}
.skp-search:focus-visible{border-color:var(--skp-border-strong);box-shadow:0 0 0 3px var(--dsw-alias-interactive-bg-active,rgba(20,28,40,.08));}
.skp-search::-webkit-search-cancel-button{cursor:pointer;}
.skp-status,.skp-error{padding:12px 18px;font-size:13.5px;}
.skp-status{color:var(--skp-text-3);}
.skp-error{color:var(--skp-error);background:color-mix(in srgb,var(--skp-error) 7%,transparent);white-space:pre-wrap;}
.skp-body{display:flex;flex:1;min-height:0;}
.skp-list{margin:0;padding:10px;list-style:none;flex:none;width:320px;overflow:auto;border-right:1px solid var(--skp-border);scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18)) transparent;}
.skp-list li+li{margin-top:3px;}
/* 行 = 可点击的条目本体 + 右侧「默认」开关（并排，避免按钮里嵌交互元素）。
   hover/选中底色放在整行 wrapper 上，使右侧开关也落在同一块高亮里。 */
.skp-row-wrap{display:flex;align-items:center;gap:6px;border-radius:10px;padding-right:6px;transition:background-color .12s var(--skp-ease);}
.skp-row-wrap:hover{background:var(--skp-hover);}
.skp-row-wrap-active,.skp-row-wrap-active:hover{background:var(--dsw-alias-interactive-bg-active,rgba(20,28,40,.08));}
.skp-row-wrap>.skp-row{flex:1 1 auto;min-width:0;}
.skp-row-wrap>.skp-row:hover,.skp-row-wrap>.skp-row-active,.skp-row-wrap>.skp-row-active:hover{background:none;}
.skp-row-default{display:flex;flex:none;align-items:center;gap:5px;cursor:pointer;}
.skp-row-default-label{font-size:11px;color:var(--skp-text-3);white-space:nowrap;max-width:120px;overflow:hidden;text-overflow:ellipsis;}
.skp-row{position:relative;display:flex;flex-direction:column;gap:5px;width:100%;text-align:left;background:none;border:none;border-radius:var(--skp-radius);padding:10px 14px;cursor:pointer;font:inherit;color:inherit;transition:background-color .12s var(--skp-ease);}
.skp-row:hover{background:var(--skp-hover);}
.skp-row-active,.skp-row-active:hover{background:var(--dsw-alias-interactive-bg-active,rgba(20,28,40,.08));}
.skp-row-name{display:flex;align-items:center;gap:6px;min-width:0;font-size:14px;font-weight:600;color:var(--skp-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
/* 行名旁的来源标记（全局/项目/引用/导入/外部·来源）不要被压缩。 */
.skp-row-name>.skp-tag{flex:none;}
.skp-row-meta{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:12px;color:var(--skp-text-3);}
.skp-tag{flex:none;padding:0 8px;border-radius:6px;font-size:11px;font-weight:600;line-height:19px;letter-spacing:.02em;}
.skp-tag-project{color:var(--skp-accent);background:var(--skp-accent-soft);}
.skp-tag-global{color:var(--skp-success);background:var(--skp-success-soft);}
/* 注入技能来源标签（Figma v12）：内置琥珀 / 插件紫 / 预设灰；channel 用等宽小标签。 */
.skp-tag-bundled{color:var(--skp-warn);background:var(--skp-warn-soft);}
.skp-tag-plugin{color:#8b5cf6;background:color-mix(in srgb,#8b5cf6 15%,transparent);}
.skp-tag-preset{color:var(--skp-text-2);background:var(--skp-fill);}
/* 宿主注入（DSH 自带包 / 宿主预设）：青蓝，与第三方插件紫、内置琥珀区分。 */
.skp-tag-host{color:#0891b2;background:color-mix(in srgb,#0891b2 14%,transparent);}
.skp-tag-channel{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-weight:500;letter-spacing:0;color:var(--skp-text-2);background:var(--skp-fill);}
.skp-tag-flat{color:var(--skp-text-3);background:var(--skp-fill);}
.skp-tag-directory{color:var(--skp-warn);background:var(--skp-warn-soft);}
.skp-tag-readonly{color:var(--skp-text-3);background:var(--skp-fill);}
.skp-tag-error{color:var(--skp-error);background:color-mix(in srgb,var(--skp-error) 8%,transparent);}
.skp-tag-warn{color:var(--skp-warn);background:var(--skp-warn-soft);}
.skp-row-desc{font-size:13px;line-height:1.5;color:var(--skp-text-3);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
.skp-empty{color:var(--skp-text-3);padding:28px 12px;font-size:13.5px;text-align:center;list-style:none;}
.skp-detail{flex:1;min-width:0;overflow:auto;padding:22px 24px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18)) transparent;}
.skp-detail-empty{height:100%;display:grid;place-items:center;text-align:center;font-size:13.5px;color:var(--skp-text-3);}
.skp-detail-card{font-size:14px;color:var(--skp-text-2);}
.skp-detail-card>h3{margin:0 0 16px;font-size:18px;font-weight:600;color:var(--skp-text);}
.skp-detail-head{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:10px;}
.skp-detail-head h3{margin:0;font-size:18px;font-weight:600;color:var(--skp-text);min-width:0;overflow:hidden;text-overflow:ellipsis;}
.skp-detail-fields{margin:0;display:flex;flex-direction:column;gap:2px;}
.skp-detail-fields dt{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--skp-text-3);}
.skp-detail-fields dd{margin:0 0 14px;min-width:0;}
.skp-detail-fields dd+dt{margin-top:6px;padding-top:14px;border-top:1px solid var(--skp-border);}
.skp-detail-fields dd:last-child{margin-bottom:0;}
.skp-path{display:inline-block;word-break:break-all;font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:13px;background:var(--skp-fill);border-radius:6px;padding:4px 8px;}
.skp-detail-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:18px;}
.skp-form .skp-detail-actions{margin-top:6px;}
.skp-invoke-btns{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.skp-badge{flex:none;font-size:12px;font-weight:600;padding:4px 12px;border-radius:999px;background:var(--skp-fill);color:var(--skp-text-2);}
.skp-domain{display:flex;flex-direction:column;flex:1;min-height:0;container-type:inline-size;}
.skp-subheader{flex:none;display:flex;align-items:center;gap:12px;padding:12px 18px;border-bottom:1px solid var(--skp-border);}
.skp-subheader .skp-tabs{flex:none;}
.skp-subheader .skp-search{flex:1;min-width:0;}
.skp-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:28px;padding:0 12px;border:1px solid var(--skp-border);border-radius:999px;background:transparent;color:var(--skp-text);font:inherit;font-size:12.5px;font-weight:500;line-height:18px;cursor:pointer;white-space:nowrap;transition:background-color .15s var(--skp-ease),color .15s var(--skp-ease),border-color .15s var(--skp-ease),opacity .15s var(--skp-ease);}
.skp-btn:hover:not(:disabled){background:var(--skp-hover);}
.skp-btn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--skp-border-strong);}
.skp-btn:disabled{opacity:.4;cursor:default;}
.skp-btn-primary{background:var(--dsw-alias-button-primary-fill,var(--skp-text));border-color:transparent;color:var(--skp-on-accent);}
.skp-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,#2a2f3a);color:var(--skp-on-accent);}
.skp-btn-danger-ghost{border-color:transparent;color:var(--skp-error);}
.skp-btn-danger-ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger,color-mix(in srgb,var(--skp-error) 8%,transparent));color:var(--skp-error);}
.skp-btn-danger{background:var(--skp-error);border-color:transparent;color:#fff;}
.skp-btn-danger:hover:not(:disabled){background:var(--skp-error);color:#fff;filter:brightness(.94);}
.skp-state-on{color:var(--skp-success);background:var(--skp-success-soft);border-color:transparent;}
.skp-state-on:hover:not(:disabled){background:color-mix(in srgb,var(--skp-success) 18%,transparent);}
.skp-state-off{color:var(--skp-text-3);background:var(--skp-fill);border-color:transparent;}
.skp-state-off:hover:not(:disabled){background:var(--skp-hover);}
.skp-state-partial{color:var(--skp-accent);background:var(--skp-accent-soft);border-color:transparent;}
.skp-state-partial:hover:not(:disabled){background:color-mix(in srgb,var(--skp-accent) 18%,transparent);}
.skp-subheader .skp-btn{height:32px;padding:0 14px;font-size:13px;}
.skp-form .skp-btn,.skp-modal-actions .skp-btn{height:32px;padding:0 14px;font-size:13px;}
.skp-dot{display:inline-block;flex:none;width:9px;height:9px;border-radius:50%;margin-right:9px;background:var(--dsw-alias-border-l2,rgba(20,28,40,.2));}
.skp-dot-enabled{background:var(--skp-success);box-shadow:0 0 0 3px color-mix(in srgb,var(--skp-success) 18%,transparent);}
.skp-dot-partial{background:var(--skp-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--skp-accent) 18%,transparent);}
.skp-dd{position:relative;display:inline-block;min-width:0;}
.skp-dd-scope{max-width:250px;}
.skp-dd-btn{display:inline-flex;align-items:center;gap:8px;width:100%;height:34px;padding:0 30px 0 12px;border:1px solid var(--skp-border);border-radius:var(--skp-radius-sm);font:inherit;font-size:13px;background:var(--skp-surface) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%238b95a1' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right 10px center/12px 12px;color:var(--skp-text-2);cursor:pointer;outline:none;text-align:left;transition:border-color .15s var(--skp-ease),box-shadow .15s var(--skp-ease),color .15s var(--skp-ease);}
.skp-dd-btn:hover:not(:disabled){border-color:var(--skp-border-strong);color:var(--skp-text);}
.skp-dd-btn:focus-visible{border-color:var(--skp-border-strong);box-shadow:0 0 0 3px var(--dsw-alias-interactive-bg-active,rgba(20,28,40,.08));}
.skp-dd-btn:disabled{background:var(--skp-fill);color:var(--skp-text-3);cursor:default;}
.skp-dd-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-dd-pop{position:fixed;z-index:120;padding:5px;border:1px solid var(--skp-border);border-radius:10px;background:var(--skp-surface);box-shadow:0 12px 32px rgba(15,20,30,.16),0 2px 8px rgba(15,20,30,.08);overflow:auto;scrollbar-width:thin;max-width:calc(100vw - 16px);}
.skp-dd-opt{display:flex;align-items:center;gap:8px;width:100%;padding:9px 10px;border:none;border-radius:7px;background:none;font:inherit;font-size:13.5px;color:var(--skp-text-2);cursor:pointer;text-align:left;transition:background-color .12s var(--skp-ease),color .12s var(--skp-ease);}
.skp-dd-opt:hover:not(:disabled){background:var(--skp-hover);color:var(--skp-text);}
.skp-dd-opt-active{color:var(--skp-text);background:var(--dsw-alias-interactive-bg-active,rgba(20,28,40,.08));font-weight:500;}
.skp-dd-opt:disabled{opacity:.45;cursor:default;}
.skp-dd-opt-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-dd-hint{margin-left:auto;flex:none;font-size:11.5px;color:var(--skp-text-3);}
.skp-dd-check{margin-left:auto;flex:none;font-size:12px;line-height:1;}
.skp-dd-hint+.skp-dd-check{margin-left:0;}
.skp-form{display:flex;flex-direction:column;gap:12px;}
.skp-form>.skp-tabs{align-self:stretch;}
.skp-field{display:flex;flex-direction:column;gap:5px;}
.skp-field .skp-dd{display:block;width:100%;}
.skp-field .skp-dd-btn{height:36px;font-size:13.5px;}
.skp-field-inline{flex-direction:row;align-items:center;gap:8px;font-size:13.5px;color:var(--skp-text-2);}
.skp-field-inline input[type="checkbox"]{width:15px;height:15px;margin:0;accent-color:var(--dsw-alias-brand-primary,var(--skp-text));cursor:pointer;}
.skp-field-label{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--skp-text-3);}
.skp-input{width:100%;padding:8px 12px;border:1px solid var(--skp-border);border-radius:var(--skp-radius-sm);font:inherit;font-size:13.5px;background:var(--skp-surface);color:var(--skp-text);outline:none;transition:border-color .15s var(--skp-ease),box-shadow .15s var(--skp-ease);}
.skp-input:focus-visible{border-color:var(--skp-border-strong);box-shadow:0 0 0 3px var(--dsw-alias-interactive-bg-active,rgba(20,28,40,.08));}
.skp-input:disabled{background:var(--skp-fill);color:var(--skp-text-3);}
.skp-textarea{min-height:72px;resize:vertical;font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:13px;line-height:1.5;}
.skp-subheader-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.skp-note{font-size:13px;color:var(--skp-text-3);word-break:break-all;}
.skp-note-warn{color:var(--skp-warn);}
.skp-modal-overlay{position:fixed;z-index:95;inset:0;background:var(--skp-mask);display:grid;place-items:center;}
.skp-modal{width:520px;max-width:92vw;max-height:84vh;overflow:auto;display:flex;flex-direction:column;gap:16px;padding:22px;border:1px solid var(--skp-border);border-radius:14px;background:var(--skp-surface);box-shadow:0 24px 64px rgba(15,20,30,.22),0 4px 16px rgba(15,20,30,.1);scrollbar-width:thin;}
.skp-modal h3{margin:0;font-size:16px;font-weight:600;color:var(--skp-text);}
.skp-modal-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:6px;}
/* v21：固定头 / 内容滚动 / 固定底栏（底部按钮不随内容滚动；可见性弹层用）。 */
.skp-modal-wide{width:760px;max-width:94vw;}
.skp-modal .skp-meta-grid{gap:14px 24px;}
.skp-modal .skp-frontmatter{margin:0;}
.skp-modal .skp-detail-fields{margin:0;}
.skp-modal-fixed{overflow:hidden;gap:12px;}
.skp-modal-fixed>h3{flex:none;}
.skp-modal-header{flex:none;display:flex;flex-direction:column;gap:10px;min-width:0;}
.skp-modal-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;padding-right:2px;padding-bottom:4px;display:flex;flex-direction:column;gap:10px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18)) transparent;}
/* 滚动区里的表格/说明不得被 flex 压缩（否则长列表会被压扁而不是出现滚动条）。 */
.skp-modal-scroll>.skp-vis-table,.skp-modal-scroll>.skp-note,.skp-modal-scroll>.skp-error{flex:none;}
.skp-modal-footer{flex:none;display:flex;justify-content:flex-end;gap:10px;padding-top:12px;border-top:1px solid var(--skp-border);background:var(--skp-surface);}
.skp-json-field{min-height:150px;font-size:12.5px;line-height:1.6;}
.skp-import-list{margin:0;padding:8px;list-style:none;display:flex;flex-direction:column;gap:6px;max-height:200px;overflow:auto;border:1px solid var(--skp-border);border-radius:var(--skp-radius-sm);scrollbar-width:thin;}
.skp-import-item{display:flex;align-items:center;gap:8px;min-width:0;}
.skp-import-name{flex:none;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600;color:var(--skp-text);}
.skp-import-desc{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;color:var(--skp-text-3);}
/* 「测试连接」/「查看工具与参数」的报告：状态行 + 服务器提示（可展开）+ 工具卡片列表。
   工具列表自身滚动（不超过半个视口），避免把表单按钮或详情字段顶出屏幕；
   参数名/类型/必填收成一行徽标，说明另起一行并允许任意换行（长 URL、长英文不撑破布局）。 */
.skp-test{display:flex;flex-direction:column;gap:10px;min-width:0;}
.skp-test-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.skp-test-stat{font-size:12px;color:var(--skp-text-3);}
.skp-test-instruction{border:1px solid var(--skp-border);border-radius:var(--skp-radius-sm);padding:8px 10px;background:var(--skp-fill);min-width:0;}
.skp-test-instruction-head{display:flex;align-items:center;justify-content:space-between;gap:8px;}
.skp-test-instruction-body{margin:4px 0 0;font-size:12.5px;line-height:1.55;color:var(--skp-text-2);white-space:pre-wrap;overflow-wrap:anywhere;}
.skp-test-tools{display:flex;flex-direction:column;gap:8px;max-height:min(46vh,420px);overflow:auto;padding:8px;border:1px solid var(--skp-border);border-radius:var(--skp-radius-sm);scrollbar-width:thin;}
.skp-tool{display:flex;flex-direction:column;gap:5px;padding:8px 10px;border-radius:var(--skp-radius-sm);background:var(--skp-fill);min-width:0;}
.skp-tool-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0;}
.skp-tool-name{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;font-weight:600;color:var(--skp-text);overflow-wrap:anywhere;}
.skp-tool-desc{margin:0;font-size:12.5px;line-height:1.55;color:var(--skp-text-3);overflow-wrap:anywhere;}
.skp-params{margin:0;padding:6px 0 0;list-style:none;display:flex;flex-direction:column;gap:7px;border-top:1px dashed var(--skp-border);}
.skp-param{display:flex;flex-direction:column;gap:2px;min-width:0;}
.skp-param-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;}
.skp-param-name{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;font-weight:600;color:var(--skp-text-2);overflow-wrap:anywhere;}
.skp-param-desc{margin:0;padding-left:2px;font-size:12px;line-height:1.5;color:var(--skp-text-3);overflow-wrap:anywhere;}
/* 默认折叠到 3 行，配合「展开/收起」（服务器提示与工具描述都可能很长）。 */
.skp-clamp-3{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;}
.skp-link-btn{border:0;background:none;padding:0;font:inherit;font-size:12px;color:var(--skp-accent);cursor:pointer;white-space:nowrap;}
.skp-link-btn:hover{text-decoration:underline;}
/* MCP 视图上方的「外部注入（只读）」条：默认折叠一行，展开后按 serverName 列工具。 */
.skp-runtime{display:flex;flex-direction:column;gap:8px;margin:8px 0 0;}
.skp-runtime-head{display:flex;align-items:center;gap:8px;width:100%;padding:7px 10px;border:1px dashed var(--skp-border);border-radius:var(--skp-radius-sm);background:var(--skp-fill);font:inherit;font-size:12.5px;color:var(--skp-text-2);cursor:pointer;text-align:left;}
.skp-runtime-head:hover{border-color:var(--skp-accent);}
.skp-runtime-chevron{margin-left:auto;color:var(--skp-accent);white-space:nowrap;}
.skp-runtime-body{display:flex;flex-direction:column;gap:8px;padding:8px 10px;border:1px solid var(--skp-border);border-radius:var(--skp-radius-sm);}
.skp-runtime-tools{display:flex;flex-wrap:wrap;gap:4px;}
/* 详情页「使用记录」列表：时间 / 会话标题 / 工具名三列，等宽数字对齐；
   自身滚动（不超过 40vh），不把详情页顶太长。 */
.skp-usage{margin:0;padding:6px 8px;list-style:none;display:flex;flex-direction:column;gap:4px;max-height:min(40vh,320px);overflow:auto;scrollbar-width:thin;border:1px solid var(--skp-border);border-radius:var(--skp-radius-sm);}
.skp-usage-row{display:flex;align-items:baseline;gap:10px;min-width:0;font-size:12.5px;}
.skp-usage-time{flex:none;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums;color:var(--skp-text-3);}
.skp-usage-session{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--skp-text-2);}
.skp-usage-tool{flex:none;max-width:52%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;color:var(--skp-text);}
/* 详情页的「查看工具与参数」结果区：与上方字段用一条分隔线隔开。 */
.skp-detail-inspect{margin-top:14px;padding-top:14px;border-top:1px solid var(--skp-border);display:flex;flex-direction:column;gap:8px;min-width:0;}
.skp-detail-inspect-head{display:flex;align-items:center;justify-content:space-between;gap:8px;}
/* 工具参数手风琴：每行只显示工具名 + 参数个数，点击展开参数表（再点收起）。
   行按钮显式 outline:none + focus-visible 内描边，避免鼠标点击后留下白色焦点竖条。 */
.skp-tool-accordion{display:flex;flex-direction:column;gap:4px;min-width:0;max-height:min(52vh,520px);overflow:auto;padding:4px;border:1px solid var(--skp-border);border-radius:var(--skp-radius-sm);scrollbar-width:thin;}
.skp-tool-item{border-radius:8px;border:1px solid transparent;min-width:0;}
.skp-tool-item-open{border-color:var(--skp-border);background:var(--skp-fill);}
.skp-tool-trigger{display:flex;align-items:center;gap:8px;width:100%;min-height:36px;padding:6px 10px;background:none;border:0;border-radius:8px;font:inherit;color:var(--skp-text);text-align:left;cursor:pointer;outline:none;transition:background-color .12s var(--skp-ease);}
.skp-tool-trigger:hover{background:var(--skp-hover);}
.skp-tool-trigger:focus{outline:none;}
.skp-tool-trigger:focus-visible{outline:none;box-shadow:inset 0 0 0 1px var(--skp-accent);}
.skp-tool-trigger .skp-tool-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;font-weight:600;}
.skp-tool-chevron{flex:none;width:12px;font-size:10px;line-height:1;text-align:center;color:var(--skp-text-3);}
.skp-tool-count{flex:none;font-size:11px;color:var(--skp-text-3);white-space:nowrap;}
.skp-tool-body{padding:2px 10px 10px;}
.skp-import-note{margin-left:10px;flex:none;font-size:12px;color:var(--skp-text-3);}
.skp-import-note-add{color:var(--skp-success);}
.skp-import-note-over{color:var(--skp-warn);}
.skp-import-note-skip{color:var(--skp-text-3);}
.skp-composer-tools{display:inline-flex;align-items:center;gap:6px;padding:0 4px;border-radius:999px;background:var(--dsw-alias-bg-module-platform,rgba(20,28,40,.04));}
.skp-nav-glyph{display:inline-flex;align-items:center;justify-content:center;color:inherit;}
.skp-nav-glyph svg{display:block;}
.skp-nav-glyph-active{color:var(--dsw-alias-state-business-primary,#4176e6);}
.skp-composer-btn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:none;border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary,#5b6472);cursor:pointer;transition:color .15s ease,background-color .15s ease;}
.skp-composer-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));}
.skp-composer-btn svg{display:block;}
.skp-composer-btn-open{color:var(--dsw-alias-brand-primary,#4176e6);background:var(--dsw-alias-interactive-bg-active,rgba(20,28,40,.08));}
.skp-composer-btn-active{color:var(--dsw-alias-state-success-primary,#189a52);}
/* 弹层底色用"层级底色"（不透明），不用宿主菜单底色 --dsw-specific-menu：
   0.2.0-rc.1 起该菜单底色本身是半透明的（light #f8f9fa94≈58% / dark
   #43454a73≈45%，且只有 html[data-platform=darwin] 被覆盖成近不透明），
   宿主靠配套的 backdrop-filter: var(--dsw-menu-backdrop-filter) 磨砂兜底。
   本弹层不做磨砂，只抄 background 会直接透出下层文字。 */
.skp-composer-pop{position:absolute;bottom:calc(100% + 8px);left:0;z-index:119;width:280px;min-width:min(260px,100%);max-height:320px;display:flex;flex-direction:column;padding:4px;border:1px solid var(--dsw-alias-border-inverted,rgba(20,28,40,.1));border-radius:12px;background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:var(--dsw-shadow-lv3,0 12px 32px rgba(15,20,30,.16),0 2px 8px rgba(15,20,30,.08));font:14px/22px var(--dsw-font-family,system-ui,sans-serif);color:var(--dsw-alias-label-primary,#1b1f26);overflow:hidden;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18));--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2,rgba(0,0,0,.28));}
.skp-composer-pop *{box-sizing:border-box;}
.skp-composer-head{flex:none;display:flex;align-items:center;min-height:26px;padding:6px 10px 2px;}
.skp-composer-title{flex:1;font-size:12px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-tertiary,#8a93a3);}
.skp-composer-body{min-height:0;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18)) transparent;}
.skp-composer-group{min-height:26px;padding:6px 10px 2px;font-size:12px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-tertiary,#8a93a3);}
.skp-composer-group:not(:first-child){margin-top:4px;}
.skp-composer-row{display:flex;align-items:center;gap:8px;min-height:40px;padding:8px 10px;border-radius:10px;font-size:14px;line-height:22px;}
.skp-composer-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));}
.skp-composer-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-border-l2,rgba(20,28,40,.16));}
.skp-composer-dot-mounted{background:var(--dsw-alias-state-success-primary,#189a52);}
.skp-composer-dot-failed{background:var(--dsw-alias-state-error-primary,#d64545);}
.skp-composer-dot-conflict{background:var(--dsw-alias-state-warn-primary,#c26a0a);}
.skp-composer-name{flex:1;min-width:0;display:flex;align-items:center;gap:6px;font-size:14px;color:var(--dsw-alias-label-primary,#1b1f26);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
/* 外部注入条目的来源插件名（弱化、可截断）。 */
.skp-composer-source{flex:none;max-width:96px;font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-switch{position:relative;flex:none;width:30px;height:18px;}
.skp-switch input{position:absolute;inset:0;z-index:1;margin:0;opacity:0;cursor:pointer;}
.skp-switch-track{position:absolute;inset:0;border-radius:999px;background:var(--dsw-alias-border-l2,rgba(20,28,40,.16));transition:background-color .15s ease;}
.skp-switch-track::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:0 1px 2px rgba(15,20,30,.2);transition:transform .15s ease;}
.skp-switch input:checked + .skp-switch-track{background:var(--dsw-alias-brand-primary,#4176e6);}
.skp-switch input:checked + .skp-switch-track::after{transform:translateX(12px);}
.skp-switch input:disabled{cursor:default;}
.skp-switch input:disabled + .skp-switch-track{opacity:.45;}
.skp-composer-empty{padding:12px 10px 14px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-dimmed,#9aa3b2);}
.skp-composer-empty code{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:11px;background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));border-radius:4px;padding:1px 4px;}
.skp-composer-banner{margin:2px 6px 4px;padding:6px 8px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 8%,transparent);color:var(--dsw-alias-state-error-primary,#d64545);font-size:12px;line-height:18px;white-space:pre-wrap;}
.skp-composer-pop-skills{width:340px;}
.skp-composer-search{flex:none;width:calc(100% - 8px);height:30px;margin:2px 4px 4px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2,rgba(20,28,40,.08));border-radius:8px;background:transparent;font:inherit;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary,#1b1f26);outline:none;transition:border-color .15s ease;}
.skp-composer-search::placeholder{color:var(--dsw-alias-label-dimmed,#9aa3b2);}
.skp-composer-search:focus-visible{border-color:var(--dsw-alias-border-l3,rgba(20,28,40,.16));}
.skp-composer-search::-webkit-search-cancel-button{cursor:pointer;}
.skp-composer-skill-row{display:flex;align-items:center;border-radius:10px;}
.skp-composer-skill-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));}
.skp-composer-skill{flex:1;min-width:0;display:flex;align-items:center;gap:8px;min-height:40px;padding:8px 6px 8px 10px;border:none;border-radius:10px;background:none;font:inherit;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary,#1b1f26);text-align:left;cursor:pointer;transition:background-color .12s ease;}
.skp-composer-skill:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));}
.skp-composer-skill:disabled{opacity:.45;cursor:default;}
.skp-composer-skill-name{flex:none;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-composer-skill-desc{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#8a93a3);}
.skp-composer-skill-send{flex:none;display:grid;place-items:center;width:28px;height:28px;margin:0 4px 0 0;padding:0;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#5b6472);cursor:pointer;opacity:0;pointer-events:none;transition:opacity .12s ease,background-color .12s ease;}
.skp-composer-skill-row:hover .skp-composer-skill-send,.skp-composer-skill-row:focus-within .skp-composer-skill-send{opacity:1;pointer-events:auto;}
.skp-composer-skill-send:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));}
.skp-composer-skill-send:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-alias-border-l3,rgba(20,28,40,.16));}
.skp-composer-skill-send svg{display:block;}
.skp-dock{display:flex;justify-content:center;width:100%;min-width:0;}
.skp-dock>*{width:100%;max-width:var(--dsh-composer-card-max-width,952px);margin:0 auto;}
.skp-dock-hero-anchor{display:block;height:0;width:100%;}
.skp-dock-fixed{position:fixed;z-index:118;display:flex;justify-content:center;min-width:0;}
.skp-dock-fixed>.skp-dock-panel{width:100%;max-height:100%;}
.skp-dock-title-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-state-business-primary,#4176e6);}
/* 首屏入口：挂在首屏行（conversation.hero.options）右端，与 workspace chip /「标准模式」同族。
   v18 起改为行内 ghost 组：无外底 / 无边框 / 无分隔线，24px 高（首屏行维持 26px）。
   与邻居共用 token：hover = --dsw-alias-interactive-bg-hover；数字 label-secondary；
   图标 label-tertiary；焦点环 state-business-primary。 */
/* 派生继承（spawn-time snapshot）：首屏与能力页共用的下拉 */
.skp-derive{position:relative;display:inline-flex;align-items:center;flex:none;min-width:0;}
.skp-derive-trigger{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 6px;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#5b6472);font:inherit;font-size:12px;line-height:18px;white-space:nowrap;cursor:pointer;transition:background-color .12s ease,color .12s ease;}
.skp-derive-trigger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));color:var(--dsw-alias-label-primary,#1b1f26);}
.skp-derive-trigger:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-alias-state-business-primary,#4176e6);}
.skp-derive-trigger:disabled{opacity:.55;cursor:default;}
.skp-derive-value{overflow:hidden;text-overflow:ellipsis;}
.skp-derive-chevron{flex:none;display:inline-flex;align-items:center;color:var(--dsw-alias-label-tertiary,#8b95a1);transition:transform .12s ease;}
.skp-derive-trigger[aria-expanded="true"] .skp-derive-chevron{transform:rotate(180deg);}
.skp-derive-pop{position:fixed;z-index:320;display:flex;flex-direction:column;gap:2px;padding:6px;border:1px solid var(--dsw-alias-border-l2,rgba(20,28,40,.08));border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:0 16px 40px rgba(15,20,30,.18);}
.skp-derive-opt{display:flex;align-items:flex-start;gap:8px;width:100%;padding:8px 10px;border:0;border-radius:8px;background:transparent;text-align:left;cursor:pointer;}
.skp-derive-opt:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));}
.skp-derive-opt-active{background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 8%,transparent);}
.skp-derive-opt-main{display:flex;flex-direction:column;gap:2px;min-width:0;}
.skp-derive-opt-title{font-size:12.5px;font-weight:600;line-height:18px;color:var(--dsw-alias-label-primary,#1b1f26);}
.skp-derive-opt-desc{font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-derive-check{margin-left:auto;flex:none;font-size:12px;line-height:18px;color:var(--dsw-alias-state-business-primary,#4176e6);}
.skp-derive-rail{margin-left:auto;}
.skp-derive-rail .skp-derive-trigger{height:24px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2,rgba(20,28,40,.08));border-radius:6px;font-size:11px;}
.skp-derive-static{display:inline-flex;align-items:center;height:24px;font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8b95a1);white-space:nowrap;}
.skp-derive-static-hero{padding:0 4px;}
.skp-derive-rail-static{margin-left:auto;font-size:11px;}
.skp-derive-banner{flex:none;display:flex;align-items:center;gap:8px;margin:8px 10px 0;padding:8px 10px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 22%,transparent);border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 7%,transparent);}
.skp-derive-banner-title{flex:none;font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-primary,#1b1f26);}
.skp-derive-banner-desc{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10.5px;color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-derive-banner-warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warning-primary,#d19a66) 28%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warning-primary,#d19a66) 9%,transparent);}
.skp-derive-banner-chip{flex:none;margin-left:auto;display:inline-flex;align-items:center;height:18px;padding:0 7px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 22%,transparent);border-radius:9px;font-size:9.5px;line-height:16px;color:var(--dsw-alias-state-business-primary,#4176e6);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 10%,transparent);}
.skp-derive-banner-chip-warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warning-primary,#d19a66) 30%,transparent);color:#a66b2e;background:color-mix(in srgb,var(--dsw-alias-state-warning-primary,#d19a66) 12%,transparent);}
.skp-derive-threshold{display:flex;align-items:center;gap:6px;margin-top:2px;padding:7px 8px 3px;border-top:1px solid var(--dsw-alias-border-l2,rgba(20,28,40,.08));font-size:10.5px;line-height:16px;color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-derive-threshold-value{font-variant-numeric:tabular-nums;font-weight:600;color:var(--dsw-alias-label-secondary,#5b6472);}
.skp-derive-threshold-source{margin-left:auto;color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-dock-entry-host{display:inline-flex;flex:none;align-items:center;height:24px;min-width:0;max-width:100%;}
.skp-dock-entry{display:inline-flex;flex:none;align-items:center;gap:2px;height:24px;min-width:0;padding:0;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#5b6472);font:12px/18px var(--dsw-font-family,system-ui,sans-serif);}
.skp-dock-entry-item{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 6px;border:none;border-radius:6px;background:transparent;color:inherit;font:inherit;cursor:pointer;transition:background-color .12s ease,color .12s ease;}
.skp-dock-entry-item:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));color:var(--dsw-alias-label-primary,#1b1f26);}
.skp-dock-entry-item:focus-visible,.skp-dock-entry-btn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-alias-state-business-primary,#4176e6);}
.skp-dock-entry-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:12px;height:12px;color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-dock-entry-item:hover .skp-dock-entry-icon{color:var(--dsw-alias-label-secondary,#5b6472);}
.skp-dock-entry-count{flex:none;font-size:12px;font-weight:500;line-height:1;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#5b6472);}
.skp-dock-entry-item:hover .skp-dock-entry-count{color:var(--dsw-alias-label-primary,#1b1f26);}
.skp-dock-entry-btn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;flex:none;padding:0;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#5b6472);cursor:pointer;transition:background-color .12s ease,color .12s ease,opacity .12s ease;}
.skp-dock-entry-btn:hover:not([aria-disabled="true"]){background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.06));color:var(--dsw-alias-label-primary,#1b1f26);}
.skp-dock-entry-btn[aria-disabled="true"]{opacity:.4;cursor:default;}
.skp-dock-entry-decision{position:relative;color:var(--dsw-alias-label-secondary,#5b6472);}
.skp-dock-entry-decision svg{display:block;}
.skp-dock-entry-guide-dot{position:absolute;top:3px;right:3px;width:4px;height:4px;border-radius:50%;background:var(--dsw-alias-state-business-primary,#4176e6);}
/* 配置弹窗：背景模糊 + **顶部定锚**大弹层（替代旧的下拉展开）。
   弹窗上沿固定在视口上方同一个位置，只有下沿随当前 Tab 的内容数量伸缩：
   切换 Skills / MCP / Tools / Prompt 时框体不再整体上下跳动。
   旧实现用 align-items:center 垂直居中，内容一矮（Tools 8 张卡 / Prompt 2 张卡）
   整框就被往上推，交互时点不到同一个位置。高度上限仍按视口计算，超高时网格内部滚动。 */
.skp-dock-modal-backdrop{--skp-cap-modal-top:clamp(72px,15vh,168px);position:fixed;inset:0;z-index:200;display:flex;align-items:flex-start;justify-content:center;padding:var(--skp-cap-modal-top) 24px 24px;background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.55));-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);}
.skp-dock-modal{display:flex;flex-direction:column;width:min(1120px,100%);max-height:calc(100vh - var(--skp-cap-modal-top) - 24px);min-height:0;}
.skp-dock-panel.skp-dock-panel-modal{width:100%;max-height:inherit;min-height:0;padding:20px 24px;gap:10px;border-radius:18px;box-shadow:var(--dsw-shadow-lv3,0 12px 32px rgba(15,20,30,.16));}
.skp-dock-panel-modal .skp-dock-head{min-height:32px;}
.skp-dock-panel-modal .skp-dock-title{font-size:17px;}
.skp-dock-panel-modal .skp-dock-subtitle{font-size:11.5px;}
.skp-dock-panel-modal .skp-dock-tabs{padding:3px;border-radius:9px;}
.skp-dock-panel-modal .skp-dock-tab{height:24px;padding:0 10px;border-radius:7px;font-size:12px;}
.skp-dock-panel-modal .skp-dock-grid{max-height:min(58vh,540px);grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;}
.skp-dock-panel-modal .skp-dock-foot{margin-top:2px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l2,rgba(20,28,40,.08));}
.skp-dock-modal-close{flex:none;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;padding:0;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#5b6472);font:inherit;font-size:15px;cursor:pointer;}
.skp-dock-modal-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));}
.skp-dock-modal-close:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-alias-state-business-primary,#4176e6);}
.skp-dock-spacer{flex:1 1 auto;min-width:0;}
.skp-dock-panel{display:flex;flex-direction:column;gap:8px;max-height:340px;container-type:inline-size;padding:10px 14px 10px;border:1px solid var(--dsw-alias-border-l2,rgba(20,28,40,.08));border-radius:16px;background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:var(--dsw-shadow-lv3,0 12px 32px rgba(15,20,30,.16));font:12px/18px var(--dsw-font-family,system-ui,sans-serif);color:var(--dsw-alias-label-primary,#1b1f26);overflow:hidden;box-sizing:border-box;}
.skp-dock-panel *{box-sizing:border-box;}
.skp-dock-head{flex:none;display:flex;align-items:center;gap:8px;min-height:28px;min-width:0;}
.skp-dock-title{flex:none;font-size:13.5px;font-weight:600;color:var(--dsw-alias-label-primary,#1b1f26);}
.skp-dock-scope{flex:none;padding:0 6px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 12%,transparent);color:var(--dsw-alias-state-business-primary,#4176e6);font-size:10.5px;font-weight:600;line-height:18px;}
.skp-dock-head-right{display:flex;align-items:center;gap:8px;margin-left:auto;min-width:0;}
.skp-dock-search{position:relative;display:inline-flex;align-items:center;width:150px;height:26px;border:1px solid var(--dsw-alias-border-l2,rgba(20,28,40,.08));border-radius:8px;background:var(--dsw-alias-bg-module-platform,rgba(20,28,40,.04));color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-dock-search-icon{position:absolute;left:8px;display:inline-flex;align-items:center;justify-content:center;pointer-events:none;}
.skp-dock-search input{width:100%;height:100%;padding:0 8px 0 26px;border:none;outline:none;background:transparent;color:var(--dsw-alias-label-primary,#1b1f26);font:inherit;font-size:11px;}
.skp-dock-search input::placeholder{color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-dock-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;flex:none;padding:0;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#5b6472);font:inherit;font-size:14px;cursor:pointer;}
.skp-dock-icon-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));}
.skp-dock-icon-btn:disabled{opacity:.4;cursor:default;}
.skp-dock-tab-row{flex:none;display:flex;align-items:center;gap:8px;min-width:0;}
.skp-dock-tabs{display:inline-flex;align-items:center;gap:2px;padding:3px;border-radius:9px;background:var(--dsw-alias-bg-module-platform,rgba(20,28,40,.04));}
.skp-dock-tab{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 9px;border:none;border-radius:7px;background:transparent;color:var(--dsw-alias-label-tertiary,#8b95a1);font:inherit;font-size:11.5px;cursor:pointer;white-space:nowrap;transition:background-color .12s ease,color .12s ease;}
.skp-dock-tab:hover{color:var(--dsw-alias-label-secondary,#5b6472);}
.skp-dock-tab-active,.skp-dock-tab-active:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary,#1b1f26) 9%,transparent);color:var(--dsw-alias-label-primary,#1b1f26);font-weight:600;}
.skp-dock-tab-count{font-size:10.5px;font-weight:400;color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-dock-tab-active .skp-dock-tab-count{color:var(--dsw-alias-state-business-primary,#4176e6);}
.skp-dock-link{border:none;background:none;padding:0 2px;color:var(--dsw-alias-state-business-primary,#4176e6);font:inherit;font-size:11px;cursor:pointer;white-space:nowrap;}
.skp-dock-link:hover{text-decoration:underline;}
.skp-dock-banner{flex:none;display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ef4444) 10%,transparent);color:var(--dsw-alias-state-error-primary,#ef4444);font-size:11px;line-height:16px;}
.skp-dock-banner>span{flex:1;min-width:0;overflow-wrap:anywhere;}
.skp-dock-grid{flex:1 1 auto;min-height:0;max-height:174px;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;align-content:start;overflow-y:auto;padding:1px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18)) transparent;}
.skp-dock-card{display:flex;flex-direction:column;gap:4px;min-height:82px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2,rgba(20,28,40,.08));border-radius:10px;background:transparent;cursor:pointer;min-width:0;transition:background-color .12s ease,border-color .12s ease;}
.skp-dock-card:hover{border-color:var(--dsw-alias-border-l3,rgba(20,28,40,.16));background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.04));}
.skp-dock-card:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-alias-state-business-primary,#4176e6);}
/* v24：开启 / 未开启的对比要能一眼分辨——开启=蓝边 + 浅蓝底 + 左侧竖条；
   未开启=整卡压暗、标题降级为 secondary、底部状态标签「未启用」。 */
.skp-dock-card-on{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 58%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 13%,transparent);box-shadow:inset 2px 0 0 color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 78%,transparent);}
.skp-dock-card-on:hover{background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 18%,transparent);}
.skp-dock-card-off{opacity:.55;}
.skp-dock-card-off:hover{opacity:.85;}
.skp-dock-card-off .skp-dock-card-name{color:var(--dsw-alias-label-tertiary,#8b95a1);font-weight:500;}
.skp-dock-card-off .skp-dock-card-desc{color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-dock-card-state{flex:none;font-size:9px;font-weight:600;letter-spacing:.02em;padding:1px 6px;border-radius:999px;}
.skp-dock-card-on .skp-dock-card-state{color:var(--dsw-alias-state-business-primary,#4176e6);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 16%,transparent);}
.skp-dock-card-off .skp-dock-card-state{color:var(--dsw-alias-label-tertiary,#8b95a1);background:var(--dsw-alias-bg-module-platform,rgba(20,28,40,.05));}
.skp-dock-card-disabled{cursor:default;}
.skp-dock-card-disabled.skp-dock-card-off{opacity:.5;}
.skp-dock-card-disabled:hover{border-color:var(--dsw-alias-border-l2,rgba(20,28,40,.08));background:transparent;}
.skp-dock-card-head{display:flex;align-items:center;gap:6px;min-width:0;}
.skp-dock-card-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-dock-card-on .skp-dock-card-icon{color:var(--dsw-alias-state-business-primary,#4176e6);}
.skp-dock-card-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary,#1b1f26);}
.skp-dock-card-desc{margin:0;min-height:28px;font-size:10.5px;line-height:14px;color:var(--dsw-alias-label-tertiary,#8b95a1);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;}
.skp-dock-card-foot{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;margin-top:auto;min-width:0;}
.skp-dock-tag{flex:none;padding:0 5px;border-radius:4px;font-size:9.5px;font-weight:600;line-height:16px;letter-spacing:.02em;}
.skp-dock-tag-project{color:var(--dsw-alias-state-business-primary,#4176e6);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 12%,transparent);}
.skp-dock-tag-global{color:var(--dsw-alias-state-success-primary,#189a52);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#189a52) 12%,transparent);}
.skp-dock-tag-external{color:var(--dsw-alias-state-warn-primary,#f59e0b);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 14%,transparent);}
/* 注入来源标签（内置琥珀 / 插件紫 / 预设灰）与渠道小标签（等宽、按内容自适应宽度）。 */
.skp-dock-tag-bundled{color:var(--dsw-alias-state-warn-primary,#c26a0a);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#c26a0a) 14%,transparent);}
.skp-dock-tag-plugin{color:#a78bfa;background:color-mix(in srgb,#8b5cf6 18%,transparent);}
.skp-dock-tag-preset{color:var(--dsw-alias-label-tertiary,#8b95a1);background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));}
.skp-dock-tag-agent-team{color:#7c3aed;background:color-mix(in srgb,#8b5cf6 14%,transparent);}
.skp-dock-tag-agent-team-warn{color:var(--dsw-alias-state-warn-primary,#c26a0a);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#c26a0a) 14%,transparent);}
.skp-dock-tag-host{color:#0891b2;background:color-mix(in srgb,#0891b2 16%,transparent);}
/* 渠道名要能完整读出：原先 CSS 里写死 max-width:92px，把「DSH 内置（Office）」(105px)
   /「DSH 内置（随包技能目录）」(128px) /「dsh-diff-approval」(107px) 都截成半截。
   现在按内容自适应（上限 = 卡片可用宽度），只有真的放不下才 shrink + 省略；
   foot 允许换行，窄卡片上渠道名整体掉到第二行显示全文。 */
.skp-dock-tag-channel{flex:0 1 auto;min-width:0;max-width:100%;padding:0 5px;border-radius:4px;font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:9.5px;line-height:16px;color:var(--dsw-alias-label-tertiary,#8b95a1);background:color-mix(in srgb,var(--dsw-alias-label-primary,#1b1f26) 8%,transparent);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-dock-card-meta{margin-left:auto;flex:none;font-size:9.5px;color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-dock-dot{flex:none;width:6px;height:6px;margin-left:auto;border-radius:50%;background:var(--dsw-alias-border-l3,rgba(20,28,40,.16));}
.skp-dock-dot-mounted{background:var(--dsw-alias-state-success-primary,#22c55e);}
.skp-dock-dot-failed{background:var(--dsw-alias-state-error-primary,#ef4444);}
.skp-dock-dot-conflict{background:var(--dsw-alias-state-warn-primary,#f59e0b);}
.skp-dock-switch{position:relative;flex:none;width:30px;height:18px;}
.skp-dock-switch input{position:absolute;inset:0;z-index:1;margin:0;opacity:0;cursor:pointer;}
.skp-dock-switch input:disabled{cursor:default;}
.skp-dock-switch-track{position:absolute;inset:0;border-radius:999px;background:var(--dsw-alias-border-l3,rgba(20,28,40,.16));transition:background-color .15s ease;}
.skp-dock-switch-track::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(15,20,30,.2);transition:transform .15s ease;}
.skp-dock-switch input:checked+.skp-dock-switch-track{background:var(--dsw-alias-state-business-primary,#4176e6);}
.skp-dock-switch input:checked+.skp-dock-switch-track::after{transform:translateX(12px);}
.skp-dock-switch input:disabled+.skp-dock-switch-track{opacity:.45;}
.skp-dock-switch input:focus-visible+.skp-dock-switch-track{box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 45%,transparent);}
.skp-dock-empty{grid-column:1/-1;display:flex;align-items:center;justify-content:center;gap:8px;min-height:120px;padding:12px;border:1px dashed var(--dsw-alias-border-l2,rgba(20,28,40,.08));border-radius:10px;color:var(--dsw-alias-label-tertiary,#8b95a1);font-size:11.5px;text-align:center;}
.skp-dock-foot{flex:none;display:flex;align-items:center;gap:8px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1,rgba(20,28,40,.05));}
.skp-dock-foot-note{flex:1 1 auto;min-width:0;font-size:10.5px;color:var(--dsw-alias-label-tertiary,#8b95a1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-dock-btn{flex:none;height:26px;padding:0 10px;border:1px solid var(--dsw-alias-border-l3,rgba(20,28,40,.16));border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary,#1b1f26);font:inherit;font-size:11px;cursor:pointer;}
.skp-dock-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));}
.skp-dock-btn:disabled{opacity:.5;cursor:default;}
.skp-dock-btn-primary{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 14%,transparent);color:var(--dsw-alias-state-business-primary,#4176e6);}
@container (max-width:820px){.skp-dock-grid{grid-template-columns:repeat(3,minmax(0,1fr));}}
@container (max-width:600px){.skp-dock-grid{grid-template-columns:repeat(2,minmax(0,1fr));}}

.skp-dock-fixed .skp-dock{max-width:none;}
.skp-dock-fixed .skp-dock>*{max-width:none;}
.skp-cap-view-host [data-composer-seat]{display:none !important;}
.skp-dock-subtitle{margin-left:8px;font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8b95a1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.skp-dock-panel-overlay{max-height:100%;}
.skp-cap-view{height:100%;overflow-y:auto;padding:22px 64px 32px 26px;background:transparent;box-sizing:border-box;}
.skp-cap-view *{box-sizing:border-box;}
.skp-cap-view-inner{max-width:1240px;margin:0 auto;min-height:100%;display:flex;flex-direction:column;}
.skp-dock-panel-view{max-height:none;background:transparent;border:none;box-shadow:none;padding:0;gap:12px;width:100%;min-height:100%;flex:1 1 auto;}
.skp-dock-panel-view .skp-dock-head{min-height:34px;}
.skp-dock-panel-view .skp-dock-title{font-size:15px;}
.skp-dock-panel-view .skp-dock-search{width:220px;height:30px;}
/* FINDING-02：会话「能力」Tab 1080 容器内宽 990 → 4 列需要 min ≤ (990-3×12)/4 = 238.5。
   卡片最小宽 240→228，1fr 拉伸后实际 ≈238（帧 05 的 4 列）；hero 模式仍是固定 4 列，不受影响。 */
.skp-dock-panel-view .skp-dock-grid{max-height:none;overflow:visible;grid-template-columns:repeat(auto-fill,minmax(228px,1fr));gap:12px;padding:0;}
/* Prompt 只读预览：Markdown 渲染容器。
   composer 作用域没有 .skp-panel 的 --skp-* 令牌，这里按宿主 dsw 令牌补一层映射，
   让 .skp-md 的标题 / 表格 / 引用在只读页同样可读。 */
.skp-prompt-frozen,
.skp-prompt-full-panel{
  --skp-text:var(--dsw-alias-label-primary,#e6e8eb);
  --skp-text-2:var(--dsw-alias-label-secondary,#b3b8c2);
  --skp-text-3:var(--dsw-alias-label-tertiary,#8b95a1);
  --skp-border:var(--dsw-alias-border-l1,rgba(255,255,255,.1));
  --skp-border-strong:var(--dsw-alias-border-l3,rgba(255,255,255,.18));
  --skp-fill:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.06));
}
.skp-prompt-frozen{
  padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.04));
  box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l1,rgba(255,255,255,.08));
  overflow:auto;scrollbar-width:thin;
}
/* 「查看全部」弹层：全屏 fixed + 背景模糊（portal 到 body，避免被面板容器裁切）。 */
.skp-prompt-full-overlay{position:fixed;z-index:120;inset:0;display:grid;place-items:center;padding:24px;background:rgba(8,10,14,.45);backdrop-filter:blur(10px) saturate(120%);-webkit-backdrop-filter:blur(10px) saturate(120%);}
.skp-prompt-full-panel{width:min(920px,92vw);max-height:82vh;display:flex;flex-direction:column;border-radius:14px;background:var(--dsw-alias-bg-module-platform,#1f242e);border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.1));box-shadow:0 24px 64px rgba(0,0,0,.45),0 4px 16px rgba(0,0,0,.28);overflow:hidden;}
.skp-prompt-full-head{flex:none;display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));}
.skp-prompt-full-title{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary,#e6e8eb);}
.skp-prompt-full-close{margin-left:auto;border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#8b95a1);cursor:pointer;font-size:14px;line-height:1;padding:4px 7px;border-radius:6px;}
.skp-prompt-full-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.08));color:var(--dsw-alias-label-primary,#e6e8eb);}
.skp-prompt-full-body{flex:1 1 auto;min-height:0;overflow:auto;padding:16px 20px;scrollbar-width:thin;}
.skp-prompt-full-body .skp-md{font-size:12px;line-height:1.7;}
.skp-prompt-frozen-full{max-height:min(70vh,640px);}
.skp-prompt-frozen .skp-md{font-size:11.5px;line-height:1.65;}
.skp-prompt-frozen .skp-md-h1,.skp-prompt-frozen .skp-md-h2,.skp-prompt-frozen .skp-md-h3{margin-top:10px;}
/* Prompt 网格：不参与 flex 分配，只读页的「已注入内容预览」紧跟卡片下一行。 */
.skp-dock-grid-prompt{flex:0 0 auto;min-height:0;}
.skp-dock-panel-view .skp-dock-card{min-height:100px;padding:10px 12px;border-radius:12px;}
.skp-dock-panel-view .skp-dock-card-name{font-size:12.5px;}
.skp-dock-panel-view .skp-dock-card-desc{min-height:32px;font-size:11px;line-height:16px;}
.skp-dock-panel-view .skp-dock-card-foot{margin-top:6px;}
.skp-dock-panel-view .skp-dock-foot{border-top:1px solid var(--dsw-alias-border-l1,rgba(20,28,40,.05));padding-top:12px;}
.skp-dock-panel-view .skp-dock-tabs{padding:3px;}
.skp-dock-panel-view .skp-dock-empty{min-height:220px;}
/* task-32：Tools 归属仍在解析时的轻量提示（首屏 Tools Tab；transient，不阻塞开关）。 */
.skp-dock-grid-note{grid-column:1/-1;display:flex;align-items:center;min-height:18px;font-size:10.5px;color:var(--dsw-alias-label-tertiary,#8b95a1);}
@container (max-width:900px){.skp-dock-panel-view .skp-dock-grid{grid-template-columns:repeat(auto-fill,minmax(220px,1fr));}}
@container (min-width:1180px){.skp-dock-panel-view .skp-dock-grid{grid-template-columns:repeat(5,minmax(0,1fr));}}
@container (min-width:1180px){.skp-dock-panel-hero .skp-dock-grid{grid-template-columns:repeat(5,minmax(0,1fr));}}
.skp-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0;}
.skp-tab{display:inline-flex;align-items:center;justify-content:center;gap:6px;}
.skp-tab-count{font-size:11px;font-weight:600;color:var(--skp-text-3);}
.skp-tab-active .skp-tab-count{color:var(--skp-accent);}
.skp-group{display:flex;flex-direction:column;flex:1 1 0;min-height:168px;min-width:0;}
.skp-group+.skp-group{border-top:1px solid var(--skp-border);padding-top:5px;}
.skp-group-empty{flex:0 0 auto;min-height:0;}
.skp-group-empty>.skp-group-empty{display:flex;align-items:center;gap:10px;height:48px;padding:0 8px;font-size:12.5px;color:var(--skp-text-3);}
.skp-group-head{flex:none;display:flex;align-items:center;gap:8px;height:36px;padding:0 4px;min-width:0;}
.skp-group-title{flex:none;font-size:13px;font-weight:600;color:var(--skp-text);}
.skp-group-count{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 7px;border-radius:999px;background:var(--skp-fill);font-size:11px;font-weight:600;line-height:18px;color:var(--skp-text-2);font-variant-numeric:tabular-nums;}
.skp-group-count-warn{background:var(--skp-warn-soft);color:var(--skp-warn);}
.skp-group-note{margin-left:auto;min-width:0;font-size:11px;color:var(--skp-text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.skp-group-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;padding:0 2px 4px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18)) transparent;}
/* 全局列表里的「注入技能」分组头（宿主 registry 条目单独成组）。 */
.skp-list-group-head{display:flex;align-items:center;gap:8px;height:34px;margin-top:6px;padding:6px 10px 0;border-top:1px solid var(--skp-border);min-width:0;}
.skp-list-group-title{flex:none;font-size:12px;font-weight:600;color:var(--skp-text-2);}
.skp-list-group-note{margin-left:auto;min-width:0;font-size:11px;color:var(--skp-text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
/* 注入技能详情顶部的只读原因条（不是错误，弱提示）。 */
.skp-detail-readonly{flex:none;display:flex;align-items:flex-start;gap:8px;margin:0 0 10px;padding:8px 12px;border-radius:8px;background:var(--skp-fill);font-size:12px;line-height:18px;color:var(--skp-text-3);}
.skp-detail-readonly-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;margin-top:2px;border-radius:50%;background:var(--skp-border-strong);color:var(--skp-surface);font-size:9px;font-weight:700;line-height:1;font-style:normal;}
.skp-group-empty-row{display:flex;align-items:center;gap:10px;height:48px;padding:0 8px;font-size:12.5px;color:var(--skp-text-3);}
.skp-group-empty-row>span:first-child{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-group-empty-row>.skp-btn{flex:none;height:26px;padding:0 10px;font-size:11.5px;}
.skp-group-nomatch{height:36px;}
.skp-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px;width:auto;overflow:visible;border-right:none;}
.skp-row{min-height:76px;gap:3px;padding:8px 10px 8px 12px;border-radius:8px;outline:none;}
.skp-row:focus-visible{box-shadow:inset 0 0 0 1px var(--skp-accent),0 0 0 2px var(--skp-accent-soft);}
.skp-row-active{position:relative;}
.skp-row-active::before{content:"";position:absolute;left:0;top:8px;bottom:8px;width:2px;border-radius:2px;background:var(--skp-accent);}
.skp-row-name{font-size:13.5px;}
.skp-row-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-row-mid{display:flex;align-items:center;gap:6px;min-width:0;}
.skp-row-tags{display:flex;align-items:center;gap:4px;flex:1 1 auto;min-width:0;overflow:hidden;}
.skp-row-toggle{display:inline-flex;align-items:center;gap:5px;flex:none;margin-left:auto;cursor:pointer;}
.skp-row-default-label{font-size:11px;color:var(--skp-text-3);white-space:nowrap;max-width:120px;overflow:hidden;text-overflow:ellipsis;}
.skp-row-desc{font-size:12.5px;line-height:18px;color:var(--skp-text-3);}
button.skp-tag{border:0;appearance:none;cursor:pointer;font-family:inherit;line-height:19px;}
button.skp-tag:focus-visible{outline:none;box-shadow:0 0 0 2px var(--skp-accent-soft);}
.skp-tag-relation{color:var(--skp-accent);background:transparent;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--skp-accent) 45%,transparent);}
.skp-tag-relation:hover{background:var(--skp-accent-soft);}
.skp-dot-hollow{background:transparent;box-shadow:inset 0 0 0 1.5px var(--skp-text-3);}
.skp-dot{margin-right:6px;}
/* v21 滚动修复：详情栏自身纵向滚动（长详情不再被裁掉）；横向不滚、保留 padding。
   Skills 内容区仍保留文件树/阅读器的内部滚动，这里只兜底「详情整体超出」的情况。 */
.skp-detail-fixed{display:flex;padding:20px 24px;overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18)) transparent;}
.skp-detail-fixed .skp-detail-empty{flex:1 1 auto;width:100%;}
.skp-detail-fixed .skp-detail-card{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;min-width:0;gap:0;font-size:14px;color:var(--skp-text-2);}
.skp-detail-fixed .skp-detail-head{display:flex;align-items:center;justify-content:flex-start;gap:8px;flex:none;min-height:40px;margin-bottom:10px;min-width:0;}
.skp-detail-fixed .skp-detail-head h3{flex:0 1 auto;min-width:0;margin:0;font-size:18px;font-weight:600;color:var(--skp-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-detail-fixed .skp-detail-head>.skp-badge{font-size:11px;padding:2px 10px;}
.skp-detail-head-spacer{flex:1 1 auto;min-width:0;}
.skp-detail-desc{flex:none;max-height:36px;overflow:hidden;margin:-2px 0 8px;font-size:12.5px;line-height:18px;color:var(--skp-text-3);}
.skp-detail-desc-text{margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-detail-actions{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;}
.skp-detail-meta{flex:none;display:flex;align-items:center;gap:8px;min-width:0;height:36px;margin-bottom:10px;font-size:12px;color:var(--skp-text-3);}
.skp-detail-meta-item{flex:none;display:inline-flex;align-items:center;gap:5px;white-space:nowrap;}
.skp-detail-meta-strong{color:var(--skp-text-2);}
.skp-detail-meta .skp-invoke-btns{flex-wrap:nowrap;gap:5px;}
.skp-detail-meta .skp-invoke-btns .skp-btn{height:24px;padding:0 8px;font-size:11px;}
.skp-detail-path{flex:1 1 auto;min-width:40px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0;border:0;background:none;font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12px;color:var(--skp-text-3);text-align:left;cursor:pointer;}
.skp-detail-path:hover{color:var(--skp-text-2);}
.skp-detail-path:focus-visible{outline:none;box-shadow:0 0 0 2px var(--skp-border-strong);border-radius:4px;}
.skp-skill-content{flex:1 1 auto;min-height:320px;display:flex;gap:16px;min-width:0;overflow:hidden;}
.skp-skill-content-collapsed{flex-direction:column;gap:8px;}
.skp-file-tree{flex:none;display:flex;flex-direction:column;min-height:0;min-width:0;border:1px solid var(--skp-border);border-radius:var(--skp-radius);overflow:hidden;outline:none;}
.skp-file-tree:focus-visible{box-shadow:inset 0 0 0 1px var(--skp-accent);}
.skp-file-tree-head{flex:none;display:flex;align-items:center;gap:8px;height:36px;padding:0 12px;border-bottom:1px solid var(--skp-border);}
.skp-file-tree-title{flex:1 1 auto;font-size:12px;font-weight:600;color:var(--skp-text-2);}
.skp-file-tree-scroll{flex:1 1 auto;min-height:0;overflow:auto;padding:4px 4px 8px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18)) transparent;}
.skp-file-tree-error,.skp-file-tree-empty{display:flex;align-items:center;gap:8px;padding:12px;font-size:12px;color:var(--skp-text-3);}
.skp-tree-row{display:flex;align-items:center;gap:6px;min-height:30px;padding:0 6px 0 0;border-radius:6px;min-width:0;font-size:12.5px;color:var(--skp-text-2);cursor:default;}
.skp-tree-row:hover{background:var(--skp-hover);}
.skp-tree-file{cursor:pointer;}
.skp-tree-row-active,.skp-tree-row-active:hover{position:relative;background:var(--dsw-alias-interactive-bg-active,rgba(20,28,40,.08));color:var(--skp-text);}
.skp-tree-row-active::before{content:"";position:absolute;left:0;top:6px;bottom:6px;width:2px;border-radius:2px;background:var(--skp-accent);}
.skp-file-tree:focus-visible .skp-tree-row-focus{outline:1px solid var(--skp-accent);outline-offset:-1px;}
.skp-tree-chevron{flex:none;width:12px;font-size:10px;line-height:1;color:var(--skp-text-3);text-align:center;}
.skp-tree-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-tree-count,.skp-tree-size{flex:none;font-size:11px;color:var(--skp-text-3);font-variant-numeric:tabular-nums;}
.skp-tree-badge{flex:none;min-width:26px;padding:0 4px;border-radius:4px;background:var(--skp-fill);font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:9.5px;font-weight:600;line-height:16px;text-align:center;color:var(--skp-text-3);}
.skp-tree-root{color:var(--skp-text-2);font-weight:500;}
.skp-tree-note{padding:6px 8px;font-size:11px;color:var(--skp-text-3);}
.skp-file-picker{flex:none;display:flex;align-items:center;gap:8px;min-width:0;height:36px;}
.skp-file-picker-label{flex:none;font-size:12px;color:var(--skp-text-3);}
.skp-file-picker-dd{flex:1 1 auto;min-width:0;}
.skp-file-picker-dd .skp-dd{width:100%;}
.skp-file-picker-dd .skp-dd-btn{height:36px;}
.skp-reader{flex:1 1 auto;display:flex;flex-direction:column;min-width:0;min-height:0;border:1px solid var(--skp-border);border-radius:var(--skp-radius);overflow:hidden;}
.skp-reader-head{flex:none;display:flex;align-items:center;gap:8px;height:40px;padding:0 12px;border-bottom:1px solid var(--skp-border);min-width:0;}
.skp-reader-name{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600;color:var(--skp-text);}
.skp-reader-meta{flex:none;font-size:11px;color:var(--skp-text-3);}
.skp-reader-seg{display:inline-flex;gap:2px;padding:2px;margin-left:auto;flex:none;border-radius:7px;background:var(--skp-fill);}
.skp-reader-seg-btn{height:22px;padding:0 8px;border:none;border-radius:5px;background:none;font:inherit;font-size:11.5px;color:var(--skp-text-3);cursor:pointer;}
.skp-reader-seg-btn:hover{color:var(--skp-text-2);}
.skp-reader-seg-btn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--skp-border-strong);}
.skp-reader-seg-active,.skp-reader-seg-active:hover{background:var(--skp-surface);color:var(--skp-text);box-shadow:0 0 0 1px var(--skp-border);}
.skp-reader-copy{flex:none;}
.skp-reader-body{flex:1 1 auto;min-height:0;overflow:auto;padding:16px 18px;font-size:12.5px;line-height:1.7;color:var(--skp-text-2);scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18)) transparent;overflow-wrap:anywhere;outline:none;}
.skp-reader-body:focus-visible{box-shadow:inset 0 0 0 1px var(--skp-border-strong);}
.skp-reader-text{margin:0;font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12px;line-height:1.6;color:var(--skp-text-2);white-space:pre-wrap;overflow-wrap:anywhere;}
.skp-reader-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;min-height:100%;padding:20px;text-align:center;color:var(--skp-text-3);}
.skp-reader-state-muted{color:var(--skp-text-3);font-size:12.5px;}
.skp-reader-badge{display:inline-flex;align-items:center;justify-content:center;min-width:44px;height:28px;padding:0 10px;border-radius:6px;background:var(--skp-fill);font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12px;font-weight:600;color:var(--skp-text-2);}
.skp-reader-binary-title{margin:0;font-size:13.5px;font-weight:500;color:var(--skp-text-2);}
.skp-reader-error{color:var(--skp-error);font-size:12.5px;margin:0;}
.skp-reader-truncated{display:flex;align-items:center;gap:10px;margin-top:12px;padding:8px 10px;border-radius:6px;background:var(--skp-fill);font-size:11.5px;color:var(--skp-text-3);}
.skp-skeleton-tree{display:flex;flex-direction:column;gap:10px;padding:10px 6px;}
.skp-skeleton-reader{display:flex;flex-direction:column;gap:10px;}
.skp-skeleton-line{display:block;height:12px;border-radius:4px;background:var(--skp-fill);animation:skp-breathe 1.2s ease-in-out infinite;}
@keyframes skp-breathe{0%,100%{opacity:.55;}50%{opacity:1;}}
@media (prefers-reduced-motion:reduce){.skp-skeleton-line{animation:none;}}
.skp-md{font-size:12.5px;line-height:1.7;color:var(--skp-text-2);overflow-wrap:anywhere;}
.skp-md>:first-child{margin-top:0;}
.skp-md-h1{margin:16px 0 8px;font-size:15px;line-height:1.5;font-weight:600;color:var(--skp-text);}
.skp-md-h2{margin:14px 0 7px;font-size:13.5px;line-height:1.5;font-weight:600;color:var(--skp-text);}
.skp-md-h3{margin:12px 0 6px;font-size:13px;line-height:1.5;font-weight:600;color:var(--skp-text);}
.skp-md-p{margin:0 0 10px;}
.skp-md-ul,.skp-md-ol{margin:0 0 10px;padding-left:20px;}
.skp-md-ul li,.skp-md-ol li{margin:2px 0;}
.skp-md-pre{margin:0 0 12px;padding:10px;border-radius:6px;background:var(--skp-fill);overflow-x:auto;font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12px;line-height:1.6;color:var(--skp-text-2);white-space:pre;}
.skp-md-pre code{font-family:inherit;font-size:inherit;}
.skp-md-inline-code{padding:1px 4px;border-radius:4px;background:var(--skp-fill);font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:11.5px;color:var(--skp-text);}
.skp-md-quote{margin:0 0 12px;padding:2px 0 2px 12px;border-left:2px solid var(--skp-border-strong);color:var(--skp-text-3);}
.skp-md-quote p{margin:0 0 4px;}
.skp-md-hr{margin:14px 0;border:0;border-top:1px solid var(--skp-border);}
.skp-md-table-wrap{margin:0 0 12px;overflow-x:auto;scrollbar-width:thin;}
.skp-md-table{width:100%;border-collapse:collapse;font-size:11.5px;line-height:1.55;}
.skp-md-table th,.skp-md-table td{border:1px solid var(--skp-border);padding:5px 8px;vertical-align:top;text-align:left;}
.skp-md-table th{background:var(--skp-fill);font-weight:600;color:var(--skp-text);white-space:nowrap;}
.skp-md-table td{color:var(--skp-text-2);}
.skp-md-table tbody tr:nth-child(even) td{background:color-mix(in srgb,var(--skp-fill) 55%,transparent);}
.skp-md-table .skp-md-inline-code{white-space:nowrap;}
.skp-md-warn{margin:0 0 8px;font-size:11.5px;color:var(--skp-warn);}
.skp-modal-text{margin:0;font-size:13.5px;line-height:1.6;color:var(--skp-text-2);}

.skp-scope-nav{flex:none;width:208px;display:flex;flex-direction:column;gap:2px;padding:8px;min-height:0;overflow:hidden;border-right:1px solid var(--skp-border);}
.skp-scope-item{flex:none;display:flex;align-items:center;gap:4px;min-height:36px;padding:0 4px 0 8px;border-radius:8px;color:var(--skp-text-2);min-width:0;}
.skp-scope-item:hover{background:var(--skp-hover);}
.skp-scope-item-active,.skp-scope-item-active:hover{background:var(--dsw-alias-interactive-bg-active,rgba(20,28,40,.08));color:var(--skp-text);}
.skp-scope-main{flex:1 1 auto;display:flex;align-items:center;gap:8px;min-width:0;height:36px;padding:0;border:0;background:none;font:inherit;font-size:13.5px;font-weight:600;color:inherit;text-align:left;cursor:pointer;}
.skp-scope-main:focus-visible{outline:none;box-shadow:0 0 0 2px var(--skp-accent-soft);border-radius:6px;}
.skp-scope-label{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-scope-count{flex:none;font-size:11px;font-weight:600;color:var(--skp-text-3);font-variant-numeric:tabular-nums;}
.skp-scope-item-active .skp-scope-count{color:var(--skp-accent);}
.skp-scope-add{flex:none;margin-left:auto;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--skp-text-3);font:inherit;font-size:15px;line-height:1;cursor:pointer;transition:background-color .12s var(--skp-ease),color .12s var(--skp-ease);}
.skp-scope-add:hover:not(:disabled){background:var(--skp-hover);color:var(--skp-text);}
.skp-scope-add:focus-visible{outline:none;box-shadow:0 0 0 2px var(--skp-border-strong);}
.skp-scope-add:disabled{opacity:.4;cursor:default;}
.skp-scope-workspaces{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:1px;margin-top:4px;padding-top:4px;overflow-y:auto;overflow-x:hidden;border-top:1px solid var(--skp-border);scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18)) transparent;}
.skp-scope-workspace{position:relative;display:block;flex:none;width:100%;height:34px;line-height:34px;padding:0 8px 0 12px;border:0;border-radius:6px;background:none;font:inherit;font-size:12.5px;color:var(--skp-text-2);text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;transition:background-color .12s var(--skp-ease),color .12s var(--skp-ease);}
.skp-scope-workspace:hover{background:var(--skp-hover);color:var(--skp-text);}
.skp-scope-workspace:focus-visible{outline:none;box-shadow:inset 0 0 0 1px var(--skp-accent);}
.skp-scope-workspace-active,.skp-scope-workspace-active:hover{background:var(--dsw-alias-interactive-bg-active,rgba(20,28,40,.08));color:var(--skp-text);font-weight:500;}
.skp-scope-workspace-active::before{content:"";position:absolute;left:0;top:6px;bottom:6px;width:2px;border-radius:2px;background:var(--skp-accent);}
.skp-scope-workspace-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-scope-empty{padding:8px 12px;font-size:11.5px;line-height:16px;color:var(--skp-text-3);}
.skp-workspace-pane{flex:none;width:280px;display:flex;flex-direction:column;min-height:0;min-width:0;padding:8px;overflow:hidden;border-right:1px solid var(--skp-border);}
.skp-pane-back{flex:none;display:flex;align-items:center;gap:4px;height:30px;padding:0 8px;margin-bottom:2px;border:0;border-radius:6px;background:none;font:inherit;font-size:12.5px;color:var(--skp-text-3);text-align:left;cursor:pointer;}
.skp-pane-back:hover{background:var(--skp-hover);color:var(--skp-text-2);}
.skp-pane-back:focus-visible{outline:none;box-shadow:0 0 0 2px var(--skp-border-strong);}
.skp-pane-title{flex:none;display:flex;align-items:center;gap:8px;height:36px;padding:0 6px;min-width:0;font-size:13px;font-weight:600;color:var(--skp-text);overflow:hidden;white-space:nowrap;}
.skp-pane-title-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
/* v13 修复：Skills「全局」作用域的启停范围说明（避免误读成全局关闭）。 */
.skp-pane-note{flex:none;padding:0 6px 6px;font-size:11px;line-height:15px;color:var(--skp-text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
/* v21.3：已有列表数据时的轻量刷新提示（不遮挡列表，替代整屏「加载中…」）。 */
.skp-refresh-note{flex:none;font-size:11px;line-height:15px;color:var(--skp-text-3);white-space:nowrap;}
.skp-workspace-row{display:flex;flex-direction:column;align-items:flex-start;gap:2px;width:100%;min-width:0;padding:8px 10px;border:0;border-radius:8px;background:none;font:inherit;text-align:left;cursor:pointer;}
.skp-workspace-row:hover{background:var(--skp-hover);}
.skp-workspace-row:focus-visible{outline:none;box-shadow:inset 0 0 0 1px var(--skp-accent);}
.skp-workspace-name{width:100%;font-size:13px;font-weight:600;color:var(--skp-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-workspace-path{width:100%;font-size:11.5px;color:var(--skp-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
@container (max-width:1050px){.skp-scope-nav{width:180px;}.skp-workspace-pane{width:250px;}}
@container (max-width:900px){.skp-scope-nav{width:160px;}.skp-workspace-pane{width:230px;}}
.skp-jev{flex:1 1 auto;min-height:0;overflow:auto;container-type:inline-size;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18)) transparent;background:var(--dsw-alias-bg-base,var(--skp-surface));}
.skp-jev-inner{display:flex;flex-direction:column;align-items:center;padding:40px 24px 48px;}
.skp-jev-top{display:flex;flex-direction:column;gap:10px;width:100%;max-width:820px;margin-bottom:12px;}
.skp-jev-card{display:flex;flex-direction:column;gap:16px;width:100%;max-width:820px;padding:28px;border:1px solid var(--skp-border);border-radius:14px;background:var(--skp-surface);}
.skp-jev-title{margin:0;font-size:18px;font-weight:600;color:var(--skp-text);}
.skp-jev-subtitle{margin:0;font-size:13px;line-height:1.6;color:var(--skp-text-2);}
.skp-jev-banner{padding:10px 14px;border-radius:10px;background:var(--skp-warn-soft);color:var(--skp-warn);font-size:12.5px;line-height:1.55;}
.skp-jev-loading{padding:20px 0;text-align:center;font-size:13px;color:var(--skp-text-3);}
.skp-jev-field{display:flex;flex-direction:column;gap:5px;min-width:0;}
.skp-jev-label{font-size:12px;color:var(--skp-text-2);}
.skp-jev-label-strong{font-size:13px;color:var(--skp-text);}
.skp-jev-hint{display:flex;flex-wrap:wrap;gap:6px;font-size:12px;line-height:1.55;color:var(--skp-text-3);}
.skp-jev-key-meta{color:var(--skp-text-2);}
.skp-jev-err{font-size:12px;line-height:1.5;color:var(--skp-error);}
.skp-jev-input{width:100%;height:34px;padding:0 12px;border:1px solid var(--skp-border);border-radius:var(--skp-radius-sm);background:var(--skp-surface);color:var(--skp-text);font:inherit;font-size:13.5px;outline:none;transition:border-color .15s var(--skp-ease),box-shadow .15s var(--skp-ease);}
.skp-jev-input::placeholder{color:var(--skp-text-3);}
.skp-jev-input:focus-visible{border-color:var(--skp-border-strong);box-shadow:0 0 0 3px var(--dsw-alias-interactive-bg-active,rgba(20,28,40,.08));}
.skp-jev-input:disabled{background:var(--skp-fill);color:var(--skp-text-3);cursor:default;}
.skp-jev-input-invalid,.skp-jev-input-invalid:focus-visible{border-color:var(--skp-error);}
.skp-jev-input-row{display:flex;align-items:center;gap:8px;min-width:0;}
.skp-jev-input-row>.skp-jev-input{flex:1 1 auto;min-width:0;}
.skp-jev-btn-icon{flex:none;height:34px;padding:0 10px;border:1px solid var(--skp-border);border-radius:var(--skp-radius-sm);background:transparent;color:var(--skp-text-2);font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap;transition:background-color .15s var(--skp-ease),color .15s var(--skp-ease),border-color .15s var(--skp-ease);}
.skp-jev-btn-icon:hover:not(:disabled){background:var(--skp-hover);color:var(--skp-text);}
.skp-jev-btn-icon:focus-visible{outline:none;box-shadow:0 0 0 2px var(--skp-border-strong);}
.skp-jev-btn-icon:disabled{opacity:.45;cursor:default;}
.skp-jev-seg{display:inline-flex;align-self:flex-start;padding:3px;border-radius:var(--skp-radius-sm);background:var(--skp-fill);}
.skp-jev-seg-btn{height:28px;padding:0 16px;border:none;border-radius:6px;background:none;font:inherit;font-size:12.5px;font-weight:500;color:var(--skp-text-3);cursor:pointer;white-space:nowrap;transition:color .15s var(--skp-ease),background-color .15s var(--skp-ease),box-shadow .15s var(--skp-ease);}
.skp-jev-seg-btn:hover:not(:disabled){color:var(--skp-text);}
.skp-jev-seg-btn-active,.skp-jev-seg-btn-active:hover{background:var(--skp-surface);color:var(--skp-text);box-shadow:0 0 0 1px var(--skp-border);}
.skp-jev-seg-btn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--skp-border-strong);}
.skp-jev-seg-btn:disabled{opacity:.5;cursor:default;}
.skp-jev-section{display:flex;flex-direction:column;gap:14px;padding-top:16px;border-top:1px solid var(--skp-border);}
.skp-jev-section-title{margin:0;font-size:14px;font-weight:600;color:var(--skp-text);}
.skp-jev-switch-row{display:flex;align-items:center;gap:14px;min-height:34px;}
.skp-jev-switch-text{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:3px;}
.skp-jev-num-row{display:flex;align-items:center;gap:10px;min-width:0;}
.skp-jev-num-row>.skp-jev-label{flex:1 1 auto;min-width:0;}
.skp-jev-num{flex:none;width:104px;height:34px;text-align:right;font-variant-numeric:tabular-nums;}
.skp-jev-unit{flex:none;font-size:12.5px;color:var(--skp-text-3);white-space:nowrap;}
.skp-jev-range{flex:1 1 auto;min-width:120px;height:16px;margin:0;accent-color:var(--dsw-alias-state-business-primary,#4176e6);cursor:pointer;}
.skp-jev-range:disabled{cursor:default;opacity:.5;}
.skp-jev-range-value{flex:none;min-width:40px;text-align:right;font-size:13px;font-variant-numeric:tabular-nums;color:var(--skp-text);}
.skp-jev-callout{display:flex;flex-direction:column;gap:4px;padding:10px 12px;border-radius:10px;background:var(--skp-fill);font-size:12px;line-height:1.6;color:var(--skp-text-3);}
.skp-jev-test{display:flex;flex-direction:column;gap:8px;padding-top:16px;border-top:1px solid var(--skp-border);}
.skp-jev-test-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}
.skp-jev-test-running{font-size:12.5px;color:var(--skp-text-3);}
.skp-jev-test-ok{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px;line-height:1.5;color:var(--skp-success);}
.skp-jev-test-ok>.skp-jev-hint{color:var(--skp-text-3);}
.skp-jev-test-err{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px;line-height:1.5;color:var(--skp-error);}
.skp-jev-actions{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-top:16px;border-top:1px solid var(--skp-border);}
.skp-jev-actions-left,.skp-jev-actions-right{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0;}
.skp-jev-actions-note{font-size:12px;color:var(--skp-text-3);white-space:nowrap;}
.skp-jev-dirty{font-size:12px;color:var(--skp-warn);white-space:nowrap;}
.skp-jev-saved-note{font-size:12.5px;color:var(--skp-success);white-space:nowrap;}
.skp-jev-actions .skp-btn,.skp-jev-test .skp-btn{height:32px;padding:0 16px;font-size:13px;}
.skp-jev-error-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 12px;border-radius:10px;background:color-mix(in srgb,var(--skp-error) 8%,transparent);color:var(--skp-error);font-size:12.5px;line-height:1.55;}
.skp-jev-error-bar>span{flex:1 1 240px;min-width:0;overflow-wrap:anywhere;}
@container (max-width:900px){.skp-jev-inner{padding:24px 16px 32px;}.skp-jev-card{padding:22px;}}
@container (max-width:720px){.skp-jev-inner{padding:14px 10px 24px;}.skp-jev-card{padding:16px;gap:14px;}.skp-jev-actions{flex-direction:column;align-items:stretch;}.skp-jev-actions-right{justify-content:space-between;}.skp-jev-num{width:88px;}.skp-jev-num-row{flex-wrap:wrap;}}
.skp-decision-panel{display:flex;flex-direction:column;gap:8px;width:100%;min-height:0;max-height:100%;padding:10px 14px;border:1px solid var(--dsw-alias-border-l2,rgba(20,28,40,.08));border-radius:16px;background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:var(--dsw-shadow-lv3,0 12px 32px rgba(15,20,30,.16));font:12px/18px var(--dsw-font-family,system-ui,sans-serif);color:var(--dsw-alias-label-primary,#1b1f26);container-type:inline-size;box-sizing:border-box;overflow:hidden;}
.skp-decision-panel *{box-sizing:border-box;}
.skp-decision-head{flex:none;display:flex;align-items:center;gap:8px;min-width:0;}
.skp-decision-title{flex:none;display:inline-flex;align-items:center;gap:5px;font-size:13.5px;font-weight:600;color:var(--dsw-alias-label-primary,#1b1f26);outline:none;white-space:nowrap;}
.skp-decision-title:focus-visible{outline:none;}
.skp-decision-star{font-size:12px;color:var(--dsw-alias-state-business-primary,#4176e6);}
.skp-decision-badge{flex:none;max-width:180px;padding:1px 6px;border-radius:4px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 14%,transparent);color:var(--dsw-alias-state-business-primary,#4176e6);font-size:10.5px;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-decision-badge-auto{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#189a52) 14%,transparent);color:var(--dsw-alias-state-success-primary,#189a52);}
.skp-decision-close{margin-left:auto;flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#5b6472);font:inherit;font-size:15px;line-height:1;cursor:pointer;}
.skp-decision-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));}
.skp-decision-close[aria-disabled="true"]{opacity:.4;cursor:default;}
.skp-decision-close[aria-disabled="true"]:hover{background:transparent;}
.skp-decision-threshold{flex:none;display:flex;align-items:center;gap:8px;min-width:0;}
.skp-decision-threshold-label{flex:none;font-size:11.5px;color:var(--dsw-alias-label-secondary,#5b6472);white-space:nowrap;}
.skp-decision-range{flex:1 1 auto;min-width:120px;height:16px;margin:0;accent-color:var(--dsw-alias-state-business-primary,#4176e6);cursor:pointer;}
.skp-decision-range:disabled{cursor:default;opacity:.5;}
.skp-decision-threshold-value{flex:none;font-size:11.5px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary,#1b1f26);}
.skp-decision-count{flex:none;margin-left:auto;font-size:11px;color:var(--dsw-alias-label-tertiary,#8b95a1);font-variant-numeric:tabular-nums;white-space:nowrap;}
.skp-decision-nomatch{flex:none;margin:0;font-size:11px;line-height:16px;color:var(--dsw-alias-state-warn-primary,#c26a0a);}
.skp-decision-banner{flex:none;padding:5px 8px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 8%,transparent);color:var(--dsw-alias-label-secondary,#5b6472);font-size:11px;line-height:16px;overflow-wrap:anywhere;}
.skp-decision-list{flex:1 1 auto;min-height:48px;margin:0;padding:1px;list-style:none;overflow-y:auto;overflow-x:hidden;display:flex;flex-direction:column;gap:2px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18)) transparent;}
/* FINDING-03：结果列表的滚动容器与“还有更多”的底部渐隐提示（仅内容溢出时渲染）。 */
.skp-decision-list-wrap{position:relative;flex:1 1 auto;min-height:48px;display:flex;min-width:0;}
.skp-decision-list-wrap>.skp-decision-list{flex:1 1 auto;min-width:0;}
.skp-decision-list-fade{position:absolute;left:0;right:0;bottom:0;height:20px;pointer-events:none;background:linear-gradient(to bottom,transparent,var(--dsw-alias-bg-layer-1,#fff));}
.skp-decision-row{display:grid;grid-template-columns:18px 34px minmax(0,1fr) minmax(0,1.2fr) 72px 44px;align-items:center;gap:8px;min-height:44px;padding:4px 8px;border-left:2px solid transparent;border-radius:8px;transition:background-color .12s ease,opacity .12s ease;}
.skp-decision-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.04));}
.skp-decision-row-selected{background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 8%,transparent);}
.skp-decision-row-manual{border-left-color:var(--dsw-alias-state-business-primary,#4176e6);}
.skp-decision-row-below{opacity:.55;}
.skp-decision-row-unavailable{opacity:.45;}
.skp-decision-check{display:inline-flex;align-items:center;justify-content:center;margin:0;}
.skp-decision-check input{width:15px;height:15px;margin:0;accent-color:var(--dsw-alias-state-business-primary,#4176e6);cursor:pointer;}
.skp-decision-check input:disabled{cursor:default;}
.skp-decision-kind{justify-self:start;flex:none;min-width:34px;padding:0 5px;border-radius:4px;font-size:10px;font-weight:600;line-height:16px;text-align:center;white-space:nowrap;}
.skp-decision-kind-skill{color:var(--dsw-alias-state-business-primary,#4176e6);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 12%,transparent);}
.skp-decision-kind-mcp{color:var(--dsw-alias-state-success-primary,#189a52);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#189a52) 12%,transparent);}
.skp-decision-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary,#1b1f26);}
/* 名称 + 来源小标签（Figma v12-03）：标签紧跟名称，窄容器截断标签。 */
.skp-decision-name-cell{display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;}
.skp-decision-name-cell .skp-decision-name{flex:0 1 auto;min-width:0;}
.skp-decision-src{flex:none;max-width:96px;padding:0 5px;border-radius:4px;font-size:9.5px;font-weight:600;line-height:16px;letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.skp-decision-src-project{color:var(--dsw-alias-state-business-primary,#4176e6);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 12%,transparent);}
.skp-decision-src-global{color:var(--dsw-alias-state-success-primary,#189a52);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#189a52) 12%,transparent);}
.skp-decision-src-bundled{color:var(--dsw-alias-state-warn-primary,#c26a0a);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#c26a0a) 14%,transparent);}
.skp-decision-src-plugin{color:#a78bfa;background:color-mix(in srgb,#8b5cf6 18%,transparent);}
.skp-decision-src-preset{color:var(--dsw-alias-label-tertiary,#8b95a1);background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));}
.skp-decision-src-host{color:#0891b2;background:color-mix(in srgb,#0891b2 16%,transparent);}
.skp-decision-src-external{color:var(--dsw-alias-label-secondary,#5b6472);background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.06));}
.skp-decision-desc-cell{min-width:0;display:flex;flex-direction:column;overflow:hidden;}
.skp-decision-desc{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-decision-reason{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10.5px;line-height:14px;color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-decision-bar{position:relative;height:4px;border-radius:2px;background:var(--dsw-alias-border-l2,rgba(20,28,40,.08));overflow:hidden;}
.skp-decision-bar>i{position:absolute;left:0;top:0;bottom:0;border-radius:2px;background:var(--dsw-alias-state-business-primary,#4176e6);}
.skp-decision-score{font-size:11.5px;text-align:right;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#5b6472);}
.skp-decision-empty{display:flex;align-items:center;justify-content:center;min-height:96px;font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8b95a1);}
.skp-decision-foot{flex:none;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1,rgba(20,28,40,.05));}
.skp-decision-btn{flex:none;height:30px;padding:0 12px;border:1px solid var(--dsw-alias-border-l3,rgba(20,28,40,.16));border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary,#1b1f26);font:inherit;font-size:11.5px;white-space:nowrap;cursor:pointer;transition:background-color .15s ease,opacity .15s ease;}
.skp-decision-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));}
.skp-decision-btn:disabled{opacity:.5;cursor:default;}
.skp-decision-btn:focus-visible{outline:none;box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 45%,transparent);}
.skp-decision-btn-primary{min-width:120px;border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 14%,transparent);color:var(--dsw-alias-state-business-primary,#4176e6);}
.skp-decision-btn-primary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 20%,transparent);}
.skp-decision-loading{flex:none;display:flex;align-items:center;gap:8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#5b6472);}
.skp-decision-spinner{flex:none;width:12px;height:12px;border-radius:50%;border:2px solid color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 25%,transparent);border-top-color:var(--dsw-alias-state-business-primary,#4176e6);animation:skp-spin .8s linear infinite;}
@keyframes skp-spin{to{transform:rotate(360deg);}}
.skp-decision-skeleton{flex:1 1 auto;display:flex;flex-direction:column;gap:8px;padding:4px 2px;min-height:60px;}
.skp-decision-skel-row{display:flex;align-items:center;gap:8px;height:30px;}
.skp-decision-skel-dot{flex:none;width:14px;height:14px;border-radius:4px;background:var(--dsw-alias-border-l2,rgba(20,28,40,.08));}
.skp-decision-skel-line{height:10px;border-radius:4px;background:var(--dsw-alias-border-l2,rgba(20,28,40,.08));animation:skp-breathe 1.2s ease-in-out infinite;}
.skp-decision-skel-line-a{flex:0 0 24%;}
.skp-decision-skel-line-b{flex:1 1 auto;}
.skp-decision-skel-line-c{flex:0 0 12%;}
@media (prefers-reduced-motion:reduce){.skp-decision-spinner{animation:none;}.skp-decision-skel-line{animation:none;}}
.skp-decision-error{flex:1 1 auto;min-height:120px;display:flex;flex-direction:column;justify-content:center;gap:6px;padding:12px;border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 8%,transparent);}
.skp-decision-error-title{margin:0;font-size:12.5px;font-weight:600;line-height:18px;color:var(--dsw-alias-state-error-primary,#d64545);}
.skp-decision-error-body{margin:0;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary,#5b6472);}
.skp-decision-applyerr{flex:none;display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 9%,transparent);color:var(--dsw-alias-state-error-primary,#d64545);font-size:11px;line-height:16px;}.skp-decision-applyerr-text{flex:1 1 auto;min-width:0;overflow-wrap:anywhere;}.skp-decision-link{flex:none;border:none;background:none;padding:0;color:inherit;font:inherit;font-size:11px;cursor:pointer;text-decoration:underline;}
.skp-decision-toast{position:absolute;left:50%;top:calc(100% + 8px);transform:translateX(-50%);z-index:2;max-width:calc(100% - 16px);padding:8px 12px;border:1px solid var(--dsw-alias-border-l2,rgba(20,28,40,.08));border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:var(--dsw-shadow-lv3,0 12px 32px rgba(15,20,30,.16));font:11.5px/16px var(--dsw-font-family,system-ui,sans-serif);color:var(--dsw-alias-label-primary,#1b1f26);overflow-wrap:anywhere;}
.skp-decision-toast-ok{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#189a52) 40%,transparent);}
.skp-decision-toast-warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#c26a0a) 40%,transparent);}
.skp-dock-fixed>.skp-decision-panel{max-height:100%;}
@container (max-width:720px){.skp-decision-row{grid-template-columns:18px 34px minmax(0,1fr) 72px 44px;grid-template-areas:"check kind name name score" "check kind desc desc bar";row-gap:2px;min-height:56px;}.skp-decision-check{grid-area:check;}.skp-decision-kind{grid-area:kind;}.skp-decision-name{grid-area:name;}.skp-decision-desc-cell{grid-area:desc;}.skp-decision-bar{grid-area:bar;align-self:center;}.skp-decision-score{grid-area:score;align-self:start;}.skp-decision-threshold{flex-wrap:wrap;row-gap:4px;}.skp-decision-count{flex:1 1 100%;margin-left:0;text-align:right;}}
@container (max-width:720px){.skp-decision-name-cell{grid-area:name;}.skp-decision-src{max-width:64px;}}
@container (max-width:560px){.skp-decision-desc{display:none;}.skp-decision-foot{flex-wrap:wrap;}.skp-decision-btn{flex:1 1 auto;}.skp-decision-btn-primary{flex:1 1 100%;order:3;min-width:0;}.skp-decision-badge-auto{display:none;}}

/* v13 R1：本会话控制条（行 3）。左批量 + 计数 + 范围说明；右侧预留给 R2 派生
   继承（本批零实现，不渲染控件），因此本块只定义已用到的结构。 */
.skp-dock-rail{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-height:36px;padding:6px 10px;border-radius:8px;background:var(--dsw-alias-bg-module-platform,rgba(20,28,40,.04));}
.skp-dock-rail-btn{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:64px;height:24px;padding:0 10px;border:1px solid var(--dsw-alias-border-l3,rgba(20,28,40,.16));border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#5b6472);font:inherit;font-size:11px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;transition:background-color .12s ease,border-color .12s ease,color .12s ease;}
.skp-dock-rail-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));color:var(--dsw-alias-label-primary,#1b1f26);}
.skp-dock-rail-btn:focus-visible{outline:none;box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 45%,transparent);}
.skp-dock-rail-btn-primary{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 12%,transparent);color:var(--dsw-alias-state-business-primary,#4176e6);}
.skp-dock-rail-btn-primary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 18%,transparent);color:var(--dsw-alias-state-business-primary,#4176e6);}
.skp-dock-rail-btn:disabled,.skp-dock-rail-btn[aria-disabled="true"]{border-color:var(--dsw-alias-border-l2,rgba(20,28,40,.08));background:color-mix(in srgb,var(--dsw-alias-label-primary,#1b1f26) 4%,transparent);color:var(--dsw-alias-label-tertiary,#8b95a1);cursor:default;}
.skp-dock-rail-count{flex:none;font-size:11.5px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#5b6472);white-space:nowrap;}
.skp-dock-rail-note{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary,#8b95a1);white-space:nowrap;}
.skp-dock-rail-progress{flex:none;font-size:11px;color:var(--dsw-alias-state-business-primary,#4176e6);white-space:nowrap;}
.skp-dock-rail-fail{flex:none;padding:0;border:none;background:none;font:inherit;font-size:11px;color:var(--dsw-alias-state-error-primary,#d64545);white-space:nowrap;}
button.skp-dock-rail-fail{cursor:pointer;text-decoration:underline;}
button.skp-dock-rail-fail:hover{filter:brightness(.9);}

/* v30：来源筛选标签（筛选行）+ 当前 Tab 批量按钮（Tab 行右端）。 */
.skp-dock-bulk{flex:none;display:flex;align-items:center;gap:6px;}
.skp-dock-filter{row-gap:6px;}
.skp-dock-chips{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0;}
.skp-dock-chip{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 9px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#5b6472);font:inherit;font-size:11px;font-weight:400;line-height:1;white-space:nowrap;cursor:pointer;transition:background-color .12s ease,border-color .12s ease,color .12s ease;}
.skp-dock-chip:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,28,40,.05));color:var(--dsw-alias-label-primary,#1b1f26);}
.skp-dock-chip:focus-visible{outline:none;box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 45%,transparent);}
.skp-dock-chip-active,.skp-dock-chip-active:hover{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 48%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 14%,transparent);color:var(--dsw-alias-state-business-primary,#4176e6);}
.skp-dock-chip-all{font-weight:500;}
.skp-dock-chip-count{font-size:10px;font-weight:400;color:var(--dsw-alias-label-tertiary,#8b95a1);font-variant-numeric:tabular-nums;}
.skp-dock-chip-active .skp-dock-chip-count{color:var(--dsw-alias-state-business-primary,#4176e6);opacity:.78;}
.skp-dock-chip-sep{flex:none;width:1px;height:14px;margin:0 3px;background:var(--dsw-alias-border-l2,rgba(20,28,40,.08));}
.skp-dock-rail-scope{flex:0 1 auto;min-width:0;font-size:10.5px;color:var(--dsw-alias-label-tertiary,#8b95a1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.skp-dock-filter-right{display:flex;align-items:center;gap:8px;min-width:0;flex:0 1 auto;margin-left:auto;}
.skp-dock-rail-scope b{font-weight:600;color:var(--dsw-alias-label-secondary,#5b6472);}
.skp-dock-tab:disabled{opacity:.55;cursor:default;}
/* Tools 域：来源未识别（琥珀）/ 行内工具数（灰）。 */
.skp-dock-tag-unattributed{color:var(--dsw-alias-state-warn-primary,#c26a0a);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#c26a0a) 14%,transparent);}
/* v13 修复：首屏 Tools 卡片「本会话覆盖」小标签（蓝底，区别于插件紫 / 未识别琥珀）。 */
.skp-dock-tag-override{color:var(--dsw-alias-state-business-primary,#4176e6);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 14%,transparent);}
.skp-dock-tag-count{flex:none;padding:0 5px;border-radius:4px;font-size:9.5px;line-height:16px;color:var(--dsw-alias-label-tertiary,#8b95a1);background:color-mix(in srgb,var(--dsw-alias-label-primary,#1b1f26) 8%,transparent);}
/* 决策结果行：Tools 行（插件）标签 / N 个工具 / 底部说明。 */
.skp-decision-kind-tool{color:#a78bfa;background:color-mix(in srgb,#8b5cf6 18%,transparent);}
.skp-decision-toolcount{flex:none;padding:0 5px;border-radius:4px;font-size:9.5px;line-height:15px;color:var(--dsw-alias-label-tertiary,#8b95a1);background:color-mix(in srgb,var(--dsw-alias-label-primary,#1b1f26) 8%,transparent);white-space:nowrap;}
.skp-decision-note{flex:none;margin:0;font-size:10.5px;line-height:16px;color:var(--dsw-alias-label-tertiary,#8b95a1);}
/* v13 R3：能力面板 · Tools 页（两栏；无左导航）。 */
.skp-tools-body{overflow:hidden;}
.skp-tools-pane{width:420px;}
.skp-pane-title-note{min-width:0;margin-left:auto;font-size:11px;font-weight:400;color:var(--skp-text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
/* v13 修复：Tools 详情（插件详情 + 20+ 工具手风琴）要能独立纵向滚动到底。
   只作用在 .skp-tools-body 里，Skills 详情仍靠内部文件树/阅读器自滚，不受影响。 */
.skp-tools-body .skp-detail-fixed{display:block;overflow-y:auto;overflow-x:hidden;}
.skp-tools-body .skp-detail-fixed .skp-detail-card{min-height:0;}
/* 手风琴交给详情外层滚动（避免详情内部再出现第二根滚动条）。 */
.skp-tools-body .skp-tool-accordion{max-height:none;overflow:visible;}
/* 工具展开后的原始 JSON（默认收起；pre 自身横向滚动）。 */
.skp-tools-raw{display:flex;flex-direction:column;gap:6px;min-width:0;margin-top:4px;}
.skp-tools-raw-json{margin:0;padding:8px 10px;border-radius:6px;background:var(--skp-fill);font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:11.5px;line-height:1.55;color:var(--skp-text-2);white-space:pre;overflow-x:auto;max-height:240px;overflow-y:auto;scrollbar-width:thin;}
/* v13 R5：Jev 配置页副标题第二行 + API Key ⓘ（安全承诺收进 tooltip）。 */
.skp-jev-subtitle-sub{font-size:11.5px;color:var(--skp-text-3);}
.skp-jev-label-row{display:flex;align-items:center;gap:6px;min-width:0;}
.skp-jev-info{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;padding:0;border:none;border-radius:50%;background:transparent;color:var(--skp-text-3);font:inherit;font-size:12px;line-height:1;cursor:help;}
.skp-jev-info:hover{color:var(--skp-text-2);}
.skp-jev-info:focus-visible{outline:none;box-shadow:0 0 0 2px var(--skp-border-strong);}
.skp-jev-key-safety{font-size:11.5px;color:var(--skp-text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
@container (max-width:1100px){.skp-tools-pane{width:340px;}}
@container (max-width:900px){.skp-tools-pane{width:280px;}}

/* v20.1 能力中心：头部作用域分段（全局 / 工作区 ▾）——面板唯一的作用域入口。 */
.skp-scope-badge{flex:none;padding:0 8px;border-radius:6px;background:var(--skp-accent-soft);color:var(--skp-accent);font-size:11px;font-weight:600;line-height:20px;}
.skp-scope-seg{display:inline-flex;align-items:center;gap:2px;padding:3px;border-radius:var(--skp-radius-sm);background:var(--skp-fill);}
.skp-scope-seg-btn{height:28px;padding:0 14px;border:0;border-radius:6px;background:transparent;font:inherit;font-size:12.5px;font-weight:500;color:var(--skp-text-3);cursor:pointer;white-space:nowrap;transition:color .15s var(--skp-ease),background-color .15s var(--skp-ease);}
.skp-scope-seg-btn:hover:not(:disabled){color:var(--skp-text);}
.skp-scope-seg-btn-active,.skp-scope-seg-btn-active:hover{background:var(--skp-surface);color:var(--skp-text);box-shadow:0 1px 2px rgba(20,28,40,.08),0 0 0 1px var(--skp-border);}
.skp-scope-seg-btn:disabled{opacity:.45;cursor:default;}
.skp-scope-seg-select .skp-dd-btn{height:28px;padding:0 26px 0 12px;border-color:transparent;background-color:transparent;background-position:right 8px center;font-size:12.5px;font-weight:500;color:var(--skp-text);box-shadow:none;}
.skp-scope-seg-select .skp-dd-btn:hover:not(:disabled){border-color:transparent;background-color:var(--skp-hover);}
.skp-scope-seg-select .skp-dd-btn:disabled{background-color:transparent;}
.skp-tab-sep{flex:none;width:1px;height:18px;margin:0 6px;background:var(--skp-border-strong);}
/* 列表标题栏：类型 + 作用域 + 计数 + 作用域提示 + 内联添加入口。 */
.skp-list-pane{flex:none;width:380px;display:flex;flex-direction:column;min-height:0;min-width:0;padding:8px;overflow:hidden;border-right:1px solid var(--skp-border);}
.skp-list-head{flex:none;display:flex;align-items:center;gap:8px;min-height:40px;padding:0 2px;min-width:0;overflow:hidden;}
.skp-list-title{flex:1 1 auto;display:flex;align-items:center;min-width:0;font-size:14px;font-weight:600;color:var(--skp-text);white-space:nowrap;overflow:hidden;}
.skp-list-title-scope{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-list-title-type{flex:none;white-space:nowrap;}
.skp-list-head .skp-detail-head-spacer{display:none;}
.skp-list-note{flex:0 1 auto;min-width:0;font-size:11px;color:var(--skp-text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.skp-list-add{flex:none;height:28px;padding:0 12px;font-size:12px;white-space:nowrap;}
.skp-group-scroll-plain{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;padding:0 2px 4px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.18)) transparent;}
/* 两段作用域链（全局 → 工作区）：详情首屏回答「为什么是现在这个状态」。 */
.skp-scope-chain{flex:none;display:flex;align-items:stretch;gap:8px;margin:0 0 12px;min-width:0;}
.skp-scope-chain-seg{flex:1 1 0;display:flex;flex-direction:column;gap:3px;min-width:0;padding:10px 12px;border:1px solid var(--skp-border);border-radius:var(--skp-radius);background:var(--skp-fill);text-align:left;}
.skp-scope-chain-head{display:flex;align-items:center;gap:6px;min-width:0;}
.skp-scope-chain-head .skp-dot{margin-right:0;}
.skp-scope-chain-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;font-weight:600;letter-spacing:.04em;color:var(--skp-text-3);}
.skp-scope-chain-title{font-size:13px;font-weight:600;color:var(--skp-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-scope-chain-note{font-size:11px;line-height:15px;color:var(--skp-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-scope-chain-arrow{flex:none;align-self:center;font-size:13px;color:var(--skp-text-3);}
.skp-scope-chain-action{border-style:dashed;background:transparent;cursor:pointer;font:inherit;color:inherit;}
.skp-scope-chain-action:hover{border-color:var(--skp-accent);background:var(--skp-accent-soft);}
.skp-scope-chain-action:focus-visible{outline:none;box-shadow:0 0 0 2px var(--skp-accent-soft);}
/* 全局视图第二段：先选工作区，再切换（fixed 弹出层复用 .skp-dd-pop） */
.skp-scope-chain-pop{padding:6px;overscroll-behavior:contain;}
.skp-scope-chain-pop-head{padding:6px 10px 4px;font-size:11px;font-weight:600;letter-spacing:.04em;color:var(--skp-text-3);}
.skp-scope-chain-pop-empty{padding:14px 10px;font-size:12px;color:var(--skp-text-3);text-align:left;}
.skp-scope-chain-pop .skp-dd-opt{width:100%;}
/* 固定落点卡（添加 Skill / 添加 MCP 弹窗顶部）：作用域 + 写入路径 + 与当前对话无关。 */
.skp-landing{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:1px solid var(--skp-border);border-radius:var(--skp-radius);background:var(--skp-fill);min-width:0;}
.skp-landing-head{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;}
.skp-landing-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;background:var(--skp-accent-soft);color:var(--skp-accent);font-size:10px;}
.skp-landing-note{flex:none;font-size:11.5px;color:var(--skp-text-3);white-space:nowrap;}
.skp-landing-hint{flex:none;font-size:11px;color:var(--skp-text-3);white-space:nowrap;}
.skp-landing-path{display:block;padding:6px 8px;border-radius:6px;background:var(--skp-surface);font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12px;color:var(--skp-text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
@container (max-width:1050px){.skp-list-pane{width:340px;}}
@container (max-width:900px){.skp-list-pane{width:300px;}}

/* v21 可见性（全局行标签 / 详情分段 / 可见范围弹层；优先复用既有 token） */
.skp-vis-summary{flex:none;font-size:11px;color:var(--skp-text-3);white-space:nowrap;}
/* v21 UX 修订：详情只保留一行「可见范围」摘要 + 编辑按钮（不再内联分段/长表格）。 */
.skp-vis-detail-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:2px 0 4px;}
.skp-vis-detail-summary{min-width:0;flex:1 1 auto;font-size:12.5px;line-height:1.6;color:var(--skp-text-2);word-break:break-word;}
.skp-vis-detail-head .skp-btn{flex:none;}
.skp-vis-modal-note{font-size:12.5px;line-height:1.6;color:var(--skp-text-3);}
.skp-vis-table{display:flex;flex-direction:column;border:1px solid var(--skp-border);border-radius:var(--skp-radius-sm);overflow:hidden;}
.skp-vis-table-head,.skp-vis-table-row{display:grid;grid-template-columns:minmax(0,1fr) 96px 128px 142px;align-items:center;gap:8px;padding:8px 10px;}
.skp-vis-table-head{position:sticky;top:0;z-index:1;background:var(--skp-fill);font-size:11.5px;color:var(--skp-text-3);}
.skp-vis-table-row+.skp-vis-table-row{border-top:1px solid var(--skp-border);}
.skp-vis-check{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--skp-text-2);cursor:pointer;}
/* v21.1：表头批量切换（可见列全选/全不选、默认列全部默认开/关） */
.skp-vis-col-head{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0;}
.skp-vis-batch{border:0;background:none;padding:0;font:inherit;font-size:11px;color:var(--skp-accent);cursor:pointer;white-space:nowrap;}
.skp-vis-batch:hover:not(:disabled){text-decoration:underline;}
.skp-vis-batch:disabled{opacity:.45;cursor:default;text-decoration:none;}
/* v21.1：冲突二级确认框的工作区列表（列表可滚，交给 modal 滚动区） */
.skp-vis-conflict-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;}
.skp-vis-conflict-row{display:flex;align-items:center;gap:8px;min-width:0;padding:6px 8px;border:1px solid var(--skp-border);border-radius:var(--skp-radius-sm);background:var(--skp-fill);font-size:12.5px;color:var(--skp-text-2);}
.skp-vis-conflict-root{margin-left:auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--skp-text-3);}
.skp-vis-check input{width:14px;height:14px;margin:0;accent-color:var(--dsw-alias-brand-primary,#4176e6);cursor:pointer;}
.skp-vis-default-toggle{margin-left:0;}
/* v1.20：参与 Jev 的即时保存开关（与默认列同排，标签更窄） */
.skp-vis-jev-toggle{margin-left:0;}
.skp-vis-jev-toggle .skp-row-default-label{max-width:76px;}
/* v21.2：可见性 / 每工作区默认的生效范围说明（新建对话生效；已有对话保持原状）。 */
.skp-vis-tip,.skp-vis-jev-note{flex:none;font-size:11.5px;line-height:1.6;color:var(--skp-text-3);word-break:break-word;}
/* v21.2 Skills 详情：Frontmatter / 触发规则区块（只读，来自 skills.read 的 spec）。 */
.skp-frontmatter{flex:none;display:flex;flex-direction:column;gap:8px;margin:2px 0 10px;padding:10px 12px;border:1px solid var(--skp-border);border-radius:var(--skp-radius);background:var(--skp-fill);min-width:0;}
.skp-frontmatter .skp-detail-inspect-head{margin:0;}
.skp-frontmatter-fields{margin:0;display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 12px;align-items:start;font-size:12.5px;}
.skp-frontmatter-fields dt{color:var(--skp-text-3);font-weight:600;white-space:nowrap;}
.skp-frontmatter-fields dd{margin:0;min-width:0;color:var(--skp-text-2);word-break:break-word;}
.skp-frontmatter-fields dd code{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12px;}
.skp-frontmatter-meta{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px;min-width:0;}
.skp-frontmatter-meta-row{display:flex;gap:8px;min-width:0;}
.skp-frontmatter-key{flex:none;color:var(--skp-text-3);font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:11.5px;line-height:1.6;}
.skp-frontmatter-value{min-width:0;overflow-wrap:anywhere;font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:11.5px;line-height:1.6;color:var(--skp-text-2);}
.skp-frontmatter-raw{min-width:0;}
.skp-frontmatter-raw>summary{cursor:pointer;font-size:12px;color:var(--skp-accent);white-space:nowrap;}
.skp-frontmatter-yaml{margin:6px 0 0;padding:8px 10px;border:1px solid var(--skp-border);border-radius:6px;background:var(--skp-surface);font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:11.5px;line-height:1.55;color:var(--skp-text-2);white-space:pre;overflow:auto;max-height:220px;scrollbar-width:thin;}
.skp-test-tools{display:flex;flex-direction:column;gap:2px;min-width:0;}
.skp-test-tool-row{display:flex;align-items:center;gap:8px;min-height:32px;padding:0 8px;border-radius:6px;min-width:0;}
.skp-test-tool-row:hover{background:var(--skp-hover);}
.skp-test-tool-row .skp-tool-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;}
/* v22 详情页（Skills / MCP 共用，见 detail-shell.tsx）：固定头部三段 + 内容区独立滚动。
   设计源：docs/figma/preview/v22-*（page Capability Panel · 详情页内容优先 v22 草案）。 */
.skp-detail-page{flex:1 1 auto;display:flex;flex-direction:column;height:100%;min-width:0;min-height:0;overflow:hidden;font-size:14px;color:var(--skp-text-2);}
.skp-detail-flush{padding:0;overflow:hidden;}
.skp-badge-inline{align-self:flex-start;font-size:11px;padding:2px 10px;}
.skp-detail-head-wrap{flex:none;display:flex;flex-direction:column;gap:6px;padding:16px 24px 8px;border-bottom:1px solid var(--skp-border);min-width:0;}
.skp-detail-title-row{display:flex;align-items:center;gap:8px;min-width:0;min-height:30px;}
.skp-detail-title-row h3{flex:0 1 auto;min-width:0;margin:0;font-size:18px;font-weight:600;color:var(--skp-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-detail-title-tags{display:inline-flex;align-items:center;gap:6px;flex:none;}
.skp-detail-title-row>.skp-badge{font-size:11px;padding:2px 10px;}
.skp-detail-strip{display:flex;flex-wrap:nowrap;align-items:center;gap:8px;min-width:0;overflow:hidden;font-size:11.5px;color:var(--skp-text-3);}
.skp-detail-strip>*{flex:0 1 auto;min-width:0;}
.skp-detail-strip>.skp-strip-right{flex:none;margin-left:auto;}
.skp-detail-strip>.skp-scope-chain-compact{overflow:hidden;}
.skp-strip-strong{color:var(--skp-text-2);}
.skp-strip-sep{width:1px;height:12px;background:var(--skp-border);margin:0 2px;}
.skp-strip-right{margin-left:auto;display:inline-flex;align-items:center;gap:10px;flex:none;}
.skp-strip-item{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-strip-ellipsis{max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-strip-meta-btn{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 10px;border:1px solid var(--skp-border);border-radius:999px;background:transparent;color:var(--skp-text-2);font:inherit;font-size:11.5px;cursor:pointer;white-space:nowrap;}
.skp-strip-meta-btn:hover{background:var(--skp-hover);color:var(--skp-text);}
.skp-strip-meta-btn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--skp-border-strong);}
.skp-switch-wrap{display:inline-flex;align-items:center;gap:8px;flex:none;cursor:pointer;}
.skp-switch-label{font-size:11.5px;color:var(--skp-text-3);white-space:nowrap;}
.skp-switch{position:relative;display:inline-flex;align-items:center;width:36px;height:20px;border-radius:999px;background:var(--skp-fill);transition:background-color .18s var(--skp-ease);}
.skp-switch-on{background:var(--skp-accent);}
.skp-switch-partial{background:color-mix(in srgb,var(--skp-accent) 55%,var(--skp-fill));}
.skp-switch input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer;}
.skp-switch input:disabled{cursor:default;}
.skp-switch:has(input:disabled){opacity:.5;}
.skp-switch-knob{position:absolute;left:3px;width:14px;height:14px;border-radius:50%;background:#fff;transition:transform .18s var(--skp-ease);}
.skp-switch-on .skp-switch-knob,.skp-switch-partial .skp-switch-knob{transform:translateX(16px);}
.skp-more{position:relative;flex:none;}
.skp-more-btn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:1px solid var(--skp-border);border-radius:8px;background:transparent;color:var(--skp-text-2);font:inherit;font-size:14px;line-height:1;cursor:pointer;}
.skp-more-btn:hover{background:var(--skp-hover);color:var(--skp-text);}
.skp-more-btn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--skp-border-strong);}
.skp-more-pop{position:absolute;right:0;top:calc(100% + 6px);z-index:130;min-width:200px;padding:5px;border:1px solid var(--skp-border);border-radius:10px;background:var(--skp-surface);box-shadow:0 12px 32px rgba(15,20,30,.18),0 2px 8px rgba(15,20,30,.08);}
.skp-more-item{display:block;width:100%;padding:8px 10px;border:0;border-radius:7px;background:none;color:var(--skp-text-2);font:inherit;font-size:13px;text-align:left;cursor:pointer;white-space:nowrap;}
.skp-more-item:hover:not(:disabled){background:var(--skp-hover);color:var(--skp-text);}
.skp-more-item:disabled{opacity:.45;cursor:default;}
.skp-more-item-danger{color:var(--skp-error);}
.skp-more-item-danger:hover:not(:disabled){background:color-mix(in srgb,var(--skp-error) 10%,transparent);color:var(--skp-error);}
.skp-meta-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 20px;min-width:0;}
.skp-meta-cell{display:flex;flex-direction:column;gap:3px;min-width:0;}
.skp-meta-label{font-size:10.5px;font-weight:600;letter-spacing:.04em;color:var(--skp-text-3);}
.skp-meta-value{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;color:var(--skp-text-2);}
.skp-meta-mono{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:11.5px;}
.skp-meta-wide{grid-column:1 / -1;min-width:0;}
@media (max-width:1100px){.skp-meta-grid{grid-template-columns:repeat(2,minmax(0,1fr));}}
/* 内容工具条 + 工具主从分栏（MCP v22 方案 B） */
.skp-detail-toolbar{flex:none;display:flex;align-items:center;gap:10px;min-width:0;padding:10px 24px;border-bottom:1px solid var(--skp-border);}
.skp-toolbar-title{flex:none;font-size:13px;font-weight:600;color:var(--skp-text);}
.skp-toolbar-stat{flex:none;min-width:0;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;color:var(--skp-text-3);}
.skp-toolbar-right{margin-left:auto;display:flex;align-items:center;gap:8px;flex:none;}
.skp-tools-search{width:180px;height:28px;padding:0 10px;border:1px solid var(--skp-border);border-radius:8px;background:var(--skp-surface);font:inherit;font-size:12px;color:var(--skp-text);outline:none;transition:border-color .15s var(--skp-ease),box-shadow .15s var(--skp-ease);}
.skp-tools-search::placeholder{color:var(--skp-text-3);}
.skp-tools-search:focus-visible{border-color:var(--skp-border-strong);box-shadow:0 0 0 3px var(--dsw-alias-interactive-bg-active,rgba(20,28,40,.08));}
.skp-tools-split{flex:1 1 auto;min-height:0;display:flex;gap:16px;padding:12px 24px 16px;min-width:0;}
.skp-tools-list{flex:none;width:262px;min-height:0;display:flex;flex-direction:column;gap:8px;min-width:0;}
.skp-tools-list-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;display:flex;flex-direction:column;gap:2px;scrollbar-width:thin;}
.skp-tool-row{display:flex;align-items:center;gap:8px;width:100%;min-height:38px;padding:0 10px;border:0;border-radius:8px;background:none;color:var(--skp-text-2);font:inherit;cursor:pointer;text-align:left;min-width:0;}
.skp-tool-row:hover{background:var(--skp-hover);color:var(--skp-text);}
.skp-tool-row:focus-visible{outline:none;box-shadow:inset 0 0 0 1px var(--skp-accent);}
.skp-tool-row-active,.skp-tool-row-active:hover{position:relative;background:var(--dsw-alias-interactive-bg-active,rgba(20,28,40,.08));color:var(--skp-text);}
.skp-tool-row-active::before{content:"";position:absolute;left:0;top:8px;bottom:8px;width:2px;border-radius:2px;background:var(--skp-accent);}
.skp-tool-row-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12.5px;}
.skp-tool-row-count{flex:none;font-size:10.5px;color:var(--skp-text-3);white-space:nowrap;}
.skp-tool-detail{flex:1 1 auto;min-width:0;min-height:0;display:flex;flex-direction:column;border-left:1px solid var(--skp-border);padding-left:16px;}
.skp-tool-detail-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;padding-right:4px;scrollbar-width:thin;}
.skp-tool-detail-head{flex:none;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:10px;}
.skp-tool-detail-head-main{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1 1 auto;}
.skp-tool-detail-head-actions{display:flex;align-items:center;gap:8px;flex:none;}
.skp-tool-debug-btn{height:26px;padding:0 10px;font-size:11.5px;}
.skp-tool-detail-name{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:14px;color:var(--skp-text);word-break:break-all;}
.skp-tool-detail-desc{font-size:12px;line-height:19px;color:var(--skp-text-3);}
.skp-tool-detail-note{font-size:11px;line-height:18px;color:var(--skp-text-3);margin-top:10px;}

/* MCP 工具调试弹窗（v25）：参数表单 + 结果同区滚动；880×720 居中。 */
.skp-dbg-modal{width:880px;max-width:94vw;height:720px;max-height:88vh;display:flex;flex-direction:column;background:var(--skp-surface);color:var(--skp-text);border:1px solid var(--skp-border);border-radius:14px;box-shadow:0 24px 64px rgba(0,0,0,.35);overflow:hidden;}
.skp-dbg-head{flex:none;display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--skp-border);min-width:0;}
.skp-dbg-head-main{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 auto;overflow:hidden;}
.skp-dbg-tool-name{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:15px;font-weight:600;color:var(--skp-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.skp-dbg-namespace{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:10.5px;color:var(--skp-text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.skp-dbg-seg{flex:none;display:flex;gap:2px;padding:2px;background:var(--skp-fill);border-radius:8px;}
.skp-dbg-seg-btn{border:0;background:none;border-radius:6px;padding:4px 12px;font:inherit;font-size:11.5px;color:var(--skp-text-3);cursor:pointer;}
.skp-dbg-seg-btn-active{background:var(--skp-surface);color:var(--skp-text);box-shadow:0 1px 2px rgba(20,28,40,.12),0 0 0 1px var(--skp-border);}
.skp-dbg-close{flex:none;border:0;background:none;color:var(--skp-text-3);font-size:14px;cursor:pointer;padding:4px 2px;line-height:1;}
.skp-dbg-close:hover{color:var(--skp-text);}
.skp-dbg-body{flex:1 1 auto;min-height:0;overflow-y:auto;padding:12px 16px 4px;scrollbar-width:thin;}
.skp-dbg-params-head{display:flex;align-items:center;gap:10px;margin:2px 0 8px;min-width:0;}
.skp-dbg-section-title{font-size:12px;font-weight:600;color:var(--skp-text);flex:none;}
.skp-dbg-spacer{flex:1 1 auto;}
.skp-dbg-params{display:flex;flex-direction:column;border-top:1px solid var(--skp-border);}
.skp-dbg-field{display:grid;grid-template-columns:minmax(0,260px) minmax(0,1fr);column-gap:14px;row-gap:4px;padding:9px 0;border-bottom:1px solid var(--skp-border);align-items:center;}
.skp-dbg-field-label{grid-column:1;grid-row:1;display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0;align-self:center;}
.skp-dbg-field:has(.skp-dbg-textarea) .skp-dbg-field-label{align-self:start;padding-top:9px;}
.skp-dbg-field-name{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12.5px;color:var(--skp-text);}
.skp-dbg-help{position:relative;display:inline-flex;flex:none;}
.skp-dbg-help-btn{width:16px;height:16px;padding:0;border:1px solid var(--skp-border-strong);border-radius:50%;background:var(--skp-surface);color:var(--skp-text-3);font:inherit;font-size:10px;line-height:1;cursor:help;display:inline-flex;align-items:center;justify-content:center;flex:none;}
.skp-dbg-help-btn:hover,.skp-dbg-help-btn:focus-visible{color:var(--skp-accent);border-color:var(--skp-accent);outline:none;}
.skp-dbg-help-pop{position:fixed;z-index:130;max-height:min(320px,60vh);overflow:auto;padding:8px 10px;border:1px solid var(--skp-border);border-radius:8px;background:var(--skp-surface);color:var(--skp-text-2);font-size:11px;line-height:17px;box-shadow:0 8px 24px rgba(0,0,0,.28);white-space:pre-wrap;overflow-wrap:anywhere;}
.skp-dbg-field-control{grid-column:2;grid-row:1;min-width:0;min-height:38px;display:flex;flex-direction:column;gap:4px;justify-content:center;}
.skp-dbg-field-error-text{grid-column:1 / -1;grid-row:3;font-size:10.5px;color:var(--skp-error);}
.skp-dbg-group{border:1px solid var(--skp-border);border-radius:9px;margin:2px 0;background:color-mix(in srgb,var(--skp-fill) 55%,transparent);}
.skp-dbg-group-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:8px 10px;border-bottom:1px solid var(--skp-border);}
.skp-dbg-group-body{padding:0 10px 0 16px;}
.skp-dbg-group-body .skp-dbg-field{grid-template-columns:minmax(0,220px) minmax(0,1fr);}
.skp-dbg-group-body .skp-dbg-field:last-child{border-bottom:0;}
.skp-dbg-group-error{border-color:var(--skp-error);}
.skp-dbg-group-error-text{padding:4px 10px 8px;font-size:10.5px;color:var(--skp-error);}
.skp-dbg-array-group .skp-dbg-group-head{flex-wrap:wrap;}
.skp-dbg-array-item{display:grid;grid-template-columns:34px minmax(0,1fr) 26px;align-items:center;column-gap:8px;padding:6px 0;border-bottom:1px solid var(--skp-border);}
.skp-dbg-array-item:last-child{border-bottom:0;}
.skp-dbg-array-index{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:10.5px;color:var(--skp-text-3);}
.skp-dbg-array-control{min-width:0;min-height:38px;display:flex;flex-direction:column;gap:4px;justify-content:center;}
.skp-dbg-array-item-error{grid-column:2;font-size:10.5px;color:var(--skp-error);}
.skp-dbg-icon-btn{flex:none;border:0;background:none;color:var(--skp-text-3);font-size:12px;cursor:pointer;padding:4px;line-height:1;border-radius:6px;}
.skp-dbg-icon-btn:hover{background:var(--skp-hover);color:var(--skp-error);}
.skp-dbg-array-item-object{display:block;padding:6px 0;border-bottom:1px solid var(--skp-border);}
.skp-dbg-array-item-object:last-child{border-bottom:0;}
.skp-dbg-array-item-head{display:flex;align-items:center;gap:8px;padding:2px 0 4px;}
.skp-dbg-array-item-body{padding-left:8px;}
.skp-dbg-field-error .skp-input,.skp-dbg-field-error .skp-dd-btn{border-color:var(--skp-error)!important;}
.skp-dbg-textarea{min-height:56px;resize:vertical;}
.skp-dbg-switch{display:flex;align-items:center;gap:8px;cursor:pointer;min-height:38px;}
.skp-dbg-switch-text{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:11.5px;color:var(--skp-text-3);}
.skp-dbg-json{width:100%;min-height:220px;font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:11.5px;line-height:1.7;}
.skp-dbg-empty{padding:10px 0 14px;font-size:12px;color:var(--skp-text-3);}
.skp-dbg-warn{margin:10px 0 0;padding:8px 10px;border-radius:8px;background:var(--skp-warn-soft);color:var(--skp-warn);font-size:11.5px;white-space:pre-wrap;}
.skp-dbg-errors{margin:10px 0 0;border-radius:8px;white-space:pre-wrap;}
.skp-dbg-result{margin-top:12px;padding-top:12px;border-top:1px solid var(--skp-border);}
.skp-dbg-result-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;}
.skp-dbg-iserror{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:10.5px;color:var(--skp-error);}
.skp-dbg-code{margin:0;padding:10px 12px;border:1px solid var(--skp-border);border-radius:8px;background:var(--skp-fill);font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:11.5px;line-height:1.65;color:var(--skp-text-2);white-space:pre-wrap;word-break:break-word;max-height:340px;overflow:auto;}
.skp-dbg-code-error{color:var(--skp-error);background:color-mix(in srgb,var(--skp-error) 8%,transparent);border-color:color-mix(in srgb,var(--skp-error) 30%,transparent);}
.skp-dbg-block+.skp-dbg-block{margin-top:8px;}
.skp-dbg-img{max-width:100%;border:1px solid var(--skp-border);border-radius:8px;}
.skp-dbg-resource{display:flex;flex-direction:column;gap:6px;}
.skp-dbg-resource .skp-dbg-code{width:100%;}
.skp-dbg-details{margin-top:10px;font-size:11.5px;color:var(--skp-text-3);}
.skp-dbg-details summary{cursor:pointer;}
.skp-dbg-details .skp-dbg-code{margin-top:6px;}
.skp-dbg-footer{flex:none;display:flex;align-items:center;gap:8px;padding:10px 16px;border-top:1px solid var(--skp-border);}
.skp-dbg-footer-note{font-size:10.5px;color:var(--skp-text-3);}
/* Skills 内容区（文件树 + 阅读器）放在新详情页里：由外层给左右留白，内容区自身撑满高度。 */
.skp-detail-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;padding:0 24px 16px;min-width:0;}
.skp-detail-body>.skp-skill-content{min-height:0;}
.skp-detail-loading{padding:24px;font-size:12.5px;color:var(--skp-text-3);}
/* 作用域链紧凑态（详情状态条内联）：单行摘要，工作区下拉交互保留。 */
.skp-scope-chain-compact{flex:none;display:inline-flex;flex-wrap:nowrap;align-items:center;gap:6px;margin:0;min-width:0;font-size:11.5px;color:var(--skp-text-3);}
.skp-scope-chain-compact .skp-scope-chain-seg{flex:0 0 auto;display:inline-flex;flex-direction:row;align-items:center;gap:5px;min-width:0;padding:0;border:0;background:none;font:inherit;color:inherit;text-align:left;}
.skp-scope-chain-compact .skp-scope-chain-head{display:inline-flex;align-items:center;gap:5px;min-width:0;}
.skp-scope-chain-compact .skp-scope-chain-label{min-width:auto;font-size:11.5px;font-weight:500;letter-spacing:0;color:var(--skp-text-3);white-space:nowrap;}
.skp-scope-chain-compact .skp-scope-chain-title{font-size:11.5px;font-weight:500;color:var(--skp-text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:200px;}
.skp-scope-chain-compact .skp-scope-chain-note{display:none;}
.skp-scope-chain-compact .skp-scope-chain-arrow{font-size:11.5px;color:var(--skp-text-3);}
.skp-scope-chain-compact .skp-scope-chain-action{padding:0;border:0;background:none;cursor:pointer;}
.skp-scope-chain-compact .skp-scope-chain-action:hover .skp-scope-chain-title{color:var(--skp-text);}
.skp-scope-chain-compact .skp-dot{margin-right:0;}
.skp-link-btn:disabled{opacity:.45;cursor:default;text-decoration:none;}

/* ---------------------------------------------------------------------------
 * Prompt 域（v23）：首轮注入的指令文件
 * 复用列表/详情/开关的原语，只补「说明、编辑器、可见性行」三类。
 * ------------------------------------------------------------------------- */
.skp-prompt-note{display:flex;flex-direction:column;gap:4px;padding:10px 12px;border-radius:8px;background:var(--skp-card,#1F242E);box-shadow:inset 0 0 0 1px var(--skp-line,#2A3140);font-size:11px;line-height:17px;color:var(--skp-text-3);}
.skp-prompt-note-title{font-size:11.5px;font-weight:600;color:var(--skp-text-2);}
.skp-prompt-editor-wrap{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:8px;}
.skp-prompt-editor{flex:1 1 auto;min-height:240px;width:100%;resize:none;box-sizing:border-box;padding:12px 14px;border-radius:10px;box-shadow:inset 0 0 0 1px var(--skp-line,#2E3645);background:var(--skp-card,#1F242E);color:var(--skp-text);font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12px;line-height:20px;outline:none;scrollbar-width:thin;}
.skp-prompt-editor:focus{box-shadow:inset 0 0 0 1px var(--skp-accent,#5B8CFF);}
.skp-prompt-editor-meta{display:flex;align-items:center;gap:10px;font-size:10.5px;color:var(--skp-text-3);}
.skp-prompt-editor-meta .skp-prompt-warn{color:var(--skp-warn,#FBBF24);}
.skp-prompt-vis-row{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:8px;background:var(--skp-card,#1F242E);box-shadow:inset 0 0 0 1px var(--skp-line,#262D3A);}
.skp-prompt-vis-name{flex:1 1 auto;min-width:0;font-size:12px;color:var(--skp-text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-prompt-vis-path{flex:1 1 auto;min-width:0;font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:9.5px;color:var(--skp-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.skp-prompt-group-head{display:flex;align-items:center;gap:8px;margin:10px 0 6px;font-size:11px;font-weight:600;color:var(--skp-text-3);}
.skp-prompt-group-note{margin-left:auto;font-size:9.5px;font-weight:400;color:var(--skp-text-3);}
.skp-prompt-status{flex:none;margin-left:auto;font-size:9.5px;font-weight:600;padding:1px 6px;border-radius:999px;}
.skp-prompt-status-injected{color:var(--skp-success,#4ADE80);background:rgba(74,222,128,.14);}
.skp-prompt-status-disabled{color:var(--skp-text-3);background:rgba(148,163,184,.14);}
.skp-prompt-status-warn{color:var(--skp-warn,#FBBF24);background:rgba(251,191,36,.14);}
.skp-prompt-save-note{display:flex;align-items:center;gap:8px;margin:0 0 10px;padding:8px 12px;border-radius:8px;background:rgba(74,222,128,.12);box-shadow:inset 0 0 0 1px rgba(74,222,128,.28);font-size:11.5px;color:var(--skp-success,#4ADE80);}

`;
/**
 * 注入样式表（幂等：已存在同 id 的 style 标签则不重复注入）。
 * 返回清理函数，用于插件 stop / 卸载时移除标签。
 */
export function installStyles() {
    const id = "dsh-capability-panel-css";
    if (typeof document !== "undefined" && document.querySelector(`style[data-plugin-css="${id}"]`) === null) {
        const tag = document.createElement("style");
        tag.dataset.plugin = "dsh-capability-settings";
        tag.dataset.pluginCss = id;
        tag.textContent = SKP_CSS;
        document.head.appendChild(tag);
        return () => tag.remove();
    }
    return () => undefined;
}
