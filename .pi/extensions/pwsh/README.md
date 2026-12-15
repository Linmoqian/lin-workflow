# PowerShell 工具

在具备 PowerShell 7 的受信任项目中使用。读取和搜索优先选择 pwsh_read、pwsh_ls、pwsh_grep。pwsh_exec 可以执行会改变工作区的命令，执行前核对目标目录和授权。

[工具定义](tools/)负责参数与结果，[执行层](core.ts)管理进程、超时与输出截断。验证时先检查工具注册，再在临时目录读取含空格的路径，对比截断提示和实际内容。
