function getCurrentScriptSrc(): string {
  if (typeof document === 'undefined') {
    return '';
  }
  const script = document.currentScript;
  return script && 'src' in script && typeof script.src === 'string' ? script.src : '';
}

/**
 * Resolves the active RPG Maker MZ plugin name from a script URL, falling back to `fallbackName`.
 */
export function resolvePluginName(fallbackName: string, scriptSrc: string = getCurrentScriptSrc()): string {
  if (!scriptSrc) {
    return fallbackName;
  }
  const filename = scriptSrc.split('/').pop();
  if (!filename) {
    return fallbackName;
  }
  const stripped = filename.replace(/\.js(?:\?.*)?$/i, '');
  try {
    return decodeURIComponent(stripped) || fallbackName;
  } catch {
    return stripped || fallbackName;
  }
}

export { assertOpenMzRuntime } from './preflight.ts';
export type { OpenMzRuntimeOptions, RuntimeGlobals } from './preflight.ts';
