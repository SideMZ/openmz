import { Guard } from 'typebox/guard';

const RESOURCE_ORIGIN = 'https://openmz.invalid';
const RESOURCE_ROOT = new URL('/__openmz_root__/', RESOURCE_ORIGIN);
const RES_PREFIX = 'res://';
const RES_PREFIX_LENGTH = RES_PREFIX.length;
const notFoundErrors = new WeakSet<object>();

export function isResourceUri(uri: string): boolean {
  return uri.startsWith(RES_PREFIX);
}

export interface ResourceBase {
  readonly baseDir: string;
  readonly leadingSlash: boolean;
  readonly baseUrl: URL;
  readonly basePrefix: string;
}

function isFastPathChar(code: number): boolean {
  return (
    (code >= 97 && code <= 122) || // a-z
    (code >= 65 && code <= 90) || // A-Z
    (code >= 48 && code <= 57) || // 0-9
    code === 46 || // .
    code === 45 || // -
    code === 95 || // _
    code === 126 // ~
  );
}

/**
 * Validate a `res://` URI in a single pass and report whether every path character
 * is safe unencoded ASCII (so WHATWG URL normalization can be skipped).
 */
function scanResourceUri(uri: string): boolean {
  if (!Guard.IsString(uri) || !uri.startsWith(RES_PREFIX)) {
    throw new TypeError(`Resource URI "${String(uri)}" must start with "res://".`);
  }
  const len = uri.length;
  if (len === RES_PREFIX_LENGTH) {
    throw new TypeError(`Invalid resource URI "${uri}".`);
  }
  let segStart = RES_PREFIX_LENGTH;
  let allFast = true;
  let invalidSegment = false;
  for (let i = RES_PREFIX_LENGTH; i < len; i++) {
    const code = uri.charCodeAt(i);
    if (code === 92 || code === 63 || code === 35) {
      throw new TypeError(`Invalid resource URI "${uri}".`);
    }
    if (code === 47) {
      const segLen = i - segStart;
      if (
        segLen === 0 ||
        (segLen === 1 && uri.charCodeAt(segStart) === 46) ||
        (segLen === 2 && uri.charCodeAt(segStart) === 46 && uri.charCodeAt(segStart + 1) === 46)
      ) {
        invalidSegment = true;
      }
      segStart = i + 1;
    } else if (allFast && !isFastPathChar(code)) {
      allFast = false;
    }
  }
  const lastSegLen = len - segStart;
  if (
    invalidSegment ||
    lastSegLen === 0 ||
    (lastSegLen === 1 && uri.charCodeAt(segStart) === 46) ||
    (lastSegLen === 2 && uri.charCodeAt(segStart) === 46 && uri.charCodeAt(segStart + 1) === 46)
  ) {
    throw new TypeError(`Invalid path segment in resource URI "${uri}".`);
  }
  return allFast;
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

export const DEFAULT_RESOURCE_BASE: ResourceBase = {
  baseDir: '',
  leadingSlash: false,
  baseUrl: RESOURCE_ROOT,
  basePrefix: '',
};

export function createResourceBase(resourceDir: string): ResourceBase {
  const baseDir = normalizeResourceDir(resourceDir);
  if (baseDir === '') {
    return DEFAULT_RESOURCE_BASE;
  }
  const leadingSlash = baseDir.startsWith('/');
  const baseUrl =
    baseDir === '/' ? RESOURCE_ROOT : new URL(`./${leadingSlash ? baseDir.slice(1) : baseDir}/`, RESOURCE_ROOT);
  const basePrefix = fromVirtualUrl(baseUrl, leadingSlash);
  return { baseDir, leadingSlash, baseUrl, basePrefix };
}

export function validateResourceUri(uri: string): void {
  if (scanResourceUri(uri)) {
    return;
  }
  const resolved = new URL(`./${uri.slice(RES_PREFIX_LENGTH)}`, RESOURCE_ROOT);
  if (!resolved.pathname.startsWith(RESOURCE_ROOT.pathname)) {
    throw new TypeError(`Invalid resource URI "${uri}".`);
  }
}

export function resolveResourceUriWithBase(uri: string, base: ResourceBase): string {
  const allFast = scanResourceUri(uri);
  const rawPath = uri.slice(RES_PREFIX_LENGTH);
  if (allFast) {
    return base.basePrefix ? `${base.basePrefix}${rawPath}` : rawPath;
  }

  const resolved = new URL(`./${rawPath}`, base.baseUrl);
  if (!resolved.pathname.startsWith(base.baseUrl.pathname)) {
    throw new TypeError(`Invalid resource URI "${uri}".`);
  }
  return fromVirtualUrl(resolved, base.leadingSlash);
}

export function resolveResourceUri(uri: string, resourceDir = ''): string {
  const base = resourceDir === '' ? DEFAULT_RESOURCE_BASE : createResourceBase(resourceDir);
  return resolveResourceUriWithBase(uri, base);
}

export function resolveRelativeUrl(baseUrl: string, relativePath: string): string {
  const trimmed = Guard.IsString(relativePath) ? relativePath.trim() : '';
  if (!trimmed) {
    throw new TypeError('Expected a non-empty relative resource path.');
  }
  const cleaned = trimmed.replaceAll('\\', '/');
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
