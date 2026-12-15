# 工作流检查

使用 Node.js 20+ 和 PowerShell 7，无需额外安装 npm 依赖。

| 命令 | 作用 |
| --- | --- |
| `pnpm test` | 检查规则一致性、技能元数据、链接、市场索引、角色权限，并在专用临时目录验证跨平台文件、重装和冲突保护。 |
| `pnpm test:pi` | 使用已安装的 Pi 与 pi-subagents 加载隔离项目。验证各配置的技能集合、包角色来源、提示可见性和选定的扩展注册。不会调用模型或执行扩展工具。 |
| `node tools/profile.mjs agent --skill python-dev` | 输出基于当前仓库路径的项目设置片段。 |
| `pnpm build` | 更新市场索引，技能变更时检查对应差异。 |

Pi 集成测试已在 Pi 1.9.1 与 pi-subagents 0.76.1 上验证。默认按 PATH 的 npm 安装布局及 Pi 用户目录的 npm 包查找。非标准安装通过环境变量 PI_SDK_DIR 和 PI_SUBAGENTS_DIR 指定两个包的根目录。测试依赖这两个版本的加载接口，升级后应重新验证。

Git 钩子可通过 `git -c core.hooksPath=.githooks commit` 单次使用。持久启用前核对既有设置，需要时在当前仓库运行 `pwsh .githooks/setup.ps1`。
