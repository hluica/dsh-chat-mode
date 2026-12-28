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

# 智能体团队协作接入（未成功，已撤销）

## 2026-12-28 尝试与撤销记录

### 目的与范围

- **目的**：允许 Chat 模式按需使用 DSH 标准“智能体团队协作”，让需要多视角的复杂问题获得更好的回答。
- **结果**：用户经过数次提问测试，认为团队化没有真正发生，决定撤销全部实现并保持插件停用。本次只回退功能，不再继续修补；此记录是功能回退后保留的唯一内容。

### 可行性

- 在 DSH `0.4.0-rc.1` 上曾完成接入：Chat 预设挂载标准 `subagent`、`subagent_fork` 与 subagent control 工具，复用 Host 的 `agent-team` / `tool-agent-team` 按根会话模式门控；新增独立的 `chat_team_guidance` systemPrompt 变量，并将协作工具从自定义工具包候选中保留。相关静态判断依据和方案已随回退移除。
- 运行期装配是通的：检查 `session-130388ed-4dbd-489a-a853-e771292b1b44` 可确认 `team/mode` 为开启，系统消息含完整“协作机制与团队职责”提示词，模型请求的工具列表含 `subagent`、`subagent_fork`、`send_message`、`list_agents`、`wait_agent` 及四个 `team_task_*`。但该轮没有任何工具调用事件；模型的推理权衡了拆分与成员成本，最终选择直接作答，输出了完整的历史综述。

### 核心进路

- **曾经实施**：`f23cc0c` 接入团队工具、独立提示词变量、根树模式门控、协作工具保留名单及旧配置清理，并更新 README、测试与版本至 `1.11.0`；`c3cc6d3` 补记过运行期检查。
- **撤销方式**：通过 `git revert` 还原上述两个提交并提交为 `4051fa0`，代码、测试、依赖 manifest、README、版本号与测试夹具全部回到接入前的 `0be195c` 树内容；新增的 `team-prompt.js` 已删除。用户已将插件设为停用，本次不再启用或重启它。

### 问题与解决办法

- **失败原因**：功能接入与工具传递已生效，但“团队可选、简单问题直接回答”的保守指引与编排成本叠加后，模型仍选择单打独斗。缺的不是工具或系统提示词传递，而是足以稳定改变模型行为的触发条件；多次测试也没有出现团队调用。
- **处理与后续**：接受本次功能实验未成功，不保留半成品或兼容逻辑，整体回退。若未来重新考虑，应先设计更明确的触发与评估方式（例如可验证的团队使用条件或显式用户入口），而不是仅依赖“可选能力 + 一段强调多视角的提示词”；本次不作该后续设计。
- **验证**：回退后的 `npm run verify` 全部通过（恢复为 `1.10.4` 的原版测试与 Host 契约）。相对接入前基线 `0be195c`，工作区只新增本记录；`team-prompt.js` 已删除，`plugin_manager.list_plugins` 中不再有 `include:dsh-chat-mode`，确认插件保持停用且本次未重新启用。

# 始终排除工具名单的命名澄清

## 2026-12-28 重命名（v1.10.5）

### 目的与范围

- **目的**：`ALWAYS_INJECTED_TOOL_NAMES` 容易被理解为“所有 Host 始终注入的工具”，但该列表的实际语义是“Chat 始终拒绝、过滤或禁止配置的工具”。将常量及派生命名统一改为 `ALWAYS_REJECTED_TOOL_NAMES`，使名称与用途一致。
- **范围**：`config.js`、`index.js`、`preset.js`、测试、Host 契约探测、设置页说明、README 与插件版本。工具集合、过滤行为、配置格式和 API 均不变；插件继续保持停用。

### 可行性

- 原常量同时驱动三处逻辑：preset 作用域 host filter 的 `get`/`getAll` 隐藏、设置页候选列表排除、配置解析与新增时的拒绝。相关代码只引用同一个名单，改名不改变执行路径。
- 这些工具的来源确实仍是 Host 注入；改名澄清的是 Chat 对它们采取的**始终拒绝**策略，因此解释性文字仍说明来源，但列表名称、派生集合、测试断言和当前说明统一使用 `always-rejected` 语义。

### 核心进路

- `config.js` 将导出常量改为 `ALWAYS_REJECTED_TOOL_NAMES`，内部集合改为 `ALWAYS_REJECTED_TOOL_SET`，并更新注释说明 Host 来源与固定拒绝语义。
- `index.js`、`preset.js`、`scripts/test.mjs` 与 `scripts/host-contract.mjs` 同步导入、集合名、局部变量和检查标签；相关注释从“始终注入的工具”改为“始终排除的工具”；配置校验错误与 client 设置页提示也改为“始终排除”，对应测试断言同步更新。
- README 更新当前常量名、章节标题和候选排除说明；`package.json` 与 README 版本表升至 `1.10.5`。
- 历史 `FEASIBILITY` 记录保留当时的旧名称，不改写历史；本条记录说明现名及其语义。

### 问题与解决办法

- **避免仅机械替换**：名称改变后仍保留“这些工具来自 Host 插件”的事实说明，不把来源误写成“被 Chat 注入”；澄清的是名单用途而不是工具的注册来源。
- **验证**：`npm run verify` 全部通过（含逻辑测试、Client 测试、Host 契约、清单与构建一致性）。插件处于停用状态，本次没有重新启用，也未做运行期验证，因为本次仅重命名标识符和说明、无运行时行为变化。
