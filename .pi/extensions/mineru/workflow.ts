// 编排 MinerU 解析、续查与结果保存
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { basename, resolve } from "node:path";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, formatSize, truncateHead } from "@earendil-works/pi-coding-agent";
import {
  AGENT_MAX_FILE_MB,
  AGENT_MAX_PAGES,
  normalizeModelVersion,
  resolveApiMode,
  type MineruConfig,
} from "./config.ts";
import {
  isNotFoundError,
  standardQueryBatch,
  standardQueryTask,
  agentQueryTask,
  type ParseOptions,
  type PendingTarget,
  type TaskResult,
} from "./client.ts";
import { pollUntilSettled } from "./poll.ts";
import { saveParsedDocument } from "./output.ts";
import {
  type MineruFileSummary,
  type MineruParseDetails,
  type MineruQueryDetails,
  type ParseParams,
  type QueryParams,
} from "./types.ts";
import {
  type Job,
  type RunContext,
  isHtmlFile,
  messageOf,
  stateLabel,
  prepareJobs,
  submitJobs,
  bindResults,
  fetchContent,
} from "./jobs.ts";

/** 结果正文里预览的 markdown 行数 */
const PREVIEW_LINES = 40;

/** 预览单行最大字符数 */
const PREVIEW_LINE_CHARS = 300;

/* ------------------------------ 文本组装 ------------------------------ */

/** 单个文件的处理结果行 */
function formatJobLine(job: Job): string {
  if (job.error) return `❌ ${job.source}\n   ${job.error}`;
  if (!job.result && !job.saved) return `⏳ ${job.source}\n   已提交，等待解析`;

  if (job.saved) {
    const meta: string[] = [];
    if (job.result?.totalPages) meta.push(`${job.result.extractedPages ?? "?"}/${job.result.totalPages} 页`);
    meta.push(`${formatSize(job.saved.markdownBytes)} / ${job.saved.markdownLines} 行`);
    if (job.saved.assetCount > 0 && job.saved.assetDir) {
      meta.push(`图片 ${job.saved.assetCount} 张（${basename(job.saved.assetDir)}/）`);
    }
    if (job.saved.renamed) meta.push("同名已存在，已改写为新文件名");
    return [`✅ ${job.source}`, `   → ${job.saved.markdownPath}`, `   ${meta.join(" · ")}`].join("\n");
  }

  const progress = job.result?.totalPages
    ? ` ${job.result.extractedPages ?? 0}/${job.result.totalPages} 页`
    : "";
  return `⏳ ${job.source}\n   仍在解析（${stateLabel(job.result)}${progress}）`;
}

/** 拼接详情里的续查提示 */
function pendingHint(jobs: Job[]): string | undefined {
  const pending = jobs.filter((job) => job.target && job.result?.settled !== "done" && job.result?.settled !== "failed" && !job.error);
  if (pending.length === 0) return undefined;
  const ids = [...new Set(pending.map((job) => job.target!.id))];
  return `用 mineru_query 续查：id="${ids[0]}"${ids.length > 1 ? `（另有 ${ids.length - 1} 个任务 ID，共 ${pending.length} 个文件未完成）` : ""}`;
}

/** 截取预览行 */
function buildPreview(markdown: string): string[] {
  return markdown
    .split("\n")
    .slice(0, PREVIEW_LINES)
    .map((line) => (line.length > PREVIEW_LINE_CHARS ? `${line.slice(0, PREVIEW_LINE_CHARS)}…` : line));
}

/* ------------------------------ 解析主流程 ------------------------------ */

interface ParseOutcome {
  content: string;
  details: MineruParseDetails;
}

