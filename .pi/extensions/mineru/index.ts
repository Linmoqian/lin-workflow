// 注册 MinerU 工具、渲染与交互命令
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { defineTool } from "@earendil-works/pi-coding-agent";
import type { AgentToolResult, ExtensionAPI, ExtensionContext, Theme, ToolRenderResultOptions } from "@earendil-works/pi-coding-agent";
import { AGENT_MAX_FILE_MB, AGENT_MAX_PAGES, ENV_FILE_CANDIDATES, loadConfig, resolveApiMode } from "./config.ts";
import { getElapsedMs, renderCallLine, renderResultSummary } from "./render.ts";
import {
  parseParamsSchema,
  queryParamsSchema,
  type MineruParseDetails,
  type MineruQueryDetails,
  type ParseParams,
  type QueryParams,
} from "./types.ts";
import { runParse, runQuery } from "./workflow.ts";

/** /mineru 命令输出给用户的行数上限 */
const COMMAND_MAX_LINES = 40;

/** 行数限制（命令输出用） */
function limitLines(text: string, maxLines: number): string {
  const lines = text.split("\n");
  if (lines.length <= maxLines) return text;
  return `${lines.slice(0, maxLines).join("\n")}\n…（共 ${lines.length} 行，已省略 ${lines.length - maxLines} 行）`;
}

/* ------------------------------ 工具定义 ------------------------------ */

/**
 * 流式进度用的占位结果：onUpdate 的类型要求 details 必填，
 * 但 isPartial 渲染只读正文文字，不看 details（最终结果才是完整 details）。
 */
function progressResult(text: string): AgentToolResult<MineruParseDetails> {
  return {
    content: [{ type: "text", text }],
    details: {
      api: "standard",
      modelVersion: "",
      fileCount: 0,
      files: [],
      elapsedMs: 0,
      timedOut: false,
      submittedOnly: false,
      forcedHtmlModel: false,
    },
  };
}

function createParseTool() {
  return defineTool<typeof parseParamsSchema, MineruParseDetails>({
    name: "mineru_parse",
    label: "mineru_parse",
    description:
      "用 MinerU 解析文档（PDF、图片、doc/docx、ppt/pptx、xls/xlsx、html）并转成 markdown 落盘，扫描件与复杂版面也能读。支持本地文件与远程 URL，可批量；内部会轮询到解析完成再下载结果。配了 MINERU_API_KEY 走 v4 标准接口（≤200MB/≤200 页/单次 ≤50 个），否则退回免 Token 的 v1 轻量接口（≤10MB/≤20 页且仅单文件）。",
    promptSnippet: "Parse PDF/Office/image/HTML documents into markdown via MinerU",
    promptGuidelines: [
      "当需要读 PDF、扫描件、图片、docx/pptx/xlsx 或 HTML 文档内容时，用 mineru_parse 先把文件转成 markdown，再用 read 工具读落盘后的 .md 路径，不要试图直接 read 二进制文档。",
      "mineru_parse 默认等解析完成并落盘 markdown（本地文件写在源文件同目录的同名 .md，远程 URL 写在当前工作目录），结果里的路径可直接交给 read；正文很长时优先分段 read 而不是整篇塞进上下文。",
      "mineru_parse 的 sources 数组一次可传多个文件（v4 标准接口上限 50）；只解析部分页码时用 page_ranges（如 \"1-10\"），扫描件没有文字层时加 is_ocr=true。",
      "mineru_parse 返回 pending 或用 wait=false 提前返回时，用 mineru_query 按返回的 task_id / batch_id 续查并下载结果。",
    ],
    parameters: parseParamsSchema,

    async execute(_toolCallId, params: ParseParams, signal, onUpdate, ctx: ExtensionContext) {
      const cfg = loadConfig();
      onUpdate?.(progressResult(`提交 MinerU 解析：${params.sources.length} 个文件 …`));

      const { content, details } = await runParse(cfg, params, {
        cwd: ctx.cwd,
        signal,
        progress: (text) => onUpdate?.(progressResult(text)),
      });

      return { content: [{ type: "text", text: content }], details };
    },

    renderCall(args, theme, context) {
      context.state.startedAt = Date.now();
      const count = args.sources?.length ?? 0;
      const first = args.sources?.[0] ?? "";
      const suffix = count > 1 ? ` 等 ${count} 个文件` : "";
      return renderCallLine(`MinerU 解析 ${first}${suffix}`, theme);
    },

    renderResult(
      result: AgentToolResult<MineruParseDetails>,
      options: ToolRenderResultOptions,
      theme: Theme,
      context: { state: Record<string, unknown> },
    ) {
      const files = result.details?.files ?? [];
      const ok = files.filter((file) => file.status === "done").length;
      const bad = files.filter((file) => file.status === "failed").length;
      const pending = files.length - ok - bad;
      const header = `成功 ${ok}${bad > 0 ? ` · 失败 ${bad}` : ""}${pending > 0 ? ` · 进行中 ${pending}` : ""}`;
      return renderResultSummary(result, options, theme, header, getElapsedMs(context), 12);
    },
  });
}

