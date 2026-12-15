// 注册 Sciverse 工具、命令和会话事件
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  cacheStats,
  clearSciverseCaches,
  listCatalog,
  readContentRange,
  searchPapers,
  semanticSearch,
} from "./client.ts";
import { ENV_FILE_CANDIDATES, loadConfig } from "./config.ts";
import { formatCatalog, formatContent, formatSearchResults, formatSemanticHits } from "./format.ts";
import {
  createSearchTool,
  createSemanticSearchTool,
  createReadContentTool,
  createRelationsTool,
  createCatalogTool,
  createResourceTool,
  makeWaitReporter,
} from "./tools.ts";

/** /sciverse 命令输出给用户的行数上限 */
const COMMAND_MAX_LINES = 40;

/** 命令输出限行，避免刷屏 */
function limitLines(text: string, maxLines: number): string {
  const lines = text.split("\n");
  if (lines.length <= maxLines) return text;
  return `${lines.slice(0, maxLines).join("\n")}\n…（共 ${lines.length} 行，已省略 ${lines.length - maxLines} 行）`;
}

/* ------------------------------ /sciverse 命令 ------------------------------ */

/** 配置与配额状态文本 */
function buildStatusText(): string {
  const cfg = loadConfig();
  const caches = cacheStats();

  const tokenLine = cfg.token ? `已配置（来源：${cfg.tokenSource}）` : "未配置 —— 调用任何工具都会失败，需先写入 Token";
  const envHint = cfg.envFilePath ?? ENV_FILE_CANDIDATES[ENV_FILE_CANDIDATES.length - 1] ?? "~/.pi/agent/extensions/sciverse/.env";

  return [
    "Sciverse 状态",
    `· 接口地址：${cfg.baseUrl}`,
    `· API Token：${tokenLine}`,
    `· 客户端限流：每接口 ${cfg.rateLimitPerMin} 次/分钟（配额满时最多等 ${Math.round(cfg.maxWaitMs / 1000)}s，可用 SCIVERSE_MAX_WAIT_MS 调整）`,
    `· 默认每页：${cfg.defaultPageSize} 条；默认读原文：${cfg.defaultContentLimit} 字节/请求，累计 ${cfg.defaultMaxContentBytes} 字节`,
    `· 请求超时：${cfg.timeoutMs} ms`,
    `· 会话缓存：检索 ${caches.search} 条、原文 ${caches.content} 段、字段目录 ${caches.catalog} 份`,
    `· 配置文件：${envHint}`,
    cfg.credentialsPath ? `· 官方 CLI 凭据：${cfg.credentialsPath}` : "· 官方 CLI 凭据：未发现 ~/.sciverse/credentials.json",
    "",
    "用法：",
    "  /sciverse                      查看状态",
    "  /sciverse search <检索词>      手动结构化检索（关键词）",
    "  /sciverse ask <自然语言问题>   手动语义检索，返回原文片段",
    "  /sciverse catalog [集合]       查看字段目录（papers / authors / sources）",
    "  /sciverse content <doc_id> [偏移]  读原文片段",
  ].join("\n");
}

/* ------------------------------ 扩展入口 ------------------------------ */

export default function sciverseExtension(pi: ExtensionAPI): void {
  /* 会话开始：清空缓存；未配置 Token 时提示一次 */
  pi.on("session_start", (_event, ctx) => {
    clearSciverseCaches();

    const cfg = loadConfig();
    if (!cfg.token && ctx.hasUI) {
      const envPath = cfg.envFilePath ?? ENV_FILE_CANDIDATES[ENV_FILE_CANDIDATES.length - 1];
      ctx.ui.notify(
        `sciverse 未配置 API Token：六个 sciverse_* 工具调用都会失败。请在 ${envPath} 写入 SCIVERSE_API_TOKEN=sci_…（或设同名环境变量）。`,
        "warning",
      );
    }
  });

  pi.registerTool(createSearchTool());
  pi.registerTool(createSemanticSearchTool());
  pi.registerTool(createReadContentTool());
  pi.registerTool(createRelationsTool());
  pi.registerTool(createCatalogTool());
  pi.registerTool(createResourceTool());

  pi.registerCommand("sciverse", {
    description: "查看 Sciverse 配置/配额状态，或手动检索文献、读原文、看字段目录",
    handler: async (args, ctx) => {
      const parts = args.trim().split(/\s+/).filter(Boolean);
      const sub = parts[0];

      // 无参数：打印配置与配额状态
      if (!sub) {
        ctx.ui.notify(buildStatusText(), "info");
        return;
      }

      const cfg = loadConfig();

      if (sub === "search") {
        const query = parts.slice(1).join(" ");
        if (!query) {
          ctx.ui.notify("用法：/sciverse search <检索词>，例如 /sciverse search graphene battery cycle stability", "error");
          return;
        }
        const { payload, fromCache } = await searchPapers(
          cfg,
          { query, page_size: Math.min(5, cfg.defaultPageSize), freshness_boost: "MILD" },
          ctx.signal,
          makeWaitReporter(undefined),
        );
        const body = formatSearchResults(payload, "papers", fromCache);
        ctx.ui.notify(limitLines(`Sciverse 检索「${query}」\n\n${body}`, COMMAND_MAX_LINES), "info");
        return;
      }

      if (sub === "ask") {
        const query = parts.slice(1).join(" ");
        if (!query) {
          ctx.ui.notify("用法：/sciverse ask <自然语言问题>", "error");
          return;
        }
        const { payload, fromCache, mode } = await semanticSearch(cfg, { query }, ctx.signal, makeWaitReporter(undefined));
        const body = formatSemanticHits(payload, mode, fromCache);
        ctx.ui.notify(limitLines(`Sciverse 语义检索「${query}」\n\n${body}`, COMMAND_MAX_LINES), "info");
        return;
      }

      if (sub === "catalog") {
        const collection = parts[1] ?? "papers";
        if (!["papers", "authors", "sources"].includes(collection)) {
          ctx.ui.notify("用法：/sciverse catalog [papers|authors|sources]", "error");
          return;
        }
        const { payload, fromCache } = await listCatalog(cfg, { collection }, ctx.signal, makeWaitReporter(undefined));
        const body = formatCatalog(payload, collection, fromCache);
        ctx.ui.notify(limitLines(body, COMMAND_MAX_LINES), "info");
        return;
      }

      if (sub === "content") {
        const docId = parts[1];
        if (!docId) {
          ctx.ui.notify("用法：/sciverse content <doc_id> [offset]（doc_id 来自检索结果的 doc_id 字段）", "error");
          return;
        }
        const offset = Number(parts[2] ?? 0);
        const result = await readContentRange(
          cfg,
          { doc_id: docId, offset: Number.isFinite(offset) ? Math.max(0, Math.round(offset)) : 0 },
          ctx.signal,
          makeWaitReporter(undefined),
        );
        const body = formatContent(result, docId);
        ctx.ui.notify(limitLines(body, COMMAND_MAX_LINES), "info");
        return;
      }

      ctx.ui.notify(
        `未知子命令「${sub}」。可用：/sciverse、/sciverse search <检索词>、/sciverse ask <问题>、/sciverse catalog [集合]、/sciverse content <doc_id> [偏移]`,
        "error",
      );
    },
  });
}
