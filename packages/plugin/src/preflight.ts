export interface OpenMzRuntimeOptions {
  pluginName?: string;
  minEngineVersion?: string;
}

const REQUIRED_ENGINE_NAME = 'OPENMZ';
const DEFAULT_PLUGIN_NAME = 'This plugin';
const DEFAULT_MIN_ENGINE_VERSION = '2.0.0';

type SemverTuple = [major: number, minor: number, patch: number];

function parseVersion(version: string): SemverTuple | null {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(version.trim());
  if (!match) {
    return null;
  }
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

function compareVersions(a: SemverTuple, b: SemverTuple): number {
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) {
      return 1;
    }
    if (a[i] < b[i]) {
      return -1;
    }
  }
  return 0;
}

/**
 * Verifies that the current runtime is OpenMZ and meets the required engine version.
 */
export function assertOpenMzRuntime({
  pluginName = DEFAULT_PLUGIN_NAME,
  minEngineVersion = DEFAULT_MIN_ENGINE_VERSION,
}: OpenMzRuntimeOptions = {}): void {
  const requiredEngineVersion = parseVersion(minEngineVersion);
  if (!requiredEngineVersion) {
    throw new Error(`Invalid minEngineVersion: ${minEngineVersion}`);
  }

  const { RPGMAKER_NAME: name, RPGMAKER_VERSION: version } = Utils;
  const engineVersion = parseVersion(version);
  if (name !== REQUIRED_ENGINE_NAME || !engineVersion || compareVersions(engineVersion, requiredEngineVersion) < 0) {
    throw new Error(`${pluginName} requires OpenMZ ${minEngineVersion} or later (detected ${name} ${version}).`);
  }
}
