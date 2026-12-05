import type fs from 'node:fs';
import type path from 'node:path';
import type nodeUrl from 'node:url';
import { Guard } from 'typebox/guard';
import { copyJson } from './scene-data';
import type { JsonValue } from './scene-data';

type Texture = InstanceType<typeof PIXI.Texture>;
type Spritesheet = InstanceType<typeof PIXI.Spritesheet>;
type SpritesheetData = ConstructorParameters<typeof PIXI.Spritesheet>[1];

interface NwjsRequire {
  (name: 'node:fs'): typeof fs;
  (name: 'node:path'): typeof path;
  (name: 'node:url'): typeof nodeUrl;
}

interface NwjsModules {
  fs: typeof fs;
  path: typeof path;
  url: typeof nodeUrl;
}

function loadNwjsModules(): NwjsModules {
  const runtimeRequire = require;
  // NW.js resolves built-in modules by name and Node's require has no typed overloads for them.
  // oxlint-disable-next-line typescript/no-unsafe-return
  const nwRequire: NwjsRequire = (name: string) => runtimeRequire(name);
  return {
    fs: nwRequire('node:fs'),
    path: nwRequire('node:path'),
    url: nwRequire('node:url'),
  };
}

function resolveProjectRoot(modules: NwjsModules): string {
  if (typeof window !== 'undefined' && window.location?.protocol === 'file:' && window.location.href) {
    return modules.path.dirname(modules.url.fileURLToPath(window.location.href));
  }
  if (typeof process !== 'undefined') {
    if (process.mainModule?.filename) {
      return modules.path.dirname(process.mainModule.filename);
    }
    return process.cwd();
  }
  return '.';
}

export class ResourceNotFoundError extends Error {
  readonly #resourceNotFound = true;
  readonly uri: string;
  readonly url: string;

  constructor(uri: string, url: string) {
    super(`Resource not found: "${uri}" (${url}).`);
    this.name = 'ResourceNotFoundError';
    this.uri = uri;
    this.url = url;
  }

  static is(value: unknown): value is ResourceNotFoundError {
    return Guard.IsObject(value) && #resourceNotFound in value && value.#resourceNotFound;
  }
}

export function normalizeResourceDir(resourceDir: string): string {
  if (!Guard.IsString(resourceDir)) {
    throw new TypeError('Resource directory must be a string.');
  }
  const trimmed = resourceDir.trim().replaceAll('\\', '/');
  if (!trimmed) {
    return '';
  }
  const leadingSlash = trimmed.startsWith('/');
  const segments: Array<string> = [];
  for (const segment of trimmed.split('/')) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      throw new TypeError('Resource directory cannot contain ".." segments.');
    }
    segments.push(segment);
  }
  if (!segments.length) {
    return leadingSlash ? '/' : '';
  }
  return `${leadingSlash ? '/' : ''}${segments.join('/')}`;
}

export function resolveResourceUri(uri: string, resourceDir = ''): string {
  if (!Guard.IsString(uri) || !uri.startsWith('res://')) {
    throw new TypeError(`Resource URI "${String(uri)}" must start with "res://".`);
  }
  const rawPath = uri.slice('res://'.length);
  if (!rawPath || rawPath.includes('\\') || rawPath.includes('?') || rawPath.includes('#')) {
    throw new TypeError(`Invalid resource URI "${uri}".`);
  }
  const segments = rawPath.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      throw new TypeError(`Invalid path segment in resource URI "${uri}".`);
    }
  }

  const base = normalizeResourceDir(resourceDir);
  const encodedPath = segments.map(encodeURIComponent).join('/');
  if (!base) {
    return encodedPath;
  }
  if (base === '/') {
    return `/${encodedPath}`;
  }
  const leadingSlash = base.startsWith('/');
  const encodedBase = base
    .slice(leadingSlash ? 1 : 0)
    .split('/')
    .map(encodeURIComponent)
    .join('/');
  return `${leadingSlash ? '/' : ''}${encodedBase}/${encodedPath}`;
}

function resolveRelativeUrl(baseUrl: string, relativePath: string): string {
  if (!Guard.IsString(relativePath) || !relativePath.trim()) {
    throw new TypeError('Expected a non-empty relative resource path.');
  }
  const cleaned = relativePath.trim().replaceAll('\\', '/');
  if (cleaned.startsWith('/') || cleaned.includes('?') || cleaned.includes('#')) {
    throw new TypeError(`Invalid relative resource path "${relativePath}".`);
  }
  const leadingSlash = baseUrl.startsWith('/');
  const baseSegments = baseUrl
    .slice(leadingSlash ? 1 : 0)
    .split('/')
    .slice(0, -1)
    .filter(Boolean);

  for (const segment of cleaned.split('/')) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (!baseSegments.length) {
        throw new TypeError(`Relative resource path "${relativePath}" escapes the resource root.`);
      }
      baseSegments.pop();
      continue;
    }
    baseSegments.push(encodeURIComponent(segment));
  }
  return `${leadingSlash ? '/' : ''}${baseSegments.join('/')}`;
}

function isRemoteUrl(url: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url);
}

function isNotFoundCode(error: unknown): boolean {
  return Guard.IsObject(error) && 'code' in error && error.code === 'ENOENT';
}

async function readNwjsFile(url: string, uri: string): Promise<ArrayBuffer> {
  const modules = loadNwjsModules();
  const baseDir = resolveProjectRoot(modules);
  const decodedSegments = url
    .slice(url.startsWith('/') ? 1 : 0)
    .split('/')
    .map(decodeURIComponent);
  const localPath = url.startsWith('/')
    ? modules.path.join('/', ...decodedSegments)
    : modules.path.join(baseDir, ...decodedSegments);
  try {
    const buffer = await modules.fs.promises.readFile(localPath);
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  } catch (error) {
    if (isNotFoundCode(error)) {
      throw new ResourceNotFoundError(uri, url);
    }
    throw error;
  }
}

