# 隔离 Host 全局注入的 Computer Use 与 Timeline 工具

## 2026-12-14 调查 chat 预设被注入 cua_run_code 与 timeline_*

### 目的与范围

- **问题**：DSH `0.3.0-rc.2` 的 desktop profile 下，`chat` 预设的模型工具清单在预设自身声明的工具之外出现 `cua_run_code`，以及 `timeline_tree`、`timeline_tasks`、`timeline_pull`、`timeline_read`、`timeline_reply`。这些都与对话模式的目标无关。
- **目标**：查明注入来源；评估当前 DSH 是否有受支持的「只对 chat 取消或屏蔽」手段；给出后续可实施的方案。
- **边界**：本轮只调研并记录本文件，不改插件代码，也不改 profile 配置；工具的实际注册或取消均未执行。

### 可行性

- **运行期证据**：`cordis_inspect` 的 Runtime.getVersion 返回 `0.3.0-rc.2`。最新 chat 会话 `session-f832bc0e-40b1-44d9-8a3d-0389f7ae3698` 的 `request/header.tools`（16 个名字）包含上述 6 个名字。注意：本会话自身的 preset 是 `cordis`（`session.v4.jsonl.zstd` 首行 `agentPreset:"cordis"`），其 `Tool.listTools` 不是 chat 的证据；这里最初写成「当前 chat 会话」有误，已按 chat 会话日志更正。
- **profile 配置**：`~/.dsh/profiles/desktop/package.json` 的 `dsh.profile.bundles` 含 `@deepseek-ai/dsh-timeline`；`cordis.patch.yml` 的 `ui-cua` 为 `enabled: true`（另设 `blockSystemInput: false`、`blockAnimations: true`）。`@deepseek-ai/dsh-web-app` 的 `cua.patch.yml` 插入 `ui-cua` 和 `inject: [cuaEnabled]` 的 `cua-runtime` 组，`cua-macos` 的 `agentPreset` 为 `ptc`。
- **`cua_run_code` 的来源（DSH 的通用规则，并非 chat 预设显式声明）**：
  - `@deepseek-ai/dsh-cua` 的 `installCuaTools`（`src/tool-registration.ts`）按 `agentPresets.composedPreset(agent.ctx) === config.agentPreset` 区分模式：等于配置的 preset 拿原生 `cua`，其余所有 Agent 拿程序化的 `cua_run_code`。`CuaConfigFields.agentPreset` 默认是 `'ptc'`（`src/config.ts`），所以 chat（非 ptc）收到 `cua_run_code`，与 standard 等非 ptc 预设一致。
  - 这个注册经由 `createScope(agent.ctx, agent)` 后的 `scope.tools.include(source)` 进入 Agent 的**自身作用域层**。`dsh-agent-loop/src/agent.ts` 构造器是 `this.scope = createScope(loopCtx, this); this.ctx = this.scope.ctx`，即 Agent 的 scope key 就是 `agent` 对象，两个 `createScope` 落在同一个 scope 层。
  - `dsh-tools/src/index.ts` 的 `restrict()` 只限制**继承**的工具；`visible()` 最后无条件并入当前 scope 自己的 `candidates`。`docs/subsystems/tools.zh.md` 的 ToolRestriction 一节也写明「限制……不影响该作用域自身注册和引入」。因此 `agent.ctx.tools.restrict({ deny: ['cua_run_code'] })` 语法上合法，却不会隐藏它。这也是 chat 现有 `applyRestrictions()` 用 restrict 关不掉它的原因（并不仅是 deny 列表里没列它）。
  - 除工具 schema 外，CUA 也向该 Agent 作用域注册了 `cua_run_code` 的操作指引 section；它随工具一起在 `cuaEnabled` 关闭时消失。
- **`timeline_*` 的来源（Host 全局根注册）**：
  - `@deepseek-ai/dsh-timeline` 的 `cordis.patch.yml` 在 profile 根插入 `timeline-experimental`；`src/index.ts` 的 `apply()` 无条件调用 `installTools(ctx, config, storage)`，`src/tools.ts` 用 `ctx.tools.register` 全局注册上述 5 个工具（根上下文无 scope key，进入 global 层，被所有 Agent 继承）。
  - 其 config 没有启用/关闭字段（`reportsEnabled`、`allowTodo` 等都不门控工具注册），因此不能通过 Timeline 设置隐藏工具；只能停用或卸载 bundle，或把该插件只挂到需要的 preset。
  - 同时 `src/guidance.ts` 的 `installGuidance` 全局注册了 `systemPrompt.section` `timeline:planning`（`text` 对非 worker 无条件返回 instructions）和 `timeline:state` context。也就是说即使对 5 个工具做 restrict，模型仍会收到 Timeline 的任务规划指引。
  - 与 cua 不同，timeline 工具在**global 继承层**，agent 作用域的 `restrict({ deny: [...] })` 对它们有效：名字在 `names(scope).restrictable` 中，`deny` 接受尚未注册的名字。
- **受支持的开关**：
  - `@deepseek-ai/dsh-cua` 的 ui 入口用 `ctx.reflect.provide('cuaEnabled', true, () => config.enabled.get())` 暴露可用性；`runtime-group.ts` 只挂载 inject `cuaEnabled` 的行。把 `ui-cua.enabled` 设为 false（设置页里就是关闭 Computer Use）会让整组 CUA runtime（含 cua-macos provider）卸载，从而对**所有**预设移除 `cua_run_code` / `cua`。
  - `CuaConfig.agentPreset` 只是切换「哪个 preset 拿原生 cua」，其余 preset 仍拿 `cua_run_code`，不能用来对 chat 隐藏。
  - Timeline 没有 config 开关；需停用 bundle（plugin_manager 或 profile 的 bundles 列表），或在 profile patch 禁用 `timeline-experimental` 行并改在目标预设的 `plugins` 里挂 `@deepseek-ai/dsh-timeline`（该包文档说明允许同组合多个实例，由距 Agent 最近的实例管理）。后一条属于 profile 配置调整，本轮未执行验证。
  - `tools/pre-execute` 守卫可按 `exec.name` 拒绝对这两个来源工具的调用（chat 插件已有 guard 路径，可扩展），但工具 schema 与 system prompt 指引仍在，只是调用被拒，属于安全兜底而非真正隐藏。
  - systemPrompt 的 section 按「最近作用域优先、同作用域最近注册优先」取名：chat preset 作用域可以注册同名空 section 覆盖 `timeline:planning`（以及同名 context），但这依赖 timeline 内部 section 名，属于兜底技巧，不建议作为主方案。

### 核心进路

选定「先用 profile 开关彻底消除，再视需要加插件侧兜底」：

1. 若本机各预设都不需要 CUA / Timeline：在设置页关闭 Computer Use，并在插件页停用 Timeline（等价于 `ui-cua.enabled=false`、从 profile bundles 移除 `@deepseek-ai/dsh-timeline`）。两者都影响全部预设、所有会话，但最彻底：工具 schema 和提示指引一起消失。
2. 若只想让 chat 不受影响而其他预设保留 Timeline：把 Timeline 从根 bundle 改为只挂载在目标预设（standard/ptc）里；这是配置调整，需要编辑 profile patch 并验证。
3. 若希望在 dsh-chat-mode 内加「只针对 chat」的兜底：
   - 在 `applyRestrictions` 的 deny 常量里加入五个 timeline 工具名（继承层，立刻屏蔽 schema）；
   - 同时在 `tools/pre-execute` 对 `cua_run_code` 与五个 timeline 名做 chat-only 拒绝（`cua_run_code` 只能做到这一步，工具 schema 仍可见）；
   - 用同名空 section/context 覆盖 Timeline 的全局指引（或直接不保留 timeline 开启）。
   - 这个兜底无法单独把 `cua_run_code` 从工具列表里去掉；要真正去掉必须关闭 Computer Use。只有在用户接受「屏蔽执行 + 尽量降噪」时才采用。

