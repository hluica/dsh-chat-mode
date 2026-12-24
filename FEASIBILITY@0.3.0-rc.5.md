# Chat persona 的 LaTeX 排版指引

旧版本相关记录见 `FEASIBILITY@0.3.0-rc.2.md`（v1.10.x 的 chat 预设工作）；回答风格与排版规则的上一次细化见 `FEASIBILITY@0.2.2-rc.5.md` 的「2026-11-24 对话语气与排版规则细化」。

## 2026-12-24 补充数学等相关领域的 Markdown 内嵌 LaTeX 排版指引（v1.10.3）

### 目的与范围

- **背景**：用户本轮直接编辑 `cordis.patch.yml`，在 persona prefix 的「回答风格 → 使用恰当的排版美化回答」一条末尾追加：回答涉及数学、逻辑学、分析哲学、物理学、信息科学等相关特定领域时，要合理使用 Markdown 内嵌 LaTeX 语法辅助排版内容。
- **范围**：沿用用户的文本改动，只做版本号与文档收尾：`package.json`、`README.md` 版本契约、本文件；不改插件代码、配置 schema、工具、权限、guidance 或客户端。用户要求本轮不做任何验证，完成后直接提交推送。

### 可行性

- 当前运行的 DSH 版本为 `0.3.0-rc.5`（`cordis_inspect` 的 `Runtime.getVersion` 返回值），所以新增记录写入本版本文件。
- 改动只在 `cordis.patch.yml` 的 `@deepseek-ai/dsh-persona` 配置 `prefix` 块标量内，与既有回答风格规则同层；persona 以 `complete: true` 充当 Chat 的 system prompt（见 README「预设组合」），文本调整不依赖上游接口或插件约定变化。
- 该句是给模型的排版约定，不涉及符号、工具 schema 或代码路径；实际渲染效果取决于会话 Web 端，本轮未作核对。

### 核心进路

- 接纳用户改好的 `cordis.patch.yml`，不改动其文本。
- 插件版本 `1.10.2 → 1.10.3`：prompt 文本的小幅行为调整，按 v1.4.3「对话语气与排版规则细化」的先例走 patch；`README.md` 版本契约同步插件版本。
- 「最后实质性修改于Harness版本」保持 `0.3.0-rc.2` 不变，沿用此前 prompt 细化不改该声明的先例。

### 问题与解决办法

- 改动仅追加一句中文，与 `|-` 块标量、缩进及 `{{chat_tool_guidance}}` 占位符无冲突。
- 按用户要求跳过构建、测试与运行时验证；也没有核对模型是否按指引输出或页面能否渲染 LaTeX。本轮只做版本与文档收尾。
