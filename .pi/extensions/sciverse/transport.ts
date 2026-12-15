// 控制 Sciverse 请求配额、重试与错误转换
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import type { SciverseConfig } from "./config.ts";
import { requireToken } from "./config.ts";
import type { ApiErrorBody } from "./types.ts";

/* ------------------------------ 常量 ------------------------------ */

/** 限流窗口 */
const RATE_WINDOW_MS = 60_000;

/** 网络抖动 / 5xx / FETCH_FAILED 的重试次数 */
const RETRY_TIMES = 1;

/** 重试间隔（毫秒） */
const RETRY_DELAY_MS = 800;

/** 与 SDK 对齐的来源标识，便于服务端归因 */
const CLIENT_SOURCE = `pi-extension-${process.platform}`;

/* ------------------------------ 错误类型 ------------------------------ */

/** 带 HTTP 状态与业务码的错误，便于上层区分处理 */
export class SciverseError extends Error {
  readonly status?: number;
  readonly code?: string;

  constructor(message: string, options: { status?: number; code?: string } = {}) {
    super(message);
    this.name = "SciverseError";
    this.status = options.status;
    this.code = options.code;
  }
}

/* ------------------------------ 客户端限流 ------------------------------ */

/** 每个接口的请求时间戳（滑窗计数） */
const quotaLog = new Map<string, number[]>();

/** 可中断的 sleep */
function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = (): void => {
      cleanup();
      reject(new SciverseError("请求已被取消"));
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * 领取一次接口配额。同步完成「计数 + 占位」保证并发安全；
 * 配额满时等待窗口滑动，超过 maxWaitMs 直接报错。
 */
export async function acquireQuota(
  cfg: SciverseConfig,
  endpoint: string,
  signal: AbortSignal | undefined,
  onWait?: (info: { endpoint: string; waitMs: number }) => void,
): Promise<void> {
  for (;;) {
    signal?.throwIfAborted();

    const now = Date.now();
    const stamps = (quotaLog.get(endpoint) ?? []).filter((at) => now - at < RATE_WINDOW_MS);

    if (stamps.length < cfg.rateLimitPerMin) {
      stamps.push(now);
      quotaLog.set(endpoint, stamps);
      return;
    }

    const waitMs = Math.max(50, stamps[0] + RATE_WINDOW_MS - now + 20);
    if (waitMs > cfg.maxWaitMs) {
      throw new SciverseError(
        `接口 ${endpoint} 已达本地配额上限（${cfg.rateLimitPerMin} 次/分钟），约 ${Math.ceil(waitMs / 1000)} 秒后可用。` +
          "可稍后重试，或调大 SCIVERSE_MAX_WAIT_MS / 申请更高配额",
      );
    }

    onWait?.({ endpoint, waitMs });
    await sleep(waitMs, signal);
  }
}

/* ------------------------------ 请求底座 ------------------------------ */

interface RequestOptions {
  method: "GET" | "POST";
  /** 接口路径，如 /meta-search */
  path: string;
  /** 限流键（接口名），如 meta-search */
  endpoint: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  signal?: AbortSignal;
  onWait?: (info: { endpoint: string; waitMs: number }) => void;
}

/** 从错误响应体里抽出可读信息（兼容两种错误形态） */
function describeErrorBody(body: unknown): { code?: string; message?: string } {
  if (!body || typeof body !== "object") return {};
  const parsed = body as ApiErrorBody;
  if (parsed.error && typeof parsed.error === "object") {
    return { code: parsed.error.code, message: parsed.error.message };
  }
  return { code: typeof parsed.code === "string" ? parsed.code : undefined, message: parsed.message };
}

/** 把 HTTP 状态 + 业务码翻译成中文提示 */
export function toApiError(status: number, rawBody: string, cfg: SciverseConfig): SciverseError {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    parsed = undefined;
  }

  const { code, message } = describeErrorBody(parsed);
  const detail = (message ?? rawBody).trim().slice(0, 300) || "(无响应体)";

  if (status === 401 || status === 403) {
    return new SciverseError(
      `Sciverse 认证失败（${status}）：${detail}。请检查 SCIVERSE_API_TOKEN 是否为 https://sciverse.space 上申请的有效 Token`,
      { status, code },
    );
  }
  if (status === 404) {
    const hint =
      code === "CONTENT_NOT_FOUND"
        ? "该 doc_id 无全文或当前账号无权读取；用 sciverse_search_papers 确认 is_content_accessible 后再调用 sciverse_read_content"
        : "对象不存在，请确认参数";
    return new SciverseError(`Sciverse 未找到资源（404）：${detail}。${hint}`, { status, code });
  }
  if (status === 429) {
    return new SciverseError(
      `Sciverse 触发服务端限流（429）：${detail}。每接口 30 次/分钟（未配置时），稍后重试或减少调用`,
      { status, code },
    );
  }
  if (status === 400) {
    return new SciverseError(`Sciverse 参数不合法（400）：${detail}`, { status, code });
  }
  if (status === 502 || status === 503 || status >= 500) {
    return new SciverseError(`Sciverse 服务端暂时不可用（${status}）：${detail}。稍后重试`, { status, code });
  }
  return new SciverseError(`Sciverse 返回 ${status}（${cfg.baseUrl}）：${detail}`, { status, code });
}

