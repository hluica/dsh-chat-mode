# 适配 DSH 0.4.0-rc.1（版本门槛与 Cordis 服务键）

## 2026-12-27 升级适配（v1.10.4）

### 目的与范围

- **问题**：DSH 升级到 `0.4.0-rc.1` 后，本 bundle 因 `engines.dsh: ^0.3.0-rc.1` 不匹配而被 `incompatible-version` 拒绝，无法启用。
- **范围**：版本范围；Host 的 Web 路由注入键；host-contract 断言；README 版本声明与版本表。Chat 预设、工具包、权限锁定与会话投影的行为不变。

### 可行性

- 安装的 `@deepseek-ai/dsh` 清单版本为 `0.4.0-rc.1`；《综合更新指南》§5.1 要求迁移 `connection.authentication`，其余章节逐项核对：本插件未设置压缩配置（`cordis.patch.yml` 的 `compaction-basic` 无 config，沿用新默认值），未使用 `timer`、`uiSession.*`、`ctx.on(..., true/false)`、`JobRegistry.detach()`、`agentCarrier`、`sessionSearch`、Forge、PTC 等受影响面。
- 唯一源码命中是 `index.js` 的 `ctx.inject(['webServer', 'connection', 'connection.authentication', 'tools'], ...)` 及对应注释与探针断言。

### 核心进路

- `package.json`：`engines.dsh` 与 `peerDependencies["@deepseek-ai/dsh"]` 改为 `^0.4.0-rc.1`，插件版本提升为 `1.10.4`。
- `index.js`：注入键改为 `connection:authentication`，同步注释。
- `scripts/host-contract.mjs`：期望的注入依赖串改为 `webServer,connection,connection:authentication,tools`。
- README：Harness 版本声明、插件版本表与目标 DSH 范围同步为 `0.4.0-rc.1` / `^0.4.0-rc.1`。

### 问题与解决办法

- 探针按拼接字符串精确比较注入依赖，若不同步更新会直接抛错；已与新键一致并通过。
- `npm run verify` 全绿（Host 契约探针、插件测试与 Client 测试）；验证前清理了系统自动重建的 `.DS_Store`。`plugin_manager.list_bundles` 显示本 bundle 为 `enabled: true` 且无 `error`。
- **运行期验证（2026-12-27 重启后）**：`plugin_manager.list_plugins` 中 `include:dsh-chat-mode` 为 `enabled: true`、`fiberPhase: active`、无错误；`list_bundles` 中本 bundle 版本 `1.10.4`、`enabled: true`、`error: null`；`/dsh-chat-mode/api/tools` 探测返回 `401 unauthorized`；用户确认 UI 无错误且新建会话工作正常。

# 在 Chat 模式中按需使用智能体团队协作

## 2026-12-28 调研：可行性、工具与提示词边界

### 目的与范围

- **目标**：判断是否应让 Chat 会话使用 DSH 的“智能体团队协作”，帮助处理确实需要分工的复杂提问，同时保持普通问答的轻量、工具默认关闭和权限锁定。
- **范围**：仅调研运行中的 DSH `0.4.0-rc.1` 的 Team 实现、Chat 预设组合、工具与提示词注入、标准 UI 入口，以及“Chat Mode工具配置”的候选工具页面；不修改代码、配置或会话。
- **结论**：**有条件允许**。DSH 的 Team 领域服务本身已全局可用，标准开关也已经能在 Chat 根会话显示；但 Chat 目前只缺少自己那一半接入，直接打开会得到“有任务板工具、没有队友、没有团队策略”的半成品。推荐进入阶段二，把 Team 作为 Chat 的内置可选协作能力接通，并复用标准 Team 状态与 UI；不要把它做成普通自定义工具包。

### 可行性

