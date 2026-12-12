const waitingBitmaps = new WeakMap<Bitmap, Set<() => void>>();

function reportLoadError(bitmap: Bitmap): void {
  try {
    ImageManager.throwLoadError(bitmap);
  } catch (error) {
    SceneManager.catchException(error);
  }
}

export function installBitmapLoading(): void {
  // oxlint-disable-next-line typescript/unbound-method -- Preserve the Bitmap receiver and earlier plugins.
  const { _onError, destroy } = Bitmap.prototype;
  Bitmap.prototype._onError = function () {
    _onError.call(this);
    if (waitingBitmaps.has(this)) {
      reportLoadError(this);
    }
  };
  Bitmap.prototype.destroy = function () {
    const waiters = waitingBitmaps.get(this);
    if (waiters) {
      for (const cancel of waiters) {
        cancel();
      }
    }
    destroy.call(this);
  };
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException('Resource load aborted.', 'AbortError');
  }
}

export function loadBitmap(url: string, signal: AbortSignal): Promise<Bitmap> {
  throwIfAborted(signal);
  const bitmap = ImageManager.loadBitmapFromUrl(url);
  if (bitmap.isReady()) {
    return Promise.resolve(bitmap);
  }
  return new Promise((resolve, reject) => {
    const existingWaiters = waitingBitmaps.get(bitmap);
    const waiters = existingWaiters ?? new Set<() => void>();
    if (!existingWaiters) {
      waitingBitmaps.set(bitmap, waiters);
    }
    const cleanup = () => {
      signal.removeEventListener('abort', cancel);
      waiters.delete(cancel);
      if (waiters.size === 0) {
        waitingBitmaps.delete(bitmap);
      }
    };
    const cancel = () => {
      cleanup();
      const index = bitmap._loadListeners.indexOf(loaded);
      if (index !== -1) {
        bitmap._loadListeners.splice(index, 1);
      }
      reject(signal.reason ?? new DOMException(`Bitmap "${url}" was destroyed.`, 'AbortError'));
    };
    const loaded = () => {
      cleanup();
      resolve(bitmap);
    };
    waiters.add(cancel);
    signal.addEventListener('abort', cancel, { once: true });
    bitmap.addLoadListener(loaded);
    if (bitmap.isError() && waiters.size === 1) {
      reportLoadError(bitmap);
    }
  });
}
