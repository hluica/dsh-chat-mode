# 适配 DSH 0.3.0-rc.1（工具注册表与版本门槛）

## 2026-12-12 升级到 0.3.0-rc.1

### 目的与范围

- **问题**：升级到 DSH `0.3.0-rc.1` 后，本 bundle 在插件管理器里报
  `incompatible-version`（`requirements: {"@deepseek-ai/dsh":"^0.2.2-rc.5"}`，
  `runtimeVersion: "0.3.0-rc.1"`）并被自动停用；即使只放宽版本要求，代码里
  三处 `ctx.tools.definitions()` 也已随 0.3 的工具注册表重构移除。
- **目标**：让 Host 半与预设半在 0.3 的工具注册表上恢复「可用性探测 → 候选
  列表 → deny 名单」这条链路，并声明正确的 DSH 版本要求。
- **边界**：只改 Host 半（`index.js`）、预设半（`preset.js`）的三处枚举、
  两处测试/探针替身与 `package.json` 版本要求；客户端（`client.js`）与预设
  组合（`cordis.patch.yml`）不做改动。

### 可行性

- 0.3 的 `dsh-tools` 公开面（`src/registry.ts`）为
  `get(name: string, scope?: ScopeKey): ToolDefinition | undefined` 与
  `getAll(scope?: ScopeKey): readonly ToolDefinition[]`；条目本身就是
  `ToolDefinition`，`.name` 可直接读取。整仓 `src` 检索已无 `definitions()`
  （仅无关包的同名文本命中）。
- `dsh-tools/src/index.ts` 的 `ToolsService.getAll()` 文档：native 根列出该
  scope 的注册项（经遮蔽与限制后），PTC 根只有程序入口；省略 `scope` 时读
  「unscoped 上下文选中的根」。本机 profile 由 `dsh-base` 启用
  `tool-registry-native`、默认禁用 `tool-registry-ptc`，因此省略 scope 的
  `getAll()` 返回全部模型可见工具名，正是本插件要的「全局视图」
  （不会被 Agent scope 上自己的 `restrict()` 遮蔽）。
- `dsh-session-projection/src/index.ts`：`register()` 仍返回
  `Promise<ProjectionHandle<S>>`（含 `stateOf` / `readerFor`），因此
  `preset.js` 的 `projection.stateOf(session)` 与新版本兼容，无需改动。
- 客户端用到的 `conversation.input.left` / `settings.section` /
  `settings.section.icon` 在 0.3 仍是 list slot，`ctx.sessions.binding`、
  `useProjection`、`ctx.locale.*` 服务面未变。

### 核心进路

- 选定方案：把三处 `ctx.tools.definitions().map(d => d.name)` 改为
  `ctx.tools.getAll().map(d => d.name)`；不写双版本兼容分支（0.2.x 已被
  `engines.dsh` 排除，保留 `definitions` 只会让「取到空数组」的静默降级
  继续存在）。
- 同步测试替身：`scripts/test.mjs` 的 `tools` 替身把 `definitions()` 改为
  `getAll()`；`scripts/host-contract.mjs` 的假 ctx 把
  `definitions: () => definitions` 改为 `getAll: () => definitions`，否则
  `/candidates` 断言会因候选列表为空而失败。
- 版本要求：`package.json` 增加 `engines.dsh: "^0.3.0-rc.1"`（存在时由它单独
  决定装载），并把 `peerDependencies["@deepseek-ai/dsh"]` 同步为同一范围，
  避免两份声明互相矛盾。插件版本提升为 `1.8.0`。
- 与预期进路一致：没有引入其它适配改动；`tool-fs` 行的
  `applyPatch: false` 已显式声明，不受 0.3 的默认值变化影响。

### 问题与解决办法

- **实际发现**：三处调用都在 `try/catch` 里，`definitions()` 不存在时是
  `TypeError` 被吞掉后的空数组——不会崩溃，但会让设置页候选列表为空、
  Wolfram/自定义包被判「不可用」，并让 `packToolNames()` 不再产出 deny 名单
  （已禁用的自定义包工具重新对模型可见，只剩 `tools/pre-execute` 守卫拦截）。
  因此这次不是「等报错再修」，而是必须按已知契约主动替换。
- **PTC 根的边界**：若部署把 `tool-registry-ptc` 提为全局根，`getAll()` 只
  返回 `run_code`，自定义包会被判不可用。0.2 上同样无法可靠枚举 PTC 绑定，
  本轮不为此加特例；该边界已写入工作区 `针对性更新指南.md`，需要时再单独评估。
