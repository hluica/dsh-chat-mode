# 预设 id 与出厂 chat 预设的冲突处理

## 2026-12-30 调研：本机 DSH 对同 id 预设的处理与重命名方案

### 目的与范围

- **背景**：本机 DSH `0.4.0-rc.2` 的 `@deepseek-ai/dsh-web-app` 已内置 `chat` 预设（Loader 行 id `preset-chat`，预设 id `chat`），而本插件同样声明了 `preset-chat` / `chat`。
- **目标**：确认本机 DSH 对“相同 Loader 行 id”和“相同预设 id”两类冲突的实际处理，并给出本插件预设 id 的重命名方案，避免继续占用出厂 `chat`。
- **范围**：只做调研与方案，不改源码。实施将涉及 `cordis.patch.yml`、Host/preset/Client 中按预设 id 的判断、测试与 Host 契约探针、README 与版本号；不涉及包名、Host 行 `dsh-chat-mode`、`/chat-tools` 命令、`chatMode` 会话投影 key、工具配置文件路径、API 前缀、设置页 section id、locale 命名空间、prompt 变量等与预设 id 无关的标识。
- **边界**：仅依据本机安装的 `0.4.0-rc.2` 源码与运行期输出，未调查上游更新、未联网。

### 可行性

#### 1. 本机 DSH 已内置 `chat` 预设

- `@deepseek-ai/dsh-web-app@0.4.0-rc.2` 的 `package.json` 中 `dsh.bundle.patch` 列有 `./presets/chat.patch.yml`；该文件插入一行：Loader 行 id `preset-chat`、`name: @deepseek-ai/dsh-agent-preset`、`config.id: chat`、`order: 2`，并带出厂的 persona、`tool-web`、`tool-registry-native` 等子插件。
- 运行期 `cordis_inspect Runtime.getVersion` 返回 `0.4.0-rc.2`；`plugin_manager.list_bundles` 显示 `@deepseek-ai/dsh-web-app` 与 `@local/dsh-chat-mode` 都声明了 rowId `preset-chat`，且都指向同一个 `include:preset-chat`。
- 结论：冲突不是未来才发生，当前本机版本已经发生。

#### 2. 相同 Loader 行 id：合并为一条，后声明的行整体覆盖先声明的行（当前已实际发生）

- `@deepseek-ai/cordis-plugin-include` 的 `applyPatches()` 对每个 `insert` 执行 `data.push(...clone)` 再 `mount(clone)`；`mount` 用 `entries.set(options.id, options)` 建索引，同 id 的行都留在数组里，索引与后续 override 指向最后一行。`@deepseek-ai/cordis-plugin-loader` 的 `EntryGroup.update()` 用 `Object.fromEntries(config.map(...))` 建 `newMap`，同 id 取最后一行并只创建一次条目。
- patch 层按 profile 的 `dsh.profile.bundles` 顺序应用（随后才是 profile 自身的 patch 与 overlay）。本机 profile 中 `@deepseek-ai/dsh-web-app` 排在 `@local/dsh-chat-mode` 之前，因此插件的 `preset-chat` 行胜出，出厂的 `chat` 定义被整体替换；两层都没有报错。
- 运行期证据：`plugin_manager.list_plugins` 只有一个 `include:preset-chat`（模块 `@deepseek-ai/dsh-agent-preset`、`fiberPhase: active`、`readOnlyReason: unaddressable`）。`dsh-plugin-manager` 的 `listPlugins()` 会把各 bundle patch 合并后的行按 id 收集成 `candidates`；同一 id 出现多行时 `candidates.length > 1`，该行即被判为 `unaddressable`。这佐证了两个 bundle 的同名行已被合并，且不能作为独立行由插件管理器管理。
- 结论：只改 `config.id` 而不同时改 Loader 行 id，插件的 `insert` 仍会顶替出厂的 `preset-chat` 行，使出厂 `chat` 从预设列表消失。两者必须一起改。