待用户确认是否采纳（1）的配置操作，或进入（3）的代码实施。

### 问题与解决办法

- **把 restrict 当作 cua 的隐藏手段会静默失败**：restrict 的 deny 接受任意名字、不报错，但 own 层候选不受过滤。验收要看 `Tool.listTools` / 模型请求的工具 schema，不能看 deny 是否注册成功；兜底只能用 pre-execute guard。
- **只 deny timeline 工具会留下指引**：`timeline:planning` 是无条件全局 section，模型会收到「用 timeline_tree/tasks」的指示却看不到工具；需同时用 chat 作用域同名空 section 覆盖，或直接停用 timeline 以去掉全部干扰（推荐）。
- **全局关闭影响其他预设**：Computer Use 关闭会同时去掉 ptc 的原生 cua；Timeline 关闭会去掉侧栏任务树和报告。重开即恢复；若其他预设需要，改走「把 Timeline 挂到那些 preset」的配置。
- **验证口径**：改动后需在新/现有 chat 会话里核对 `Tool.listTools` 不含这 6 个名字，并检查系统提示里没有 `Task planning with Timeline` 指引；其他预设抽查仍正常。

## 2026-12-14 续查：只在 chat 预设层过滤 cua_run_code 的旁路

### 目的与范围

- **问题**：上一轮只确认了 `tools.restrict()` 对 `cua_run_code` 无效，并据此得出「只能全局关闭 Computer Use」。本轮按用户要求，继续寻找**只在 chat 预设这一层**过滤 `cua_run_code` 的非公开/旁路手段；若确实做不到，则放弃屏蔽该工具。
- **边界**：仍属调研轮，不改插件代码、不改 profile。除读源码外，本轮用真实发行包在 `/tmp` 写了一个隔离探针（不接入线上运行时、不在仓库内），不持久化。
- **结论预告**：存在可行旁路 —— 把 `ctx.tools.setHosts()` 当作 **chat 预设作用域的可见性过滤器**；上一轮「必须全局关闭」的结论只对官方 `restrict` / `pre-execute` 路径成立，现予修正。是否实施仍待用户确认。

### 可行性

- **官方/seam 排查结果**（均无法按预设改工具 schema）：
  - `system-prompt/assemble` waterfall 的 `PromptPresentation` 只有 `sections/contexts/variables`，没有 `tools`；`assemble()` 在 waterfall 之后仍用局部常量 `tools` 返回（`dsh-system-prompt/src/index.ts`），所以不能从该 hook 删工具声明。
  - `agent/pre-step` waterfall 的 decision 只影响 messages/reject，`preStep()` 在 waterfall 之后把预先捕获的 `assembly` 与 `toolStep` 原样并入结果；`agent/request` 只改 provider/model/reasoningEffort 配置；没有可改工具表的 LLM 请求 hook。
  - `systemPrompt.tools(provider)` 只做「追加 provider」，不能删 `ToolsService` 那个 provider 已经产出的 schema；`tools.change`/`pre-execute` 都是观察/拒绝，不改变可见 schema。
  - `cuaPrograms` 只有 `release(agent)`、`releaseInputs(agent)`、`screenshotRequestTarget(image)`，不提供取消注册；它释放的是 cua 程序运行时，不是 `cua_run_code` 的工具条目。
  - 继续用 `tools.restrict({ deny: ['cua_run_code'] })` 无效（上一轮结论）。
- **可行旁路：在 chat 预设的 scope 上 `setHosts()` 一个「过滤版 host registry」**：
  - `dsh-tools/src/index.ts` 的 `selectRoot(scope)`：`const root = this.selectBaseRoot(scope); return [...scopeChainOf(scope), this.unscoped].map(key => this.hosts.get(key)).find(found => found !== undefined) ?? root`。即：从查询 scope 沿 scope 链找到的**最近 host registry** 会完全替代 root 应答 `get/getAll/execute` 的查找。
  - `ctx.tools.setHosts(registry: ToolRegistry)` 是 `ToolsService` 的公开方法（`dsh-tools/src/index.ts:512`，也出现在 `api-catalog.ts`），文档语义是「Select the execution host registry for the calling scope and the scopes below it without their own」。实现上它给 registry 调用 `include(rootsView)`，其中 `rootsView.get/getAll(viewer)` 每次都动态转调 `selectBaseRoot(viewer)`，并会把 registry 存进**调用 scope 的 key**。
  - 在 chat 预设插件（其 ctx 的 scope key 就是该 preset generation key，已有 `ctx.systemPrompt.variable` 等证据）的 `apply(ctx)` 里调用 `ctx.tools.setHosts(...)`：所有 chat Agent 的 scope 链是 `[agent, chatGenerationKey]`（`dsh-agent-loop` 在构造器 `createScope(loopCtx, this)`，preset registry 再 `bindScopeParent(agentScopeKey, generation.key)`；子 agent 经 `composeFrom` 也绑到同一 generation），所以它们的工具查找全部经过我们的 host registry。其他预设的 scope 链不含这个 chat generation key，完全不受影响。
  - `ToolStep.capture` 的 `tools.getAll(agent)`、systemPrompt 工具 provider 的 `this.getAll(scope)`（来自 ToolsService 构造器）以及 `execute()` 的 `selectRoot(input.agent)` 都会命中选择到的 host，因此「模型请求里的工具 schema」「step declarations」「直接 lookup」三处一致地被过滤，不会出现只藏 schema 但仍可执行/仍被声明的情况。
  - 实现草图（仅草案，未落代码）：
    ```js
    const hostRegistry = {
      view: undefined,
      include(view) { this.view = view; return () => { this.view = undefined } },
      getAll(scope) { return (this.view?.getAll(scope) ?? []).filter(d => d.name !== 'cua_run_code') },
      get(name, scope) { return name === 'cua_run_code' ? undefined : this.view?.get(name, scope) },
    }
    const disposeHost = ctx.tools.setHosts(hostRegistry) // 在 preset 作用域插件里调用
    ```
    `setHosts` 自己会调用 `include` 并注入它给的 `rootsView`，所以不要在 `get/getAll` 里再读 `ctx.tools`（会触发 `ToolCompositionError` / inclusion cycle）。`disposeHost` 随插件 effect 释放，即随 chat 预设修订卸载。
  - **探针验证**（真实 `@deepseek-ai/dsh-tools` 0.3.0-rc.2 + `@deepseek-ai/dsh-tools/pipeline` 的 `NativeToolRegistry` + `@deepseek-ai/dsh-scope` + `@deepseek-ai/cordis`）：搭出 `root → presetKey(chat generation) → agent` 的 scope 链，在 global 层注册 `global_tool`/`timeline_tree`，在 agent 自己层经 `createScope(agent.ctx, agent).ctx.tools.include(source)` 放入 `cua_run_code`（复刻 CUA 的 own-layer 注册）。结果：
    - `getAll(agent)` 初始为 `global_tool,timeline_tree,cua_run_code`；
    - 加 `agent.ctx.tools.restrict({ deny: ['cua_run_code'] })` 后**仍是**这三个（再次确证 restrict 对 own 层无效）；
    - 在 preset 作用域 `setHosts(hostRegistry)` 后 `getAll(agent)` 只剩 `global_tool,timeline_tree`，`get('cua_run_code', agent)` 为 `undefined`；不带 scope 的 `getAll()` 与 preset 作用域的无 scope `getAll()` 都保持原样（不含 `cua_run_code`，也没有误删别的工具）；`systemPrompt.tools` 的 provider 以 `{ scope: agent }` 求值返回的 schemas 也已不含 `cua_run_code`；
    - `disposeHost()` 后 `cua_run_code` 重新出现（说明可干净撤销，且不破坏原层数据）。
