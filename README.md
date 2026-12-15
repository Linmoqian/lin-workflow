# lin-workflow

我的个人 AI 工程工作流，以 Pi 为主。适用于嵌入式、机器人、具身智能、深度学习、生物信息学、全栈、Agent 和游戏开发。偏好 Python、Rust 与 TypeScript，已有项目沿用原工具链。

## 我的日常工作流

**我用文档约定行为，用 CI 持续监测代码质量，用审查判断模块职责是否合理。** Pi 负责从理解需求到核对验收结果。

1. 先读项目文档，给出一个能验证的输入和预期结果。
2. 按职责设计高内聚、低耦合的模块，用强类型接口连接，避免把无关逻辑堆进上帝文件。
3. 本地验证受影响的路径，再提交。获准推送后核对该版本的 CI，失败就复现、修复并复验。
4. 对照原始需求审查交付。能稳定复现的问题补自动检查，跨项目经验写进对应技能。

阅读[日常工作流与机器人项目示例](docs/workflow.md)，或从[维护指南](docs/README.md)查找本仓库的模块和验证入口。

## 在另一个项目中使用

1. 先检查目标项目已有规则。把需要的 [常驻规则](AGENTS.md) 合并到目标项目的 AGENTS.md，保留项目现有约束和局部指令。Claude Code 入口为 CLAUDE.md。不要复制本仓库的 README、TODO 或个人配置。
2. 在本仓库执行下面任意一条命令。把输出中的本地包条目合并到目标项目的 `.pi/settings.json`，保留其他字段。同一份包只配置一次。配置里有本机路径，勿提交。
3. 在信任目标项目之后重新加载 Pi。需要子代理时另行使用 `pi-subagents`，核对角色来源和工具。普通任务由主代理直接执行。

```sh
node tools/profile.mjs
node tools/profile.mjs robotics --skill rust-dev
node tools/profile.mjs fullstack agent --extension pwsh
node tools/profile.mjs --group 编程语言 --skill backend-dev
```

这些命令仅输出 JSON。第一条只启用 git-workflow、verification、code-review 和 subagents。可以在这四项基础上叠加项目方向，使用 `--group` 添加整类技能、`--skill` 添加单个技能、`--extension` 选择本地工具。参数均可重复，同名资源只保留一次。

## 四类技能

| 分类 | 选择依据 | 示例 |
| --- | --- | --- |
| 工程流程 | 当前要完成的工程步骤 | git-workflow、verification、code-review、subagents、dependency-management |
| 编程语言 | 本次实际修改的语言 | python-dev、rust-dev、typescript-dev、cpp-dev |
| 专业领域 | 项目的业务和技术问题 | robotics、embodied-ai、bioinformatics、backend-dev、game-dev |
| 专项能力 | 可跨项目复用的工具或方法 | system-safety、simulation-hil、concurrency、tauri、cmake |

[分类清单](.pi/skill-groups.json) 为每项技能指定唯一归属。技能仍放在 `.pi/skills/<名称>/`，保留原有包过滤路径与相对引用。

## 项目预设

预设按任务从四类中组合技能。例如，具身智能预设会同时使用策略评估、Python、仿真和安全专题。

| 方向 | 参数 | 在基础技能上补充的能力 |
| --- | --- | --- |
| 嵌入式 | `embedded` | 固件、C++、CMake、设备安全 |
| 机器人 | `robotics` | 机器人、单位与坐标、仿真、系统安全 |
| 具身智能 | `embodied` | 策略评估、机器人、数据、模型、Python、仿真与安全 |
| 深度学习 | `ml` | 数据实验、模型与 Python |
| 生物信息学 | `bioinfo` | 标识符与注释溯源、科研流程、数据管理、Python、外部资料工具 |
| 全栈 | `fullstack` | TypeScript、前端、后端、接口与依赖 |
| Agent 开发 | `agent` | Agent 产品、TypeScript、运行日志 |
| 游戏 | `game` | 新游戏默认使用 Godot + GDScript，已有项目沿用原引擎和脚本语言 |

## 各层如何协作

| 层 | 职责与入口 |
| --- | --- |
| Rules | [AGENTS.md](AGENTS.md) 保留身份、授权、工作区保护和验收底线。[CLAUDE.md](CLAUDE.md) 是兼容入口。 |
| Docs | 项目 README 引导到设计、模块契约和验收示例。行为改变时同步更新对应说明。 |
| Pi 主代理 | 识别任务和风险，选择当前需要的技能，必要时交接独立任务，核对证据并交付。 |
| Skills | [技能目录](.pi/skills/) 提供按需读取的专业流程。项目预设控制目录可见范围，保留包内参考文件。 |
| Subagents | [角色定义](.pi/agents/) 默认向主代理介绍 scout、worker、reviewer。oracle、researcher、delegate 可按需指定。 |
| Extensions | [扩展入口](.pi/extensions/README.md) 提供实际工具。项目预设默认不额外启用本包扩展。在本源码仓库中，Pi 可自动发现受信任的 .pi/extensions。 |
| CI 与本地检查 | [Quality](.github/workflows/quality.yml) 持续检查仓库质量。[本地命令](tools/README.md)用于快速复现，[Git 钩子](.githooks/)提供提交前反馈。 |
| Review | 对照验收示例，检查业务正确性、模块职责和 CI 未覆盖的风险。 |

## 其他安装方式

[市场与安装器](marketplace/README.md) 提供完整包、跨平台复制及单技能过滤。直接安装完整包会列出全部技能，包本身不会给消费项目创建根规则、安装 pi-subagents 或启用 Git 钩子。避免在相同作用域同时复制和安装同名资源。
