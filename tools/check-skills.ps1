# 在独立进程中运行工作流自检，不切换调用方目录
# Created on 2026-12-15
# @author: https://github.com/Linmoqian
$ErrorActionPreference = "Stop"
& node (Join-Path $PSScriptRoot "check-workflow.mjs")
exit $LASTEXITCODE
