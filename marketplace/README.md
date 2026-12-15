# 工作流市场和安装器

在本仓库运行 `pnpm build` 刷新市场索引。`pnpm dev` 可预览 `/marketplace/`。先选分类，再按名称或描述搜索，完整技能名优先。单技能按钮复制包过滤配置，合并时保留已有的其他设置。

新增或调整技能时，更新[分类清单](../.pi/skill-groups.json)，按展示顺序将技能放到对应分组。运行 `pnpm build` 和 `pnpm test` 核对索引。

## Pi 优先使用包

本地开发见[项目预设](../README.md)。远端更新后可用 `pi install git:github.com/Linmoqian/lin-workflow` 安装完整包。只选一个技能时，在该包的 settings 条目中使用例如 `"skills": [".pi/skills/python-dev/**"]`。过滤仅作用于这个包的技能目录。角色依赖 pi-subagents，规则和 Git 钩子由使用项目管理。

## 复制到其他平台

脚本需要 Node.js 20+。PowerShell 和 Bash 入口共用 [install.mjs](install.mjs)。命令可以在任意目标目录执行，指向本仓库内安装器的实际路径。

```sh
pwsh marketplace/install.ps1 -List
pwsh marketplace/install.ps1 -Target project -Skills python-dev,tauri -Agents
bash marketplace/install.sh --target project --skills python-dev,tauri --agents
```

| 目标 | 技能 | 带 -Agents 或 --agents 时附加 |
| --- | --- | --- |
| agents（默认） | ~/.agents/skills | ~/.pi/agent/agents |
| pi | ~/.pi/agent/skills | ~/.pi/agent/agents |
| codex | ~/.codex/skills | ~/.codex/agents 下的 TOML |
| claude | ~/.claude/skills | ~/.claude/agents 下的 Markdown |
| dsh | ~/.dsh/skills | 无 |
| project | 当前目录的 .agents、.claude、.dsh 下的 skills | 当前目录的 .pi、.codex、.claude 下的 agents |

目标和技能都支持逗号分隔。未指定技能时复制所有技能。project 中 Pi 读取共享的 .agents/skills。单独复制时，跨技能相对引用可能指向未选的专题，需完整引用时优先使用包过滤。复制不安装扩展、覆盖项目规则或修改个人设置。

安装前检查全部目标文件。已有文件内容相同则跳过，不同则整批停止并列出冲突。自行合并冲突后再执行。新增文件使用排他创建，运行中遇到磁盘或权限错误时已创建的文件会保留。安装器当前仅接受 Markdown 技能资源。

Codex 的只读角色生成只读沙箱配置，Claude 使用映射后的工具白名单。非 Pi 平台通过回复交接待决问题。角色转换无法保证目标平台的调度与 Pi 一致。