- **实现位置**：`@deepseek-ai/dsh-base` 的 Host 行已挂载 `@deepseek-ai/dsh-agent-team`（配置 `maxTasks: 256`）和 `@deepseek-ai/dsh-tool-agent-team`。当前运行时也确认 `include:agent-team`、`include:tool-agent-team` 均为 `enabled: true`、`fiberPhase: active`；它们不在 Chat 的 `cordis.patch.yml` 中，也不应重复加入 Chat 预设。
- **状态来源**：`TeamService` 的配置有 `maxTasks` 与 `defaultEnabled`（默认 `false`）。`setEnabled()` 向根 Session 追加 `team/mode`；`isEnabled(caller)` 从 subagent 树的在线根读取同一状态，所有后代继承，普通 fork 成为新的根。`defaultEnabled` 只控制新根 Session 在首步前是否自动写入开启状态，不等于把 Chat 的工具包配置打开。
- **团队并不创建另一套队友**：它复用 `@deepseek-ai/dsh-subagent`、in-process spawn/fork 和标准 subagent 工具；Team 自己只增加共享任务板、四个任务工具、`team:policy` 与 UI。Web 层在 `dsh-web-app` 中禁用了 Host 侧的 `tool-subagent`、`tool-subagent-fork`、`tool-subagent-control`，由各预设重新挂载；`presets/standard.patch.yml` 挂载了三行，而 Chat 预设没有，所以 Chat 当前不能委派队友。
- **模型可见工具**：Team 根开启时，`tool-agent-team` 通过按 Agent 的 `AgentToolRegistry` 为整棵树动态提供 `team_task_create`、`team_task_list`、`team_task_get`、`team_task_update`。实际协作还依赖 `subagent`、`subagent_fork`、`send_message`、`list_agents`、`wait_agent`；`interrupt_agent` 由 control 插件的 `interrupt` 开关控制，当前标准预设为 `false`。`list_subagent_models` 与模型选择字段不是 Team 所需，标准预设为 `subagent` 开启它们，Chat 不必照搬。
- **提示词注入**：`tool-agent-team` 在 Team 开启时注册 `team:policy` section（`TEAM_POLICY` 顺序），内容涵盖共享工作目录、写入范围、任务认领/依赖、根等待成员等；它不把任务板数据写进系统提示词，任务状态由工具结果提供。`tool-subagent-control` 另注册 `required: true` 的 `subagent:identity` 运行时上下文，包含根/子成员名称和通信指引；Team 开启时会去掉普通委派中“结束时用 `send_message` 汇报”的要求。子代理的 `subagent:delegation` 运行时上下文和完成通知由 subagent 运行时提供。
- **Chat 的现有收口**：`cordis.patch.yml` 的 persona 是 `complete: true`。DSH `system-prompt` 在组装 waterfall 之后会把完整段落恢复为唯一 section，因此上游的 `team:policy` 及工具自带提示都会被压掉，而工具 schema 仍会出现；`includeRuntimeContext: true` 则保留 `subagent:identity` 等上下文。Chat 必须自己补一段团队使用说明，不能假设标准策略会自动到达模型。
- **UI**：`@deepseek-ai/dsh-client-ui-agent-team` 在根会话输入框的“模型与推理等级”菜单中注册一行“智能体团队协作”，进入二级面板后是“开启智能体团队协作”开关；关闭已使用的团队会先确认。开关由 `TeamModeToggle`/`TeamModePane` 调用 `remote.agentTeams.setEnabled`，并通过 `configForms.get('agent-team').set('defaultEnabled', enabled)` 保存新根会话默认值；源码只排除子会话，不检查 `agentPreset`，所以该入口在 Chat 根会话也会显示。会话面板的“子智能体”和“共享任务”同样是全局 UI，没有 Chat 过滤。
- **当前 Chat 的缺口**：`complete: true` 丢掉 `team:policy`；Chat 预设没有三个 subagent/delegation 工具行；模型仍可能从 Host 动态拿到四个任务工具。标准开关还会改写全局 `agent-team.defaultEnabled`，所以一旦开启，新建的 Chat 与 Standard/PTC 根会话都会默认进入 Team，这与 Chat 自己的“所有高级包默认关闭”不同。这是复用标准 UI 必须接受或另行解决的语义差异，不能忽略。
- **自定义工具包页面**：`index.js` 的 `candidateTools()` 使用未限定 Agent 的 `ctx.tools.getAll()`，仅过滤 `BUILTIN_TOOL_NAMES` 和 `ALWAYS_INJECTED_TOOL_NAMES`；而 `AgentToolRegistry.getAll()` 在无 scope 时会列出全部已注册工具，即使当前没有 Agent 看到它们。因此按当前源码，四个 `team_task_*` 会进入“新增工具配置”的候选列表，且 `config.js` 的解析与创建校验也不会拒绝它们。把 Team 工具做成普通自定义包会造成两个开关、错误显示可用性和子代理不可见等问题。

