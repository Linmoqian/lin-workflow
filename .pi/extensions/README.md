# Pi 扩展

通过 `node tools/profile.mjs --extension pwsh` 生成目标项目的本地扩展路径。只选择需要的工具，检查已有全局扩展，避免重复注册。同一个目录下的源码开发环境会受 Pi 项目信任与自动发现设置影响。

| 名称 | 作用 |
| --- | --- |
| [pwsh](pwsh/README.md) | PowerShell 执行、文件读取和搜索 |
| [test-pilot](test-pilot/README.md) | 后台测试队列。先核对目标项目脚本的写入范围 |
| [context7](context7/README.md) | 查询库文档 |
| [mineru](mineru/README.md) | 文档解析，外传文件前确认授权 |
| [sciverse](sciverse/README.md) | 文献检索和来源核验 |
| [token-stats](token-stats/README.md) | 会话用量统计 |

涉及凭据的扩展使用各自示例配置，禁止提交私人 .env。主代理的扩展不能保证子会话可用。默认由主代理调用扩展，子代理使用基础工具和交接材料。