- **其他真正的私有手段（能达到但风险更高，不首选）**：
  - 直接改 `ToolsService` 的私有 `layers`：取出 agent 层 `ToolLayer.includes` 的 `AnonymousEntries`，在它的 `data: Map<symbol, ToolSource>` 里删掉提供 `cua_run_code` 的 source。能立刻从 `visible()` 消失，但绕过了注册的 effect/disposer 与 `tools/change` 通知，CUA 的 `sync` 状态仍认为该 source 已包含；预设切回等事件后可能被重新 include，需要额外的监听重做。依赖私有字段名（TS private 仅编译期），不值得。
  - 包 `ToolsService.prototype.getAll/visible/registered`（或实例方法）按 scope 过滤：需要拿到真实 instance（`ctx.tools` 是 Cordis 的 traceable proxy），会全局改所有工具查询；要自己做卸载恢复与调用去重。能做但比 `setHosts` 面更大。
  - 其余（`systemPrompt` 同名 section 覆盖、pre-execute 守卫）只能补提示文本或拦执行，不改工具 schema。
- **关于 CUA / Timeline 指引的更正**：CUA 确实在 Agent 自己层注册了 section `computer-use:dsh-cua`，Timeline 也在全局注册了 section `timeline:planning`；但 chat 的 persona 配置是 `complete: true`，`assemble()` 会把完整 section 还原为唯一 section。实测最新 chat 会话的 `system/message` 只有 persona（约 2679 字符），没有 `Task planning with Timeline`、`Use cua to observe`、`Computer Use actions`、`MCP resource servers` 等文本。**chat 中不需要再用 `system-prompt/assemble` waterfall 清空这些 section**。注意 `complete: true` 只裁剪 sections，不裁剪 systemPrompt.context / user message；Timeline 的 `timeline:state` context 和提醒仍会在会话已有任务树时出现（见下一节）。

### 核心进路

若确认实施，建议的**新选定方案**：在 `dsh-chat-mode` 的 preset 半（`preset.js` 的 `apply(ctx)`，ctx 已是 chat 预设作用域）安装上述过滤 host registry：

1. `const dispose = ctx.tools.setHosts(hostRegistry)`，`hostRegistry` 只把 `cua_run_code` 从 `getAll` 结果里滤掉、让 `get('cua_run_code')` 返回 undefined，其余全部委托 `include` 给的 roots view。不要用 restrict deny（已证伪），也不需要 agent 生命周期事件、不需要按 Agent 保存状态。
2. 因 host registry 的作用域是 preset generation key，天然只影响该 chat 预设下的所有 Agent（含 composeFrom 继承该 preset 的子 agent），不影响 standard/ptc 或未用 preset 的 Agent；不改变 CUA provider 自身状态。`dispose` 随插件 effect 在预设卸载/重载时释放。
3. 不需要 `system-prompt/assemble` waterfall：chat persona 的 `complete: true` 已经把额外 section 压掉（chat 日志验证）。但 `complete` 不裁剪 context / user message：若某个旧 chat 会话已经建过 Timeline 树，`timeline:state` context 与提醒仍可能注入；新会话无树时没有该文本（本轮不扩大处理范围，仅记录边界）。
4. 与上一轮方案并存：Timeline 那五个工具仍可用 `restrict` deny（继承层有效）；也可统一由该 host registry 按名字过滤，二选一但不要漏指引。

**为什么不是「放弃屏蔽」**：能从预设层做到——`setHosts` 是公开方法、scope 链选择语义在源码/文档中明确，且探针验证了过滤后 `getAll/get` 与工具 provider 效果。只是它借用了为「执行主机」设计的 seam，属于**非预期用法/半私有**，且有以下边界：

- **单例冲突**：`setHosts` 每个 scope 只能一个 host registry（「Only one tool host registry may be set in each scope」）。目前 desktop profile 未启用 `@deepseek-ai/dsh-tool-exec-host`（`@deepseek-ai/dsh-client-ui-exec-host` 不在 profile bundles，base/web/desktop patch 里也无 exec-host 行），所以 chat generation 作用域是空的。若用户以后启用 Execution Host（它在根作用域 `ctx.tools.setHosts`），根 host 会被更近的 chat 预设 host **遮住**（`selectRoot` 只取最近 host，`selectBaseRoot` 又绕过 host 层），chat 会话会失去 exec-host 的 `resolveHost` 重写；同一 preset 作用域另有插件 `setHosts` 则会直接抛错。实施前需决定：遇到该插件时放弃过滤 / 用私有 `hosts` 链组合，或在 README 写明互斥。
- 过滤依赖 name 字符串 `cua_run_code`；上游改程序工具名或改 host/root 语义时需适配。
- `knownNames`（`ToolsService` 传给 systemPrompt 的「限制前名字全集」）仍含 `cua_run_code`，所以 `toolOrder` 校验不受影响；模型可见 schemas 与 step declarations 已过滤（探针的 provider 调用只验证 schemas，toolOrder 一部分据源码）。
- 验收必须看 chat 会话最终 `Tool.listTools` / 模型请求 tools 过滤正确，其它预设工具列表不变；系统提示无需变化（chat 的 `complete: true` 已只保留 persona，日志验证没有 CUA/Timeline/MCP 指引）；还要复测 chat 切到别的预设再切回、子 agent、预设重载后仍生效，以及启用 Execution Host 时的表现。`cua_run_code` 的 `ptc-mode` fresh-environment 提醒由 `dsh-tool-registry-ptc` 在 `agent/pre-step` 按 `entry.visible(agent)` 注入，host 过滤后 `ctx.tools.getAll(agent)` 不含该 entry，visible 为 false，提醒也应消失（源码推理）。

### 问题与解决办法

- **上一轮「无解」的修正**：那是针对 `restrict`/`pre-execute`/systemPrompt hooks 的结论；本轮的 `setHosts` 过滤是有效旁路，故不按「放弃屏蔽 cua_run_code」处理，方案转为「待确认实施 preset 作用域 host 过滤」。
- **不需要额外清 section**：最初以为要清 `computer-use:dsh-cua`，但 chat persona 的 `complete: true` 已令 `assemble()` 只返回完整 section（chat 会话 `system/message` 实测没有 CUA / Timeline / MCP 指引）。仍可能出现的只有 context / user message 型输入：无树的 chat 会话不受 Timeline context 影响；若旧会话已有任务树需另行处理。
- **不能绕过 `ctx.tools` 守卫**：host registry 的 `get/getAll` 必须只使用 `include(rootsView)` 提供的 view；若在其中调用 `ctx.tools.*` 会触发 `callRoot`/inclusion cycle 限制。`setHosts` 自身会做 `resolveToolList(registry.getAll(scope))` 探针，行为要保证其可调用。
- **未实施**：本轮只更新调研记录，未改 `preset.js`、未改 profile；`/tmp` 探针不留仓库产物。若用户确认，再按两阶段规则进入实现（预计改 `preset.js` 与对应 tests/README/版本号，并补运行期验证）。

