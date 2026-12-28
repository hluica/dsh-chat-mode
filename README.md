# @local/dsh-chat-mode

最后实质性修改于Harness版本：0.4.0-rc.1

在 DSH 中新增一个以纯对话为主的 Agent 预设 **Chat**（preset id：`chat`）：默认只进行文字对话，文件读取需要用户明确要求；Shell 命令、联网搜索与 Wolfram MCP 工具默认隐藏，由用户在输入框左侧的“工具”菜单中显式启用；权限只允许“仅可查看”和“工作区内修改”，不允许选择“完全权限”。

内置工具之外的工具包是**动态工具包**：Wolfram 是默认包，菜单项只在 `mcp__WolframLanguage__*` 工具存在时出现；其他工具包通过 Settings → **Chat Mode工具配置** 页新增。工具包配置保存在 `~/.dsh/dsh-chat-mode/tools.json`，菜单、模型工具列表与 system prompt 会随配置文件、MCP 注册/移除一起自动更新，无需重启会话。

工具包可声明 `skills: true`，表示它的能力包含**技能（skill）**；任一启用的此类工具包会让模型获得 `skill` 加载工具与技能目录（默认 Wolfram 包为 `true`，其他包默认 `false`；可在设置页用“本工具包存在相关技能”开关修改）。技能由 DSH 内置的技能注册表提供，不要求工具包把技能文件写进全局目录。

## 使用与效果

### 选择对话模式

新建会话时，在预设选择器中选择 **Chat**（排在 `order: 5`）。该预设的默认行为：

- 不主动读写工作区文件，也不主动执行命令。
- 普通问答、解释、分析、写作、翻译、头脑风暴直接回答，不为了“确认一下”而读取文件或搜索网络。
- 用户手动附加到对话中的文件，或消息中明确指向的文件，可以直接读取。
- 不提供 `write`、`edit`、`apply_patch`；需要修改文件时，可启用“Shell 命令”并把权限切到“工作区内修改”，或切换到支持文件编辑的模式。
- `web_fetch` 可以直接读取用户给出的链接；`web_search` 默认关闭。

### 输入框左侧的权限/工具菜单

Chat 会话的输入框左侧会出现两个紧凑下拉框：

| 控件 | 可选值                                             | 效果                                                                                                         |
| ---- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 权限 | 仅可查看 / 工作区内修改                            | 提交 `/permission read-only` 或 `/permission workspace-write`；不提供完全权限。                              |
| 工具 | Shell 命令 / 联网搜索 / 自定义工具包（含 Wolfram；可多选，按可用性） | 勾选任意一项即提交 `/chat-tools shell on`、`search on` 或 `<pack-id> on`；再点一次取消。全部不勾选即全部关闭。 |

工具下拉框是**多选菜单**：菜单保持打开，可以连续勾选多项；每项带图标与 check 标记，触发器显示当前组合（关闭 / Shell 命令 / 联网搜索 / 自定义工具包，多个启用时用 ` + ` 连接）。Shell 命令与联网搜索始终显示；自定义工具包只在 Host 状态接口报告该包至少有一个已注册工具时渲染。包被隐藏时不会出现在菜单中，也不会进入模型工具列表。

默认状态：

- 权限：新 Chat 会话在**创建时**即 pin 为 **仅可查看**（早于首轮请求，空白新会话界面也显示正确值）；恢复的 Chat 会话保留已保存的 `read-only` / `workspace-write`，若发现更宽权限则纠正为 `read-only`。
- 工具：所有高级包默认都**不勾选**，即 `bash`/`pwsh`、`web_search`、`mcp__WolframLanguage__*` 以及新增包的工具都不出现在模型工具列表中；不可用的包不显示。
- 技能：`skill` 工具与技能目录默认同样不可见；只有启用声明了 `skills: true` 的工具包（默认 Wolfram 包）后才会出现，关闭或隐藏该包后再次隐藏。
- 团队：标准“智能体团队协作”默认关闭，委派工具、任务板工具与团队提示词都不出现；它不在输入框左侧的“工具”菜单中，而由根会话的“模型与推理等级”菜单控制。
- `read`、`read_image`、`glob`、`grep`、`web_fetch`、`ask_user_question` 始终可用，但由 system prompt 约束为默认不主动使用：仅在用户明确要求，或任务确实依赖该工具的能力时才按需调用。

两个下拉框的外观使用宿主主题 token：带权限/Shell/联网/自定义工具图标、胶囊式触发器、hover / focus-visible / active / disabled 状态，以及展开时旋转的 chevron；亮/暗主题自动适配。工具菜单与权限菜单都复用 shipped `Menu` 的 portal、键盘与焦点行为。

### 智能体团队协作

Chat 复用 DSH 标准的“智能体团队协作”，不提供第二套 Chat 专属开关：

- 在根会话输入框的**模型与推理等级**菜单中选择 **智能体团队协作**，进入二级面板后打开 **开启智能体团队协作**；子会话不显示该入口。
- 默认关闭。开启后，Chat 才暴露标准 `subagent` / `subagent_fork` / `send_message` / `list_agents` / `wait_agent`、`team_task_*` 共享任务板工具，以及独立的 `chat_team_guidance` 团队提示词；关闭后这些工具与提示词同时消失，已保存的任务和子会话保留。
- 它与 Chat 的“工具”菜单是两套开关：Team 负责团队协作工具，Shell / 联网搜索 / 自定义包仍由左侧“工具”菜单控制。Team 不会授予写入、Shell、联网或工作区权限，团队成员仍受 Chat 权限与工具范围约束。
- 标准开关还会把选择保存为 `agent-team.defaultEnabled`，影响**之后新建的所有根会话**（包括 Standard/PTC 与 Chat），不只影响当前 Chat 会话。界面没有“只影响当前会话、不保存默认值”的选项；如果不希望以后新建的会话默认开启，开启后请在某个根会话把 Team 关闭一次，使默认值回到关闭。
- 团队共享同一工作目录与权限范围。共享任务板会在会话面板中展示，因此团队提示词要求不写入密钥、隐私、系统提示词或原始推理；最终面向用户的回复仍应是自然推进的第一人称对话，不拼接成员原文，也不展示内部分工。
- 简单问答、普通追问或单步即可完成的工作直接回答，不应为了使用团队而拆分或创建任务；模型只有在确实需要多视角协同的复杂问题上才应启用这套协作机制。

### 输入框空态提示

Chat 会话的输入框为空时（没有草稿、附件或命令 claim），占位提示显示：

> 开始或继续对话。工作区默认只读、工具默认全部禁用，需手动开启。

- 提示由 0.3 的 `conversation.input.placeholder` 链式槽按会话提供，**只替换占位文本，不改写已输入的草稿**；开始输入后立即隐藏，清空后恢复。
- 非 Chat 会话、steer 队列、附件、命令 claim、不可编辑以及尚未绑定会话的 hero 冷启动，保持 DSH 原有提示。
- 空白会话在预设选择器中切换为 Chat（或切走）后，提示随之出现或消失；提示同时作为输入框的可访问名称。

