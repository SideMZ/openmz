import { FileResponseError } from './files.ts';
import type { ResourceFile } from './files.ts';
import { ResourceManager } from './manager.ts';

/** Expose the completed GET to existing onXhrLoad overrides without issuing another request. */
function completedRequest(file: ResourceFile, body: string | ArrayBuffer): XMLHttpRequest {
  const xhr = new XMLHttpRequest();
  const binary = typeof body !== 'string';
  const textOnly = () => {
    if (binary) {
      throw new DOMException('The response type is arraybuffer.', 'InvalidStateError');
    }
  };
  const restore = () => {
    for (const key of Object.keys(properties)) {
      Reflect.deleteProperty(xhr, key);
    }
  };
  const properties: PropertyDescriptorMap = {
    readyState: { value: XMLHttpRequest.DONE },
    status: { value: file.status },
    statusText: { value: file.statusText },
    responseURL: { value: file.url },
    response: { value: body },
    responseText: {
      get() {
        textOnly();
        return body;
      },
    },
    responseXML: {
      get() {
        textOnly();
        return null;
      },
    },
    responseType: { value: binary ? 'arraybuffer' : '' },
    getResponseHeader: { value: (name: string) => file.headers.get(name) },
    getAllResponseHeaders: {
      value: () => {
        let headers = '';
        file.headers.forEach((value, key) => {
          headers += `${key}: ${value}\r\n`;
        });
        return headers;
      },
    },
    abort: { value: restore },
    open: {
      value: (method: string, url: string | URL, async = true, user?: string, password?: string) => {
        restore();
        xhr.open(method, url, async, user, password);
      },
    },
  };
  for (const descriptor of Object.values(properties)) {
    descriptor.configurable = true;
  }
  return Object.defineProperties(xhr, properties);
}

async function readForHook(url: string, binary: boolean, reload = false): Promise<XMLHttpRequest> {
  let file: ResourceFile;
  try {
    file = await ResourceManager.readFile(url, { reload });
  } catch (error) {
    // HTTP errors call onXhrLoad with their status. Transport errors call onXhrError.
    if (!(error instanceof FileResponseError)) {
      throw error;
    }
    file = error.file;
  }
  const body = binary ? await file.body.arrayBuffer() : await file.body.text();
  return completedRequest(file, body);
}

export function installEngineFileLoading(): void {
  DataManager.loadDataFile = function (name, src) {
    const url = `data/${src}`;
    Reflect.set(window, name, null);
    void readForHook(url, false).then(
      (xhr) => this.onXhrLoad(xhr, name, src, url),
      () => this.onXhrError(name, src, url),
    );
  };

  Bitmap.prototype._startDecrypting = function () {
    void readForHook(`${this._url}_`, true).then(
      (xhr) => this._onXhrLoad(xhr),
      () => this._onError(),
    );
  };

  // A file can load successfully and still fail image decoding.
  // oxlint-disable-next-line typescript/unbound-method -- Keep the receiver and any earlier retry hook.
  const { retry } = Bitmap.prototype;
  Bitmap.prototype.retry = function () {
    if (Utils.hasEncryptedImages()) {
      ResourceManager.unload(`${this._url}_`);
    }
    retry.call(this);
  };

  WebAudio.prototype._startXhrLoading = function (url) {
    void readForHook(url, true, this.isError()).then(
      (xhr) => this._onXhrLoad(xhr),
      () => this._onError(),
    );
  };
}
