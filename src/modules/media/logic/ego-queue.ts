/**
 * ego lite 单写队列（ADR-131）。
 *
 * 桥接里的每个工单都会起一个 ego lite 进程按平台操作各自的 Space（media-publish-xiaohongshu / media-publish-douyin / media-publish-wechat_mp）。
 * 两个工单同时进来时（典型是登录态检测与发布），两个 ego 进程会并发操作
 * 同一批标签页，后到的那个经常拿不到结果（exit 0、无 `MEDIA_RESULT:`）。
 *
 * 这里提供一个进程内串行队列：所有 ego 调用按到达顺序排队，同一时刻只允许
 * 一个任务运行；排队等待超过 `timeoutMs` 直接拒绝，不无限挂住 HTTP 请求。
 * 队列只负责「一次一个」，不重试、不合并、不改变任务本身的失败语义。
 */

export interface EgoQueueWaitInfo {
  label: string;
  /** 排队时前面还有几个任务（含正在运行的那个）。 */
  ahead: number;
}

export interface EgoQueueStartInfo extends EgoQueueWaitInfo {
  /** 从进入队列到真正开始运行的等待时长，毫秒。 */
  waitedMs: number;
}

export interface EgoQueueOptions {
  /** 排队等待上限；默认 10 分钟。超过后任务不运行，直接拒绝。 */
  timeoutMs?: number;
  now?: () => number;
  /** 排队时回调一次（只在前面有任务时调用）。 */
  onWait?: (info: EgoQueueWaitInfo) => void;
  /** 真正开始运行时回调；`ahead > 0` 表示这次排过队。 */
  onStart?: (info: EgoQueueStartInfo) => void;
}

export class EgoQueueTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EgoQueueTimeoutError";
  }
}

export interface EgoQueueSnapshot {
  running: number;
  waiting: number;
  timeoutMs: number;
}

export interface EgoQueue {
  run<T>(label: string, task: () => Promise<T>): Promise<T>;
  snapshot(): EgoQueueSnapshot;
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

export function createEgoQueue(options: EgoQueueOptions = {}): EgoQueue {
  const timeoutMs = Math.max(1000, Math.floor(options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const now = options.now ?? Date.now;
  let tail: Promise<void> = Promise.resolve();
  let waiting = 0;
  let running = 0;

  return {
    run<T>(label: string, task: () => Promise<T>): Promise<T> {
      const requestedAt = now();
      const ahead = waiting;
      waiting += 1;
      if (ahead > 0) options.onWait?.({ label, ahead });

      let release!: () => void;
      const mine = new Promise<void>((resolve) => {
        release = resolve;
      });
      const previous = tail;
      tail = mine;

      return (async () => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          // 排队超时只影响「还没开始」的任务；已经开始的任务由它自己的
          // 超时（spawnEgo 的 300 秒）兜底，队列不再二次打断。
          const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              reject(new EgoQueueTimeoutError(`ego 排队超过 ${timeoutMs}ms：${label}`));
            }, timeoutMs);
          });
          await Promise.race([previous, timeout]);
        } catch (error) {
          // 超时后让出位置，后面的任务仍可继续，不会被一个放弃的任务堵死。
          waiting -= 1;
          release();
          throw error;
        } finally {
          if (timer) clearTimeout(timer);
        }

        waiting -= 1;
        running += 1;
        const waitedMs = Math.max(0, now() - requestedAt);
        options.onStart?.({ label, ahead, waitedMs });
        try {
          return await task();
        } finally {
          running -= 1;
          release();
        }
      })();
    },
    snapshot() {
      return { running, waiting, timeoutMs };
    },
  };
}
