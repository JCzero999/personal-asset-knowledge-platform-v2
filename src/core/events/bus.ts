/**
 * 类型化事件总线。壳层用它通知「模块已注册」。
 * 不在评分、实践结算、知识包或 agent-tools 的请求路径上发事件。
 */

export type PlatformEvents = {
  "module.registered": { id: string };
};

type Listener<Payload> = (payload: Payload) => void;

export interface EventBus<Events extends Record<string, unknown>> {
  on<K extends keyof Events>(type: K, listener: Listener<Events[K]>): () => void;
  emit<K extends keyof Events>(type: K, payload: Events[K]): void;
  /** 丢掉全部监听。只给测试复位，业务路径不调用。 */
  clear(): void;
}

export function createEventBus<Events extends Record<string, unknown>>(): EventBus<Events> {
  const listeners = new Map<keyof Events, Set<Listener<Events[keyof Events]>>>();

  return {
    on(type, listener) {
      const existing = listeners.get(type);
      const bucket = existing ?? new Set<Listener<Events[keyof Events]>>();
      if (!existing) listeners.set(type, bucket);
      const wrapped = listener as Listener<Events[keyof Events]>;
      bucket.add(wrapped);
      return () => {
        bucket.delete(wrapped);
      };
    },
    emit(type, payload) {
      const bucket = listeners.get(type);
      if (!bucket) return;
      for (const listener of [...bucket]) {
        (listener as Listener<typeof payload>)(payload);
      }
    },
    clear() {
      listeners.clear();
    },
  };
}

export const platformBus = createEventBus<PlatformEvents>();
