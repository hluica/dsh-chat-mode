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