#### 3. 相同预设 config.id：注册表只接受第一个，后到者注册抛错

- `@deepseek-ai/dsh-agent-preset` 在 `[Service.init]` 中执行 `yield await this.ctx.agentPresets.register(this.config)`。
- `@deepseek-ai/dsh-agent-preset-registry` 的 `register()` 在写入 `definitions`（`Map<string, Definition>`）之前检查：`if (this.definitions.has(definition.id)) throw new Error(\`Duplicate agent preset: ${definition.id}\`)`。没有覆盖、合并或替换路径。
- 失败语义：该异常从插件初始化上抛；Cordis 的 `Fiber._reload()` 捕获后 `logger.error` 并把该 fiber 置为 `FiberState.FAILED`，Loader 行仍在但处于失败状态。若出现两个不同 Loader 行却声明同一个 `config.id`（例如只改行 id、不改预设 id），两行会各自尝试注册，先注册者生效、后到者那一行失败；先后取决于加载调度。因此可能让出厂 `chat` 失败，也可能让本插件预设失败，结果不可接受。
- 另外，出厂 `chat` 通过 `@deepseek-ai/dsh-agent-preset-registry/display` 的 `BUILT_IN_PRESET_KEYS` 本地化显示（英文 “Chat mode”、中文 “聊天模式”），而本插件声明的 `name: Chat` 属于用户自定义显示名、不参与翻译。两者显示名也不同，不能依靠显示名去判断或避免 id 冲突。

#### 4. 会话日志记录预设 id，重命名会影响历史会话

- Session 日志的头部（`type: "session"` 的 `agentPreset`）与 `agent-preset/selected` 事件记录预设 id；`AgentPresetRegistry.resolve()` / `retain()` 按当前 `definitions` 的 id 解析，找不到时抛 `agent-preset/not-found`（包 README 也说明重启恢复使用该 id 的当前定义）。
- 对本机 `~/.dsh/sessions` 的 78 份 `session.v4.jsonl.zstd` 日志统计（只读解压，未改写）：按头部创建时记录为 `chat` 的有 24 份；按最后一次 `agent-preset/selected`（无则用头部）统计，当前记录为 `chat` 的共 25 份（含 1 份 `ptc -> chat`）。
- 重命名后这 25 份会话记录的 `chat` 会解析到出厂的 `chat` 定义：聊天记录仍在，但系统提示词与工具会变成出厂 chat 的行为；在未内置 `chat` 的旧版本上打开则可能 `not-found`。本插件 `engines.dsh` 当前为 `^0.4.0-rc.1`，本机只验证了 `0.4.0-rc.2`，rc.1 是否内置 `chat` 未核实。
- 同时，插件的 Host 权限 pin、preset 切换门控、Client 控件与空态提示都按 `agentPreset === 'chat'` 判断；改到新 id 后，历史 `chat` 会话不再进入插件的权限锁定、工具菜单与提示；出厂的 `chat` 会话也不会被插件误作用。

#### 5. 需随实施同步的预设 id / 行 id 引用（只读盘点）

- `cordis.patch.yml`：Loader 行 id `preset-chat`（第 7 行）、`config.id: chat`（第 10 行）。
- `index.js`：`pin()` 的 `session.header.agentPreset !== 'chat'`（342）与 `session/event` 中的 `event.data?.agentPreset !== 'chat'`（410）。
- `preset.js`：`agent-preset/selected` 的切换判断（769、790）。
- `client.js`：`CHAT_PRESET = 'chat'`（52），以及引用该常量的会话判断（461、1102）。
- 测试/探针夹具：`scripts/test.mjs`（74、418）、`scripts/client-test.mjs`（127、188 默认参数、343）、`scripts/host-contract.mjs`（47 的 `id: preset-chat` 断言、359/364/370 的 `chat` 夹具）。
- `README.md`：简介（5）、使用（15、51）、预设组合（82）、工作原理（102、145、146）、排障与自检（192、220、221、264、276、281、282）、速查表（342）、约束（370）等。
- 无需改动：包名/目录、Host 行 `dsh-chat-mode`、`/chat-tools` 命令、`chatMode` 投影 key、`tools.json` 路径、`/dsh-chat-mode/api` 前缀、`chat-mode-tools` 设置页 id、`chatMode` locale 命名空间、`chat_tool_guidance` prompt 变量。

