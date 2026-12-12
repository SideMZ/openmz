interface Entry<T> {
  readonly controller: AbortController;
  readonly promise: Promise<T>;
  value?: T;
}

/** Use the browser's request URL as identity, including its query but excluding the fragment. */
function fileKey(path: string): string {
  const base = globalThis.document?.baseURI ?? globalThis.location?.href;
  if (!base) {
    return path;
  }
  const url = new URL(path, base);
  url.hash = '';
  return url.href;
}

type Loader<T> = (signal: AbortSignal, evict: () => void) => Promise<T>;

/** One entry owns both the in-flight read and its completed value. */
export class ResourceCache<T> {
  readonly #entries = new Map<string, Entry<T>>();
  readonly #isValid?: (value: T) => boolean;

  constructor(isValid?: (value: T) => boolean) {
    this.#isValid = isValid;
  }

  #entry(key: string): Entry<T> | undefined {
    const entry = this.#entries.get(key);
    if (entry?.value !== undefined && this.#isValid && !this.#isValid(entry.value)) {
      this.invalidate(key);
      return undefined;
    }
    return entry;
  }

  get(key: string): T | undefined {
    return this.#entry(fileKey(key))?.value;
  }

  load(key: string, loader: Loader<T>, reload = false): Promise<T> {
    key = fileKey(key);
    if (reload) {
      this.invalidate(key);
    }
    const cached = this.#entry(key);
    if (cached) {
      return cached.promise;
    }

    const controller = new AbortController();
    const evict = () => {
      if (this.#entries.get(key)?.controller === controller) {
        this.invalidate(key);
      }
    };
    const promise = loader(controller.signal, evict).then(
      (value) => {
        if (!controller.signal.aborted) {
          entry.value = value;
        }
        return value;
      },
      (error: unknown) => {
        evict();
        throw error;
      },
    );
    const entry: Entry<T> = { controller, promise };
    this.#entries.set(key, entry);
    return promise;
  }

  invalidate(key?: string): boolean {
    const hadEntries = this.#entries.size > 0;
    if (key === undefined) {
      for (const entry of this.#entries.values()) {
        entry.controller.abort();
      }
      this.#entries.clear();
    } else {
      key = fileKey(key);
      const entry = this.#entries.get(key);
      if (!entry) {
        return false;
      }
      this.#entries.delete(key);
      entry.controller.abort();
    }
    return hadEntries;
  }
}

interface Binding<T> {
  value?: T;
  reading?: Promise<T>;
}

/** A scene core publishes a definition only after its own dependencies are ready. */
export class FileBindings<T> {
  readonly #entries = new Map<string, Binding<T>>();
  readonly #onInvalidate: (key?: string) => void;

  constructor(onInvalidate: (key?: string) => void) {
    this.#onInvalidate = onInvalidate;
  }

  get(key: string): T | undefined {
    return this.#entries.get(fileKey(key))?.value;
  }

  async load(key: string, read: () => Promise<T>, reload?: boolean, prepare?: (value: T) => Promise<void>): Promise<T> {
    key = fileKey(key);
    let entry = this.#entries.get(key);
    let task = entry?.reading;
    if (!entry || !task || reload) {
      task = read();
      entry = { value: entry?.value, reading: task };
      this.#entries.set(key, entry);
    }
    try {
      const value = await task;
      if (this.#entries.get(key) === entry) {
        await prepare?.(value);
        if (this.#entries.get(key) === entry) {
          entry.value = value;
        }
      }
      return value;
    } finally {
      if (this.#entries.get(key) === entry && entry.reading === task) {
        entry.reading = undefined;
        if (entry.value === undefined) {
          this.#entries.delete(key);
        }
      }
    }
  }

  invalidate(key?: string): void {
    if (key === undefined) {
      this.#entries.clear();
    } else if (!this.#entries.delete(fileKey(key))) {
      return;
    }
    this.#onInvalidate(key);
  }
}