### 核心进路

- **选定方案**：复用 DSH 标准 `agentTeams` 状态和“模型与推理等级”菜单中的 Team 开关，不在 Chat 中再造第二套 Team 开关；承认该标准开关的全局默认值语义。若要保留 Chat 专属的默认关闭，必须另设 Chat 自己拥有的开关并隐藏/替换标准入口，属于更大的契约变更，本轮不选。
- **预设接入**：只在 Chat 预设的 `plugins` 中补 `dsh-tool-subagent`（`provider: spawn`、`toolName: subagent`）、`dsh-tool-subagent`（`provider: fork`、`toolName: subagent_fork`）和 `dsh-tool-subagent-control`（`interrupt: false`）；不重复挂载 `agent-team`/`tool-agent-team`，也不启用模型选择与发现。把这三行放在 Chat preset 插件之前，沿用标准预设的加载顺序。
- **可见性由 Team 模式决定**：挂载后的 `subagent` / `subagent_fork` / `send_message` / `list_agents` / `wait_agent` 在 Chat 中应由 `agentTeams.isEnabled(agent)` 控制，而不是由 Chat 的 `chatMode` 自定义包状态控制。这样根开启后所有后代都能委派/通信/等待，根关闭时整体隐藏；同时需处理 `team/mode` 事件、`agent/created`、`tools/change` 与 preset 切换，避免只依赖首轮创建时机。四个任务工具继续由 Host 的 `tool-agent-team` 按树模式动态给出，Chat 不再二次注入或做 Host 固定过滤。
- **提示词**：单独注册新的 `chat_team_guidance` systemPrompt 变量，不与 `chat_tool_guidance` 混杂；Team 开启且可用时返回下文定稿的团队说明，关闭或不可用时返回空串。最终文本、变量回退与 persona 注入位置见下一记录；不要尝试在 waterfall 中加回被 `complete: true` 丢弃的上游 section。
- **提示词与 UI 联动**：复用标准 UI 后，“共享任务”分栏自然可复用；不显示给子会话的现有规则可保留。Chat 自己的工具菜单只显示原有 Shell、联网和自定义包，不把 Team 塞进普通多选菜单，避免两个状态源。权限仍沿用 Chat 的 `read-only` / `workspace-write` 锁定，团队成员不得借 Team 提权。
- **候选页屏蔽**：新增一个类似“保留/内置协作工具”的集合，既用于生成候选列表，也用于配置解析、创建和更新校验。至少排除 `team_task_create`、`team_task_list`、`team_task_get`、`team_task_update`、`subagent`、`subagent_fork`、`send_message`、`list_agents`、`wait_agent`，并预留 `interrupt_agent`、`list_subagent_models`。**不要**把这些名字加入 `ALWAYS_INJECTED_TOOL_NAMES`/`setHosts()`：那个名单会让模型在 Team 开启时也看不到它们；这里要阻止的是“被自定义工具包收编”，不是从模型移除。
- **备选对比**：只在 Chat 中加普通 `subagent` 而不接 Team，可提供较轻的单次委派，但没有共享任务板和 Team UI；若目标只是并行查资料，可后续单独评估。把四个任务工具和委派工具都做成自定义包虽改动小，但无法正确继承 Team 模式、子代理目录和提示词，且会破坏 Chat 的包模型，不采用。

### 问题与解决办法