/** 供工具与命令共用的解析流程 */
export async function runParse(cfg: MineruConfig, params: ParseParams, run: RunContext): Promise<ParseOutcome> {
  const api: "standard" | "agent" =
    params.api && params.api !== "auto" ? params.api : resolveApiMode(cfg);

  if (api === "standard" && !cfg.apiKey) {
    throw new Error(
      "v4 标准接口需要 Token：请在扩展目录 .env 里配置 MINERU_API_KEY（见 .env.example），或把 api 设为 agent 走免 Token 的轻量接口",
    );
  }

  const jobs = await prepareJobs(params.sources, params.output_dir, run.cwd, api);

  // HTML 输入必须用 MinerU-HTML 模型
  let modelVersion = normalizeModelVersion(params.model_version, cfg.modelVersion);
  if (jobs.some((job) => isHtmlFile(job.fileName)) && modelVersion !== "MinerU-HTML") modelVersion = "MinerU-HTML";

  const opts: ParseOptions = {
    modelVersion,
    language: params.language?.trim() || cfg.language,
    enableFormula: params.enable_formula ?? true,
    enableTable: params.enable_table ?? true,
    isOcr: params.is_ocr ?? false,
    pageRanges: params.page_ranges?.trim() || undefined,
  };

  await submitJobs(cfg, jobs, opts, api, run);

  const targets = jobs.filter((job) => job.target).map((job) => job.target!);
  const wantsWait = params.wait !== false;

  let timedOut = false;
  let elapsedMs = 0;

  if (wantsWait && targets.length > 0) {
    const outcome = await pollUntilSettled(cfg, targets, run.signal, {
      onProgress: (results, elapsed) => {
        const settled = results.filter((item) => item.settled !== "pending").length;
        const lines = results.map((item) => {
          const progress = item.totalPages ? ` ${item.extractedPages ?? 0}/${item.totalPages} 页` : "";
          return `· ${item.fileName}：${stateLabel(item)}${progress}`;
        });
        run.progress?.(
          [`MinerU 解析中（${settled}/${results.length} 已完成，已用 ${(elapsed / 1000).toFixed(0)}s）`, ...lines].join("\n"),
        );
      },
    });
    timedOut = outcome.timedOut;
    elapsedMs = outcome.elapsedMs;
    bindResults(jobs, outcome.results);
  }

  // 下载 + 落盘
  let previewSource: { path: string; lines: string[] } | undefined;
  for (const job of jobs) {
    if (job.error || job.result?.settled !== "done") continue;
    try {
      run.progress?.(`下载并落盘：${job.fileName}`);
      const document = await fetchContent(job, run.signal);
      job.saved = await saveParsedDocument({
        markdown: document.markdown,
        assets: document.assets,
        sourceName: job.fileName,
        outputDir: job.outputDir,
      });
      previewSource ??= { path: job.saved.markdownPath, lines: buildPreview(document.markdown) };
    } catch (err) {
      job.error = messageOf(err);
    }
  }

  /* ----- 组装给模型的文本 ----- */

  const succeeded = jobs.filter((job) => job.saved).length;
  const failed = jobs.filter((job) => job.error).length;
  const unfinished = jobs.length - succeeded - failed;

  const header = [
    `MinerU 解析｜${api === "standard" ? "v4 标准接口" : "v1 轻量接口"}${cfg.apiKey ? "" : "（免 Token）"}｜模型 ${opts.modelVersion}`,
    `｜${jobs.length} 个文件：成功 ${succeeded} · 失败 ${failed}${unfinished > 0 ? ` · 未完成 ${unfinished}` : ""}`,
    elapsedMs > 0 ? `｜用时 ${(elapsedMs / 1000).toFixed(1)}s` : "",
    params.wait === false ? "｜仅提交未等待" : "",
  ]
    .filter(Boolean)
    .join("");

  const blocks = [header, ...jobs.map(formatJobLine)];

  const notes: string[] = [];
  if (timedOut) {
    notes.push(
      `超过 MINERU_MAX_WAIT_MS（${cfg.maxWaitMs} ms）仍在解析，任务在服务端继续跑，稍后用 mineru_query 续查即可`,
    );
  }
  if (unfinished > 0) notes.push(pendingHint(jobs) ?? "");
  if (jobs.some((job) => isHtmlFile(job.fileName))) notes.push("含 HTML 输入，模型已自动使用 MinerU-HTML");
  if (api === "agent") {
    notes.push(
      `当前走轻量接口（免 Token）：单文件 ≤${AGENT_MAX_FILE_MB}MB、≤${AGENT_MAX_PAGES} 页；配置 MINERU_API_KEY 可解锁标准接口`,
    );
  }
  if (succeeded > 0) notes.push("markdown 已落盘，正文较长时用 read 工具分段读取路径中的文件");

  const footer = notes.filter(Boolean).length > 0 ? `\n\n注意：\n${notes.filter(Boolean).map((note) => `· ${note}`).join("\n")}` : "";

  const preview = previewSource
    ? `\n\n—— ${previewSource.path} 预览（前 ${Math.min(previewSource.lines.length, PREVIEW_LINES)} 行）——\n${previewSource.lines.join("\n")}`
    : "";

  const full = `${blocks.join("\n\n")}${preview}${footer}`;
  const truncation = truncateHead(full, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });

  const details: MineruParseDetails = {
    api,
    modelVersion: opts.modelVersion,
    fileCount: jobs.length,
    files: jobs.map(
      (job): MineruFileSummary => ({
        source: job.source,
        fileName: job.fileName,
        status: job.saved ? "done" : job.error ? "failed" : "pending",
        state: job.result?.state,
        pages: job.result?.totalPages ? `${job.result.extractedPages ?? 0}/${job.result.totalPages}` : undefined,
        taskId: job.target?.kind === "standard-task" || job.target?.kind === "agent" ? job.target.id : undefined,
        batchId: job.target?.kind === "standard-batch" ? job.target.id : undefined,
        markdownPath: job.saved?.markdownPath,
        markdownBytes: job.saved?.markdownBytes,
        markdownLines: job.saved?.markdownLines,
        assetCount: job.saved?.assetCount,
        assetDir: job.saved?.assetDir,
        error: job.error,
      }),
    ),
    elapsedMs,
    timedOut,
    submittedOnly: params.wait === false,
    forcedHtmlModel: jobs.some((job) => isHtmlFile(job.fileName)) && opts.modelVersion === "MinerU-HTML",
  };
  if (truncation.truncated) details.truncation = truncation;

  const content = truncation.truncated
    ? `${truncation.content}\n\n[结果文本已截断：完整 markdown 见上方落盘路径]`
    : truncation.content;

  return { content, details };
}