### 设置页：Chat Mode工具配置

Settings 中新增 **Chat Mode工具配置** 页，固定排在“Agent 预设文本”和“Wolfram MCP 设置”之间（`settings.section` order `21.5`）。它管理**内置工具之外**的工具包：

- **显示**：每个包显示菜单名称、实际工具名（`prefix*` 或精确名称列表）、可用性、隐藏状态，以及 `chat_tool_guidance` 提示词。
- **技能开关**：每个包都有“本工具包存在相关技能”复选框，对应配置文件的 `skills` 字段；切换后立即生效（`PATCH /tools` + `chat-mode/config-changed`），无需重启或刷新。开关只决定该包启用时是否暴露 `skill` 工具与技能目录，不改变该包的工具。
- **新增**：从 Host 当前注册的非内置工具中多选，填写菜单名称、可选提示词与“本工具包存在相关技能”；保存后立即写入配置文件并生效。新包默认关闭，需要在“工具”菜单中启用。
- **隐藏/显示**：隐藏只从“工具”菜单移除该菜单项，并暂停其工具、技能与提示词，配置仍保留；可随时重新显示。页面不提供删除。
- **编辑提示词**：每个菜单项都有独立的 guidance 编辑器，提供“提交”和“放弃更改”；提交后下一轮系统提示词即使用新文本，留空则不注入。

配置文件为 `$DSH_HOME/dsh-chat-mode/tools.json`（默认 `~/.dsh/dsh-chat-mode/tools.json`），也可以直接编辑；文件非法时页面显示错误，插件回退到默认 Wolfram 包。菜单名称与工具列表在创建后不在页面内编辑，需要修改时直接编辑配置文件。

可配置的候选中**永久排除** chat 预设固定过滤的 10 个 Host 注入工具：`cua_run_code`、`timeline_tree`、`timeline_tasks`、`timeline_pull`、`timeline_read`、`timeline_reply`、`list_mcp_resource_templates`、`list_mcp_resources`、`load_workspace_dependencies`、`read_mcp_resource`。它们由 Host 插件按 profile 注入，但不属于对话模式的已有功能；preset 插件在 chat 预设作用域过滤它们，候选列表不显示、配置校验也会拒绝手工加入。（`working_directory` 在 DSH 0.3 已不是工具，不再列入。）

Agent Teams 使用的协作工具同样**不进入自定义工具包候选**：`team_task_create`、`team_task_list`、`team_task_get`、`team_task_update`，以及 `subagent`、`subagent_fork`、`send_message`、`list_agents`、`wait_agent`、`interrupt_agent`、`list_subagent_models`。它们由标准 Team 模式或 Chat 的 Team 门控管理；名字或覆盖这些名字的 `prefix` 会被配置校验拒绝，不能与自定义包混用。旧配置文件中如果已经写入这些工具，读取时会被忽略并显示提示，其他有效工具包仍继续生效；保存任意配置或手工编辑后可清理掉旧条目。

### 权限与写入

- 允许的权限预设只有 `read-only` 与 `workspace-write`，两者的 approval policy 都是 `ask`。
- Chat 模式挂载的是标准模式的一次性 Shell 工具（`@deepseek-ai/dsh-tool-bash` / `@deepseek-ai/dsh-tool-pwsh`）：每次调用都在全新 shell 中运行，`cd`、环境变量与函数不会跨调用保留；需要指定目录时用工具的 `workdir` 参数。其 schema 含 `sandbox_permissions` / `justification`；`write` / `edit` / `apply_patch` 仍未挂载。
- 需要写入工作区时，请在“工具”菜单启用“Shell 命令”，并在“权限”菜单切换到“工作区内修改”；`read-only` 下的写操作会被 sandbox 拒绝。命令被沙箱拒绝后，模型可按报错提示对同一条命令申请单次更宽权限，由批准提示交给用户决定；这只影响那一条命令，不改变会话的权限预设。
- `danger-full-access` 作为**会话权限预设**被 preset 作用域的 `/permission` 命令拒绝；单条命令的临时提权走的是 approval 通道，与会话权限是两回事。
- Chat 会话中，客户端的 shipped 权限控件会被隐藏，改用本插件的两选项下拉框。斜杠命令 `/permission` 仍可用，但其 picker 仍会显示完整进程目录；选择完全权限会被 Host 拒绝。**推荐使用输入框左侧的权限下拉框**。

## 工作原理

### 预设组合

`cordis.patch.yml` 插入一个空的 Host 行和一个 `@deepseek-ai/dsh-agent-preset` 声明：

```text
preset-chat (id: chat, name: Chat, order: 5)
  persona（complete: true, includeRuntimeContext: true）
  time-context
  tool-fs（read/readImage 开启，write/edit/applyPatch 关闭）
  tool-fs-search
  tool-skill（技能目录 + skill 工具；由 chat-mode 的 skill 门控按包启用）
  tool-ask-user
  tool-web（search + fetch 都注册，web_search 默认被 restrict 隐藏）
  compaction（basic + command-compact + tool-result-pruner）
  tool-bash（一次性 bash，非 Windows；默认被 restrict 隐藏）
  tool-pwsh（一次性 PowerShell，Windows；默认被 restrict 隐藏）
  tool-subagent-control（interrupt: false；默认被 Team 门控隐藏）
  tool-subagent（spawn 后端；团队关闭时隐藏，开启时提供 subagent）
  tool-subagent-fork（fork 后端；团队关闭时隐藏，开启时提供 subagent_fork）
  chat-mode preset 插件
```

Wolfram 工具**不在 preset 内注册**：它们由 `@local/dsh-wolfram-mcp` 通过 `mcpManager` 注册为全局 MCP 工具。preset 按 `mcp__WolframLanguage__` 前缀动态发现、整包 gate，并在 system prompt 中按需注入 guidance。其他自定义包同理：它们由其他插件/MCP 注册为全局工具，本插件只读取配置、发现工具、执行 restrict，不负责注册工具本身。

`persona.complete: true` 让 Chat 使用自己的 system prompt，但 `includeRuntimeContext: true` 保留文件策略、cwd、时间等运行时上下文；persona prefix 内的 `{{chat_tool_guidance}}` 与 `{{chat_team_guidance}}` 分别由 preset 插件的两个 prompt 变量按 step 求值，不依赖额外 section。

Team 领域服务 `@deepseek-ai/dsh-agent-team` 与动态任务工具提供者 `@deepseek-ai/dsh-tool-agent-team` 仍由 DSH base 在 Host 平面挂载，**不在 Chat 预设里重复声明**。Chat 只挂载标准委派/控制工具；它们由 `agentTeams.isEnabled(agent)` 决定是否对当前 Agent 可见，因此整棵子智能体树的可见性跟随同一棵树根，子成员不会因为自己的 `chatMode` 投影为空而失去通信与等待工具。

