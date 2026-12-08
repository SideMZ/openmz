const nativeCanParse = globalThis.URL?.['canParse'];

export default function canParseUrl(url: string, base?: string): boolean {
  if (typeof nativeCanParse === 'function') {
    return base === undefined ? nativeCanParse.call(URL, url) : nativeCanParse.call(URL, url, base);
  }
  try {
    if (base === undefined) {
      new URL(url);
    } else {
      new URL(url, base);
    }
    return true;
  } catch {
    return false;
  }
}
