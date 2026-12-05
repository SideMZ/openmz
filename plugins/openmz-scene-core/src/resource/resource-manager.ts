import type fs from 'node:fs';
import type path from 'node:path';
import type nodeUrl from 'node:url';
import { Guard } from 'typebox/guard';
import { copyJson } from '../scene/schema';
import type { JsonValue } from '../scene/schema';
import { normalizeResourceDir, resolveRelativeUrl, resolveResourceUri, ResourceNotFoundError } from './uri';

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

function isNotFoundCode(error: unknown): boolean {
  return Guard.IsObject(error) && 'code' in error && error.code === 'ENOENT';
}

async function readNwjsFile(url: string, uri: string): Promise<ArrayBuffer> {
  const modules = loadNwjsModules();
  const baseDir = resolveProjectRoot(modules);
  const baseDirWithSep = baseDir.endsWith(modules.path.sep) ? baseDir : `${baseDir}${modules.path.sep}`;
  const fileUrl = url.startsWith('/')
    ? new URL(`file://${url}`)
    : new URL(`./${url}`, modules.url.pathToFileURL(baseDirWithSep));
  const localPath = modules.url.fileURLToPath(fileUrl);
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
  if (Utils.isNwjs() && typeof require === 'function') {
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
  if (Utils.isNwjs() && typeof require === 'function') {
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

export class ResourceManager {
  static #resourceDir = '';
  static readonly #encryptedTextures = new Map<string, Promise<Texture>>();
  static readonly #encryptedAtlases = new Map<string, Promise<Spritesheet>>();

  constructor() {
    throw new Error('This is a static class');
  }

  static get resourceDir(): string {
    return this.#resourceDir;
  }

  static set resourceDir(value: string) {
    this.#resourceDir = normalizeResourceDir(value);
  }

  static normalizeDir(resourceDir: string): string {
    return normalizeResourceDir(resourceDir);
  }

  static resolve(uri: string, resourceDir = this.#resourceDir): string {
    return resolveResourceUri(uri, resourceDir);
  }

  static isNotFoundError(value: unknown): value is ResourceNotFoundError {
    return ResourceNotFoundError.is(value);
  }

  static loadText(uri: string): Promise<string> {
    const url = this.resolve(uri);
    return readText(url, uri);
  }

  static loadBinary(uri: string): Promise<ArrayBuffer> {
    const url = this.resolve(uri);
    return readBinary(url, uri);
  }

  static async loadJson(uri: string): Promise<JsonValue> {
    const text = await this.loadText(uri);
    return copyJson(JSON.parse(text), uri);
  }

  static async loadOptionalJson(uri: string): Promise<JsonValue | undefined> {
    try {
      return await this.loadJson(uri);
    } catch (error) {
      if (this.isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  static async loadTexture(uri: string): Promise<Texture> {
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

  static async loadAtlas(uri: string): Promise<Spritesheet> {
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

  static clear(): void {
    this.#encryptedTextures.clear();
    this.#encryptedAtlases.clear();
  }

  static #loadEncryptedTexture(url: string, uri: string): Promise<Texture> {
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

  static #loadEncryptedAtlas(url: string, uri: string): Promise<Spritesheet> {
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