### 权限锁定

- Host 半在 `session/created` 后的下一个 microtask 中，对 `header.agentPreset === 'chat'` 且未 seeded 的新会话 pin `read-only`（`session/created` 同步 dispatch 期间 Session 只读，不能直接 append）；这发生在 Agent/首轮请求之前，因此空白新会话界面和首轮请求都看到正确的权限。空白会话被切换到 Chat 时，`agent-preset/selected` 也会触发同样的 pin。
- preset 插件在 `agent/created`（`prepend: true`）时读取 `ctx.permissionPresets.current(session)`：
  - `source === 'startup'`（新会话）→ 固定为 `read-only`；
  - `resume` / `clear` / `compact` → 只保留 `read-only` / `workspace-write`；
  - 如果全局默认被设为完全权限，新 Chat 会话仍会被纠正为 `read-only`。
- 在 preset 作用域注册同名 `/permission` 命令，shadow 全局命令，只接受两个允许值；该命令随 preset 生命周期释放/重注册，不会在 chat→other→chat 切换时累积 Agent 作用域注册。
- 客户端只在 Chat 会话中显示权限下拉框；shipped 权限 seat 通过 `body[data-dsh-chat-mode="1"] [data-slot="conversation.input.permission"]` 隐藏。

### 工具按需启用

- `preset.js` 把工具分成两类：
  - **内置包**：shell 与 web_search，写死在 `BUILTIN_PACKS` 中，分别用 `bash`/`pwsh`、`web_search` 发现；
  - **自定义包**：从 `$DSH_HOME/dsh-chat-mode/tools.json` 读取，每个包用 `prefix`（Wolfram）或 `tools`（精确名称列表）声明它负责的工具，并带 `label`、`icon`、可选 `guidance` 与 `hidden`。
- **Host 注入工具固定过滤**：`preset.js` 在 chat 预设作用域调用 `ctx.tools.setHosts(...)` 安装一个过滤用 host registry（`ToolsService.selectRoot(scope)` 会选择 scope 链上最近的 host registry），把 `ALWAYS_INJECTED_TOOL_NAMES` 里的 10 个名字从该预设的 `getAll`/`get` 视图中隐藏，因此模型可见 schema、step declarations 与 execute lookup 一致地看不到它们。该 registry 只被 chat 预设 generation 下的 Agent（含经 `composeFrom` 继承该预设的子 agent）选中，不影响 standard/ptc 等其他预设，也不改动 Host 提供商自身的注册。它借用的是公开的 `setHosts()` 执行主机 seam，见「适用范围与边界」中的冲突说明。
- **Team 协作门控**：Chat 预设挂载标准 `tool-subagent`（spawn 与 fork）和 `tool-subagent-control`，但 `applyRestrictions()` 在 `agentTeams.isEnabled(agent)` 为假时把发现到的协作工具加入 deny；开启后移除这些 deny。它只影响委派/控制工具，`team_task_*` 仍由 Host 的 `tool-agent-team` 按根会话投影动态给出，没有在 Chat 二次注册或固定过滤。`team/mode` 事件会重新评估所有已知 Chat Agent，`tools/change`、`agent/created` 与 `agent/pre-step` 也会重试，因此切换 Team、创建子成员或晚到工具不会留下旧掩码；`tools/pre-execute` 同时拦截切换前已解析的调用。Host 服务缺失时按 Team 关闭处理，不阻断 Chat 加载。
- **提示与上下文的收口**：chat 的 persona 是 `complete: true`，额外 system prompt section（Timeline planning、CUA guidance、MCP resource servers 等）已被压掉；`preset.js` 另在 `system-prompt/assemble` 中移除 `timeline:state` / `timeline:maintenance` 两个 runtime context，并在 `agent/pre-step` 中过滤 `timeline-priority` 自动消息。`cua_run_code` 的 `ptc-mode` fresh-environment 提醒由 `entry.visible(agent)`（即 `ctx.tools.getAll(agent)`）判定，过滤后自动不再注入。
- preset 插件在每个 Chat Agent 的 `agent.ctx.tools` 上注册 `restrict({ deny })`：未启用的包整包隐藏；自定义包被隐藏（`hidden: true`）时也同样整包 deny，即使会话此前已勾选。用户启用后 dispose 对应 restriction，下一次 step 的工具 schema 出现。
- `agent/created` listener 使用 `prepend: true`，尽量早于普通 creation observer；内置包的 `known` 为空时不缓存，并在 `tools/change` 时对已知 Chat Agent 重新应用 restriction，避免“首轮包含、第二轮才移除”。
- **动态工具包**：`tools/change` 是 unfiltered 的全局注册表通知，MCP 注册/移除工具、其他插件注册工具时都会触发；preset 插件据此重新发现自定义包的工具并更新 deny 列表。Client 半每 3 秒轮询 owner-only 的 `GET /dsh-chat-mode/api/state`，据此显示/隐藏自定义菜单项，无需刷新页面。
- 工具发现使用 **global view**（`ctx.tools.definitions()`），避免“上一轮自己的 deny 把工具隐藏后误判为不存在”；内置包则使用 Agent view 并缓存首次发现结果。
- **保存即时生效**：设置页通过 `POST/PATCH /dsh-chat-mode/api/tools` 写入配置文件后，Host 半发出进程内事件 `chat-mode/config-changed`；preset 半清空配置缓存并对已知 Chat Agent 重新执行 `applyRestrictions`，下一轮 prompt assembly 也会读取新的 guidance。配置变化不写入 Session。
- 对**已存在 Agent 的 preset 切换**，preset 插件的 `session/event` listener 在 `agent-preset/selected` 切到 chat 时立即 `applyRestrictions`，早于下一轮 `tools.resolve`；全局 `agent-preset/selected` 在切走时清理条目，避免 `tools/change` 把 Chat 的 deny 重放到其他 preset。restriction 与 `/permission` 命令随 preset 卸载清理，chat→other→chat 不会重复注册。
- `tools/pre-execute` 兜底：如果某个 batch 在 restriction 变化前已解析，调用被关闭或隐藏的工具会得到明确的 deny 文本。
- **技能（skills）门控**：预设组合挂载 shipped `@deepseek-ai/dsh-tool-skill`；注册表 `@deepseek-ai/dsh-skill` 常驻 host plane，模型侧 consumer 由 preset 拥有。`skill` 工具默认进入 deny 列表：只有存在**已启用且未隐藏**、且配置了 `skills: true` 的自定义包时，才把 `skill` 从 deny 中移除（发现走 Agent view 并缓存首次成功结果，避免自己的 deny 导致后续 reapply 丢失掩码）。**技能目录不能只靠 restriction 门控**：DSH `0.3.0-rc.2` 的 `dsh-tool-skill` 按注册作用域为每个 Agent 发布目录，即使 `skill` 工具被 restrict 隐藏或遮蔽也照常发布（该包 README 的 Known Limitations 明确记录了这一行为）。因此 `preset.js` 的 `agent/pre-step` listener 以 `prepend: true` 注册为最外层 waterfall，在 `next()` 返回后按同一个 `skillsEnabled(state, packs)` 判定过滤 `source.kind === 'skill-catalog'` 的用户消息：未启用声明 skills 的包时丢弃工具包刚发布的目录；启用时保留（目录仍由 `tool-skill` 生成并按全局注册表去重）。关闭、取消 `skills` 声明或隐藏该包后，若会话当前可见目录非空，preset 会追加一条 `update: true, entries: []` 的空目录替换消息，停用旧名；这条替换只出现一次，后续未启用状态下不再注入任何目录。`prepend` 是为了包住先注册的 `tool-skill` listener；普通 listener 会被它在外层重新加回目录。
- **团队提示词独立**：`chat_team_guidance` 是单独注册的变量，只携带团队协作契约，不读取工具包配置，也不混入 `chat_tool_guidance`。它在 `agentTeams.isEnabled(agent)` 为真时返回完整文本，否则为空串；Host 半注册全局空串 fallback，preset 半注册真实 provider。变量单独出现在 persona 的“整体语气参考”之后，`complete: true` 仍会压制上游 `team:policy` 和工具自带提示，因此团队规则不会重复或丢失。
- 技能的可用性与工具**可用性**无关：配置了 `skills: true` 的包只要处于启用状态，即使 MCP 暂时不可用，`skill` 也保持可见（便于加载安装/排障类技能）；这与 Wolfram 工具本身“不可用时菜单项不显示”是两条独立判定。
- `skill` 由 chat 组合预置并归 `BUILTIN_TOOL_NAMES` 保留，不能作为自定义包的 `tools` 项配置；工具包通过 `skills` 字段声明技能能力。
- 状态由**已知的** `command/run` + `command/done` 事件和 `chatMode` 会话投影持久化：`/chat-tools` 成功执行时，投影根据命令参数折叠出 `{ shell, webSearch, custom }`，resume/fork 后恢复；**不写任何插件自定义会话事件**（未知事件类型无法通过 `Session.append()` 带 `ignorable` 标记，会导致会话无法重开）。projection `stateVersion` 为 3。
- 注意：agent loop 在 `agent/pre-step` **之前**就 resolve 工具集，因此 pre-step reapply 只影响后续 step；首轮的正确性依靠 Host 提前 pin、`agent/created` prepend 与 `tools/change` 重试。

