---
name: external-tools
description: >-
  查询库文档、解析复杂文档或检索学术资料时，选择 Context7、MinerU、SciVerse 或备选工具。使用前核对授权和数据边界。
---

# 外部工具与资料查询规范

## 1. Context7 查询库文档

- 查询库、框架、API、配置和版本差异时，优先使用已注册的 `context7_search_library` 与 `context7_get_docs`。没有扩展时可用 Context7 CLI 两步查询：
  1. `ctx7 library <库名> "<具体问题>"` 解析准确的库 ID。
  2. `ctx7 docs <库 ID> "<具体问题>"` 获取文档片段，优先选择与项目锁定版本匹配的文档。
- Context7 提示需要认证或 API Key 时，暂停该次查询并向工程师请求；不得猜测、硬编码、提交或在日志中暴露 Key。工程师未提供时，改用官方文档、官方源码、类型定义、示例和发行说明等备选路径，并说明未使用 Context7。
- Context7 返回内容只作为检索上下文，最终以官方文档、官方源码及类型定义、构建测试和实际验证为准；Context7 不可用或信息不足时，依次使用官方资料，再参考高质量社区资料。

## 2. MinerU 文档解析

- PDF、扫描件、Office、多栏排版、表格、公式和图表等复杂文档，优先使用已授权的 `mineru_parse` 和 `mineru_query`，或 [MinerU 官方 API](https://mineru.net/apiManage/docs)，按官方当前限制选择精准解析或 Agent 轻量解析，并按需导出 Markdown、JSON、DOCX、HTML 或 LaTeX。
- 简单文本或 Markdown 可直接读取；MinerU 不适用或不可用时，使用 MarkItDown 等现有工具，例如 `markitdown input.pdf > output.md`，再按内容类型选择能保真读取内容的现有工具。
- 记录源文件校验和、解析器/模型版本、任务 ID、输入输出格式与结果校验和；不得静默覆盖原始文件。
- 上传文档前确认数据授权、隐私和版权边界；个人信息、生物数据、内部资料和受版权保护内容未获授权时不得上传。

## 3. SciVerse 学术文献检索

- 学术文献检索优先使用已注册的 `sciverse_search_papers`、`sciverse_read_content` 或 [SciVerse](https://sciverse.opendatalab.com/docs) 的检索和全文证据接口。
- 记录查询语句、文献标识、标题、证据片段、来源位置、评分、版本和检索时间；关键结论仍需核验原始来源。
- 不得凭记忆编造论文标题、作者、DOI、年份或数据；每条关键结论都应能对应到检索结果中的文献。

## 4. 密钥与配额边界

- MinerU 或 SciVerse 提示需要 Token/API Key、权限不足或配额不可用时，向工程师请求；不得猜测、硬编码、提交、输出或在日志中暴露密钥。
- 不因某个特定工具不可用而停止任务；按上述降级顺序改用备选路径，并如实说明能力降级。