- **验证**：`npm run build`（含 `verify`、逻辑/客户端冒烟与 Host 探针）全绿；
  重启 Host 后核对插件页不再报 `incompatible-version`，并在一次聊天会话里
  确认「工具」菜单显示 Wolfram、关闭自定义包后该包工具从请求工具列表消失。
- **运行期验证（已在本会话完成）**：重新启用后插件管理器返回
  `application: applied`，Host 行 `include:dsh-chat-mode` 为
  `fiberPhase: active`、`include:preset-chat` 同样 active；客户端
  `conversation.input.left` 的 `chat-mode-controls` 与 `settings.section` 的
  `chat-mode-tools` 均 active；`GET /dsh-chat-mode/api/candidates` 已挂载
  （未授权请求返回 401 而非 404）。无需重启即可生效，建议下次冷启动后再复核一次。

## 2026-12-12 修复设置页 401（Web 路由准入）

### 目的与范围

- **问题**：升级到 DSH 0.3.0-rc.1 后，`/dsh-chat-mode/api/state、/candidates 与 /tools` 的 owner-only 请求全部返回
  401 `unauthorized`，设置页显示读取失败。受影响的是本插件经 `$DSH_HOME`
  文件读写的设置项。
- **范围**：只改 Host 半的准入函数与路由 handler 签名；客户端、存储路径、
  文件格式与对外 API 形状不变。

### 可行性

- 0.3 的 `webServer.register` 路由默认 `auth: 'required'`，Web 服务器在调用
  handler 之前完成来源检查与凭据验证，并把准入的 Peer 作为 handler 的**最后一个
  参数**传入（`dsh-host-webserver/src/index.ts` 的 `handler(req, res, admission.peer)`）。
- `ctx.connection.admit(req)` 在 0.3 会读取 `connection.authentication` 子服务；
  插件作用域未注入它时，Cordis 抛出
  `cannot get property "connection.authentication" without inject`，原实现的
  `catch` 把它统一降级成 401——这是本次故障的直接原因。
- 实测浏览器请求确实携带 Desktop 代理注入的 `dsh-desktop-session` cookie，
  Web 服务器已判定为 owner（临时观测到 `peerKind: "owner"`）。

### 核心进路

- 选定方案：准入改为「有 Peer 用 Peer 的 `principal.kind`，无 Peer 才回落
  `admit()`」；回落路径把 `connection.authentication` 加入注入面，
  并把路由注册的注入面改为 `webServer, connection, connection.authentication, tools`。
- handler 改为 `(req, res, peer)` 并把 Peer 传给准入函数。
- 插件版本按 patch 提升；相关 `scripts/host-contract.mjs` 的注入断言同步。

### 问题与解决办法

- **实际发现**：故障不是 Web 服务器拒绝（那样根本进不到 handler），而是 handler
  内二次准入抛注入错误后被吞成 401。用临时文件日志确认：修复前 `admit` 抛
  `cannot get property "connection.authentication" without inject`；修复后浏览器
  周期轮询返回 `peerKind: "owner"`、`ok: true`、状态 200。
- **为什么不保留只靠 `admit()` 的旧实现**：重复准入在 0.3 既多余又脆弱；Web
  服务器已经给出权威 Peer。回落仅用于没有 Web Peer 的载体。
- **验证**：`npm run verify` 全绿（含 Host 探针的 owner-only 用例）；插件 Host 行
  `fiberPhase: active`；浏览器轮询/页面读取恢复 200。

# 输入框空态提示（Chat 会话）

## 2026-12-14 在 Chat 会话的空输入框中显示模式提示

### 目的与范围

- **问题**：0.3.0-rc.1 的更新日志提到「扩展输入框接口，插件可为不同会话的
  空白输入框提供行内提示，不改动用户草稿」。本插件目前只在
  `conversation.input.left` 提供权限/工具下拉框；Chat 会话的空输入框仍显示
  shipped 文案，用户无法从输入框本身看出当前处于对话模式及其行为边界。
- **目标**：会话 `agentPreset === 'chat'`、草稿为空、输入框可编辑且未进入
  steer-queue 时，用一条简短提示替换 shipped 占位文案：说明当前为对话模式，
  并简略提示「文件按需读取」「工具按需开启」「`/` 命令与 `@` 文件可用」。
- **边界**：只改 Client 半（`client.js` 的 slot 注册与文案、`chatMode` locale
  字典）与客户端冒烟测试；Host 半、preset 组合、投影与权限行为不变。已有
  草稿、命令 claim、附件、`canSteerQueue`、尚未绑定会话的 hero 冷启动继续
  使用 shipped 文案。插件版本按 minor 提升（新增对外可见行为）。

### 可行性

