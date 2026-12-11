import { Guard } from 'typebox/guard';
import { loadBitmap, throwIfAborted } from './bitmap.ts';
import { resolveRelativeUrl } from './uri.ts';

export type Texture = InstanceType<typeof PIXI.Texture>;
export type Spritesheet = InstanceType<typeof PIXI.Spritesheet>;
type SpritesheetData = ConstructorParameters<typeof PIXI.Spritesheet>[1] & { meta: { image: string } };

function isSpritesheetData(value: unknown): value is SpritesheetData {
  return (
    Guard.IsObject(value) &&
    Guard.IsObject(value.frames) &&
    Guard.IsObject(value.meta) &&
    Guard.IsString(value.meta.image) &&
    value.meta.image.length > 0
  );
}

function bitmapSource(bitmap: Bitmap, url: string, signal: AbortSignal): Texture['source'] {
  throwIfAborted(signal);
  const source = bitmap.textureSource;
  if (!source || source.destroyed) {
    throw new DOMException(`Bitmap "${url}" was destroyed.`, 'AbortError');
  }
  return source;
}

function own<T extends Texture | Spritesheet>(
  value: T,
  source: Texture['source'],
  signal: AbortSignal,
  evict: () => void,
): T {
  source.once('destroy', evict);
  signal.addEventListener(
    'abort',
    () => {
      source.off('destroy', evict);
      value.destroy(false);
    },
    { once: true },
  );
  return value;
}

export async function createTexture(url: string, signal: AbortSignal, evict: () => void): Promise<Texture> {
  const source = bitmapSource(await loadBitmap(url, signal), url, signal);
  return own(new PIXI.Texture({ source }), source, signal, evict);
}

export async function createAtlas(
  url: string,
  json: Promise<unknown>,
  signal: AbortSignal,
  evict: () => void,
): Promise<Spritesheet> {
  // Cancel this consumer promptly even if a database or scene caller still needs the file.
  let abort!: () => void;
  const cancelled = new Promise<never>((_resolve, reject) => {
    abort = () => reject(signal.reason ?? new DOMException('Resource load aborted.', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
  });
  let raw: unknown;
  try {
    raw = await Promise.race([json, cancelled]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
  throwIfAborted(signal);
  if (!isSpritesheetData(raw)) {
    throw new TypeError(`Resource "${url}" is not a PixiJS spritesheet.`);
  }
  const imageUrl = resolveRelativeUrl(url, raw.meta.image);
  const source = bitmapSource(await loadBitmap(imageUrl, signal), imageUrl, signal);
  // An atlas shares ImageManager's source, including its resolution.
  const data = { ...raw, meta: { ...raw.meta, scale: String(source.resolution) } };
  const sheet = new PIXI.Spritesheet({ texture: source, data });
  try {
    await sheet.parse();
    throwIfAborted(signal);
    if (source.destroyed) {
      throw new DOMException(`Bitmap "${imageUrl}" was destroyed.`, 'AbortError');
    }
    return own(sheet, source, signal, evict);
  } catch (error) {
    sheet.destroy(false);
    throw error;
  }
}