### 核心进路

- **选定方案**：插件预设 `config.id` 改为 `chat-mode`；Loader 预设行 id 改为 `preset-chat-mode`。`chat-mode` 沿用插件已有的身份词根（包名 `@local/dsh-chat-mode`、`/chat-tools`、`chatMode` 等），小写稳定且会被会话日志记录；`preset-chat-mode` 同时避开出厂的 `preset-chat`。
- **实施步骤（待用户确认后进行）**：
  1. `cordis.patch.yml` 同时改两处 id（行与 `config.id`）。
  2. 将 `index.js`、`preset.js`、`client.js` 中按 `'chat'` 判断预设的地方改为新 id；建议提取为明确的常量，避免继续散落字面量。
  3. 更新 `scripts/test.mjs`、`scripts/client-test.mjs`、`scripts/host-contract.mjs` 的夹具与断言；Host 契约探针改为断言 `preset-chat-mode` 与 `config.id: chat-mode`，并保留对旧 `preset-chat`/`chat` 的否定断言，防止回退。
  4. 更新 `README.md`（预设 id、行 id、原理、排障、速查表、边界与限制），补记本文件实施记录；按契约变化提升 SemVer（当前 `1.10.5`，具体版本实施时确定）。
  5. 运行 `npm run verify`（插件逻辑测试、Client 测试、Host 契约探针、清单/构建一致性）。
  6. 运行期验证需要重启 DSH：确认出厂 `include:preset-chat` 与插件 `include:preset-chat-mode` 同时存在且各自 active，预设列表出现 `chat-mode`（order 5）且不再有重复 id，`include:preset-chat` 不再 `unaddressable`，工具菜单/权限锁定只作用于新预设。按 AGENTS.md 4.2，完成不依赖重启的收尾后提示用户重启并结束该轮，不自行重启。
- **备选与对比**：
  - 只改 `config.id`、保留行 id `preset-chat`：否决。Loader 行仍由插件的 insert 覆盖出厂行，出厂 `chat` 仍消失（见可行性 2）。
  - 保留 `chat`，通过 profile 禁用/调节次序：否决。依赖用户 profile 与加载顺序，且注册表本身禁止同 id 两个定义，无法从插件侧稳定避免冲突。
  - 自动迁移历史会话数据：本轮不做。会话日志是持久用户数据（压缩的 v4 日志），跨存储改写需要 DSH 级迁移能力，风险超出本插件范围；除非用户要求，否则按“历史 `chat` 会话交给出厂 `chat`”处理并写入限制说明。
  - id 选择备选：`local-chat` / `chat-focused` 等也可避开冲突，但 `chat-mode` 与本插件包名、命令、投影、设置页的既有词根最一致，故优先。

### 问题与解决办法

