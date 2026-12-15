// 准备和提交 MinerU 文件任务，关联结果并取回文档
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { readFile, stat } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { formatSize } from "@earendil-works/pi-coding-agent";
import { AGENT_MAX_FILE_MB, STANDARD_MAX_FILE_MB, type MineruConfig } from "./config.ts";
import {
  agentCreateFileTask,
  agentCreateUrlTask,
  DATA_ID_PREFIX,
  downloadBinary,
  downloadText,
  extractDocument,
  MineruError,
  standardCreateUrlTask,
  standardRequestUploads,
  uploadToSignedUrl,
  type ParsedDocument,
  type ParseOptions,
  type PendingTarget,
  type TaskResult,
} from "./client.ts";
import { type SaveOutcome } from "./output.ts";

/** 任务状态的中文标签 */
const STATE_LABELS: Record<string, string> = {
  pending: "排队中",
  running: "解析中",
  converting: "后处理中",
  "waiting-file": "等待上传",
  uploading: "上传中",
  done: "完成",
  failed: "失败",
};

/* ------------------------------ 类型 ------------------------------ */

export interface Job {
  /** 原始输入 */
  source: string;
  kind: "url" | "file";
  /** 用于落盘与展示的文件名 */
  fileName: string;
  localPath?: string;
  sizeBytes?: number;
  /** 批量任务里用于把结果对回文件的 data_id */
  dataId?: string;
  outputDir: string;
  target?: PendingTarget;
  result?: TaskResult;
  saved?: SaveOutcome;
  error?: string;
}

export interface RunContext {
  cwd: string;
  signal?: AbortSignal;
  /** 进度回调（工具走 onUpdate，命令走 footer 状态） */
  progress?: (text: string) => void;
}

/* ------------------------------ 通用辅助 ------------------------------ */

function isUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/** 统一取错误文案 */
export function messageOf(err: unknown): string {
  if (err instanceof MineruError) return err.message;
  if (err instanceof Error) return err.message;
  return String(err);
}

/** 文件后缀判定（用于 HTML 需要换模型） */
export function isHtmlFile(name: string): boolean {
  return /\.html?$/i.test(name);
}

/** 状态标签 */
export function stateLabel(result: TaskResult | undefined): string {
  if (!result) return "未提交";
  return STATE_LABELS[result.state] ?? result.state;
}

/* ------------------------------ 任务准备 ------------------------------ */

/**
 * 把用户给的 sources 解析成 Job：区分 URL / 本地文件，检查存在性、体积上限、HTML 走哪套接口。
 * 任一输入有问题就整体不提交，一次把问题说清楚。
 */
export async function prepareJobs(
  rawSources: string[],
  outputDirRaw: string | undefined,
  cwd: string,
  api: "standard" | "agent",
): Promise<Job[]> {
  const jobs: Job[] = [];
  const problems: string[] = [];

  const outputDir = outputDirRaw?.trim() ? resolve(cwd, outputDirRaw.trim()) : undefined;
  const sizeLimitMb = api === "standard" ? STANDARD_MAX_FILE_MB : AGENT_MAX_FILE_MB;

  for (const raw of rawSources) {
    // 模型有时会给路径加 @ 前缀，这里统一去掉
    const source = raw.trim().replace(/^@/, "");
    if (!source) {
      problems.push("数组里有空字符串");
      continue;
    }

    if (isUrl(source)) {
      let fileName = "document";
      try {
        const parsed = new URL(source);
        fileName = basename(decodeURIComponent(parsed.pathname)) || "document";
      } catch {
        problems.push(`URL 无法解析：${source}`);
        continue;
      }
      if (api === "agent" && isHtmlFile(fileName)) {
        problems.push(`HTML 输入需要 v4 标准接口：${source}（请配置 MINERU_API_KEY）`);
        continue;
      }
      jobs.push({ source, kind: "url", fileName, outputDir: outputDir ?? cwd });
      continue;
    }

    const absolute = resolve(cwd, source);
    let info: Awaited<ReturnType<typeof stat>>;
    try {
      info = await stat(absolute);
    } catch {
      problems.push(`本地文件不存在：${source}`);
      continue;
    }
    if (!info.isFile()) {
      problems.push(`不是文件（目录？）：${source}`);
      continue;
    }

    const fileName = basename(absolute);
    if (api === "agent" && isHtmlFile(fileName)) {
      problems.push(`HTML 输入需要 v4 标准接口：${source}（请配置 MINERU_API_KEY）`);
      continue;
    }
    if (info.size > sizeLimitMb * 1024 * 1024) {
      const hint =
        api === "standard"
          ? `标准接口单文件上限 ${STANDARD_MAX_FILE_MB}MB`
          : `轻量接口单文件上限 ${AGENT_MAX_FILE_MB}MB，配置 MINERU_API_KEY 后可用标准接口（≤${STANDARD_MAX_FILE_MB}MB）`;
      problems.push(`${fileName} 共 ${(info.size / 1024 / 1024).toFixed(1)}MB，超出上限（${hint}）`);
      continue;
    }

    jobs.push({
      source,
      kind: "file",
      fileName,
      localPath: absolute,
      sizeBytes: info.size,
      outputDir: outputDir ?? dirname(absolute),
    });
  }

  if (problems.length > 0) {
    throw new Error(`以下输入无法处理，未提交任何任务：\n· ${problems.join("\n· ")}`);
  }
  if (jobs.length === 0) throw new Error("没有可解析的输入：sources 至少要有 1 项");
  return jobs;
}