# chat 预设对其它 Host 固定注入工具的裁剪调查

## 2026-12-14 调查：此前“无法门控”的 Host 工具哪些应一并过滤

### 目的与范围

- **问题**：此前 README 把 `list_mcp_resources`、`list_mcp_resource_templates`、`read_mcp_resource`、`load_workspace_dependencies`、`working_directory` 称为「Host 始终注入、插件无法门控」，永久排除在设置页候选之外。现在已知 `ctx.tools.setHosts()` 的预设作用域过滤器能按名字隐藏几乎任何来源的工具，需要用同一手段收口这些工具。
- **目标**：逐个核对它们与 chat 对话模式的需求和已提供功能是否相关，列出后续实施轮需一并过滤的名字，以及需要改动的既有说明/测试。
- **边界**：仍是调研轮，不改 `preset.js` / `config.js` / profile。

### 可行性

- **chat 实际工具清单（运行期证据）**：
  - 最新 chat 会话 `session-f832bc0e-40b1-44d9-8a3d-0389f7ae3698`（2026-12-14 22:16 本地）的 `request/header.tools` 共 16 个：`ask_user_question`、`cua_run_code`、`glob`、`grep`、`list_mcp_resource_templates`、`list_mcp_resources`、`load_workspace_dependencies`、`read`、`read_image`、`read_mcp_resource`、`timeline_pull`、`timeline_read`、`timeline_reply`、`timeline_tasks`、`timeline_tree`、`web_fetch`。
  - 其中 chat 自身声明的合法工具 6 个：`ask_user_question`、`glob`、`grep`、`read`、`read_image`、`web_fetch`（默认未启用任何包时的基线）。待过滤 10 个 = `cua_run_code` + 5 个 timeline 工具 + 3 个 MCP 资源工具 + `load_workspace_dependencies`。
  - 历史对照（扫描全部 chat 会话的最新 request/header）：2026-11-24 至 12-09 的 chat 会话都是 11 个工具，比现在多 `working_directory`；2026-12-13 与 12-14 的会话（0.3.0 的 DSH）是上述 16 个，**`working_directory` 已不在其中**。全量 DSH `src` 里也搜不到作为工具名的 `working_directory` 字面量；`dsh-working-directory` 现在只提供 service，`dsh-working-directory-context` 只提供 `Current working directory: ...` 的 runtime context（不是工具）。因此它是旧版（≤0.2.2）遗留的清单项，0.3.0-rc.2 没有可过滤的对象；实施时顺手从 `ALWAYS_INJECTED_TOOL_NAMES`、README 与测试夹具里删掉该名字/说明即可。
- **3 个 MCP 资源工具（`list_mcp_resources`、`list_mcp_resource_templates`、`read_mcp_resource`）**：
  - 来源：`@deepseek-ai/dsh-mcp-resources` 在某个作用域存在任一 MCP resource provider 时注册三个共享工具（`src/index.ts` 的 `register()`/`registerTools()`，`src/tools.ts`）。它们不是 preset 声明的插件，而由 Host 侧 MCP 连接挂载。
  - 为什么 chat 里会有：`@local/dsh-wolfram-mcp` 被列入 profile bundles，启动即通过 `ctx.mcpManager.register()` 注册 `WolframLanguage` MCP server（`~/.dsh/dsh-wolfram-mcp/state.json` 可证）；该 server 的 resource provider 让这三个共享工具出现。即使 chat 的 Wolfram 自定义包 **未启用**（request/header 没有 `mcp__WolframLanguage__*` 工具），三个资源工具仍在——因为它们不属于前缀包 `mcp__WolframLanguage__`，也不在 chat 的 `ALWAYS_INJECTED_TOOL_NAMES` 里参与 deny，而是固定注入。
  - 与 chat 功能的关系：chat 的已提供能力（对话、按需 read/read_image/glob/grep、web_fetch、可选 web_search、可选 Shell、可选自定义包）都不消费 MCP resources；设置页也不把它们归入任何包（事实上 `config.js` 的 `ALWAYS_INJECTED_TOOL_NAMES` 明确拒绝）。它们额外授予「按 server 浏览/读取 MCP 资源」的能力，且不随 Wolfram 包开关变化，与包状态不一致。
  - 判定：**与 chat 对话模式需求/已提供功能无关，后续实施轮一并过滤**。过滤后 chat 的 MCP 资源浏览能力消失；如未来需要，应设计成按自定义包启用的可选能力，而不是固定注入。
- **`load_workspace_dependencies`**：
  - 来源：`@deepseek-ai/dsh-tool-workspace-dependencies` 作为 dsh-web-app 根级插件，在 desktop 且 `DSH_PRIMARY_RUNTIME` 存在时启用，`src/index.ts` 的 `apply()` 用 `ctx.tools.register` 注册该工具（global 层）。工具描述说明它返回打包的 Python/Node 目录和发行版版本（numpy、pandas、python-docx、python-pptx、openpyxl、Pillow、lxml、XlsxWriter 等），供 Office 文件处理等任务使用。
  - chat 的组合没有挂 Office 工具、`write`/`edit`/`apply_patch`，也不挂 `skill-filesystem`；`skill` 默认被 deny（该 chat header 也没有 `skill`）。工具的既有用途（Office / 代码工作区的打包依赖）不在 chat 的已提供功能里；chat persona 也明确默认不巡检工程。
  - 判定：**无关，后续实施轮一并过滤**。即使 chat 启用了 Shell 命令，用户拿不到打包 Python 环境路径；这是 chat 未宣传的能力，可接受；需要时可切到 standard，或将来把该名字做成可配置包（现在仍固定排除）。
- **`working_directory`**：0.3.0-rc.2 已无此工具（见上），**不加入过滤名单**；只需清理过时文档/常量/测试。
- **证据补充：chat 的 `complete: true` 已抑制 section 型提示**：chat 会话的 `system/message` 只有 persona（约 2679 字符），不含 `MCP resource servers`、`Task planning with Timeline`、`Use cua to observe` 等文本；所以这些固定工具被过滤后无需再走 `system-prompt/assemble` 清理提示。`complete` 只裁剪 sections：`timeline:state` context、Timeline reminder 或 `ptc-mode` 的 fresh-environment 用户消息不在其内。
  - `ptc-mode` reminder：chat session 的 user message 中有 `This session has a fresh persistent PTC environment for cua_run_code ...`（`source.kind = 'ptc-mode'`）。由 `dsh-tool-registry-ptc/src/ptc.ts` 的 run-code transport 在 `agent/pre-step` 里按 `entry.visible(agent)` 注入；`visible` 用 `ctx.tools.getAll(agent).some(root => root === entry)` 判断。host 过滤后 `getAll(agent)` 不含该 entry → visible=false → 该 reminder 也不再出现（源码推理，未做线上探针）。
  - Timeline 的 `timeline:state` context / 提醒条件包含 `owns(agent)` 和存储里有未完成任务；新 chat 会话无树时不会出现。若旧 chat 会话已经建过任务树（利用此前泄露的 timeline 工具），过滤工具后仍可能收到其 context/提醒——这是 timeline 自身的 context 而非工具 schema，需另行评估（本轮不扩大处理范围）。