- 0.3.0-rc.1 的 `dsh-client-ui-conversation/src/client/contract/slots.ts` 声明
  `'conversation.input.placeholder': { kind: 'chain', scope: 'session',
  inline: true, owner: InputPlaceholderOwnerProps }`，owner 仅含 `sessionId`；
  契约注释为「按 Session id 选择，在内置空编辑器中显示非交互行内提示；所有
  selector 都放弃时显示内置提示」。该 slot 的 shipped 占用者为空
  （`dsh-cordis-client-runner/src/client/slot-catalog.ts` 的 `occupants: []`）。
- `InputBar.tsx`：`placeholderSessionId={editable && !canSteerQueue ? sessionId
  : undefined}`、`showPlaceholder={draft === '' && attachments.length === 0 &&
  !claimActive}`；`DraftEditor.tsx` 用
  `renderSlotChain('conversation.input.placeholder', { sessionId },
  { fallback: placeholderText })` 渲染，并把 `aria-labelledby` 指向该容器，
  因此插件文案同时成为输入框的可访问名称。
- `dsh-client-ui-renderer/src/client/scoped-slots.tsx`：链式入口按 `priority`
  升序执行 `select(owner)`，首个非 `null` 结果胜出并作为组件 `matched` prop；
  全部放弃时渲染 owner 的 fallback；selector 抛错按放弃处理。
  `dsh-client-ui-slots` 的 `ChainSelect` 要求 selector 是只依赖 owner props 的
  纯函数，chain 注册必须提供 `select`；`ctx.slots.inject(key, callback)` 支持
  「声明存在时注册、声明撤销时回收」，可为每个 Chat 会话单独注册条目。
- 会话预设可从 `ctx.sessions.list`（`ObservableSnapshot<SessionListState>`，
  `ISessions.list`）同步读取：
  `byId[sessionId].projectionValues.agentPreset`。该 key 由
  `dsh-agent-preset-registry/src/types.ts` 合并进 `SessionProjectionMap`
  （`agentPreset: string | null`），未加 summary 排除标记，属 summary 值；
  插件现有 `ChatModeControls` 正是用同一数据（`useSessions`）判断 `isChat`，
  两处判定天然一致。
- 插件已在 `package.json` 的 `dsh.client.inject` 声明
  `@deepseek-ai/dsh-client-ui-conversation`，slot 声明可用；客户端已注入
  `sessions` 服务（`ctx.sessions.binding`），新增的 `ctx.sessions.list`
  读法与 `list.subscribe` 在同一服务面上（`dsh-client-ui-agent-preset` 等
  shipped 包即如此使用）。

### 核心进路

- 选定方案：**按会话注册 chain 入口**，selector 只比较 `owner.sessionId` 与
  闭包中的固定会话 id（满足纯函数约束）。`apply()` 订阅
  `ctx.sessions.list`，把 `byId[*].projectionValues.agentPreset === 'chat'`
  的会话集合与当前注册表对账：新出现的 Chat 会话调用
  `ctx.slots.inject('conversation.input.placeholder', () => ctx.slots.register({
  name: 'conversation.input.placeholder', select: owner => owner.sessionId === id
  ? id : null, locale: NS }, ChatPlaceholder))`；会话切走 Chat 或从列表消失时
  释放对应 inject。
- 为什么用「注册/释放」而不是在 selector 里读会话快照：一方面 `ChainSelect`
  明确要求纯函数；另一方面注册/释放会推进该 slot 的 ledger version，
  `SlotOutlet` 通过 `useSyncExternalStore(host.subscribe(slotKey), getVersion)`
  重渲染并重跑 selector，因此空白会话在 hero 中切换预设后提示会立即更新，
  不依赖 InputBar 自身是否因 `agentPreset` 变化而重渲染。
- 组件 `ChatPlaceholder({ t })` 只渲染一个内联 `span`
  （`className: 'dsh-chat-placeholder'`），文案取自 `chatMode` 命名空间的
  `placeholder.chat`；不读取草稿、不写会话、不改 `data-placeholder` 或
  InputBar 的 `placeholderText`，仍由 shipped 逻辑决定何时显示占位。
- 文案（用户确认；docked 单行省略，hero 两行）：zh
  `开始或继续对话。工作区默认只读、工具默认全部禁用，需手动开启。`；en
  `Start or continue the conversation. The workspace is read-only by default,
  and all tools are off until you enable them.`
