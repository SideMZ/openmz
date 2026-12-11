/** Cache immutable bytes. Each consumer owns its decoded JSON or ArrayBuffer. */
export interface ResourceFile {
  readonly body: Blob;
  readonly url: string;
  readonly status: number;
  readonly statusText: string;
  readonly headers: Headers;
}

export class FileResponseError extends Error {
  constructor(readonly file: ResourceFile) {
    super(`Failed to load resource "${file.url}": HTTP ${file.status}.`);
  }
}

export function isLocalFile(url: string): boolean {
  return typeof location !== 'undefined' && new URL(url, location.href).protocol === 'file:';
}

// Some local MZ hosts allow file: XHR but do not implement file: fetch.
function readLocalFile(url: string): Promise<ResourceFile> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url);
    xhr.responseType = 'blob';
    xhr.onload = () => {
      const headers = new Headers();
      for (const line of xhr.getAllResponseHeaders().trim().split(/\r?\n/)) {
        const colon = line.indexOf(':');
        if (colon > 0) {
          headers.append(line.slice(0, colon), line.slice(colon + 1).trim());
        }
      }
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- XHR was opened with responseType blob.
      const body = xhr.response as Blob;
      const file = { body, url: xhr.responseURL || url, status: xhr.status, statusText: xhr.statusText, headers };
      if (xhr.status >= 400) {
        reject(new FileResponseError(file));
      } else {
        resolve(file);
      }
    };
    xhr.onerror = () => reject(new TypeError(`Failed to load file "${url}".`));
    xhr.send();
  });
}

export async function readResourceFile(url: string, reload = false): Promise<ResourceFile> {
  let response: Response;
  try {
    response = await fetch(url, reload ? { cache: 'reload' } : undefined);
  } catch (error) {
    if (isLocalFile(url)) {
      return readLocalFile(url);
    }
    throw error;
  }
  const file = {
    body: await response.blob(),
    url: response.url || url,
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  };
  if (!response.ok) {
    throw new FileResponseError(file);
  }
  return file;
}