### 核心进路

后续实施轮统一在 chat 预设作用域的 host registry 过滤器里按名字过滤，建议的完整名单（10 个）：

- 既有计划：`cua_run_code`、`timeline_tree`、`timeline_tasks`、`timeline_pull`、`timeline_read`、`timeline_reply`
- 本次追加：`list_mcp_resources`、`list_mcp_resource_templates`、`read_mcp_resource`、`load_workspace_dependencies`

配套修改（实施轮再做）：

1. 名单作为常量集中放在 `preset.js` / `config.js` 可共享处；`ALWAYS_INJECTED_TOOL_NAMES` 保留「设置页候选永久排除 + 配置校验拒绝」语义，但更新注释与 README：不再说「Host 无法门控」，改为「chat 预设固定过滤的 Host 注入工具」。删除 `working_directory`。
2. `README.md` 三处相关表格/段落（候选排除、适用范围边界、行为摘要）改为陈述实际过滤行为：固定注入工具不在候选、也不能通过自定义包启用；过滤后模型工具清单只剩 6 个合法工具（或加用户启用的包）。
3. 测试同步：`scripts/host-contract.mjs` 的假工具清单/断言（含 `working_directory` 的假工具）与 `scripts/test.mjs` 对 `ALWAYS_INJECTED_TOOL_NAMES` 的期望；为 10 个名字增加 host 过滤后的工具清单断言。
4. 验证：chat 会话最终 `request/header.tools` 只剩合法 6 个名字（默认无包），无 `ptc-mode` cua reminder；其他预设（standard/ptc）工具清单不变；无树的新 chat 会话没有 Timeline state/reminder；旧树会话的边界另行确认。

### 问题与解决办法

- **可能误伤真实需求**：这三个 MCP 资源工具和 `load_workspace_dependencies` 在标准/代码模式仍有用（MCP 文档访问、Office/Python 环境）；我们只在 chat 预设作用域过滤，不影响其他预设。如果用户以后想让 chat 也能用，再作为可选自定义包接入。
- **不要只过滤工具名而漏提示**：`complete: true` 已处理 sections；`ptc-mode` reminder 按 `entry.visible` 自动消失；`mcp-resource-servers` 的 section 已被 complete 抑制。Timeline 的 context/reminder 是例外，按上面的边界另行观察。
- **`working_directory` 不是当前工具**：历史会话/README/测试仍可能引用它；实施时一起清理，避免把它加入无意义的过滤名单。
- **本轮未改代码**：调研结论与实施名单已记录在此，等待用户确认后再进入实施轮。

# 实施：chat 预设过滤 Host 注入工具与上下文

## 2026-12-14 实施 Host 工具过滤（v1.10.0）

### 目的与范围

- 按前两章的调研结论实施：在 **chat 预设作用域**隐藏 10 个 Host 注入工具，并把可关联的自动上下文一并收口。不改 profile，不影响 standard/ptc 等其他预设。
- 改动文件：`config.js`、`preset.js`、`README.md`、`scripts/test.mjs`、`scripts/host-contract.mjs`、`package.json`。

### 可行性（实际落地）

- **工具过滤**：`config.js` 的 `ALWAYS_INJECTED_TOOL_NAMES` 更新为 10 个名字（加入 `cua_run_code` 与 5 个 `timeline_*`，去掉 0.3 已不存在的 `working_directory`）。该常量同时驱动设置页候选排除与配置校验，所以这 10 个名字不会再出现在候选列表，也不能写进自定义包。
- `preset.js` 新增 `createChatHostFilter()`：通过公开的 `ctx.tools.setHosts(...)` 在 **chat 预设插件 ctx（generation scope）** 安装 host registry；其 `include(rootsView)` 接收 `setHosts` 给的动态 roots view，`getAll(scope)` 过滤名字、`get(name, scope)` 对被过滤名字返回 undefined，其余委托 view。`register()` 抛出说明性错误（不拥有工具）。`apply(ctx)` 开头安装；若同作用域已有 host registry，`setHosts` 抛错被捕获并 `warn`，不阻断其余聊天模式逻辑。
- **上下文过滤**：
  - chat 的 persona `complete: true` 已经压掉所有额外 system prompt section，因此**没有**添加 section 清理。
  - `ctx.on('system-prompt/assemble', ...)`：在收到 chat 作用域的 assembly 时从 `contexts` 中移除 `timeline:state` 与 `timeline:maintenance`（Timeline 的两个 runtime context）；其他 context（如 `working-directory:current`）保留。
  - `agent/pre-step`：对 `next()` 返回的 `decision.messages` 过滤 `source.kind === 'timeline-priority'` 的 Timeline 自动 P0 通知；普通 user/tool 消息不变。`cua_run_code` 的 `ptc-mode` fresh-environment 提醒不直接过滤，由 `entry.visible(agent)`（过滤后的 `ctx.tools.getAll(agent)`）判定后自动消失。
- **未使用任何非公开通路**：没有改 ToolsService 的私有 `layers`、没有 patch 原型方法；全部走 `setHosts` 与 `system-prompt/assemble` / `agent/pre-step` 等公开接口。
- 测试：`scripts/test.mjs` 的 harness 增加按 scope 生效的 `setHosts` 桩，并新增三组断言（22：10 个名字在 scoped `get`/`getAll` 中均消失、无 scope 发现视图不受影响、restrict 仍只针对包；23：assembly 过滤两个 timeline context 但保留 working-directory；24：pre-step 过滤 timeline-priority 消息）。`scripts/host-contract.mjs` 的假工具清单/ alwaysInjected 数组改为使用 `config.ALWAYS_INJECTED_TOOL_NAMES`（含新增 6 个名字，去掉 working_directory）。
- 文档/版本：`README.md` 更新候选排除说明、工具按需启用工作原理（含 Host 过滤与上下文收口）、边界（`setHosts` 与 Execution Host 的互斥/遮罩说明）、行为表；README Harness 版本声明改为 `0.3.0-rc.2`；插件版本 `1.9.0` → `1.10.0`。

### 核心进路（与预期的不同）

- 没有把 `timeline_*` 改用 `restrict({ deny })`，而是与 `cua_run_code`、MCP resource 工具、`load_workspace_dependencies` 统一由 preset 级 host registry 过滤——同一名单、同一机制，模型 schema / step declarations / lookup 一致。
- 没有添加 `system-prompt/assemble` 的 section 清理（上一轮曾设想清 `computer-use:dsh-cua` / `timeline:planning`）：chat 的 `complete: true` 已经在最终输出只保留 persona，实测 session `system/message` 中没有这些文本；只对 `complete` 不覆盖的 context 做了清理。
- 没有把 `working_directory` 纳入过滤名单：0.3 已无此工具；仅清理常量/README/测试中的过时项。
- 未过滤 Timeline 手动操作产生的 user 消息（import/remove/control 的 source.kind 为 generic user）与用户主动的 `/timeline` 命令；这些是用户操作反馈，不是自动上下文注入。Timeline 的 `timeline-priority` 自动提示是唯一自动 user message 来源，已过滤。

