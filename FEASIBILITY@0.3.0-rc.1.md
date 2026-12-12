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