- **风险 1：历史会话映射改变（见可行性 4）**。拟定：在 README 的适用范围/边界与排障中写明升级后旧 `chat` 会话会落到出厂 chat（或在没有出厂 chat 的版本上无法按原预设打开），建议升级后新建会话使用插件预设。若必须保留旧会话的插件行为，请先确认是否需要额外的会话迁移或兼容方案。
- **风险 2：两个预设的显示名可能混淆**。出厂 `chat` 本地化为“聊天模式 / Chat mode”，本插件显示名暂为 `Chat`。拟定本轮保持 `Chat` 不变；若希望更明确，可在实施时改成如“Chat Mode（插件）”等自定义名称，请用户确认。
- **风险 3：行 id 变化会使按 `preset-chat` 写的 profile patch 失效**。本机 profile 的 `cordis.patch.yml` 没有对 `preset-chat` 的 override；README 需提示自定义覆盖要指向新的 `preset-chat-mode`。
- **风险 4：`chat-mode` 不能保证未来永不被其他预设占用**。可通过 Host 契约探针断言阻止回退；若希望更强隔离，可改用带前缀的 id（如 `local-chat-mode`），此备选未选。
- **风险 5：最低支持版本**。当前 `engines.dsh` 为 `^0.4.0-rc.1`，只有 `0.4.0-rc.2` 在本机验证过内置 `chat`。若要求历史 `chat` 会话在所有受支持版本都能回落到出厂 chat，需要考虑把最低版本提到已确认内置 `chat` 的版本；这一版本门槛待确认。

### 用户确认（2026-12-30）

1. 预设 id 改为 `chat-custom`；Loader 行 id 相应为 `preset-chat-custom`。
2. 历史 `chat` 会话不迁移。
3. 显示名改为“自定义 Chat 模式”。
4. 不更改 `engines.dsh` 最低版本门控。
5. 用户已把插件停用，要求完成代码更改后启用。

## 2026-12-30 实施：预设重命名为 chat-custom（v2.0.0）

### 目的与范围

- 按用户确认，将插件预设 id 从 `chat` 改为 `chat-custom`、Loader 行 id 从 `preset-chat` 改为 `preset-chat-custom`、显示名从 `Chat` 改为“自定义 Chat 模式”；不迁移历史 `chat` 会话，`engines.dsh` 保持 `^0.4.0-rc.1` 不变。
- 范围与阶段一一致：`cordis.patch.yml`、Host/preset/Client 的预设判断与注释、测试与 Host 契约探针、README、版本号与本文件。包名、Host 行 `dsh-chat-mode`、`/chat-tools`、`chatMode` 投影、配置路径、API、设置页 id 与 locale 命名空间不变。

### 可行性

- 用户确认的四项决定见上文“用户确认（2026-12-30）”；运行期处理与阶段一证据一致。
- 实施前用户已将插件停用；实现完成后已通过 `plugin_manager.set_bundle` 重新启用（结果见“问题与解决办法”）。

### 核心进路

- **与阶段一预选方案的不同**：预设 id 由建议的 `chat-mode` 改为用户指定的 `chat-custom`，Loader 行 id 相应为 `preset-chat-custom`；显示名改为“自定义 Chat 模式”；`engines.dsh` 未调整；历史会话按不迁移处理；代码中预设 id 仍以字面量出现在各模块，未另行抽取跨模块常量。其余进路与阶段一一致。
- `cordis.patch.yml`：Loader 行 id `preset-chat-custom`、`config.id: chat-custom`、`name: 自定义 Chat 模式`，`order: 5` 与子插件组合不变。
- `index.js`（`pin()` 的 `header.agentPreset` 判断与 `session/event` 判断）、`preset.js`（`session/event` 与 `agent-preset/selected` 两处判断）、`client.js`（`CHAT_PRESET`）统一改为 `chat-custom`；`index.js`、`preset.js`、`client.js`、`config.js` 的相关注释同步。
- `scripts/test.mjs` 与 `scripts/client-test.mjs` 的夹具改为 `chat-custom`；`scripts/host-contract.mjs` 改为断言 `preset-chat-custom`、`chat-custom` 与显示名，并新增否定断言（不得再声明 `preset-chat` 行 id 或 `chat` 预设 id），防止回退。
- `package.json` 版本由 `1.10.5` 提升到 `2.0.0`：预设 id 被会话日志与外部引用记录，此次改名改变既有契约，按 SemVer 视为破坏性变更。README 的 Harness 版本声明更新为 `0.4.0-rc.2`，同步预设 id、行 id、显示名、预设组合图、原理/客户端判断、排障、版本契约表与命名约定，并在“适用范围与边界”新增“历史 `chat` 会话不迁移”的说明。