### 问题与解决办法

- **测试桩**：`ctx.tools.setHosts` 原本不在逻辑测试 harness 中；加入带 scope 的桩（`scope !== undefined` 时走 host registry），并让 `include(rootsView)` 调用记录在 harness 中；host-contract 只测 Host 半无需 `setHosts`。
- **冲突处理**：`setHosts` 每个 scope 只能一个 host registry。当前 desktop 未启用 `@deepseek-ai/dsh-tool-exec-host`；若以后启用 Execution Host，根级 host 会被更近的 chat 预设 host 遮住（chat 失去 exec-host 的 `resolveHost` 重写）；同一 preset 作用域若已有 host，会抛错并被 warn，只失去 Host 过滤、其余聊天功能不受影响。此边界已写入 README。
- **验证结果**：`npm test`（`scripts/test.mjs` + `scripts/client-test.mjs`）通过；`npm run build` 通过全部 verify 检查（含 host-contract、清单契约与构建系统一致性）。未做运行期验证：DSH 当前加载的是修改前的模块，需要重启/重载 DSH 后在新的 chat 会话核对 `request/header.tools` 是否只剩合法 6 个工具（默认无包）、`ptc-mode` reminder 与 Timeline context 是否消失；该项按重启规范留给用户重启后确认。

## 2026-12-14 运行期验证：重启后再查 chat 会话

### 目的与范围

- 用户已重启 DSH 并新建 chat 会话 `session-0f709dfb-0eef-406c-8e06-b58bb10109b9`。本轮只读取该会话的 `session.v4.jsonl.zstd` 核对工具与上下文结果，不改代码。

### 可行性

- 会话首行 `agentPreset: "chat"`；唯一一次 `request/header`（seq 12，UTC 15:02:29）的 `tools` 只有 6 个名字：`ask_user_question`、`glob`、`grep`、`read`、`read_image`、`web_fetch`。10 个固定过滤名字（`cua_run_code`、5 个 `timeline_*`、3 个 MCP 资源工具、`load_workspace_dependencies`）均不在其中。
- 该会话的 `system/message` 中搜不到 `Timeline`、`Computer Use`、`cua`、`list_mcp`、`load_workspace_dependencies`、`MCP resource` 等文本（persona 的 `complete: true` 生效）。
- user message 的 runtime context sections 只有 `working-directory:current`、`sandbox:policy`、`approval:policy`、`harness:source`、`app:web-surface`、`time-context`；无 `timeline:state` / `timeline:maintenance`。4 条 user message 的来源为 `user`、`runtime-context`、`skill-catalog`、`time-context`，没有 `ptc-mode` fresh-environment reminder，也没有 `timeline-priority` 消息；整个会话文件搜不到这些名字。
- 反面对照：同一进程里当前会话（preset `cordis`，`session-c3fb9f54-…`）重启后的最新 `request/header` 仍有 49 个工具，含 `cua_run_code` 与 5 个 `timeline_*`、MCP 资源工具、`load_workspace_dependencies`。说明过滤只在 chat 预设的 scope 生效，standard/cordis 等其他预设未受影响。

### 核心进路

- 无需额外代码改动：运行期行为与 `setHosts` 过滤 + context/pre-step 收口的预期一致，本任务闭环。

### 问题与解决办法

- 仍存在的 `skill-catalog` reminder 属既有技能目录机制（skill 工具默认被 chat deny），与本轮 10 个 Host 工具及其上下文无关，未在本任务中处理。
- `npm test` / `npm run build` 的结果已在上一节记录；本轮只做会话文件核对与文档回填。

# 设置页说明修正与 Wolfram MCP 独立性验证

## 2026-12-15 修正设置页文案并验证 MCP 资源工具与 Wolfram 工具互不影响

### 目的与范围

- **已知问题**：设置页 Chat Mode 工具配置的 `settings.builtinNote` 仍写着「Host 始终注入的 MCP 资源、工作区依赖与工作目录工具也不在候选中」，与当前「这些 Host 注入工具已被固定过滤、始终不可用」的行为不符。
- **潜在问题**：验证固定过滤三个 MCP resource 工具是否影响 Wolfram 包通过 MCP 提供的 `mcp__WolframLanguage__*` 工具的发现、可见与提供能力；据此决定是否放行部分工具（不做动态放行设计）。
- **边界**：只改设置页文案与测试，不改过滤名单（除非验证表明有依赖）；不改 profile。

### 可行性

- **设置页文案位置**：`client.js` 的 zh 与 en 字典各有一处 `settings.builtinNote`；`locale/*.json` 没有该 key。中文改为：
  - `内置工具（read、read_image、glob、grep、web_fetch、ask_user_question、Shell 命令、联网搜索）由代码固定，不在此页管理；部分 Host 注入工具已被静默过滤，将始终不可用。`
  - 英文同步为 `... Some Host-injected tools have been silently filtered out and will always be unavailable.`
  - `scripts/client-test.mjs` 新增 zh/en 文案断言。
- **Wolfram 依赖验证（结论：无依赖，无需放行）**：
  - 源码：`@deepseek-ai/dsh-mcp-client/src/index.ts` 的 `startConnection()` 在主路径中直接调用 `syncTools()`，`status.register()` → `ctx.tools.register(definition)` 注册 MCP 工具，完全不读取 `mcpResources`；`registerServerContext()` 中的 `ctx.inject(['mcpResources'], ...)` 只是把 `connection.resources` 注册为资源提供方，并另注册 server instructions section。全 DSH `src` 搜索三个资源工具名只命中 `@deepseek-ai/dsh-mcp-resources` 自身的定义；`dsh-wolfram-mcp` 也没有引用这三个名字或 `mcpResources`，它只通过 `mcpManager.register()` 注册 MCP server。
  - 过滤名单不含 `mcp__WolframLanguage__*`；`preset.js` 的 `globalToolNames()` 调用无 scope 的 `ctx.tools.getAll()`（unscoped 根视图），不经过 preset 作用域 host registry，所以设置页/工具菜单中的 Wolfram 可用性判定不受过滤影响。
  - 单测（`scripts/test.mjs` 新增断言）：host filter 生效后，`h.agent.ctx.tools.getAll(h.agent)` 仍包含 `mcp__WolframLanguage__WolframLanguageEvaluator`；unscoped 发现视图也仍然包含它。
  - 用真实 `@deepseek-ai/dsh-tools` 0.3.0-rc.2 的 `ToolsService` + `NativeToolRegistry` 做的 `/tmp` 隔离探针：在 preset 作用域 `setHosts` 过滤全部 10 个名字，并注册一个全局 `mcp__WolframLanguage__WolframLanguageEvaluator`；`getAll(agent)` 返回 `mcp__WolframLanguage__WolframLanguageEvaluator, keep_me`，`get(wolframName, agent)` 正常返回，`get('list_mcp_resources', agent)` 为 undefined；unscoped `getAll()` 仍同时包含 Wolfram 工具与 `list_mcp_resources`。说明资源工具可见性与 Wolfram MCP 工具是两条独立的工具注册/发现路径。
- **决定**：不恢复/放行三个 MCP resource 工具中的任何一个；`mcp__WolframLanguage__*` 不受影响，无需额外放行。

