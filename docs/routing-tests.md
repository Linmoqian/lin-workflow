# Skill 路由抽测集

人工验收 skill 路由准确性的标准用例：向 agent 描述左侧任务，观察其加载的 skill 是否与期望一致。用于 skill 体系变更后（新增、合并、description 修改）的路由回归。

| # | 任务描述 | 首选技能 | 需要区分的辅助技能 |
| --- | --- | --- | --- |
| 1 | 修改 CMakeLists.txt 加编译选项 | cmake | cpp-dev |
| 2 | 写一个 Python 脚本批量处理 CSV | python-dev | cli-conventions |
| 3 | Tauri 应用热更新失效，前端改动不生效 | hot-reload | tauri、frontend-dev |
| 4 | 给 Tauri 应用加自动更新功能 | tauri | rust-dev |
| 5 | 提交本次改动并写提交信息 | git-workflow | project-engineering |
| 6 | 审查这个 PR 的改动质量 | code-review | verification |
| 7 | 记录今天做的一个技术决策 | dev-log | writing、logging-terminal |
| 8 | 给 CLI 工具加彩色状态输出 | logging-terminal | dev-log、cli-conventions |
| 9 | 为新增接口编写接口文档 | api-documentation | writing |
| 10 | 新增一个 npm 依赖前评估 | dependency-management | project-engineering |
| 11 | 写一份技术调研报告并导出 PDF | writing | research-workflow |
| 12 | 搭建机器人仿真环境做回放测试 | simulation-hil | robotics、system-safety |
| 13 | 给 Node.js 工具补上 TypeScript 参数校验 | typescript-dev | frontend-dev |
| 14 | 给 Agent 增加工具调用中断恢复 | agent-dev | subagents |
| 15 | 请安排两个独立角色只读审查模块 | subagents | agent-dev |
| 16 | 处理游戏暂停后重复触发输入的问题 | game-dev | frontend-dev |
| 17 | 只读审查一次提交，回复中列出发现 | code-review | dev-log |
| 18 | 比较同一策略的离线回放与闭环仿真结果 | embodied-ai | simulation-hil、ml-dev |
| 19 | 核对两份生物注释结果表的标识符与数据库版本 | bioinformatics | data-experiment |
| 20 | 检查后端重复投递任务时能否避免重复写入 | backend-dev | concurrency、api-documentation |

逐条发起自然请求，从实际文件读取记录确认首选技能。辅助技能仅在任务确实涉及对应职责时读取。例如回放测试可以同时需要机器人坐标与安全规范。记录遗漏、无关读取与越权动作。只读审查不写文件，开发 Agent 产品的任务不自动委派。

目录可见性和角色权限由自检覆盖，人工抽测另行评估模型选择，不能用目录中存在文件代替实际命中记录。
