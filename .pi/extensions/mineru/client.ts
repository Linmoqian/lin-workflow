// 实现 MinerU 双版本任务接口与结果下载
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import type { MineruConfig } from "./config.ts";
import { readZipEntries, type ZipEntry } from "./zip.ts";
import { apiRequest, MineruError } from "./transport.ts";
export { MineruError, isNotFoundError } from "./transport.ts";

/* ------------------------------ 常量 ------------------------------ */

/** 结果包下载上限（超出直接报错，避免把内存吃满） */
const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024;

/** zip 中 markdown 正文的固定名 */
const MARKDOWN_ENTRY = "full.md";

/** zip 中图片目录前缀 */
const IMAGE_PREFIX = "images/";

/** 建任务时附带 data_id 的前缀，用于把批量结果对回原文件 */
export const DATA_ID_PREFIX = "pi-mineru-";

/* ------------------------------ 类型 ------------------------------ */

/** 建任务 / 上传时要传的解析参数（与接口字段一一对应） */
export interface ParseOptions {
  modelVersion: string;
  language: string;
  enableFormula: boolean;
  enableTable: boolean;
  isOcr: boolean;
  pageRanges?: string;
}

/** 提交后的待查询目标 */
export interface PendingTarget {
  api: "standard" | "agent";
  /** "standard-task" 单个远程任务；"standard-batch" 批量；"agent" 轻量接口单任务 */
  kind: "standard-task" | "standard-batch" | "agent";
  id: string;
}

/** 归一化后的任务结果（v4 与 v1 统一形态） */
export interface TaskResult {
  api: "standard" | "agent";
  kind: PendingTarget["kind"];
  /** 查询用的 id（任务 id 或 batch_id） */
  id: string;
  taskId?: string;
  dataId?: string;
  fileName: string;
  /** 接口原始 state，如 pending / running / converting / waiting-file / uploading / done / failed */
  state: string;
  settled: "pending" | "done" | "failed";
  errMsg?: string;
  errCode?: number;
  /** v4 结果包地址 */
  zipUrl?: string;
  /** v1 直接给的 markdown 地址 */
  markdownUrl?: string;
  extractedPages?: number;
  totalPages?: number;
  startTime?: string;
}

/** 落盘所需的一份解析结果内容 */
export interface ParsedDocument {
  markdown: string;
  /** zip 中解出的图片（v1 路径为空数组） */
  assets: ZipEntry[];
}

/* ------------------------------ v4 标准接口 ------------------------------ */

/** 组装建任务请求体的公共字段 */
function buildStandardBody(opts: ParseOptions): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model_version: opts.modelVersion,
    language: opts.language,
    enable_formula: opts.enableFormula,
    enable_table: opts.enableTable,
  };
  if (opts.isOcr) body.is_ocr = true;
  if (opts.pageRanges) body.page_ranges = opts.pageRanges;
  return body;
}

/** 远程 URL 建单文件解析任务，返回 task_id */
export async function standardCreateUrlTask(
  cfg: MineruConfig,
  url: string,
  opts: ParseOptions,
  signal?: AbortSignal,
): Promise<string> {
  const payload = await apiRequest<{ task_id?: string }>(cfg, {
    method: "POST",
    path: "/api/v4/extract/task",
    body: { url, ...buildStandardBody(opts) },
    action: "创建解析任务",
    signal,
  });

  const taskId = payload.data?.task_id;
  if (!taskId) throw new MineruError("创建解析任务失败：接口未返回 task_id");
  return taskId;
}

/** 【批量】为本地文件申请签名上传链接 */
export async function standardRequestUploads(
  cfg: MineruConfig,
  files: Array<{ name: string; dataId: string; pageRanges?: string }>,
  opts: ParseOptions,
  signal?: AbortSignal,
): Promise<{ batchId: string; urls: string[] }> {
  const payload = await apiRequest<{ batch_id?: string; file_urls?: string[] }>(cfg, {
    method: "POST",
    path: "/api/v4/file-urls/batch",
    body: {
      ...buildStandardBody(opts),
      files: files.map((file) => ({
        name: file.name,
        data_id: file.dataId,
        ...(file.pageRanges ? { page_ranges: file.pageRanges } : {}),
      })),
    },
    action: "申请文件上传链接",
    signal,
  });

  const batchId = payload.data?.batch_id;
  const urls = payload.data?.file_urls ?? [];
  if (!batchId || urls.length !== files.length) {
    throw new MineruError(
      `申请文件上传链接失败：返回 ${urls.length} 个链接、提交了 ${files.length} 个文件${batchId ? "" : "，且缺少 batch_id"}`,
    );
  }
  return { batchId, urls };
}