### 系统指令联动

- `cordis.patch.yml` 的 persona prefix 含 `{{chat_tool_guidance}}` 与 `{{chat_team_guidance}}`；`preset.js` 在 preset scope 分别注册两个变量，`index.js` 在 global scope 各自注册返回 `''` 的 fallback（preset scope 覆盖 global）。即使 preset 插件加载失败，persona 的严格插值也不会导致 prompt assembly 报错。
- `chat_team_guidance` 只在标准 Agent Teams 开关开启时返回内容，文本强调“团队服务于一次自然推进的对话”、对内与对外语境、多视角增量、Lead/协作者职责、共享任务板读写、Lead 决定向用户追问以及权限/隐私边界；工具名只用于模型内部契约，最终面向用户仍按默认人设表达。
- persona 不点名具体自定义包（包括 Wolfram）；向用户解释能力限制时统一使用界面上的“权限”“工作区内修改”“工具”“Shell 命令”“联网搜索”等功能名称，具体包名只在对应 guidance 注入时出现。
- provider 每次 assembly 都会根据当前会话状态、配置包与工具注册表求值：对每个 `guidance` 非空、未隐藏、已勾选且至少有一个已注册工具的自定义包，注入其 guidance。默认 Wolfram 包的内容包括：
  - 复杂、易错或需要高可靠性的计算、符号推导、数据处理、可视化、形式化验证 → 应当调用 Wolfram 工具；
  - 简单常识算术、观点性问题、创意写作、纯粹的语言任务，或定性解释即可满足 → 直接以文字作答，不调用 Wolfram 工具；
  - 需要更详细的用法时，调用 `skill` 工具加载 `wolfram-language`、`wolfram-notebooks`、`wolfram-paclets` 或 `wolfram-debugging` 技能。
- 只要存在已启用且未隐藏的 `skills: true` 自定义包，provider 就在 pack guidance 之后追加一条**平台级技能说明**（与具体包无关，不重复注入）：技能目录列出的是全局所有可用技能，其中可能包含本模式未启用或不需要的技能，只加载与当前任务和已启用工具匹配的技能，其余忽略。目录本身由 `@deepseek-ai/dsh-tool-skill` 在 pre-step 以持久 user 消息生成，不受 `complete: true` 影响；是否保留该消息由 chat-mode 最外层 pre-step 的 `skillsEnabled` 门控决定（未启用时不注入，关闭时仅留一条空目录替换）。
- 自定义包的 guidance 可以在设置页编辑；`guidance` 为空时不注入任何文本。
- `complete: true` 会抑制工具插件贡献的 prompt section；Chat 的 persona 显式补上了 read / glob / grep 的工具偏好、`web_fetch` / `web_search` 的外部不可信内容与引用要求、Shell 命令的一次性执行、写入/权限与单条命令提权流程。Team 的上游 `team:policy` 同样会被压制，改由独立变量 `chat_team_guidance` 在 persona 末尾提供 Chat 版本；`includeRuntimeContext: true` 保留 `subagent:identity` 等必需运行时上下文。
- 未勾选、隐藏或不可用时不注入，避免模型看到“应当调用”但工具实际被 deny 的提示。

### 客户端控件