### 问题与解决办法

- **静态验证**：`npm run verify` 与 `npm run build` 均全部通过（布局/真实文件、依赖与清单契约、构建系统一致性、源码解析、`npm test` 的插件逻辑与 Client 测试、Host 契约探针及新增的防回退断言）。验证前清理了系统自动生成的 `.DS_Store` 与 `.git/.DS_Store`；首次在只读沙箱内验证因系统临时目录无法创建而失败，提升权限后重跑通过。
- **插件启用（已执行，已随重启生效）**：通过 `plugin_manager.set_bundle` 将 `@local/dsh-chat-mode` 设为 `enabled: true`，返回 `changed: true`、`application: "restart-required"`、`warnings: []`、`restartReason: "unmanaged-plugin"`，`nextStep` 提示需要重启 DSH 才能应用（该插件由 profile 的 `link:` 挂载，运行于插件列表之外）。按 AGENTS.md 4.2，未自行重启；完成文档与本地提交后由用户重启 DSH 并指示继续验证。
- **运行期验证（2026-12-30 用户重启后补做）**：
  - `plugin_manager.list_bundles`：`@local/dsh-chat-mode` 为 `enabled: true`、`installed: true`、`version: 2.0.0`、`error` 不存在；`rows` 为 `dsh-chat-mode`（entryId `include:dsh-chat-mode`）与 `preset-chat-custom`（`@deepseek-ai/dsh-agent-preset`，entryId `include:preset-chat-custom`）。
  - `plugin_manager.list_plugins`：`include:dsh-chat-mode`、`include:preset-chat-custom` 与出厂 `include:preset-chat` 均 `enabled: true`、`fiberPhase: active`；插件预设行带 `patchId: preset-chat-custom`，出厂 `include:preset-chat` 带 `patchId: preset-chat` 且不再有 `readOnlyReason: unaddressable`（重启前为 `unaddressable`），说明两个预设行不再合并冲突。
  - `cordis_inspect` 的 `Config.listConfigs(name = @deepseek-ai/dsh-agent-preset)`：共 6 条，含 `include:preset-chat`（patchId `preset-chat`）与 `include:preset-chat-custom`（patchId `preset-chat-custom`），与出厂 standard/chat/ptc/minimal/cordis 并存；插件预设行已由 Loader 加载并注册到 `AgentPresetRegistry`（其 `id: chat-custom`、`name: 自定义 Chat 模式`、`order: 5` 来自本次已加载的 `cordis.patch.yml`，并由 Host 契约探针断言）。
  - 用户交互验证（2026-12-30）：用户肉眼确认 DSH 设置的“Agent 预设”页面同时正确显示内置 chat 模式与本插件的“自定义 Chat 模式”；已创建新会话 `session-6dc9dfee-8291-4394-9e59-9ac10a3f76c6` 并在其中正确使用自定义 Chat 模式。只读核对本机会话日志 `session-6dc9dfee-8291-4394-9e59-9ac10a3f76c6/session.v4.jsonl.zstd`：头部 `agentPreset` 为 `"chat-custom"`，全日志无 `agent-preset/selected` 切换事件，说明该会话从创建起即记录并使用 `chat-custom`。
  - 限制说明：插件管理器与 Inspect 工具未暴露 `AgentPresetRegistry.list()` 的 remote 结果，故未直接读取注册表返回的 `broken` 诊断字段；`dsh --profile desktop --dump-config` 也因 desktop profile 由 Electron 独占而不可用。这一工具层面的限制已由上述用户界面验证与新会话日志核对补足；预设注册本身未报重复错误，且出厂与插件预设行同时 active。
- **已提示的限制**：README 已说明旧 `chat` 会话不迁移、显示名变更与 `engines.dsh` 未变；本机 profile 未发现按 `preset-chat` 写的自定义 override，如未来有此类 override 需改指向 `preset-chat-custom`（记录于阶段一风险 3）。