### 核心进路

- 仅修改 `client.js` 的 zh/en `settings.builtinNote` 文案与 `scripts/client-test.mjs` 断言；过滤名单、preset 过滤逻辑不变。
- 版本 `1.10.0` → `1.10.1`（UI 文案修正）；README 的 Harness 版本声明仍为 `0.3.0-rc.2`（沿用同一目标版本）。

### 问题与解决办法

- 「`working_directory` 工具」已不是 0.3 的工具，新文案不再列举具体名字，避免继续漂移。
- 验证方式为源码 + 单测 + 真实包隔离探针，没有新建带 Wolfram 的 chat 会话做端到端调用；从注册路径看过滤只影响 `ToolsService` 的 scoped 视图，不会改动 mcp-client 连接、`ctx.tools.register` 注册或 Wolfram 可用性判定。
- 验证：`npm test` 通过；`npm run build` 全部 verify 检查通过。客户端文案修改需刷新页面（或重启后加载新客户端模块）才可见。

# skill-catalog 的 skills 工具包门控修复

## 2026-12-15 调查并恢复 skill-catalog 门控（v1.10.2）

### 目的与范围

- **问题**：预期只有启用声明 `skills: true` 的工具包后才向上下文注入 `skill-catalog`，但示例会话 `session-5cce20c5-91f4-4a4d-ba2b-221cb776254d` 的 `request/header.tools` 只有 6 个内置工具（`ask_user_question`、`glob`、`grep`、`read`、`read_image`、`web_fetch`），没有 `mcp__WolframLanguage__*` 也没有 `skill`，仍在 `user/message` seq 11 注入了 `source.kind === 'skill-catalog'` 的目录（`office` + 4 个 `wolfram-*`）。
- **目标**：查明是插件逻辑、上游行为变化还是旧文档误记；恢复「任一已启用且未隐藏、配置了 `skills: true` 的自定义包存在时才注入目录」的预期行为，并让 README/测试与真实行为一致。
- **边界**：只改 `dsh-chat-mode` 的 `preset.js`、测试、README 与本文件；不改 DSH 安装包、profile、`dsh-tool-skill`/`dsh-skill` 包、技能注册表与全局技能内容。保留既有的 `skill` 工具 restrict、guidance、`/name` 显式技能调用路径与其它工具门控。用户本轮已直接要求恢复行为，按阶段二直接实施并回填。

### 可行性

- **示例会话事实**：会话首行 `agentPreset: "chat"`；唯一 `request/header` 的 6 个工具和唯一 `skill-catalog` 如题所述；日志无任何 `command/run` / `command/done`，所以 `chatMode.custom` 为空（Wolfram 工具包未启用）。`~/.dsh/dsh-chat-mode/tools.json` 中的 `wolfram.skills: true` 只是能力声明，不等于会话启用了该包。会话日志只有 `user/message seq 11` 的目录来源与正文，`system/message` 没有平台技能说明——与 `skillsEnabled(state, packs) === false`、但上游仍发布目录的现象一致。
- **DSH 0.3.0-rc.2 上游实现（当前实际行为）**：`@deepseek-ai/dsh-tool-skill/src/index.ts` 的 `apply()` 先 `ctx.tools.register(skillTool)`，再注册 `agent/pre-step` 的目录 listener；该 listener 直接 `ctx.skills.snapshot(lookup)` 并构造/追加 `skill-catalog`，**完全不读 `ctx.tools` 或 `skillTool` 的可见性**。源码注释明说“The listener shares the tool's registration scope: every Agent under it receives the catalog, including one whose scope restricts or shadows the tool.”；其 README「Known Limitations and Deferred Work」也写明 “The catalog follows the registration, not the tool the model can call — an Agent whose scope restricts `skill`, or registers a different `skill`, still receives this plugin's catalog”。因此 chat 的 `tools.restrict({ deny: ['skill'] })` 只隐藏 `skill` schema，不能阻止目录注入。
- **与旧版的行为差异（澄清文档责任）**：npm 上 `@deepseek-ai/dsh-tool-skill@0.2.2-rc.5` 的 `apply()` 在目录 listener 中用 `const toolVisible = ctx.tools.get(skillTool.name, agent) === skillTool`，不可见时令 snapshot 为 `{ skills: [], complete: true }`，并追加空目录替换；其 README 写的是 “When the skill tool is visible”。0.2.2-rc.5 的 `FEASIBILITY`（原技能门控实施与运行时验证）据此记录了 restrict 可隐藏目录，且在 `skills:false` 会话实测没有目录。**结论：旧文档当时与旧上游一致，不是凭空误记；根因是 DSH 0.3.0-rc.2 改成按注册作用域发布后，插件代码与 README 都没有适配**。当前 `dsh-tool-skill` 的 `apply()` 旧 docstring 仍残留 “visibility-matched … restriction … removes both” 的表述，但实际 listener 与 README Known Limitations 已明确相反，应以实现与会话证据为准。
- **可选接缝**：`dsh-tool-skill` 没有按会话开关目录的 config（`excludedSkills` 只是静态名单）；`ctx.skills` 按 scope 合并 provider，没有“本 Agent 为空”的减法 API；`tool-skill` 是 preset 共享插件，不能按会话动态挂载/卸载。**选定**在 chat-mode 的 `agent/pre-step` 最外层过滤 `decision.messages`：`dsh-agent-loop/src/agent.ts` 的 `step()` 会把 `enter` 决策的 messages 逐条 `session.append('user/message', …, { surfaceOp: 'append' })`，在返回决策前过滤即可阻止注入与持久化。
- **监听顺序约束**：`@deepseek-ai/cordis/src/events.ts` 的 `waterfall` 按 hooks 数组顺序由外向内包装（首个 listener 最外层）；`ctx.on(..., { prepend: true })` 通过 `unshift` 排到最前。`tool-skill` 在 `cordis.patch.yml` 的 preset `plugins` 中排在 `chat-mode` 之前，且它先注册 listener；chat-mode 若用普通 `ctx.on` 就位于内层，`next()` 后过滤后的 decision 会被外层 `tool-skill` 重新加回目录。用真实 Cordis 4.2.0 的 `/tmp` 探针确认：prepend 的 listener 在外层先 before，再进入已注册 listener，返回后可移除其刚加的目录。
- **关闭后的旧目录收口**：0.3 的 `tool-skill` 不再自行发空目录替换；若只在未启用时过滤新消息，会话历史中已持久化的旧非空目录仍会留在模型上下文。计划沿用旧版语义：仅当 `session.surface.nodes` 中最新可见的 `skill-catalog` 记录 `entries.length > 0` 时，追加一条 `source: { kind: 'skill-catalog', form: 'catalog', update: true, entries: [] }` 的空目录替换（正文模板与 `tool-skill` 0.3.0-rc.2 的空替换一致）。扫描用非弃用的异步 `session.readEvents()` 与 `session.surface.nodes`，不调用 `snapshotEvents()`/`eventAt()`；空替换写入后下次扫描看到最新目录为空，不会重复。

### 核心进路

