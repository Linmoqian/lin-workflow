# 在本地复现 CI

在仓库根目录使用 Node.js 24.13.0、PowerShell 7 和 [packageManager 指定的 pnpm](../package.json)。

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run check
```

[Quality](../.github/workflows/quality.yml) 和本地共用这一入口。定位失败时从日志中找到失败的子命令，单独运行它。结构问题参见[检查实现](quality/README.md)，技能描述或分类变化时运行 `pnpm build` 并复核市场索引差异。

Pi 加载测试优先使用项目依赖，可通过 PI_SDK_DIR 和 PI_SUBAGENTS_DIR 指向其他安装以排查兼容性。需要复现 CI 时清除这两项覆盖。测试使用临时项目，不调用模型。MinerU 在 CI 中只运行离线探针，真实解析会外传文件并消耗额度。

[Git 钩子](../.githooks/) 提供提交前反馈。单次使用 `git -c core.hooksPath=.githooks commit`，持久启用前先核对已有设置。

返回[维护指南](../docs/README.md)。