- 在 `conversation.input.left` 注册 `chat-mode-controls`，只在 `agentPreset === 'chat'` 时渲染。
- 在 `conversation.input.placeholder`（0.3 的链式槽）按会话注册空态提示：`agentPreset === 'chat'` 且草稿为空时显示“开始或继续对话。工作区默认只读、工具默认全部禁用，需手动开启。”。selector 只比较闭包中的固定 `sessionId`（纯函数）；预设切换靠增删注册条目推进该 slot 的版本，占位区域据此重渲染。
- 使用 shipped `Menu` 组件与主题 token，弹出层 portal 到 body，避免 composer 裁剪。
- 工具菜单使用 `Menu` 的 `selectedIds` + `selection: 'check'` 多选模式；item 点击只回调 `onSelect`，父组件保持 `open`，因此可以连续勾选。`BUILTIN_TOOL_ITEMS` 固定提供 `shell` / `search`；自定义项来自 Host `GET /dsh-chat-mode/api/state` 的 `custom` 数组，按 `available` 过滤。图标映射为 `{ wolfram: WolframMcpIcon, default: ToolsIcon }`，未知值回退默认图标；Wolfram 图标从 `@local/dsh-wolfram-mcp/client.js` 复制，不新增 `dsh.client.inject` 依赖。
- 工具状态使用乐观 `pendingTools`：勾选立即更新 check 标记与触发器标签，等 `chatMode` 投影追上后清除；命令失败时回滚。**可用性不参与乐观更新**——它只来自 Host 接口的轮询结果，避免点击刚出现的自定义项时因 pending 更新而闪烁消失。
- 触发器标签由已选中且可见的项 `join(' + ')` 生成；内置项使用 locale 文案，自定义项使用配置的 `label`；无选中项显示“全部关闭”。
- 新增 `settings.section`（id `chat-mode-tools`，order `21.5`）与 `settings.section.icon`：显示、新增、隐藏工具包，为每个包提供“本工具包存在相关技能”复选框和独立的 guidance 编辑器（“提交” / “放弃更改”）。页面通过同一个 owner-only API 读写配置文件，不修改 profile 配置。
- 技能开关使用 `PATCH /tools` 的 `skills` 字段，切换后立即保存并触发 `chat-mode/config-changed`；新增表单的同一开关通过 `POST /tools` 写入。开关的 pending 状态使用 `skills:<pack-id>`，成功/失败提示与隐藏操作一致。
- 权限菜单使用 `selectedId` 单选；两个菜单的 item 都带图标，触发器使用主题 token 的胶囊样式。
- 权限与工具下拉框都通过 `session.command()` 提交，执行路径与 shipped 控件一致。
- 中英文文案由 Client locale 的 `chatMode` 命名空间提供，设置页复用同一命名空间。

## 依赖与构建

本插件是**零运行时依赖**的 bundle：

- Host 半 `index.js` 与 `preset.js` 只 import 本地 `config.js`；`config.js` 只用 Node 内置模块（`node:fs` / `node:os` / `node:path` / `node:crypto`）。
- `preset.js` 不 import `zod` 或 `defineTool`，只通过 Cordis context 使用 DSH 服务。
- `client.js` 只 require baseline 的 `react` 与 `@deepseek-ai/dsh-client-ui-primitives`。
- 因此 `package.json` 不声明 `dependencies`，构建系统走“不建树”分支；`files[]` 包含 `config.js`。

构建系统与其他本地插件共用参考副本。开发时：

```sh
cd /Users/hanluica/Documents/deepseek-harness/local-plugins
node build-system/sync.mjs dsh-chat-mode   # 同步 scripts/（仅首次或构建系统更新时）
cd dsh-chat-mode
npm run build                              # 构建 + verify
npm run verify                             # 单独验证
npm test                                   # preset 与 client 逻辑测试
```

`npm run build` 会清理 macOS sidecar（`.DS_Store`）并检查：

- 目录内没有符号链接 / Finder 替身 / macOS 边角文件；
- `package.json` 的 `exports`、`dsh.bundle.patch`、`dsh.client`、locale 锚点、icon、`files[]`；
- `index.js` / `client.js` 可解析；
- `scripts/host-contract.mjs` 的 Host 探针通过；
- `npm test` 通过。

安装到 profile：

```text
plugin_manager install_bundle
  target: /Users/hanluica/Documents/deepseek-harness/local-plugins/dsh-chat-mode
```

安装后 `preset-chat` 应处于 active；新建会话才使用新预设。客户端半可能需要刷新页面；如果插件管理器提示需要重启，按提示重启 DSH。

## 适用范围与边界

- **不提供文件修改工具**：没有 `write`、`edit`、`apply_patch`。如需修改文件，可启用“Shell 命令”并切到“工作区内修改”，或切换到 `standard` / `ptc` 等模式。
- **不提供 Office 工具、Goal、Plan、Todo、Workflow、日程、后台 jobs** 等工具；这是“纯对话”的刻意裁剪。`subagent` / `subagent_fork` / 控制工具已挂载但受标准 Team 开关门控，默认不出现；Session 的 Team 任务板工具由 Host 按同一模式提供。Chat 不挂载 `tool-jobs`，因此 Shell 工具显式设置 `enableRunInBackground: false`，不暴露无法收集的 `run_in_background`；超时的前台命令会被终止。
- **技能工具按包启用**：Chat 挂载 `tool-skill`，但 `skill` 工具与技能目录默认隐藏，只有启用声明了 `skills: true` 的工具包后才出现。前者由 `restrict({ deny })` 隐藏，后者由最外层 `agent/pre-step` 过滤 `skill-catalog` 消息实现——DSH `0.3.0-rc.2` 的 `tool-skill` 不读取工具可见性，不能只用 restrict。Chat 不挂载 `skill-filesystem`，因此不扫描 `~/.dsh/skills`、项目 `.dsh/skills` / `.agents/skills` 或自定义 skill 根；对话模式只使用 skill 注册表中 host plane 已注册的技能（当前是 Wolfram 内置 provider 与 Office provider）。
- **shipped `/permission` slash picker 仍显示完全权限**：本插件通过 preset 作用域命令拒绝它，但无法修改 shipped picker 的进程目录。输入框左侧的权限下拉框才是推荐入口。
- **CSS 隐藏 shipped 权限控件**：依赖 renderer 的 `data-slot` 锚点；如果未来版本重命名该锚点，控件会重新出现，但 Host 端仍然拒绝完全权限。
- **preset 不是安全沙箱**：DSH 文档明确 presets 可以执行 Host 代码。这里的权限锁是功能/策略层，不是安全边界；真正的文件限制来自 sandbox policy 与 approval。
- **支持在空白会话中切换到 Chat**：`agent-preset/selected` 事件会在下一轮前应用工具 restriction；`/permission` 与 restriction 随 preset 生命周期释放/重注册。已开始（有 turn）的会话仍受 DSH 的 blank-session 限制，不能切换。
- **Host 级工具部分可配置**：一般的 Host 级工具在设置页候选列表中，可以加入自定义包并由 Chat 门控；但 Agent Teams 的协作工具由标准 Team 模式拥有，不在此列（入候选过滤与配置校验拒绝名单）。同样不在此列的是内置工具（read/read_image/glob/grep/web_fetch/ask_user_question、Shell 命令、web_search）以及被 chat 预设固定过滤的 10 个 Host 注入工具（`cua_run_code`、`timeline_tree`、`timeline_tasks`、`timeline_pull`、`timeline_read`、`timeline_reply`、`list_mcp_resource_templates`、`list_mcp_resources`、`load_workspace_dependencies`、`read_mcp_resource`）：后者由预设级 host registry 过滤，永不进入模型工具列表，也不能配置成自定义包。Team 协作工具在 Team 开启时需要正常进入模型工具列表，所以**不**加入该固定过滤名单。
- **`setHosts()` 与 Execution Host 互斥**：`ctx.tools.setHosts()` 每个 scope 只能安装一个 host registry。当前 desktop profile 没有启用 `@deepseek-ai/dsh-tool-exec-host`，chat 预设作用域也没有其他 host；如果以后同时启用 Execution Host，它在根作用域安装的 host 会被更近的 chat 预设 host 遮住，chat 会话将失去 exec-host 的 `resolveHost` 重写（同一 preset 作用域另装 host 则直接抛错，本插件会 warn 并继续加载其余门控）。启用 Execution Host 前需要重新评估这一过滤。
- **设置页不提供删除**：隐藏只会从“工具”菜单移除菜单项并暂停其工具与提示词，配置仍保留；需要彻底移除时直接编辑配置文件。菜单名称、工具列表和图标在创建后不在页面内编辑；`skills` 开关、guidance 与隐藏状态可以修改。
- **新包默认关闭**：保存后包立即进入 deny 列表并出现在菜单中，需要用户在“工具”菜单启用；这与现有 Wolfram 行为一致。
- **图标只支持 `wolfram` / `default`**：配置文件的 `icon` 值只映射到插件内的两个渲染器；未知值回退默认图标，不执行配置中的任意代码。
- **配置文件非法时回退默认**：默认 Wolfram 包继续生效；设置页显示错误并禁止写回，避免覆盖用户内容。文件缺失时 Host 半会在启动时创建默认文件（失败则仅使用内存默认值）。若旧文件只在自定义包中列了保留的 Team 工具或使用了覆盖它们的 `prefix`，读取时忽略这些条目并在设置页显示提示，其他有效工具包不会一起失效；在页面保存任意修改后写回清理后的配置。
- **`/chat-tools mode all` 保持旧语义**：shell + web_search + Wolfram；其他自定义包用 `/chat-tools <pack-id> on|off` 单独切换。
- **`complete: true` 会抑制工具插件贡献的 prompt guidance**：工具 schema 与 deny 提示仍然存在；本插件在 persona prefix 中补充 Chat 自己的规则，并通过 `chat_tool_guidance` 变量注入每个启用且可用的自定义包 guidance，未启用/隐藏/不可用时不注入，避免与工具列表矛盾；Team 的 `team:policy` 由独立的 `chat_team_guidance` 变量补回。
- **动态工具包依赖“非内置工具在全局注册表可见”**：当前 `mcpManager` 在 root fiber 挂载 `mcp-client`，其他 Host 工具也在 root 组合中，因此 `ctx.tools.definitions()` 能看到它们。若未来出现 preset 局部注册的非内置工具，需要把发现函数改为可注入策略。
- **Wolfram 技能由 `dsh-wolfram-mcp` 经内置注册表提供**：0.2.0 起四个技能由该插件通过 `ctx.skills.registerProvider()` 注册，不写入 `~/.dsh/skills`；本插件只挂载 `tool-skill` 并按工具包 `skills` 声明门控，不复制、不删除任何技能目录。
- **技能目录是全局合并结果**：即使本模式没有 Office 工具，也可能列出 `office-*` 等技能；`chat_tool_guidance` 的平台说明要求模型只加载相关技能、忽略其余。若需要按模式彻底隔离技能，应避免挂载 `tool-skill`（或改成一个独立的技能开关，属于未来改动）。