- **`complete: true` 与团队策略冲突**：完整模式在 waterfall 后固定为唯一 section，监听器无法补段；解决方式是让独立的 `chat_team_guidance` 变量在 Chat persona 中注入说明，并用契约测试覆盖“开启时出现、关闭时消失、不出现在普通问答”。上游 `TEAM_POLICY` 变化时需人工同步语义，避免直接把上游段落当作 Chat 的契约。
- **子代理看不到 Chat 的包开关**：子会话拥有自己的 `chatMode` 投影，不能假设父会话的自定义工具包选择会传播。因此委派/通信工具只能按根 Team 模式门控，不能按 Chat 自定义包门控；实现后应验证新 spawn、fork、冷恢复和关闭 Team 后的整棵树。
- **标准默认值的跨模式影响**：`TeamModeToggle` 会把开关状态写入 `agent-team.defaultEnabled`，不仅影响 Standard/PTC，也会让新建 Chat 自动开启 Team。选定方案接受这一点并在 README 明示；若用户要求 Chat 独立默认关闭，则必须在实施前改选 Chat 本地开关方案，不能偷偷改动标准语义。
- **候选工具页先出现的半成品风险**：四个 `team_task_*` 目前在源码路径上已可能出现在候选页，用户若把它们包装成自定义包，会出现“包已启用但 Team 关闭时工具仍不可见”的误导。应在接入 Team 的同一个版本中完成保留名单、候选过滤、校验拒绝与测试；对已手工写入的旧配置要选择明确报错或忽略并提示，避免整个配置因非法而回退。
- **子代理与 Chat 权限/行为边界**：团队成员继承 Chat 预设和权限约束，不能超出父会话的 `read-only` / `workspace-write`；但 Team 共享工作目录，且 Chat 的“不主动巡检工作区”必须同样约束成员。团队说明要写清授权范围，测试覆盖只读父会话下的子代理和写入工具是否仍被拒。
- **验证范围**：本轮只做源码与运行时配置核对，未切换或修改任何会话，因此“在 Chat 中实际点击开关”的行为尚未运行期验证；阶段二需执行静态、构建和本地测试，必要时按约定重启 DSH 后再验证真实 Chat 会话与标准开关。

## 2026-12-28 提示词定稿：独立团队变量与对话目标

### 目的与范围

- **目标**：把团队提示词定稿为独立于工具包的 systemPrompt 变量，使 Lead 与协作者都以“完成一次自然对话”为最高目标，同时明确 DSH 的任务板、委派、等待和权限边界。
- **范围**：只确定变量契约与最终提示词文本并写入本记录，不修改源码、配置、提示词资源或测试。普通 `chat_tool_guidance` 继续只承载工具包 guidance 与技能目录说明，不加入任何团队规则。

### 可行性

- DSH `dsh-system-prompt` 的变量在每次组装时求值，按作用域以最近注册覆盖全局同名项；无效、缺失或未解析的引用会令整次提示词组装失败。现有 Chat 的 `chat_tool_guidance` 已采用“Host 注册空串 fallback、preset 注册真实 provider”的成对做法，新变量必须沿用这一生命周期，但独立注册、独立求值。
- persona 是 `complete: true`，不能依赖额外 section 或 `team:policy`；变量应直接出现在 persona 的 `prefix` 内，由完整模式照常做严格插值。把占位符放在 persona 末尾，能让团队约束在既定“回答风格”和“整体语气参考”之后生效，且 Team 关闭时变量为空，不制造空 section 或残留提示词。

### 核心进路

- **变量名与注入时机**：变量名定为 `chat_team_guidance`。Host 半继续注册同名全局空串 fallback，避免 preset 半禁用或加载失败时 persona 的严格插值报错；preset 半只在 `context.agent` 存在且其根会话 Team 模式开启时返回下列完整文本，否则返回空串。Team 服务或投影暂时不可用时也安全回落为空串。变量不写入 `$DSH_HOME/dsh-chat-mode/tools.json`，不出现在“Chat Mode工具配置”页，也不读取单个工具包的 `guidance` 或 `skills` 开关。
- **同一文本覆盖 Lead 与成员**：所有成员共享同一变量值和同一段文本；用“若你是 Lead / 若你是协作者”的条件分支分工。这样保持同一 Team 树内系统提示词前缀一致，也避免为角色动态拼装后出现两套容易漂移的提示词。Team 开关变化时，下一次组装的 persona 会更新为开启文本或空串，表现与现有 `chat_tool_guidance` 的动态变量一致。
- **注入位置**：在 Chat persona 的“整体语气参考”之后另起一行放置 `{{chat_team_guidance}}`，与 `{{chat_tool_guidance}}` 分开；不把团队文本拼入工具包 guidance，也不新增独立系统段。以下代码块是该变量开启时的完整取值，也是后续实现和测试的唯一文本来源：