/* ------------------------------ 提交 ------------------------------ */

/** 提交远程 URL 与本地文件，填好每个 Job 的 target */
export async function submitJobs(
  cfg: MineruConfig,
  jobs: Job[],
  opts: ParseOptions,
  api: "standard" | "agent",
  run: RunContext,
): Promise<void> {
  if (api === "agent") {
    for (const [index, job] of jobs.entries()) {
      run.progress?.(`提交轻量解析任务 ${index + 1}/${jobs.length}：${job.fileName}`);
      try {
        if (job.kind === "url") {
          const taskId = await agentCreateUrlTask(cfg, job.source, job.fileName, opts, run.signal);
          job.target = { api: "agent", kind: "agent", id: taskId };
        } else {
          const { taskId, uploadUrl } = await agentCreateFileTask(cfg, job.fileName, opts, run.signal);
          const data = await readFile(job.localPath!);
          await uploadToSignedUrl(uploadUrl, data, run.signal, `上传 ${job.fileName}`);
          job.target = { api: "agent", kind: "agent", id: taskId };
        }
      } catch (err) {
        job.error = messageOf(err);
      }
    }
    return;
  }

  // v4 标准接口：URL 逐个建任务；本地文件合成一个批量任务再逐个上传
  const urlJobs = jobs.filter((job) => job.kind === "url");
  const fileJobs = jobs.filter((job) => job.kind === "file");

  for (const [index, job] of urlJobs.entries()) {
    run.progress?.(`提交解析任务 ${index + 1}/${urlJobs.length}：${job.fileName}`);
    try {
      const taskId = await standardCreateUrlTask(cfg, job.source, opts, run.signal);
      job.target = { api: "standard", kind: "standard-task", id: taskId };
    } catch (err) {
      job.error = messageOf(err);
    }
  }

  if (fileJobs.length === 0) return;

  run.progress?.(`申请上传链接：${fileJobs.length} 个文件`);
  try {
    const files = fileJobs.map((job, index) => {
      const dataId = `${DATA_ID_PREFIX}${index}`;
      job.dataId = dataId;
      return { name: job.fileName, dataId, pageRanges: opts.pageRanges };
    });
    const { batchId, urls } = await standardRequestUploads(cfg, files, opts, run.signal);

    for (const [index, job] of fileJobs.entries()) {
      run.progress?.(`上传文件 ${index + 1}/${fileJobs.length}：${job.fileName}（${formatSize(job.sizeBytes ?? 0)}）`);
      const data = await readFile(job.localPath!);
      await uploadToSignedUrl(urls[index], data, run.signal, `上传 ${job.fileName}`);
      job.target = { api: "standard", kind: "standard-batch", id: batchId };
    }
  } catch (err) {
    // 建批次或上传失败：把还没拿到 target 的文件统一标记失败
    const reason = messageOf(err);
    for (const job of fileJobs) {
      if (!job.target && !job.error) job.error = reason;
    }
  }
}

/* ------------------------------ 结果绑定与落盘 ------------------------------ */

/** 把轮询结果按 target / data_id / 文件名 / 提交顺序对回 Job */
export function bindResults(jobs: Job[], results: TaskResult[]): void {
  const batches = new Map<string, TaskResult[]>();
  for (const item of results) {
    if (item.kind !== "standard-batch") continue;
    const list = batches.get(item.id) ?? [];
    list.push(item);
    batches.set(item.id, list);
  }

  for (const job of jobs) {
    const target = job.target;
    if (!target || job.error) continue;

    let hit: TaskResult | undefined;
    if (target.kind === "standard-task") {
      hit = results.find((item) => item.kind === "standard-task" && item.taskId === target.id);
    } else if (target.kind === "standard-batch") {
      const list = batches.get(target.id) ?? [];
      hit = list.find((item) => job.dataId !== undefined && item.dataId === job.dataId) ?? list.find((item) => item.fileName === job.fileName);
      if (!hit) {
        // 兜底：接口没回显 data_id / file_name 时按提交顺序对应
        const siblings = jobs.filter((item) => item.target?.kind === "standard-batch" && item.target.id === target.id);
        hit = list[siblings.indexOf(job)];
      }
    } else {
      hit = results.find((item) => item.kind === "agent" && item.taskId === target.id);
    }

    if (!hit) continue;
    job.result = { ...hit, fileName: job.fileName };
    if (hit.settled === "failed") {
      job.error = `${hit.errMsg ?? "解析失败"}${hit.errCode ? `（code=${hit.errCode}）` : ""}`;
    }
  }
}

/** 下载已完成任务的内容（v4 是 zip，v1 是 markdown） */
export async function fetchContent(job: Job, signal?: AbortSignal): Promise<ParsedDocument> {
  const result = job.result!;

  if (result.api === "standard") {
    if (!result.zipUrl) throw new MineruError("任务已完成，但接口未返回结果包地址（full_zip_url）");
    const zip = await downloadBinary(result.zipUrl, signal, `下载结果包（${job.fileName}）`);
    return extractDocument(zip);
  }

  if (!result.markdownUrl) throw new MineruError("任务已完成，但接口未返回 markdown 地址");
  const markdown = await downloadText(result.markdownUrl, signal, `下载结果（${job.fileName}）`);
  return { markdown, assets: [] };
}