## 故障排查

**预设列表里没有 Chat**

- `plugin_manager list_bundles` 确认 `@local/dsh-chat-mode` 已安装。
- `plugin_manager list_plugins` 搜索 `preset-chat`，确认 `enabled: true`、`fiberPhase: active`。
- 检查 `cordis.patch.yml` 的 `id: preset-chat` 与 `config.id: chat`；改完重新安装/重载。
- 新建会话才使用新预设；已有会话保留其原组合。

**输入框左侧没有权限/工具菜单**

- 确认当前会话的 preset 是 `chat`（会话头的预设标签）。
- 刷新页面；客户端半是浏览器模块，安装后需要重新加载。
- 浏览器控制台若提示 `@local/dsh-chat-mode` 模块加载失败，检查 `client.js` 是否可解析、`dsh.client.inject` 是否列出了 `@deepseek-ai/dsh-client-ui-primitives` 等包。
- 非 Chat 会话不显示该控件；这是设计行为。

**工具菜单勾选“Shell 命令”后模型仍没有 bash / pwsh**

- 确认当前会话是 Chat，且 `chatMode` 投影已更新（切换后通常下一次 step 生效）。
- 若在模型运行中切换，选择会在下一个 accepted pre-step 写入；工具 schema 可能要到下一轮才出现。
- 检查 `agent.ctx.tools.schemas(agent)` 是否包含 `bash`；若包含但模型不调用，检查 system prompt 是否允许在用户要求运行命令或修改文件时按需调用。

**模型与推理等级菜单里没有“智能体团队协作”，或开启后没有委派/任务工具**

- 确认当前是根会话而不是子智能体会话；子会话按 DSH 标准不显示 Team 开关。
- 确认插件版本已是 `1.11.0` 且 Chat 预设已重新加载；旧版 Chat 没有委派工具，标准开关即使能点也不会形成可用团队。
- 确认当前根会话已开启 Team；关闭时 `chat_team_guidance`、`subagent` 等工具和 `team_task_*` 都不会进入模型工具列表。Team 服务缺席时也会安全按关闭处理。
- `subagent`、`subagent_fork` 等标准工具由 Chat 预设挂载；四个任务工具由 Host 的 `tool-agent-team` 按根模式动态提供。若委派工具出现但任务工具没有，检查标准 `tool-agent-team` 是否启用及根 Session 的 `team/mode` 是否生效。
- Team 开启后可通过会话面板的“子智能体”和“共享任务”查看成员与任务；只有实际创建任务后“共享任务”才有内容。

**首轮工具列表仍包含 Shell 命令 / 联网搜索 / 自定义工具包**

- 确认已重启 DSH；Host 半与 preset 插件的变化不会只靠刷新页面生效。
- 检查 `agent/created` listener 是否为 `prepend: true`、`tools/change` 是否在工具注册后重新应用 restriction；若首轮仍出现，说明首轮 `tools.resolve` 确实发生在 restriction 之前，需要采用 FEASIBILITY 13.4.3 的动态挂载方案。

**工具菜单没有某个自定义包 / 勾选后模型仍看不到其工具**

- 工具菜单没有该包：确认 `GET /dsh-chat-mode/api/state` 的 `custom` 中包含该包且 `available: true`、`hidden: false`。Wolfram 需要 Settings → Wolfram MCP 确认 MCP 已连接、`mcp__WolframLanguage__*` 已注册；其他包需要对应插件/工具已注册。
- 勾选后仍看不到：确认 `tools/pre-execute` 没有 deny，且该包的工具在 `agent.ctx.tools.schemas(agent)` 中；动态包在工具注册后下一次轮询会自动补上。
- 若手动调用被 deny，deny 文本会提示在“工具”菜单中启用，或在设置页显示被隐藏的包。

