import type buffer from 'node:buffer';
import type { Buffer } from 'node:buffer';
import type crypto from 'node:crypto';
import type fs from 'node:fs';
import type { Stats } from 'node:fs';
import type http from 'node:http';
import type https from 'node:https';
import type path from 'node:path';
import type url from 'node:url';
import type zlib from 'node:zlib';
import type { ArchiveEntry, ReleaseManifest, RuntimeMetadata } from '@openmz-internal/release-spec';

export interface NodeModules {
  fs: typeof fs;
  path: typeof path;
  url: typeof url;
  buffer: typeof buffer;
  http: typeof http;
  https: typeof https;
  crypto: typeof crypto;
  zlib: typeof zlib;
}

export type NodeRequire = <K extends keyof NodeModules>(name: K) => NodeModules[K];

export type DownloadCallback = (loaded: number, total: number) => void;

export interface FetchOptions {
  onData?: DownloadCallback;
  maxBytes?: number;
  maxRedirects?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface FetchResult {
  buffer: Buffer;
  finalUrl: string;
  redirectChain: Array<string>;
}

export interface ProjectOptions {
  projectRoot: string;
  nodeRequire: NodeRequire;
}

export type ParsedManifest = Omit<ReleaseManifest, 'schemaVersion' | 'publishedAt'>;

export interface UpdateCheck {
  installed: RuntimeMetadata | null;
  manifest: ParsedManifest;
  available: boolean;
}

export interface DownloadProgress {
  phase: 'download';
  file: string;
  loaded: number;
  total: number;
}

export type UpdateProgress = DownloadProgress | { phase: 'verify' } | { phase: 'apply'; total: number };

export interface InstallOptions extends ProjectOptions {
  update: UpdateCheck;
  onProgress?: (event: UpdateProgress) => void | Promise<void>;
  onDownload?: (event: DownloadProgress) => void;
  signal?: AbortSignal;
}

export interface InstallResult extends RuntimeMetadata {
  updatedFiles: Array<string>;
  backupRelativeDir: string;
  requiresRestart: true;
}

export interface PlannedUpgradeFile extends ArchiveEntry {
  targetPath: string;
  stat?: Stats;
}

export interface UpgradePlan {
  root: string;
  files: Array<PlannedUpgradeFile>;
}

export type UpdaterErrorCode =
  | 'ABORTED'
  | 'HTTP_ERROR'
  | 'INCOMPLETE_DOWNLOAD'
  | 'NETWORK_TIMEOUT'
  | 'TOO_MANY_REDIRECTS'
  | 'UNSAFE_PROTOCOL'
  | 'UNSAFE_REDIRECT'
  | 'RESPONSE_TOO_LARGE'
  | 'INVALID_MANIFEST'
  | 'ARCHIVE_SIZE_MISMATCH'
  | 'ARCHIVE_CHECKSUM_MISMATCH'
  | 'INVALID_ARCHIVE'
  | 'UNSAFE_ARCHIVE_PATH'
  | 'PROTECTED_PATH'
  | 'DUPLICATE_ARCHIVE_PATH'
  | 'MISSING_RUNTIME_FILE'
  | 'METADATA_MISMATCH'
  | 'INVALID_INSTALLED_METADATA'
  | 'UNSAFE_TARGET_PATH'
  | 'ROLLBACK_INCOMPLETE';

export type UpdaterErrorDetails = Readonly<Record<string, string | number | ReadonlyArray<string>>>;

export interface UpdaterError extends Error {
  readonly code: UpdaterErrorCode;
  readonly details?: UpdaterErrorDetails;
}