- `preset.js`：新增 `SKILL_CATALOG_SOURCE`、`latestVisibleSkillCatalogHasEntries(session)`（异步读可见事件）与 `retireSkillCatalogMessage()`（仿 `dsh-tool-skill` 的空替换消息，`randomUUID()` 生成 `MessageId`，只写普通 `user/message` 决策，不追加自定义 Session 事件）；把现有 `agent/pre-step` listener 的注册改为 `{ prepend: true }` 以包住 `tool-skill`。`await next()` 后若 `!skillsEnabled(stateOf(agent.session), allPacks())`：过滤 `source.kind === 'skill-catalog'` 的决策消息；若此前有可见的非空目录，则追加一条空目录替换。启用时保留 `tool-skill` 原样生成的目录。原有 Timeline 过滤、权限/restriction 逻辑不变；无变化时仍返回原 decision。
- **不选**：改写 `tool-skill` 源码或 patch 安装包、用 `system-prompt/assemble` 清提示（目录是 user message，不在 sections/contexts）、只靠 `restrict`（已证无效）、或用静态 `excludedSkills` 排除（不能随会话状态切换）。测试桩改为支持 `session.seq`、`session.surface.nodes` 与 `readEvents()`，新增第 25 组断言：prepend 选项；默认关闭时丢弃 `next()` 注入的目录；启用 Wolfram 后保留；关闭后仅追加一次 `update:true, entries:[]` 的替换且后续不再注入；隐藏 skills 包同样收口。**实际与计划的差异**：实现顺序与上述一致，无须改 `cordis.patch.yml`/`config.js`/`client.js`/宿主版本。
- 文档与版本：`README.md` 修正「restriction 隐藏目录」的旧说法（工作原理、边界、故障排查、版本契约表；同时把此前停留在 `1.8.1` 的插件版本行更新为 `1.10.2`），说明 `prepend` 门控与空目录替换；`package.json` `1.10.1` → `1.10.2`（BUG 修复，不改 DSH peer 范围）。

### 问题与解决办法

- **最外层顺序是修复的关键**：单纯在既有 pre-step listener 里加过滤会被已注册的 `tool-skill` 再补回目录；必须 `prepend: true` 并在 `next()` 之后过滤。已用 Cordis 源码与真实 Cordis 4.2.0 waterfall 探针确认。
- **旧目录残留**：只过滤新注入不足以让关闭后的模型不再看到旧名字，故在可见非空目录之后追加一次空替换；历史事件不回写。未发布过目录（默认未启用）的会话不会产生任何 `skill-catalog`；从启用切到关闭/隐藏时只会产生一条 `entries: []` 的替换，之后不再产生目录消息。
- **API 兼容与容错**：读取会话用 `readEvents()` + `surface.nodes`（避免同步弃用 API）；读失败/缺少 API 时 helper 返回 false 且不影响 step。空替换模板与上游 0.3.0-rc.2 对齐，升级 DSH 后需复核模板与 `skill-catalog` source 形状；`/name` 显式调用是 `skill-invocation` source，不是 `skill-catalog`，不纳入本次目录门控（与旧版行为一致）。
- **验证**：`node scripts/test.mjs`、`npm test`（逻辑 + client smoke）通过；`npm run build` 全部 verify 检查通过（layout/deps/manifest/parse/tests/host-contract/构建系统一致性）；`node --check preset.js` 与 `git diff --check` 通过。**运行期验证待做**：DSH 当前进程加载的是旧版 preset 模块，必须重启 DSH 后新建 Chat 会话，核对默认未启用 Wolfram 时没有 `skill-catalog` 且 `skill` 不在 tools；启用后目录出现；关闭后仅出现一次空目录替换。按 `AGENTS.md` 4.2，本轮先完成文档/构建/本地提交并在交付时提示重启，不自行重启 DSH。

## 2026-12-15 运行期验证：重启后新 chat 会话

### 目的与范围

- 用户已重启 DSH，并新建 chat 会话 `session-f3377f31-5aad-48bf-9557-cd3f14c7d3d7`，实际走通「默认关闭 → 启用 Wolfram → 加载技能并验证计算 → 关闭 → 继续对话」路径。本轮只读会话日志补做运行期验证，不改代码与配置。

### 可行性

- **会话**：`~/.dsh/sessions/--Users-hanluica-Documents-deepseek-harness-chat-mode--/session-f3377f31-5aad-48bf-9557-cd3f14c7d3d7/session.v4.jsonl.zstd`，首行 `agentPreset: "chat"`，83 条事件、3 个 turn、7 个 step；两条命令事件 `seq 22/23 chat-tools wolfram on` 与 `seq 64/65 chat-tools wolfram off` 均为 `success`。
- **默认关闭（turn 1）**：`seq 12 request/header` 只有 6 个工具 `ask_user_question`、`glob`、`grep`、`read`、`read_image`、`web_fetch`（无 `skill`、无 `mcp__WolframLanguage__*`）；`seq 8 system/message` 无 Wolfram guidance、无技能目录平台说明；`seq 9–11` 的 user message 来源只有 `user`、`runtime-context`、`time-context`，没有 `skill-catalog`。此前默认注入的缺陷未再出现。
- **启用 Wolfram（turn 2）**：`seq 23` 命令成功后，`seq 28 system/message` 含 Wolfram guidance 与「技能目录（skill catalog）」平台说明；`seq 30 user/message` 的 `source.kind` 为 `skill-catalog`，`entries` 为 5 个技能（`office`、`wolfram-debugging`、`wolfram-language`、`wolfram-notebooks`、`wolfram-paclets`），无 `update`/`incomplete`；`seq 31 request/header` 有 14 个工具（新增 7 个 `mcp__WolframLanguage__*` 与 `skill`）；`seq 38` 调用 `skill {"name":"wolfram-language"}`，`seq 39` 返回非错误的 `<skill_content name="wolfram-language">`；`seq 44/50/56` 三次 Wolfram 工具调用均成功，验证路径正常。
- **关闭后（turn 3）**：`seq 64/65` 关闭成功后，`seq 70 system/message` 不再含 Wolfram guidance 或技能目录平台说明；`seq 72 user/message` 为 `source.kind: "skill-catalog"`、`update: true`、`entries: []` 的空目录替换（正文含「No skills are currently available through the skill tool…」与停用旧名的说明）；`seq 73 request/header` 回到 6 个内置工具，无 `skill`/`mcp__WolframLanguage__*`。全会话的 `skill-catalog` 恰好 2 条（`seq 30` 非空首目录、`seq 72` 空替换），没有再出现目录注入。
- **覆盖边界**：本会话实际覆盖默认关闭、启用、技能加载、工具调用、关闭后的空目录替换；设置页 `skills: false` 与隐藏路径仍由第 25 组逻辑测试覆盖；`seq 72` 之后该会话没有更多 step，所以「空替换只出现一次、后续不再注入」的重复次数由逻辑测试断言补充，运行期只验证了首次出现。

### 核心进路

- 无需额外代码修改：三个 turn 的工具清单、system prompt、user message 来源与 `skill` 加载结果均与 v1.10.2 的预期一致。将本节回填为运行期验证记录，关闭 `runtime-verify`。

### 问题与解决办法

- 未发现新问题。旧的非空目录作为已持久化历史仍留在会话中，但紧随其后的空目录替换明确停用旧名，并同时移除 `skill` 工具与全部 Wolfram 工具；这正是修复后的预期形态。`skill-catalog` 在未启用状态下没有新增；启用后才出现非空目录。
- 验证：运行期证据来自真实会话文件；编辑本文件后再次执行 `npm test` 与 `npm run build`，确认仍全部通过；仅提交文档回填。
