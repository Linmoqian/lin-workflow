---
name: dependency-management
description: >-
  评估、新增、升级或移除依赖时核对当前包管理器、锁文件、许可证和兼容性。
---

# 依赖管理规范

## 1. 通用规则

- 已有工程服从现有工具链与锁文件，不混用包管理器，不擅自迁移。以下约定适用于新工程或已采用相应工具的项目。
- 仅在依赖实际变化时修改锁文件，不顺便升级无关依赖。
- 不主动全局安装依赖，优先使用项目本地工具或 `pnpm dlx` 等临时执行方式。
- 引入新依赖前，评估现有依赖或标准库能否满足需求，以及体积、维护状态、许可证、安全、兼容性和迁移成本。

## 2. Python 与 uv

- 新建 Python 项目优先使用 uv 管理环境与依赖：`uv venv`、`uv add`、`uv sync`、`uv run`。
- 采用 uv 的项目执行 Python 命令时优先用 `uv run`，或确认项目 `.venv` 已激活；不主动创建新环境，除非工程师明确要求。
- 项目根目录涉及 Python 且采用 uv 管理时，保留 `pyproject.toml` 与 `uv.lock`。

## 3. JavaScript 与 TypeScript

- 新建项目优先使用 `pnpm` 安装、升级与移除依赖，锁文件为 `pnpm-lock.yaml`。
- 新增依赖写入对应 workspace 的清单文件，不手动编辑锁文件。
