// 封装 MinerU 请求、响应信封和错误转换
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import type { MineruConfig } from "./config.ts";

export class MineruError extends Error {
  readonly httpStatus?: number;
  readonly code?: number | string;

  constructor(message: string, options?: { httpStatus?: number; code?: number | string }) {
    super(message);
    this.name = "MineruError";
    this.httpStatus = options?.httpStatus;
    this.code = options?.code;
  }
}

/** 是否为「任务不存在 / 已过期」，用于 mineru_query 的接口自动探测 */
export function isNotFoundError(err: unknown): boolean {
  if (!(err instanceof MineruError)) return false;
  return err.code === "-60012" || err.code === "-10002" || err.code === -60012 || err.code === -10002 || err.httpStatus === 404;
}

/* ------------------------------ 错误映射 ------------------------------ */

/** 接口错误码 → 可执行的中文提示 */
function describeCode(code: number | string | undefined, msg: string): string {
  const table: Record<string, string> = {
    A0201: "Token 缺失，请在 .env 里配置 MINERU_API_KEY",
    A0202: "Token 无效：请确认 .env 里的 MINERU_API_KEY 与官网「API 管理」页一致",
    A0211: "Token 已过期：请到 mineru.net 重新生成后更新 .env",
    "-60012": "任务不存在或已过期（解析结果一般保留一段时间，过期需重新发起解析）",
    "-10002": "task_id 无效：轻量接口不认识该 ID，任务可能尚未入库或已过期",
    "-30001": "文件超过轻量接口 10MB 限制：请改用 v4 标准接口（配置 MINERU_API_KEY）",
    "-30002": "轻量接口不支持该文件类型：仅支持 PDF / 图片 / Doc / PPT / Excel；HTML 请走标准接口",
    "-30003": "文件页数超过轻量接口 20 页限制：请改用 v4 标准接口或指定 page_range",
    "-30004": "请求参数不合法：请检查文件路径、页码范围等参数",
  };
  const key = code === undefined ? "" : String(code);
  const hint = table[key];
  return hint ? `${msg}（${key}：${hint}）` : `${msg}${code === undefined ? "" : `（code=${code}）`}`;
}

/** 把响应体解析成错误对象 */
function toApiError(status: number, body: string, action: string): MineruError {
  let detail = body.slice(0, 300).trim();
  let code: number | string | undefined;

  try {
    const parsed = JSON.parse(body) as { code?: number; msg?: string; message?: string; msgCode?: string };
    code = parsed.msgCode ?? parsed.code;
    detail = parsed.msg ?? parsed.message ?? detail;
  } catch {
    /* 非 JSON 响应体，直接用原文 */
  }
  detail = detail.trim() || "(无响应体)";

  if (status === 401 || code === "A0201" || code === "A0202" || code === "A0211") {
    return new MineruError(`${action}失败：${describeCode(code, detail)}`, { httpStatus: status, code });
  }
  if (status === 429) {
    return new MineruError(`${action}失败：请求过于频繁（429），请稍后重试；轻量接口按 IP 限流`, {
      httpStatus: status,
      code,
    });
  }
  if (status === 413) {
    return new MineruError(`${action}失败：文件过大（413），v4 标准接口上限 200MB，轻量接口上限 10MB`, {
      httpStatus: status,
      code,
    });
  }
  if (status >= 500) {
    return new MineruError(`${action}失败：MinerU 服务端错误（${status}）：${detail}`, { httpStatus: status, code });
  }
  return new MineruError(`${action}失败：HTTP ${status}：${detail}`, { httpStatus: status, code });
}

/* ------------------------------ 请求底座 ------------------------------ */

interface RequestOptions {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
  /** 出错时的动作描述，如「创建解析任务」 */
  action: string;
  signal?: AbortSignal;
  /** 允许返回 code !== 0 而不抛错（用于 mineru_query 的自动探测） */
  tolerateApiError?: boolean;
}

interface ApiEnvelope<T> {
  code: number | string;
  msg?: string;
  traceId?: string;
  data?: T;
}

/**
 * 发起一次接口请求并解包 { code, msg, data }。
 * 超时信号与上层 AbortSignal 合并，取消 / 超时 / 错误码都转成中文提示。
 */
export async function apiRequest<T>(cfg: MineruConfig, options: RequestOptions): Promise<ApiEnvelope<T>> {
  const url = `${cfg.baseUrl}${options.path}`;
  const timeoutSignal = AbortSignal.timeout(cfg.timeoutMs);
  const combined = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;

  const headers: Record<string, string> = { accept: "*/*" };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: combined,
    });
  } catch (err) {
    if (options.signal?.aborted) throw new MineruError(`${options.action}已取消`);
    if (timeoutSignal.aborted) {
      throw new MineruError(`${options.action}超时（${cfg.timeoutMs} ms）：可用 MINERU_TIMEOUT_MS 调大上限`);
    }
    const reason = err instanceof Error ? err.message : String(err);
    throw new MineruError(`无法访问 MinerU（${cfg.baseUrl}）：${reason}`);
  }

  const text = await response.text().catch(() => "");
  if (!response.ok) throw toApiError(response.status, text, options.action);

  let payload: ApiEnvelope<T>;
  try {
    payload = JSON.parse(text) as ApiEnvelope<T>;
  } catch {
    throw new MineruError(`${options.action}失败：接口未返回 JSON（HTTP ${response.status}）：${text.slice(0, 200)}`);
  }

  // 业务错误码：接口 HTTP 200 但 code !== 0
  if (payload.code !== 0 && payload.code !== "0") {
    const error = new MineruError(
      `${options.action}失败：${describeCode(payload.code, payload.msg ?? "接口返回非 0 状态码")}`,
      { httpStatus: response.status, code: payload.code },
    );
    if (!options.tolerateApiError) throw error;
    (payload as ApiEnvelope<T> & { __error?: MineruError }).__error = error;
  }

  return payload;
}