/* ------------------------------ 查询主流程 ------------------------------ */

/** 自动探测 id 属于哪套接口 */
async function probeTarget(cfg: MineruConfig, id: string, signal?: AbortSignal): Promise<{ target: PendingTarget; results: TaskResult[] } | undefined> {
  // 1) v4 单任务
  try {
    return { target: { api: "standard", kind: "standard-task", id }, results: [await standardQueryTask(cfg, id, signal)] };
  } catch (err) {
    if (!isNotFoundError(err)) throw err;
  }

  // 2) v4 批量
  try {
    const results = await standardQueryBatch(cfg, id, signal);
    if (results.length > 0) return { target: { api: "standard", kind: "standard-batch", id }, results };
  } catch (err) {
    if (!isNotFoundError(err)) throw err;
  }

  // 3) v1 轻量任务
  try {
    return { target: { api: "agent", kind: "agent", id }, results: [await agentQueryTask(cfg, id, signal)] };
  } catch (err) {
    if (!isNotFoundError(err)) throw err;
  }

  return undefined;
}

interface QueryOutcome {
  content: string;
  details: MineruQueryDetails;
}

/** 供工具与命令共用的查询流程 */
export async function runQuery(cfg: MineruConfig, params: QueryParams, run: RunContext): Promise<QueryOutcome> {
  const id = params.id.trim();
  if (!id) throw new Error("id 不能为空：请填 mineru_parse 返回的 task_id 或 batch_id");

  const probe = await probeTarget(cfg, id, run.signal);
  if (!probe) {
    const text = `MinerU 查询｜id=${id}\n\n未找到该任务：任务 ID 可能有误，或结果已过期（需重新解析）。`;
    return { content: text, details: { id, found: false, files: [] } };
  }

  const files: MineruFileSummary[] = probe.results.map((item) => ({
    source: item.fileName,
    fileName: item.fileName,
    status: item.settled === "done" ? "done" : item.settled === "failed" ? "failed" : "pending",
    state: item.state,
    pages: item.totalPages ? `${item.extractedPages ?? 0}/${item.totalPages}` : undefined,
    taskId: item.taskId,
    batchId: item.kind === "standard-batch" ? id : undefined,
  }));

  const header = `MinerU 查询｜id=${id}（${probe.target.kind === "standard-batch" ? "v4 批量" : probe.target.api === "standard" ? "v4 单任务" : "v1 轻量"}）`;
  // 每个结果一段文本，下载落盘的补充说明追加到对应段落里
  const blocks = probe.results.map((item) => {
    const progress = item.totalPages ? ` ${item.extractedPages ?? 0}/${item.totalPages} 页` : "";
    const state = item.settled === "done" ? "完成" : item.settled === "failed" ? "失败" : stateLabel(item);
    const parts = [`· ${item.fileName}：${state}${progress}`];
    if (item.errMsg) parts.push(`  错误：${item.errMsg}${item.errCode ? `（code=${item.errCode}）` : ""}`);
    if (item.zipUrl) parts.push(`  结果包：${item.zipUrl}`);
    if (item.markdownUrl) parts.push(`  markdown：${item.markdownUrl}`);
    return parts;
  });

  // 需要下载时把完成的文件落盘
  const wantDownload = params.download === true;
  if (wantDownload) {
    const outputDir = params.output_dir?.trim() ? resolve(run.cwd, params.output_dir.trim()) : run.cwd;
    const jobs: Job[] = probe.results.map((item) => ({
      source: item.fileName,
      kind: "url",
      fileName: item.fileName,
      dataId: item.dataId,
      outputDir,
      target: probe.target,
      result: item,
      error: item.settled === "failed" ? item.errMsg ?? "解析失败" : undefined,
    }));

    for (const [index, job] of jobs.entries()) {
      if (job.error || job.result?.settled !== "done") continue;
      try {
        run.progress?.(`下载并落盘：${job.fileName}`);
        const document = await fetchContent(job, run.signal);
        job.saved = await saveParsedDocument({
          markdown: document.markdown,
          assets: document.assets,
          sourceName: job.fileName,
          outputDir,
        });
        files[index].markdownPath = job.saved.markdownPath;
        files[index].markdownBytes = job.saved.markdownBytes;
        files[index].markdownLines = job.saved.markdownLines;
        files[index].assetCount = job.saved.assetCount;
        files[index].assetDir = job.saved.assetDir;
        blocks[index].push(`  → 已落盘：${job.saved.markdownPath}（${formatSize(job.saved.markdownBytes)} / ${job.saved.markdownLines} 行）`);
      } catch (err) {
        const reason = messageOf(err);
        files[index].error = reason;
        blocks[index].push(`  → 落盘失败：${reason}`);
      }
    }
  } else if (probe.results.some((item) => item.settled === "done")) {
    blocks.push(["（要下载并落盘 markdown，请带 download=true 再查一次）"]);
  }

  const body = blocks.map((parts) => parts.join("\n"));
  return { content: [header, ...body].join("\n"), details: { id, api: probe.target.api, found: true, files } };
}
