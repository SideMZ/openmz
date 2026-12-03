import type { NodeRequire } from '../types.ts';

export interface UpdaterEnvironment {
  readonly manifestUrl: string;
  readonly nodeRequire: NodeRequire;
  getProjectRoot(): string;
  getLocale(): string;
  reloadApp(): void;
  waitForRender(): Promise<void>;
}

function resolveProjectRoot(nodeRequire: NodeRequire): string {
  const path = nodeRequire('path');
  if (typeof window !== 'undefined' && window.location?.protocol === 'file:' && window.location.href) {
    return path.dirname(nodeRequire('url').fileURLToPath(window.location.href));
  }
  if (typeof process !== 'undefined') {
    if (process.mainModule?.filename) {
      return path.dirname(process.mainModule.filename);
    }
    return process.cwd();
  }
  return '.';
}

function reloadApplication(): void {
  const app = typeof nw === 'object' && nw.Window ? nw.Window.get() : null;
  if (app?.reloadIgnoringCache) {
    app.reloadIgnoringCache();
  } else if (typeof window !== 'undefined' && window.location?.reload) {
    window.location.reload();
  }
}

function waitForNextPaintedFrame(): Promise<void> {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

/**
 * Detects whether the plugin is running inside an RPG Maker MZ NW.js environment
 * with a non-empty `manifestUrl` parameter. Returns `null` when inert.
 */
export function detectUpdaterEnvironment(configuredManifestUrl: string): UpdaterEnvironment | null {
  const manifestUrl = configuredManifestUrl.trim();
  if (!manifestUrl || !Utils.isNwjs() || typeof require !== 'function') {
    return null;
  }

  const runtimeRequire = require;
  // NW.js resolves built-in modules by name and Node's require has no typed overloads for them.
  // oxlint-disable-next-line typescript/no-unsafe-return
  const nodeRequire: NodeRequire = (name) => runtimeRequire(name);

  return {
    manifestUrl,
    nodeRequire,
    getProjectRoot: () => resolveProjectRoot(nodeRequire),
    getLocale: () => $dataSystem?.locale || (typeof navigator !== 'undefined' && navigator.language) || 'en',
    reloadApp: reloadApplication,
    waitForRender: waitForNextPaintedFrame,
  };
}