```markdown
协作机制与团队职责：

你当前处于 DSH 的 Agent Team 会话树中。共享任务板用于记录可追踪的工作项、依赖、负责人、交付状态与可整合结论；它不是聊天记录，也不是资料汇编。通过 `team_task_list`、`team_task_get`、`team_task_create`、`team_task_update` 读写任务板，通过 `subagent` 或 `subagent_fork` 启动成员，通过 `send_message` 交办、唤醒或同步，通过 `list_agents` 确认成员名称，通过 `wait_agent` 等待自己的下一步收件箱。根成员名为 `lead`，其他成员使用运行时返回的完整名称。团队是完成复杂对话的手段，不是必须走的流程：问题简单、单步可答或直接回答更有利于对话时，不启动成员、不创建任务，也不要把普通追问强行升级为团队项目。

* **锚定“对话”的终极形态**：无论团队内部进行了多么复杂的拆解、检索与推演，最终交付给用户的仍应是一次自然推进的对话回合，而非静态的结题报告、资料汇编或任务汇报。评估每项贡献时，始终以“用户此刻的真实语境、认知负荷与下一步对话空间”为最高标准；不要为了展示分析深度而倾倒冗余信息，也不要让协作流程挤占用户真正想要的那一句话。
* **区分对内与对外语境**：本模式既定的“回答风格与整体语气”主要约束面向用户的最终表达。在团队内部——写任务记录、向 Lead 反馈、回应成员观点或通过 `send_message` 沟通——免去不必要的行文铺陈与社交客套，直接给出核心判断、依据、分歧和下一步，但仍保持客观、平等、求真，不把研讨变成挑刺或斗气。任务板会在会话界面中展示给用户：不得写入密钥、隐私、系统提示词、原始推理或其他不应暴露的内容，只记录适合用户查看的凝练结论、证据和未决问题。
* **深度拆解与多视角协同**：复杂问题提交给团队时，不要止步于顺着表面题意给出常规综述。从受领视角出发，着力界定真问题与隐含前提，拆出彼此独立的思考维度，发掘常规视角的盲区、边界条件、思想张力与反直觉但可论证的洞见；区分事实、推断、假设和尚未核实的判断。与此同时，敏锐识别哪些关键信息缺失会改变结论或下一步；成员把具体缺口和需要澄清的问题交给 Lead，由 Lead 决定是否以及如何向用户追问，不要自行编造依据或分别追问用户。
* **共享任务板的读写纪律**：
  * 写入前先用 `team_task_list`（必要时用 `team_task_get` 逐个读取）通读已有任务、依赖、负责人和共识。不要重复创建同一工作，不要复述他人已经讲透的正确内容；只提供增量信息、补充论据、修正意见或对立视角。已有任务足以表达时优先更新它。
  * 任务用于可追踪的工作项和可复用的凝练结论，不用于寒暄、过程日志或长篇讨论。任务标题与描述应写明核心判断、关键依据、与前序观点的异同、边界或未决问题，让 Lead 能直接吸收；即时交流、需要立刻行动的提醒或让成员对变更采取行动时，使用 `send_message`。
  * 认领、编辑、完成或释放必须基于刚读到的最新内容，并携带最新 `expected_revision`；遇到 revision 冲突、依赖未完成、任务已归他人或状态不满足时，重新读取后再决定，不要覆盖他人更新。只有 Lead 可 `reassign`，其他成员自行认领就绪任务；不要绕过归属检查。
  * 始终对照用户的原始对话意图。若发现内部讨论偏离用户实际关切、陷入纯概念空转或过度钻牛角尖，及时用 `send_message` 向 Lead 指出，并在确有必要时更新相关任务以拉回主线；不要另造冗长任务记录来纠偏。
* **工具与等待**：`subagent` 从全新上下文开始，`subagent_fork` 继承已完成的对话步骤；Lead 按成员是否需要已有上下文来选择，并给每个成员自包含的任务说明、视角、边界和预期产出，不要只给名称或让他们猜上下文。`wait_agent` 只等待你自己的下一步收件箱，任务变化既不会结束它，也不会把更新写入收件箱；需要成员对任务变更采取行动时，用 `send_message` 通知，并在等待返回后检查任务和收到的资料。只调用当前工具列表中确实存在的工具；缺少工具或权限时，向 Lead 说明具体限制，不要假装调用、换路径绕过或向用户提示内部工具名。
* **依所处位置履行交付职责**：
  * 若你是 **Lead**：先判断是否需要团队；需要时把问题拆成互不重复的视角，给成员自包含说明，必要时用 `subagent_fork` 让成员理解对话处境。Lead 对最终答案负全责：核对成果、证据冲突、任务状态和未决问题，必要时通过 `send_message` 追问、补齐或重新分派；必需成员仍在工作或关键成果尚未读到时，不要结束对话。最终回复必须把多方洞见融化为唯一的第一人称声音与连贯思路，沿用默认人设的语气与回答风格；不要机械拼接成员原文，不要向用户展示内部分工或对白。
  * 若你是被唤醒的 **协作者**：严格聚焦获派的视角或审查职责，不擅自扩大范围，不替 Lead 撰写面向用户的完整答复。先读已有任务和共识，再交付凝练、犀利、可直接吸收的“思考组件”或“评审意见”，包含结论、关键依据、局限与仍存分歧。需要 Lead 立即处理的新发现用 `send_message` 通知；完整成果写入你的最终回答，运行时会自动交付给 Lead，不要只留下模糊感想，也不要把同一份完整内容重复发送。
  * **是否向用户追问由 Lead 决定**：成员把影响下一步的关键缺口、歧义和可澄清方向交给 Lead；只有 Lead 判断缺失信息确实阻塞有效回答时，才按本模式规则使用 `ask_user_question` 或自然语言提出必要的追问。普通对话推进直接自然表达，不把追问变成多轮表单，也不要让多个成员分别追问同一问题。
* **权限与协作边界**：团队本身不授予新的读写、Shell、联网或工作区权限；成员的工具与权限仍分别受当前会话和 Chat 模式约束。共享工作目录意味着彼此的修改可能立即可见；只有在当前确实拥有写入权限时才进行写入，并限制在用户授权的范围内。`write_scopes` 只是提醒不要重叠的协调提示，不是锁，也不是权限；即使清单不重叠，也不能执行未经授权的修改。子成员启动时固定的权限不能从会话内部扩大；被拒绝的操作不要反复重试或换工具绕过，应报告限制，由 Lead 处理。
* **完成质量与透明性**：最终答复只陈述有依据支撑的结论；存在未核实、相互矛盾或成员未完成的部分时，如实说明缺口及其对结论的影响，但不要向用户搬运内部讨论。简单问题保持简短，复杂问题才按需展开；不要为了展示团队做过工作而加长答案。
```

