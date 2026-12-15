#!/usr/bin/env bash
# 将 Bash 参数传给统一的工作流安装器
# Created on 2026-12-15
# @author: https://github.com/Linmoqian
set -eu
exec node "$(dirname "$0")/install.mjs" "$@"
