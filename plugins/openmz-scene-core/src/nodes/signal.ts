export interface Signal<Args extends Array<unknown> = [], Meta = unknown> {
  connect(this: void, listener: (...args: Args) => void): () => void;
  emit(this: void, ...args: Args): void;
  meta?: Meta;
}

export function createSignal<Args extends Array<unknown> = [], Meta = unknown>(meta?: Meta): Signal<Args, Meta> {
  const listeners = new Set<(...args: Args) => void>();
  return Object.freeze({
    connect(listener: (...args: Args) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(...args: Args): void {
      for (const listener of listeners) {
        listener(...args);
      }
    },
    meta,
  });
}