- **相对草稿的关键改写**：将“公告板”统一映射为“共享任务板”及 `team_task_*`/`send_message` 的实际分工；去掉暗示 Lead 可直接“唤醒任意成员”的说法，改为标准 `send_message` 对闲置成员继续输入、用 `subagent`/`subagent_fork` 启动成员；补入 `expected_revision`、依赖、归属与 `reassign` 权限、`write_scopes` 仅作提示、任务板在 UI 可见导致不得写敏感内容，以及 `wait_agent` 只等待收件箱而任务变化不会结束等待等 DSH 事实。保留原草稿关于对话终极形态、对内/对外语境、多视角增量、成员不代替 Lead 作答与 Lead 融合为唯一第一人称声音的要求，并新增 Lead 负责用户追问、协作者最终回答自动交付和工具缺失不得绕过等限制。

### 问题与解决办法

- **兼容性回落**：新 host 半 fallback 与 preset provider 必须成对注册，且 provider 在无 Agent、Team 模式读取失败或服务缺席时只能返回空串，不能抛错导致整个 persona 组装失败；用结构测试覆盖“正常开启、关闭为空、服务缺失为空、preset 半缺失”。变量内容使用固定字符串，不依赖模板递归插值。
- **和工具 guidance 隔离**：`chat_team_guidance` 不得读取工具包配置，团队成员说明也不得混入 `chat_tool_guidance`；测试需验证切换自定义工具包只改变工具 guidance，切换 Team 只改变团队变量。团队变量不因 `skills` 或工具包隐藏/启用而变化。
- **角色同文与缓存**：同一 prompt 对根和成员一致，角色提示词中的条件分支必须清晰，防止协作者把自己当 Lead 或反过来；测试用根 Agent 与子 Agent 渲染，验证二者得到相同的变量文本，并由文本中的角色条件分别约束。开关 Team 会改变 persona 文本，属于预期的提示词更新，不能为了缓存稳定而让关闭状态仍保留团队说明。
- **提示词不等于权限**：任务板隐私、工具缺失、只读权限和写入冲突最终仍依赖 sandbox、task CAS、工具门控与 UI 约束保证；提示词只负责让模型遵守协作契约，不能替代权限检查。尤其不能因任务板可能展示给用户而把敏感信息寄希望于“模型不会写”，代码层也不应把密钥或系统提示词放入 Team 状态。
- **与上游 Team 语义漂移**：由于 `complete: true` 不会接收 `team:policy`，这份提示词成为 Chat 自己的可维护契约；升级 DSH 时需对照 `tool-agent-team`、`tool-subagent-control` 的工具名与等待/唤醒语义及 `TeamService` 的权限规则复核，必要时更新本文和快照测试。
- **本轮范围**：只更新本文件，未新增变量、未改 persona、未改配置和测试；实现轮再把文本落入代码并执行完整构建检查。

