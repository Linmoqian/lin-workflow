# 将 PowerShell 参数传给统一的工作流安装器
# Created on 2026-12-15
# @author: https://github.com/Linmoqian
param(
    [string[]]$Skills = @(),
    [string[]]$Target = @("agents"),
    [switch]$Agents,
    [switch]$List
)

$ErrorActionPreference = "Stop"
$arguments = @("--target", ($Target -join ","))
if ($Skills.Count) { $arguments += @("--skills", ($Skills -join ",")) }
if ($Agents) { $arguments += "--agents" }
if ($List) { $arguments += "--list" }
& node (Join-Path $PSScriptRoot "install.mjs") @arguments
exit $LASTEXITCODE
