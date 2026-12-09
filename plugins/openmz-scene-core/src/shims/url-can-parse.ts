const nativeCanParse = URL['canParse'];

const canParseUrl: (url: string, base?: string) => boolean =
  typeof nativeCanParse === 'function'
    ? (url: string, base?: string) =>
        base === undefined ? nativeCanParse.call(URL, url) : nativeCanParse.call(URL, url, base)
    : (url: string, base?: string) => {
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
      };

export default canParseUrl;