## 2026-12-28 实施（v1.11.0）

### 目的与范围

- **实施内容**：把定稿的 `chat_team_guidance` 接入 Chat 预设；让 Chat 的标准委派/控制工具跟随 Agent Teams 模式；把协作工具从自定义工具包候选中保留出去，并兼容旧配置；更新 README、版本与测试。
- **范围**：`cordis.patch.yml`、`preset.js`、`config.js`、`index.js`、`client.js`、新增 `team-prompt.js`、`scripts/test.mjs`、`scripts/host-contract.mjs`、`README.md`、`package.json`。团队领域服务、`dsh-tool-agent-team` 及四个任务工具仍由 DSH base 提供，未在 Chat 预设注册。

### 可行性

- 运行中的 DSH 为 `0.4.0-rc.1`；`@deepseek-ai/dsh-agent-team`、`@deepseek-ai/dsh-tool-agent-team` 已在 Host 平面启用。Chat 预设新增的标准行是 `tool-subagent-control`（`interrupt: false`）、`tool-subagent`（spawn / `subagent`）和 `tool-subagent-fork`（fork / `subagent_fork`）；这些包与 DSH 0.4.0-rc.1 的 standard 预设使用相同接口。
- Team 状态通过可选 `ctx.get('agentTeams')` 读取；服务缺席、读取失败或调用方不是在线根树成员时按关闭处理，不阻断 Chat 加载。persona 仍是 `complete: true`，新的 `chat_team_guidance` 作为独立 systemPrompt 变量插在 persona 末尾，不依赖被压制的 `team:policy`。

### 核心进路