/** 上传文件到签名链接（不设置 Content-Type：OSS 签名不含该头，带上会被 403 拒绝） */
export async function uploadToSignedUrl(
  signedUrl: string,
  data: Buffer,
  signal?: AbortSignal,
  label = "上传文件",
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(signedUrl, { method: "PUT", body: new Uint8Array(data), signal });
  } catch (err) {
    if (signal?.aborted) throw new MineruError(`${label}已取消`);
    const reason = err instanceof Error ? err.message : String(err);
    throw new MineruError(`${label}失败：${reason}`);
  }

  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 200);
    throw new MineruError(`${label}失败：HTTP ${response.status}${detail ? `：${detail}` : ""}`);
  }
}

/* ------------------------------ v1 Agent 轻量接口 ------------------------------ */

/** 组装轻量接口的公共字段（注意页码参数名是 page_range，且只支持 from-to / 单页） */
function buildAgentBody(opts: ParseOptions): Record<string, unknown> {
  const body: Record<string, unknown> = {
    language: opts.language,
    enable_formula: opts.enableFormula,
    enable_table: opts.enableTable,
  };
  if (opts.isOcr) body.is_ocr = true;
  if (opts.pageRanges) body.page_range = opts.pageRanges;
  return body;
}

/** 轻量接口建远程 URL 任务 */
export async function agentCreateUrlTask(
  cfg: MineruConfig,
  url: string,
  fileName: string | undefined,
  opts: ParseOptions,
  signal?: AbortSignal,
): Promise<string> {
  const payload = await apiRequest<{ task_id?: string }>(cfg, {
    method: "POST",
    path: "/api/v1/agent/parse/url",
    body: { url, ...(fileName ? { file_name: fileName } : {}), ...buildAgentBody(opts) },
    action: "创建轻量解析任务",
    signal,
  });

  const taskId = payload.data?.task_id;
  if (!taskId) throw new MineruError("创建轻量解析任务失败：接口未返回 task_id");
  return taskId;
}

/** 轻量接口建本地文件任务，返回任务 id 与签名上传链接 */
export async function agentCreateFileTask(
  cfg: MineruConfig,
  fileName: string,
  opts: ParseOptions,
  signal?: AbortSignal,
): Promise<{ taskId: string; uploadUrl: string }> {
  const payload = await apiRequest<{ task_id?: string; file_url?: string }>(cfg, {
    method: "POST",
    path: "/api/v1/agent/parse/file",
    body: { file_name: fileName, ...buildAgentBody(opts) },
    action: "创建轻量解析任务",
    signal,
  });

  const taskId = payload.data?.task_id;
  const uploadUrl = payload.data?.file_url;
  if (!taskId || !uploadUrl) throw new MineruError("创建轻量解析任务失败：接口未返回 task_id / file_url");
  return { taskId, uploadUrl };
}

/* ------------------------------ 结果归一化 ------------------------------ */

/** 把接口 state 归一到 pending / done / failed */
function settleState(state: string | undefined): TaskResult["settled"] {
  if (state === "done") return "done";
  if (state === "failed") return "failed";
  return "pending";
}

interface RawV4Task {
  task_id?: string;
  data_id?: string;
  file_name?: string;
  state?: string;
  err_msg?: string;
  full_zip_url?: string;
  extract_progress?: { extracted_pages?: number; total_pages?: number; start_time?: string };
}

/** v4 单任务 → TaskResult */
function toStandardTaskResult(raw: RawV4Task, taskId: string): TaskResult {
  const state = raw.state ?? "pending";
  return {
    api: "standard",
    kind: "standard-task",
    id: taskId,
    taskId,
    dataId: raw.data_id,
    fileName: raw.file_name ?? "task",
    state,
    settled: settleState(state),
    errMsg: raw.err_msg?.trim() || undefined,
    zipUrl: raw.full_zip_url,
    extractedPages: raw.extract_progress?.extracted_pages,
    totalPages: raw.extract_progress?.total_pages,
    startTime: raw.extract_progress?.start_time,
  };
}