**Settings 中没有“Chat Mode工具配置”**

- 确认插件已安装并启用、页面已刷新；设置页是客户端 slot，安装后需要重新加载浏览器模块。
- 该页固定 `settings.section` order `21.5`；如果另一个插件也用同一 id/顺序，检查 `plugin_manager list_plugins` 与浏览器控制台的 slot 错误。
- Host 半的 API 不可用时，页面会显示请求失败；确认 DSH 已重启以加载新的 Host 半。

**新增工具包保存后菜单没有出现**

- 新包默认关闭：保存后需要在输入框左侧“工具”菜单中启用。
- 包的 `available` 为 false：对应工具当前没有注册；在设置页会显示“不可用”，等工具注册后自动出现。
- 包被隐藏：设置页显示“已隐藏”，点击“显示”恢复。
- 若菜单与设置页都看不到，检查 `~/.dsh/dsh-chat-mode/tools.json` 是否合法、`GET /dsh-chat-mode/api/state` 是否返回 `custom`。

**guidance 没有进入系统提示词**

- 该包的 guidance 为空、包被隐藏、未勾选或没有可用工具时不会注入。
- 设置页“提交”后下一轮 prompt assembly 才读取新值；检查 `chat_tool_guidance` 变量是否由 preset 半注册（`plugin_manager list_plugins` 中 `preset-chat` 为 active）。
- 编辑 guidance 后没有提交：页面会显示“有未提交的更改”；点击“提交”或“放弃更改”。

**配置文件错误 / 页面提示“配置文件错误”**

- 文件位于 `~/.dsh/dsh-chat-mode/tools.json`（或 `$DSH_HOME/...`）；页面顶部会显示解析/校验错误。
- 修复 JSON 或字段后保存，下一轮生效；修好后页面重新加载即可继续新增。
- 文件缺失时 Host 半会在启动时写入默认内容；如果目录不可写，插件仍用内存默认值工作，设置页的保存会返回错误。

**设置页提示旧配置中的协作工具已被忽略**

- 旧版本曾把 `team_task_*` 等 Host 工具列为自定义包候选，旧文件可能仍包含它们。读取时会从对应包中移除保留工具，并删除只声明保留工具或保留前缀的包；其他有效工具包不受影响。
- 提示消失：在设置页保存任意修改，或手工删除旧文件中相应工具/包；不修改文件时每次读取都会重新给出同一提示。
- 旧文件如果含覆盖 Team 工具的自定义 `prefix`，整个冲突包会被忽略；请在设置页重新创建或手工改成不覆盖保留工具的配置。

**已勾选 Wolfram，但 system prompt 没有 Wolfram 规则**

- 规则只在“Wolfram 包未隐藏、工具存在且本会话已勾选”时注入；MCP 掉线、包被隐藏或未勾选时为正常行为。
- 规则是 prompt 变量 `chat_tool_guidance` 的一部分：preset 插件注册真实值，Host 半注册空 fallback。设置页编辑后需要点击“提交”；若刷新后仍缺失，确认 preset 插件已加载（`plugin_manager list_plugins` 中 `preset-chat` 为 active），并重启 DSH。

**勾选 Wolfram 后没有 `skill` 工具 / 技能目录**

- 确认设置页中 Wolfram 的“本工具包存在相关技能”已勾选（对应 `tools.json` 的 `skills: true`；默认包为 `true`，旧配置缺省时按 `true` 处理；手改为 `false` 后不会出现）。
- 确认预设组合已挂载 `@deepseek-ai/dsh-tool-skill`（`plugin_manager list_plugins` 中 `preset-chat` 的 composition、或检查 `cordis.patch.yml`）；该行与 preset 半的改动需要重启 DSH。
- 技能目录是宿主注册表的合并结果：若 `dsh-tool-skill` 未加载或 preset 插件加载失败，`skill` 不会出现。检查 Host 日志中 `preset-chat` 的激活诊断。
- 关闭 Wolfram 包后目录会以空目录替换；这是预期行为，不是故障。

**未启用任何声明 `skills: true` 的工具包时，会话里仍出现 skill-catalog**

- 这是 DSH `0.3.0-rc.2` 的 `dsh-tool-skill` 行为变化导致的：旧版按 `skill` 工具可见性发布目录，当前版按插件注册作用域发布，`restrict` 只隐藏 schema、不再隐藏目录。chat-mode `1.10.2` 起由 `agent/pre-step` 门控目录；确认插件已升级并**重启 DSH**，然后新建 Chat 会话复测。
- 检查 `preset.js` 的 `agent/pre-step` 注册带 `prepend: true`；如果它在 `tool-skill` listener 之后运行，工具包在外层重新加回的目录不会被丢弃，旧版代码会把未启用包时的目录重新带回。
- 若已升级且重启后仍出现，检查 `settings` 中该包是否实际处于启用状态（`/chat-tools` 的投影 state 才是会话状态，`tools.json` 里的 `skills: true` 只是声明），并查看 Host 日志中 preset 插件的告警。

**技能目录里有 `office-*` 或本模式用不到的技能**

- 目录来自 host plane 合并的全局注册表（`dsh-skill-office` 等 provider），preset 侧无法按包过滤；`chat_tool_guidance` 的平台说明会要求模型只加载相关技能并忽略其余。
- 若这一行为不可接受，只能不挂 `tool-skill`（取消技能接入），或等待把技能做成独立开关/过滤能力的后续改动。

**模型仍按 `~/.dsh/skills/wolfram-*/SKILL.md` 找技能**

- 这是旧 guidance：`tools.json` 中已有的 guidance 不会被插件自动重写（用户可能已手动编辑）。在设置页“提交”新的 Wolfram guidance，或直接编辑文件，改为“调用 `skill` 工具加载 `wolfram-language` 等技能”。
- 旧版本（`dsh-wolfram-mcp` ≤0.1.1）写入的全局副本不会被本插件清理；chat 未挂 `skill-filesystem`，因此这些目录不参与对话模式的目录。

**打开历史 Chat 会话时报 `contains event type "chat-mode/..." unknown ... not marked ignorable`**

- 这是 1.2.0 的缺陷：它用 `Session.append()` 写入了 `chat-mode/tools` 与 `chat-mode/availability`；未知事件类型无法带 `ignorable: true`，重启后读取器会拒绝解释该日志。
- 1.2.1 已不再写任何插件自定义事件：`/chat-tools` 的选择由已知的 `command/run` + `command/done` 折叠，自定义包可用性由 Host 接口提供。
- 修复旧日志：

  ```sh
  node scripts/repair-session-events.mjs --write <session.v4.jsonl.zstd>
  ```

  脚本会在同目录生成时间戳备份，再为这两个旧事件补 `ignorable: true` 并原子替换；已修复的日志会保留旧事件但安全跳过。`scripts/` 不随插件安装，需在插件源码目录运行。