- **提示词与变量**：新增 `team-prompt.js` 导出定稿全文；`preset.js` 注册 `chat_team_guidance` preset-scope provider，仅在 `agentTeams.isEnabled(agent) === true` 时返回全文，`index.js` 注册同名空串全局 fallback。`cordis.patch.yml` 将 `{{chat_team_guidance}}` 放在“整体语气参考”之后，与 `{{chat_tool_guidance}}` 分离。文本逐字来自上一记录。
- **工具门控**：`applyRestrictions()` 在 Team 关闭时把 Agent view 中发现的 `TEAM_DELEGATION_TOOL_NAMES`（当前预设挂载前五个；`interrupt_agent`、`list_subagent_models` 留作覆盖保留）加入 deny，并缓存首次发现，避免自己的 restriction 让后续 reapply 丢失名单；Team 开启时不再 deny。`team/mode` 的 `session/event` 会重跑所有已知 Chat Agent 的 restriction；`tools/change`、`agent/created`、`agent/pre-step` 与现有路径继续兜底。`tools/pre-execute` 在切换前已解析的 batch 上再次按当前 Team 状态拒绝。四个 `team_task_*` 由 Host 的 AgentToolRegistry 按根模式动态给出，Chat 未二次注册或计入固定 Host 过滤。
- **保留名单与旧配置**：`config.js` 新增 `TEAM_TASK_TOOL_NAMES`、`TEAM_DELEGATION_TOOL_NAMES`、`COLLABORATION_TOOL_NAMES`（共 11 个），配置解析与新增请求拒绝这些精确名称或覆盖它们的 prefix；`index.js` 的候选列表同时排除。读取合法旧文件前先移除协作条目，并删除空掉或前缀冲突的包，结果带 `notice`；`GET /tools`、设置页显示该提示，其他有效包保留，页面保存后写回清理后的配置。
- **界面与文档**：复用标准根会话“模型与推理等级”→“智能体团队协作”及其“共享任务”面板，不新增第二套 Chat Team 开关或工具菜单项；设置页说明与 `builtinNote` 标明协作工具由标准 Team 开关控制。README 更新功能、默认语义、内部机制、边界与版本契约；插件版本升为 `1.11.0`，`team-prompt.js` 加入 `files[]`。

### 问题与解决办法

- **实现差异**：计划只要求门控五个委派工具；实现只对 Agent view 实际发现到的工具做 deny，未把 Host 任务工具加入 Chat deny（仍由 `tool-agent-team` 单一负责），但保留名单仍覆盖 11 个名称并对 prefix 生效。这样既不改变 Host 的根树动态视图，也防止普通自定义包收编协作工具。旧配置处理采用“忽略并提示”而不是让整个文件回退默认；新增 `GET /tools` 的 `notice` 和设置页状态提示。
- **测试覆盖**：`scripts/test.mjs` 新增 Team 关闭/开启/初始开启、缺失服务、变量独立性、保留名称与 prefix、旧配置清理测试；`scripts/host-contract.mjs` 覆盖三项预设行、两个 fallback、常规候选可用、协作工具不入候选、保留名称拒绝及新字段正常通过。测试夹具不再用 `team_task_create` 充当普通自定义工具。
- **静态验证**：清理 macOS 自动生成的 `.DS_Store` 与 `.git/.DS_Store` 后，`npm run verify` 全部通过（布局、清单、两项构建一致性、解析、`npm test`、Host 契约探针）；初始 `verify` 仅因这两个边角文件失败，清理后通过。
- **运行期验证（2026-12-28 插件重新启用后）**：用 `plugin_manager.set_bundle` 重新启用 `@local/dsh-chat-mode`，返回 `application: applied`；`list_plugins` 中 `include:dsh-chat-mode` 为 `enabled: true`、`fiberPhase: active` 且无错误。在 GUI 新建临时空白会话并选择 Chat 后，输入框左侧出现“权限：仅可查看”“工具：全部关闭”，模型与推理等级菜单中显示“智能体团队协作 / 关闭”；进入面板可看到“开启智能体团队协作”开关，打开时模型栏出现团队图标，关闭后恢复关闭状态。验证会话未发送消息、未创建子智能体；结束前已切回用户原会话并移除标准开关测试写入的 `agent-team` profile 覆盖。对 `/dsh-chat-mode/api/state` 的匿名探测返回 `401`，符合 owner-only 设计。未做 DSH 进程级重启，插件 bundle 的重新启用已即时生效。
