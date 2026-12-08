import { Guard } from 'typebox/guard';

const RESOURCE_ORIGIN = 'https://openmz.invalid';
const RESOURCE_ROOT = new URL('/__openmz_root__/', RESOURCE_ORIGIN);
const notFoundErrors = new WeakSet<object>();

export interface ResourceBase {
  readonly baseDir: string;
  readonly leadingSlash: boolean;
  readonly baseUrl: URL;
}

export class ResourceNotFoundError extends Error {
  readonly uri: string;
  readonly url: string;

  constructor(uri: string, url: string) {
    super(`Resource not found: "${uri}" (${url}).`);
    this.name = 'ResourceNotFoundError';
    this.uri = uri;
    this.url = url;
    notFoundErrors.add(this);
  }

  static is(value: unknown): value is ResourceNotFoundError {
    return Guard.IsObject(value) && notFoundErrors.has(value);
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
  if (trimmed.includes('?') || trimmed.includes('#')) {
    throw new TypeError(`Invalid resource directory "${resourceDir}".`);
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

function toVirtualUrl(path: string): URL {
  return new URL(`./${path.startsWith('/') ? path.slice(1) : path}`, RESOURCE_ROOT);
}

function fromVirtualUrl(url: URL, leadingSlash: boolean): string {
  const relative = url.pathname.slice(RESOURCE_ROOT.pathname.length);
  return leadingSlash ? `/${relative}` : relative;
}

export function createResourceBase(resourceDir: string): ResourceBase {
  const baseDir = normalizeResourceDir(resourceDir);
  const leadingSlash = baseDir.startsWith('/');
  const baseUrl =
    !baseDir || baseDir === '/'
      ? RESOURCE_ROOT
      : new URL(`./${leadingSlash ? baseDir.slice(1) : baseDir}/`, RESOURCE_ROOT);
  return { baseDir, leadingSlash, baseUrl };
}

export function resolveResourceUriWithBase(uri: string, base: ResourceBase): string {
  if (!Guard.IsString(uri) || !uri.startsWith('res://')) {
    throw new TypeError(`Resource URI "${String(uri)}" must start with "res://".`);
  }
  const rawPath = uri.slice('res://'.length);
  if (!rawPath || rawPath.includes('\\') || rawPath.includes('?') || rawPath.includes('#')) {
    throw new TypeError(`Invalid resource URI "${uri}".`);
  }
  for (const segment of rawPath.split('/')) {
    if (!segment || segment === '.' || segment === '..') {
      throw new TypeError(`Invalid path segment in resource URI "${uri}".`);
    }
  }

  const resolved = new URL(`./${rawPath}`, base.baseUrl);
  if (!resolved.pathname.startsWith(base.baseUrl.pathname)) {
    throw new TypeError(`Invalid resource URI "${uri}".`);
  }
  return fromVirtualUrl(resolved, base.leadingSlash);
}

const DEFAULT_RESOURCE_BASE: ResourceBase = {
  baseDir: '',
  leadingSlash: false,
  baseUrl: RESOURCE_ROOT,
};

export function resolveResourceUri(uri: string, resourceDir = ''): string {
  const base = resourceDir === '' ? DEFAULT_RESOURCE_BASE : createResourceBase(resourceDir);
  return resolveResourceUriWithBase(uri, base);
}

export function resolveRelativeUrl(baseUrl: string, relativePath: string): string {
  if (!Guard.IsString(relativePath) || !relativePath.trim()) {
    throw new TypeError('Expected a non-empty relative resource path.');
  }
  const cleaned = relativePath.trim().replaceAll('\\', '/');
  if (cleaned.startsWith('/') || cleaned.includes('?') || cleaned.includes('#')) {
    throw new TypeError(`Invalid relative resource path "${relativePath}".`);
  }
  const leadingSlash = baseUrl.startsWith('/');
  const anchor = toVirtualUrl(baseUrl);
  const resolved = new URL(cleaned, anchor);
  if (resolved.origin !== RESOURCE_ORIGIN) {
    throw new TypeError(`Invalid relative resource path "${relativePath}".`);
  }
  if (!resolved.pathname.startsWith(RESOURCE_ROOT.pathname)) {
    throw new TypeError(`Relative resource path "${relativePath}" escapes the resource root.`);
  }
  return fromVirtualUrl(resolved, leadingSlash);
}