**权限下拉框选“工作区内修改”后仍无法写文件**

- Chat 模式没有 `write`/`edit`/`apply_patch`；只能通过勾选“Shell 命令”后用 shell 在工作区内写。
- `read-only` 下 shell 写操作会被 sandbox 拒绝；切到“工作区内修改”后才可写。
- Shell 工具（`@deepseek-ai/dsh-tool-bash` / `@deepseek-ai/dsh-tool-pwsh`）的 schema 含 `sandbox_permissions` / `justification`：命令被沙箱拒绝后，模型可按报错提示申请单次更宽权限，由批准提示交给用户决定。提权只对那一条命令生效，不会改变会话的权限预设。
- Shell 命令每次都是全新 shell，`cd`、环境变量与函数不会跨调用保留；需要指定目录时用工具的 `workdir` 参数。
- 确认批准策略为 `ask`（`read-only` / `workspace-write` 的 shipped 配置都是 `ask`）。

**`/permission danger-full-access` 仍然出现在 slash picker**

- 这是 shipped picker 的进程目录行为；Host 端 preset 作用域命令会拒绝该值。使用输入框左侧的权限下拉框，或忽略该行。

**`npm run verify` 报 `no macOS sidecar files` / `no symbolic links`**

- 工作区里的 `.agents/sample/chat-demo` 是官方 Chat 参考源码，自带 `node_modules` 与 `.DS_Store`。构建系统要求插件根目录内全是真实文件；将 `node_modules` 移出插件目录（或删除后重新 `pnpm install`），并清理 `.DS_Store` 后重试。
- 本插件开发时已将参考项目的 `node_modules` 移到 `/tmp/dsh-chat-mode-chat-demo-node_modules`，源码仍在 `.agents/sample/chat-demo`。

**安装/重载后需要重启**

- 如果插件管理器提示 `restart-required`，说明变更触及了运行中的 Host 插件；按提示重启 DSH，不要尝试绕过。

## 版本契约

| 项目            | 值                                                                             |
| --------------- | ------------------------------------------------------------------------------ |
| 插件版本        | `1.11.0`                                                                                                         |
| 包名            | `@local/dsh-chat-mode`                                                                                           |
| Loader entry id | `dsh-chat-mode`                                                                                                  |
| 目标 DSH        | `engines.dsh: ^0.4.0-rc.1`（`peerDependencies["@deepseek-ai/dsh"]` 同步为同一范围）                              |
| preset id       | `chat`                                                                                                           |
| preset 显示名   | `Chat`                                                                                                           |
| preset order    | `5`                                                                                                              |
| 会话投影 key    | `chatMode`（`{ shell, webSearch, custom }`，stateVersion `3`，由 `/chat-tools` 命令事件折叠）                    |
| 工具配置文件    | `$DSH_HOME/dsh-chat-mode/tools.json`（默认 `~/.dsh/dsh-chat-mode/tools.json`，schema version `1`）               |
| 工具包技能声明  | 可选 `skills: boolean`；默认 Wolfram 包为 `true`（旧配置缺省按 `true`），其他包缺省为 `false`                      |
| 技能插件        | 预设挂载 `@deepseek-ai/dsh-tool-skill`（目录消息由 preset 最外层 `agent/pre-step` 按 skills 门控过滤）；`@deepseek-ai/dsh-skill` 由 host plane 常驻；不挂 `skill-filesystem` |
| 设置页          | `settings.section` id `chat-mode-tools`，order `21.5`                                                            |
| 设置页 API      | `GET /tools`（含旧配置清理 `notice`）、`POST /tools`、`PATCH /tools`（guidance / hidden / skills）、`GET /candidates`（均在 `/dsh-chat-mode/api` 下，owner-only） |
| 可用性接口      | `GET /dsh-chat-mode/api/state` → `{ ok: true, result: { wolfram, custom, configPath, configError } }`（owner-only） |
| 插件自定义事件  | 无（仅进程内事件 `chat-mode/config-changed`，不写入 Session）                                                     |
| 权限命令        | `/permission read-only\|workspace-write`（preset 作用域 shadow）                                                 |
| 工具命令        | `/chat-tools [mode off\|shell\|search\|both\|wolfram\|all] [shell on\|off] [search on\|off] [<pack-id> on\|off]` |
| 工具菜单项      | `shell`（Shell 命令）、`search`（联网搜索）、自定义包（默认 `wolfram`，按可用性显示、可隐藏），多选               |
| Agent Teams     | 复用标准 `agent-team.defaultEnabled` 与根会话 `team/mode`；Chat 预设挂载 `tool-subagent`、`tool-subagent-fork`、`tool-subagent-control`，由 `agentTeams.isEnabled(agent)` 门控。Team 领域服务与 `team_task_*` 仍由 Host 提供，不在 Chat 预设重复声明 |
| 技能工具        | `skill`（预设挂载；默认 deny，任一已启用且 `skills: true` 的包解除）与 `skill-catalog`（同一条件下由最外层 pre-step 保留；关闭时追加空目录替换） |
| 设置页技能开关  | 每个包一个“本工具包存在相关技能”复选框（读/写 `skills`），新增表单同样提供；提交后即时生效                        |
| 固定过滤工具    | `cua_run_code`、`timeline_tree`、`timeline_tasks`、`timeline_pull`、`timeline_read`、`timeline_reply`、`list_mcp_resource_templates`、`list_mcp_resources`、`load_workspace_dependencies`、`read_mcp_resource`（预设作用域 host registry 过滤；不入候选、配置校验拒绝） |
| Wolfram 工具前缀 | `mcp__WolframLanguage__`                                                                                        |
| prompt 变量     | `chat_tool_guidance`（工具包 guidance 与技能目录说明）与 `chat_team_guidance`（仅 Team 开启时的协作契约）；二者各自注册，preset scope 覆盖 global fallback |
| 保留协作工具    | `team_task_create`、`team_task_list`、`team_task_get`、`team_task_update`、`subagent`、`subagent_fork`、`send_message`、`list_agents`、`wait_agent`、`interrupt_agent`、`list_subagent_models`；不入候选、配置校验拒绝，读取旧配置时忽略并提示 |
| 客户端 slot     | `conversation.input.left` / `chat-mode-controls`；`settings.section` / `chat-mode-tools`；`settings.section.icon` / `chat-mode-tools` |
| locale 命名空间 | `chatMode`                                                                                                       |

行为、接口或契约变化时提升 `package.json` 版本；纯文档改动保持版本。迁移记录与历史对比写入 `FEASIBILITY@<harness-version>.md`。

## 命名约定

- 目录/包：`dsh-chat-mode` / `@local/dsh-chat-mode`
- Loader 行 id：`dsh-chat-mode`；preset 行 id：`preset-chat`
- preset id：`chat`（小写、稳定，被会话日志记录）

---

## 许可证

MIT License，详见 [LICENSE](./LICENSE)。
