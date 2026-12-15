// 轮询 MinerU 任务，处理取消、超时与连续失败
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import type { MineruConfig } from "./config.ts";
import { standardQueryBatch, standardQueryTask, agentQueryTask, MineruError, type TaskResult, type PendingTarget } from "./client.ts";

/* ------------------------------ 轮询 ------------------------------ */

/** 可取消的等待 */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new MineruError("等待解析结果已取消"));
      return;
    }
    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = (): void => {
      cleanup();
      reject(new MineruError("等待解析结果已取消"));
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** 查询一个目标当前的结果列表 */
async function queryTarget(cfg: MineruConfig, target: PendingTarget, signal?: AbortSignal): Promise<TaskResult[]> {
  if (target.kind === "standard-batch") return standardQueryBatch(cfg, target.id, signal);
  if (target.kind === "standard-task") return [await standardQueryTask(cfg, target.id, signal)];
  return [await agentQueryTask(cfg, target.id, signal)];
}

export interface PollOptions {
  /** 每轮轮询后回调（用于把进度推给 TUI） */
  onProgress?: (results: TaskResult[], elapsedMs: number) => void;
}

export interface PollOutcome {
  results: TaskResult[];
  /** 是否因超过 maxWaitMs 而提前返回（任务仍在服务端跑） */
  timedOut: boolean;
  elapsedMs: number;
}

/** 连续查询失败多少次就放弃（防网络抖动直接判死） */
const MAX_CONSECUTIVE_FAILURES = 3;

/**
 * 轮询到所有任务 settled 或超时。
 * 单个目标的偶发查询失败会重试，连续失败 3 次才抛错。
 */
export async function pollUntilSettled(
  cfg: MineruConfig,
  targets: PendingTarget[],
  signal: AbortSignal | undefined,
  options: PollOptions = {},
): Promise<PollOutcome> {
  const startedAt = Date.now();
  const deadline = startedAt + cfg.maxWaitMs;
  const failures = new Map<string, number>();
  let latest: TaskResult[] = [];

  for (;;) {
    const round: TaskResult[] = [];

    for (const target of targets) {
      try {
        round.push(...(await queryTarget(cfg, target, signal)));
        failures.delete(target.id);
      } catch (err) {
        // 取消 / 认证类错误直接抛出，网络抖动则累计重试
        if (err instanceof MineruError && (signal?.aborted || err.code === "A0202" || err.code === "A0211")) throw err;

        const count = (failures.get(target.id) ?? 0) + 1;
        failures.set(target.id, count);
        if (count >= MAX_CONSECUTIVE_FAILURES) throw err;

        // 保留上一轮该目标的结果，避免进度展示抖动
        round.push(...latest.filter((item) => item.id === target.id));
      }
    }

    latest = round;
    options.onProgress?.(latest, Date.now() - startedAt);

    const allSettled = latest.length > 0 && latest.every((item) => item.settled !== "pending");
    if (allSettled) return { results: latest, timedOut: false, elapsedMs: Date.now() - startedAt };
    if (Date.now() + cfg.pollIntervalMs > deadline) {
      return { results: latest, timedOut: true, elapsedMs: Date.now() - startedAt };
    }

    await sleep(cfg.pollIntervalMs, signal);
  }
}