async function readBinary(url: string, uri: string): Promise<ArrayBuffer> {
  if (Utils.isNwjs() && typeof require === 'function' && !isRemoteUrl(url)) {
    return readNwjsFile(url, uri);
  }
  const response = await fetch(url);
  if (response.status === 404) {
    throw new ResourceNotFoundError(uri, url);
  }
  if (!response.ok) {
    throw new Error(`Failed to load resource "${uri}" (${url}): HTTP ${response.status}.`);
  }
  return response.arrayBuffer();
}

async function readText(url: string, uri: string): Promise<string> {
  if (Utils.isNwjs() && typeof require === 'function' && !isRemoteUrl(url)) {
    const buffer = await readNwjsFile(url, uri);
    return new TextDecoder().decode(buffer);
  }
  const response = await fetch(url);
  if (response.status === 404) {
    throw new ResourceNotFoundError(uri, url);
  }
  if (!response.ok) {
    throw new Error(`Failed to load resource "${uri}" (${url}): HTTP ${response.status}.`);
  }
  return response.text();
}

function isSpritesheetData(value: unknown): value is SpritesheetData {
  if (!Guard.IsObject(value) || !('frames' in value) || !Guard.IsObject(value.frames)) {
    return false;
  }
  if (!('meta' in value) || !Guard.IsObject(value.meta)) {
    return false;
  }
  return 'image' in value.meta && Guard.IsString(value.meta.image) && value.meta.image.length > 0;
}

export class SceneResourceLoader {
  readonly #getResourceDir: () => string;
  readonly #encryptedTextures = new Map<string, Promise<Texture>>();
  readonly #encryptedAtlases = new Map<string, Promise<Spritesheet>>();

  constructor(getResourceDir: () => string) {
    this.#getResourceDir = getResourceDir;
  }

  resolve(uri: string): string {
    return resolveResourceUri(uri, this.#getResourceDir());
  }

  async loadJson(uri: string): Promise<JsonValue> {
    const url = this.resolve(uri);
    const text = await readText(url, uri);
    return copyJson(JSON.parse(text), uri);
  }

  async loadOptionalJson(uri: string): Promise<JsonValue | undefined> {
    try {
      return await this.loadJson(uri);
    } catch (error) {
      if (ResourceNotFoundError.is(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async loadTexture(uri: string): Promise<Texture> {
    const url = this.resolve(uri);
    if (!Utils.hasEncryptedImages()) {
      const texture = await PIXI.Assets.load<Texture>(url);
      if (!texture) {
        throw new TypeError(`Resource "${uri}" (${url}) did not resolve to a PixiJS texture.`);
      }
      return texture;
    }
    return this.#loadEncryptedTexture(url, uri);
  }

  async loadAtlas(uri: string): Promise<Spritesheet> {
    const url = this.resolve(uri);
    if (!Utils.hasEncryptedImages()) {
      const sheet = await PIXI.Assets.load<Spritesheet>(url);
      if (!sheet?.textures) {
        throw new TypeError(`Resource "${uri}" (${url}) is not a PixiJS spritesheet.`);
      }
      return sheet;
    }
    return this.#loadEncryptedAtlas(url, uri);
  }

  clearCache(): void {
    this.#encryptedTextures.clear();
    this.#encryptedAtlases.clear();
  }

  #loadEncryptedTexture(url: string, uri: string): Promise<Texture> {
    const cached = this.#encryptedTextures.get(url);
    if (cached) {
      return cached;
    }
    const encryptedUrl = `${url}_`;
    const task = (async () => {
      const encrypted = await readBinary(encryptedUrl, uri);
      const decrypted = Utils.decryptArrayBuffer(encrypted);
      const blobUrl = URL.createObjectURL(new Blob([decrypted]));
      try {
        const texture = await PIXI.Assets.load<Texture>({ src: blobUrl, parser: 'texture' });
        if (!texture) {
          throw new TypeError(`Encrypted resource "${uri}" (${encryptedUrl}) did not resolve to a PixiJS texture.`);
        }
        return texture;
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
    })();
    this.#encryptedTextures.set(url, task);
    void task.catch(() => {
      if (this.#encryptedTextures.get(url) === task) {
        this.#encryptedTextures.delete(url);
      }
    });
    return task;
  }

  #loadEncryptedAtlas(url: string, uri: string): Promise<Spritesheet> {
    const cached = this.#encryptedAtlases.get(url);
    if (cached) {
      return cached;
    }
    const task = (async () => {
      const raw = JSON.parse(await readText(url, uri)) as unknown;
      if (!isSpritesheetData(raw)) {
        throw new TypeError(`Resource "${uri}" (${url}) is not a PixiJS spritesheet.`);
      }
      const imagePath = raw.meta.image;
      if (!imagePath) {
        throw new TypeError(`Spritesheet "${uri}" is missing meta.image.`);
      }
      const imageUrl = resolveRelativeUrl(url, imagePath);
      const texture = await this.#loadEncryptedTexture(imageUrl, uri);
      const sheet = new PIXI.Spritesheet({ texture, data: raw, resolutionFilename: imageUrl });
      await sheet.parse();
      return sheet;
    })();
    this.#encryptedAtlases.set(url, task);
    void task.catch(() => {
      if (this.#encryptedAtlases.get(url) === task) {
        this.#encryptedAtlases.delete(url);
      }
    });
    return task;
  }
}