/** 查询 v4 单任务 */
export async function standardQueryTask(
  cfg: MineruConfig,
  taskId: string,
  signal?: AbortSignal,
): Promise<TaskResult> {
  const payload = await apiRequest<RawV4Task>(cfg, {
    method: "GET",
    path: `/api/v4/extract/task/${encodeURIComponent(taskId)}`,
    action: "查询解析任务",
    signal,
  });
  const data = payload.data;
  if (!data) throw new MineruError("查询解析任务失败：接口未返回 data");
  return toStandardTaskResult(data, taskId);
}

/** 查询 v4 批量任务，返回该批次下每个文件的结果 */
export async function standardQueryBatch(
  cfg: MineruConfig,
  batchId: string,
  signal?: AbortSignal,
): Promise<TaskResult[]> {
  const payload = await apiRequest<{ batch_id?: string; extract_result?: RawV4Task[] }>(cfg, {
    method: "GET",
    path: `/api/v4/extract-results/batch/${encodeURIComponent(batchId)}`,
    action: "查询批量解析任务",
    signal,
  });

  const items = payload.data?.extract_result ?? [];
  return items.map((raw) => {
    const state = raw.state ?? "pending";
    return {
      api: "standard" as const,
      kind: "standard-batch" as const,
      id: batchId,
      taskId: raw.task_id,
      dataId: raw.data_id,
      fileName: raw.file_name ?? "task",
      state,
      settled: settleState(state),
      errMsg: raw.err_msg?.trim() || undefined,
      zipUrl: raw.full_zip_url,
      extractedPages: raw.extract_progress?.extracted_pages,
      totalPages: raw.extract_progress?.total_pages,
      startTime: raw.extract_progress?.start_time,
    };
  });
}

/** 查询 v1 轻量任务 */
export async function agentQueryTask(
  cfg: MineruConfig,
  taskId: string,
  signal?: AbortSignal,
): Promise<TaskResult> {
  const payload = await apiRequest<{
    task_id?: string;
    state?: string;
    markdown_url?: string;
    err_msg?: string;
    err_code?: number;
  }>(cfg, {
    method: "GET",
    path: `/api/v1/agent/parse/${encodeURIComponent(taskId)}`,
    action: "查询轻量解析任务",
    signal,
  });

  const data = payload.data;
  if (!data) throw new MineruError("查询轻量解析任务失败：接口未返回 data");

  const state = data.state ?? "pending";
  return {
    api: "agent",
    kind: "agent",
    id: taskId,
    taskId,
    fileName: "task",
    state,
    settled: settleState(state),
    errMsg: data.err_msg?.trim() || undefined,
    errCode: data.err_code,
    markdownUrl: data.markdown_url,
  };
}

/* ------------------------------ 结果下载 ------------------------------ */

/** 下载二进制内容（用于 v4 结果包），超出上限直接报错 */
export async function downloadBinary(
  url: string,
  signal: AbortSignal | undefined,
  label: string,
  maxBytes = MAX_DOWNLOAD_BYTES,
): Promise<Buffer> {
  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (err) {
    if (signal?.aborted) throw new MineruError(`${label}已取消`);
    const reason = err instanceof Error ? err.message : String(err);
    throw new MineruError(`${label}失败：${reason}`);
  }

  if (!response.ok) throw new MineruError(`${label}失败：HTTP ${response.status}（结果链接可能已过期）`);

  const declared = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new MineruError(`${label}失败：结果包 ${Math.round(declared / 1024 / 1024)}MB 超出下载上限`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > maxBytes) throw new MineruError(`${label}失败：结果包超出 ${Math.round(maxBytes / 1024 / 1024)}MB 下载上限`);
  return buffer;
}

/** 下载文本内容（用于 v1 的 markdown_url） */
export async function downloadText(url: string, signal: AbortSignal | undefined, label: string): Promise<string> {
  const buffer = await downloadBinary(url, signal, label, 64 * 1024 * 1024);
  return buffer.toString("utf8");
}

/** 从 v4 结果包中取出 markdown 正文与图片 */
export function extractDocument(zipBuffer: Buffer): ParsedDocument {
  const entries = readZipEntries(zipBuffer, (name) => name === MARKDOWN_ENTRY || name.startsWith(IMAGE_PREFIX));

  const markdownEntry = entries.find((entry) => entry.name === MARKDOWN_ENTRY);
  if (!markdownEntry) {
    throw new MineruError(`结果包中未找到 ${MARKDOWN_ENTRY}（实际条目：${entries.map((e) => e.name).join(", ") || "空"}）`);
  }

  return {
    markdown: markdownEntry.data.toString("utf8"),
    assets: entries.filter((entry) => entry.name.startsWith(IMAGE_PREFIX)),
  };
}