/** 判断响应体是否携带业务错误（200 也可能带 error/biz_code） */
function detectBizError(parsed: unknown): { code?: string; message?: string } | undefined {
  if (!parsed || typeof parsed !== "object") return undefined;
  const body = parsed as ApiErrorBody & { biz_code?: number };
  if (body.error && typeof body.error === "object") {
    return { code: body.error.code, message: body.error.message };
  }
  if (typeof body.code === "string" && body.code !== "SUCCESS") {
    return { code: body.code, message: body.message };
  }
  if (typeof body.biz_code === "number" && body.biz_code !== 0) {
    return { code: body.code, message: body.message };
  }
  return undefined;
}

/** 网络类错误是否值得重试 */
function isRetryable(error: unknown): boolean {
  if (error instanceof SciverseError) {
    if (error.status !== undefined) return error.status >= 500;
    return error.code === "FETCH_FAILED" || error.code === "CONTENT_FETCH_FAILED";
  }
  // fetch 抛出的网络错误（DNS / 连接重置 / 超时）
  return error instanceof Error && !/取消|abort/i.test(error.message);
}

/** 发起一次 JSON 请求（含限流、重试与错误翻译） */
export async function requestJson<T>(cfg: SciverseConfig, options: RequestOptions): Promise<T> {
  const token = requireToken(cfg);
  const url = new URL(`${cfg.baseUrl}${options.path}`);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  let lastError: unknown;

  for (let attempt = 0; attempt <= RETRY_TIMES; attempt += 1) {
    await acquireQuota(cfg, options.endpoint, options.signal, options.onWait);

    const timeoutSignal = AbortSignal.timeout(cfg.timeoutMs);
    const combined = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;

    try {
      const response = await fetch(url, {
        method: options.method,
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json",
          ...(options.body === undefined ? {} : { "content-type": "application/json" }),
          "x-sciverse-source": CLIENT_SOURCE,
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: combined,
      });

      const rawBody = await response.text();

      if (!response.ok) {
        const error = toApiError(response.status, rawBody, cfg);
        if (attempt < RETRY_TIMES && isRetryable(error)) {
          lastError = error;
          await sleep(RETRY_DELAY_MS, options.signal);
          continue;
        }
        throw error;
      }

      let parsed: unknown;
      try {
        parsed = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        throw new SciverseError(`Sciverse 返回了非 JSON 响应（${options.path}）：${rawBody.slice(0, 200)}`, {
          status: response.status,
        });
      }

      // 200 也可能带业务错误（如 FETCH_FAILED）
      const bizError = detectBizError(parsed);
      if (bizError) {
        const error = new SciverseError(`Sciverse 业务错误${bizError.code ? `（${bizError.code}）` : ""}：${bizError.message ?? "未知原因"}`, {
          status: response.status,
          code: bizError.code,
        });
        if (attempt < RETRY_TIMES && isRetryable(error)) {
          lastError = error;
          await sleep(RETRY_DELAY_MS, options.signal);
          continue;
        }
        throw error;
      }

      return parsed as T;
    } catch (error) {
      if (options.signal?.aborted) throw new SciverseError("请求已被取消");
      if (timeoutSignal.aborted) {
        throw new SciverseError(`Sciverse 请求超时（${cfg.timeoutMs} ms），可用 SCIVERSE_TIMEOUT_MS 调大上限；quality 语义检索较慢`);
      }
      if (error instanceof SciverseError) {
        if (attempt < RETRY_TIMES && isRetryable(error)) {
          lastError = error;
          await sleep(RETRY_DELAY_MS, options.signal);
          continue;
        }
        throw error;
      }

      const reason = error instanceof Error ? error.message : String(error);
      const networkError = new SciverseError(`无法访问 Sciverse（${cfg.baseUrl}）：${reason}`);
      if (attempt < RETRY_TIMES) {
        lastError = networkError;
        await sleep(RETRY_DELAY_MS, options.signal);
        continue;
      }
      throw networkError;
    }
  }

  throw lastError instanceof Error ? lastError : new SciverseError("Sciverse 请求失败");
}