function createQueryTool() {
  return defineTool<typeof queryParamsSchema, MineruQueryDetails>({
    name: "mineru_query",
    label: "mineru_query",
    description:
      "按 task_id 或 batch_id 查询 MinerU 解析任务的状态与结果链接（接口类型自动探测）。任务已完成时可带 download=true 直接下载并落盘 markdown。",
    promptSnippet: "Query MinerU parse task status by task_id / batch_id",
    promptGuidelines: [
      "mineru_query 用于 mineru_parse 返回「未完成 / 仅提交」后查询进度，id 填返回的 task_id 或 batch_id；要拿到 markdown 落盘就带 download=true。",
    ],
    parameters: queryParamsSchema,

    async execute(_toolCallId, params: QueryParams, signal, _onUpdate, ctx: ExtensionContext) {
      const cfg = loadConfig();
      const { content, details } = await runQuery(cfg, params, { cwd: ctx.cwd, signal });
      return { content: [{ type: "text", text: content }], details };
    },

    renderCall(args, theme, context) {
      context.state.startedAt = Date.now();
      return renderCallLine(`MinerU 查询 ${args.id}${args.download ? "（下载）" : ""}`, theme);
    },

    renderResult(
      result: AgentToolResult<MineruQueryDetails>,
      options: ToolRenderResultOptions,
      theme: Theme,
      context: { state: Record<string, unknown> },
    ) {
      const details = result.details;
      const header = details?.found
        ? `状态：${details.files.map((file) => `${file.fileName} ${file.state ?? "?"}`).join(" · ")}`
        : "未找到任务";
      return renderResultSummary(result, options, theme, header, getElapsedMs(context), 20);
    },
  });
}

/* ------------------------------ /mineru 命令 ------------------------------ */

/** 配置状态文本 */
function buildStatusText(): string {
  const cfg = loadConfig();
  const mode = resolveApiMode(cfg);
  const keyLine = cfg.apiKey ? `已配置（来源：${cfg.apiKeySource}）` : "未配置 —— 只能用 v1 轻量接口（免 Token，≤10MB/≤20 页）";
  const envHint = cfg.envFilePath ?? ENV_FILE_CANDIDATES[ENV_FILE_CANDIDATES.length - 1] ?? "~/.pi/agent/extensions/mineru/.env";

  return [
    "MinerU 状态",
    `· 接口地址：${cfg.baseUrl}`,
    `· API Key：${keyLine}`,
    `· 接口选择：MINERU_API=${cfg.apiMode} → 当前用 ${mode === "standard" ? "v4 标准接口" : "v1 轻量接口"}`,
    `· 默认模型：${cfg.modelVersion}（vlm / pipeline / MinerU-HTML）`,
    `· 默认语言：${cfg.language}`,
    `· 轮询间隔：${cfg.pollIntervalMs} ms ｜ 最长等待：${cfg.maxWaitMs} ms ｜ 请求超时：${cfg.timeoutMs} ms`,
    `· 落盘规则：本地文件 → 源文件同目录同名 .md（+ .assets/ 图片）；远程 URL → 当前工作目录`,
    `· 配置文件：${envHint}`,
    "",
    "用法：",
    "  /mineru                            查看状态",
    "  /mineru parse <路径或URL> [更多…]   手动解析（等待完成并落盘）",
    "  /mineru task <task_id|batch_id>    查询任务状态（加 --download 落盘）",
  ].join("\n");
}

/* ------------------------------ 扩展入口 ------------------------------ */

export default function mineruExtension(pi: ExtensionAPI): void {
  /* 会话开始：没配 Key 时提示一次当前能力边界 */
  pi.on("session_start", (_event, ctx) => {
    const cfg = loadConfig();
    if (!cfg.apiKey && ctx.hasUI) {
      const envPath = cfg.envFilePath ?? ENV_FILE_CANDIDATES[ENV_FILE_CANDIDATES.length - 1];
      ctx.ui.notify(
        `mineru 未配置 MINERU_API_KEY：当前只能用 v1 轻量接口（≤${AGENT_MAX_FILE_MB}MB / ≤${AGENT_MAX_PAGES} 页 / 单文件），可在 ${envPath} 写入 MINERU_API_KEY=sk-… 解锁 v4 标准接口。`,
        "warning",
      );
    }
  });

  pi.registerTool(createParseTool());
  pi.registerTool(createQueryTool());

  pi.registerCommand("mineru", {
    description: "查看 MinerU 配置状态，或手动解析文档 / 查询任务",
    handler: async (args, ctx) => {
      const parts = args.trim().split(/\s+/).filter(Boolean);
      const sub = parts[0];

      // 无参数：打印配置状态
      if (!sub) {
        ctx.ui.notify(buildStatusText(), "info");
        return;
      }

      const cfg = loadConfig();

      if (sub === "parse") {
        const sources = parts.slice(1).filter((part) => !part.startsWith("--"));
        if (sources.length === 0) {
          ctx.ui.notify("用法：/mineru parse <文件路径或URL> [更多文件…]", "error");
          return;
        }
        try {
          const { content } = await runParse(
            cfg,
            { sources },
            {
              cwd: ctx.cwd,
              signal: ctx.signal,
              progress: (text) => ctx.ui.setStatus("mineru", text.split("\n")[0]),
            },
          );
          ctx.ui.notify(limitLines(content, COMMAND_MAX_LINES), "info");
        } finally {
          ctx.ui.setStatus("mineru", undefined);
        }
        return;
      }

      if (sub === "task" || sub === "query") {
        const id = parts[1];
        if (!id) {
          ctx.ui.notify("用法：/mineru task <task_id 或 batch_id> [--download]", "error");
          return;
        }
        const { content } = await runQuery(cfg, { id, download: parts.includes("--download") }, {
          cwd: ctx.cwd,
          signal: ctx.signal,
        });
        ctx.ui.notify(limitLines(content, COMMAND_MAX_LINES), "info");
        return;
      }

      ctx.ui.notify(
        `未知子命令「${sub}」。可用：/mineru、/mineru parse <路径或URL>、/mineru task <task_id|batch_id>`,
        "error",
      );
    },
  });
}