- 备选对比：
  1. 单个全局 chain 入口，selector 读 `ctx.sessions.list` 快照：实现更短，但
     selector 变成外部可变读，违反 `ChainSelect` 的纯函数约束，且预设切换时
     仍需额外触发重渲染，收益不足。
  2. 入口恒胜，组件内用 `useSessions` 判断是否 Chat：链式 fallback 只在全部
     selector 放弃时渲染，组件拿不到 owner 的内置文案（hero、规划、阻塞理由
     等），非 Chat 状态会变成空白或错误文案，不可取。
  3. 另开 `conversation.input.overlay` / `input.dock` 展示模式徽标：不改输入框
     提示本身，不符合本次需求。
- **实际实施（2026-12-14）**：与选定方案一致。`client.js` 新增常量
  `CHAT_PRESET`、`ChatPlaceholder` 组件与 `syncHints()`：订阅
  `ctx.sessions.list`，按 `byId[*].projectionValues.agentPreset === 'chat'`
  建集合，用 `Map<sessionId, disposer>` 对账；对每个 Chat 会话
  `ctx.slots.inject('conversation.input.placeholder', ...)` 注册
  `select: owner => owner.sessionId === sessionId ? sessionId : null`。
  `ctx.effect` 的清理函数负责退订并在插件卸载时释放全部条目。文案按用户确认
  替换（见上），`chatMode` 字典新增 `placeholder.chat`；插件版本提升为
  `1.9.0`，README 增加「输入框空态提示」一节与客户端控件条目。

### 问题与解决办法

- **预判风险：切换预设后提示不刷新**。链式 selector 仅在 outlet 渲染时执行，
  而 InputBar 不订阅 `agentPreset`，只改预设不保证它重渲染。修法即核心进路中
  的「按会话增删注册」：注册/释放推进 slot version，outlet 重渲染并重跑
  selector。实施后需在 GUI 实测「空白会话选 Chat」「从 Chat 切走」两个方向。
- **预判风险：覆盖 shipped 的特殊占位**。`placeholder.workspace`（不可交互的
  工作区选择）与 `composerBlock.reason`（阻塞提示）也会走同一 fallback；
  `placeholderSessionId` 在不可编辑与 steer-queue 时已是 `undefined`，而
  `composerBlock` 在 0.3.0-rc.1 仅由 liveshare viewer 设置（viewer 会话不是
  chat 预设）。残留的边界是「hero + 空白会话 + workspace 已从侧栏删除」的
  inert 状态：此时 `sessionId` 仍可能被传入。拟定在阶段二实测该状态，若复现
  则记录为已知边界（工作区 chip 仍可操作），不为它引入读取 workspaces 的额外
  依赖。
- **预判风险：注册数量随会话增长**。只对 `byId` 中 `agentPreset === 'chat'`
  的会话注册；每条 selector 只做一次字符串比较，数十条规模可忽略。
- **预判风险：文案被单行省略**。`.placeholder` 在 docked 形态是
  `white-space: nowrap; text-overflow: ellipsis`，hero 允许两行；文案控制在
  30 个中文字符内，并在 GUI 分别核对 docked 与 hero 的截断情况。
- **预判风险：可访问性**。`aria-labelledby` 已指向占位容器，链式文案会随内容
  更新为可访问名称，无需改 `aria-label`；hero 与 docked 的差异只在 CSS
  换行与行数，不影响可访问名称。
- **验证计划**：`npm run build`（含 `verify`、逻辑/客户端冒烟与 Host 探针）；
  扩展 `scripts/client-test.mjs`，覆盖「Chat 会话注册 / 非 Chat 不注册 / 预设
  切走释放 / selector 匹配与放弃 / 组件文案」；刷新 GUI 后核对 Chat 会话空
  输入框、输入文字、清空、非 Chat 会话、空白会话切换预设五种状态，并确认
  控制台没有 chain selector 报错。
- **实施结果**：`npm run build` 全绿（`verify` 会执行 `npm test`，即
  `scripts/test.mjs` 与扩展后的 `scripts/client-test.mjs`）。客户端冒烟新增
  用例覆盖：仅 Chat 会话注册条目；`select` 只匹配自己的 `sessionId`、对其它
  会话返回 `null`；组件渲染内联 `span` 与 `placeholder.chat` 文案；切走 Chat
  时条目被释放、切到 Chat 时新增；中英字典文案逐字核对。测试替身同步扩展
  （`registered` 注册表、`listState`/`setPreset`、`inject` 的 disposer 链）。
- **运行期验证（已完成）**：本次只改客户端 bundle，Host 半未动，不需要重启
  Host。用户在 GUI 中实测确认：Chat 会话空输入框文案正确更新；开始输入后
  占位正确隐藏；清空后正确恢复；空白会话切换预设时提示正确更改。非 Chat
  会话的提示未受影响（由 `placeholderSessionId` 与 `agentPreset` 路由保证，
  本次未单独复测）；未观察到 chain selector 报错。
