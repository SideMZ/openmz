import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertOpenMzRuntime } from '../../plugin/index.ts';

describe('assertOpenMzRuntime', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(['2.0.0', '2.1.3'])('accepts OpenMZ %s', (version) => {
    vi.stubGlobal('Utils', { RPGMAKER_NAME: 'OPENMZ', RPGMAKER_VERSION: version });
    expect(() => assertOpenMzRuntime()).not.toThrow();
  });

  it('rejects vanilla RPG Maker MZ', () => {
    vi.stubGlobal('Utils', { RPGMAKER_NAME: 'MZ', RPGMAKER_VERSION: '1.8.0' });
    expect(() => assertOpenMzRuntime({ pluginName: 'OpenMzPixi3D' })).toThrow(
      'OpenMzPixi3D requires OpenMZ 2.0.0 or later (detected MZ 1.8.0).',
    );
  });

  it.each([
    ['1.9.9', '2.0.0'],
    ['2.0.0', '2.1.0'],
  ])('rejects OpenMZ %s when %s is required', (version, minEngineVersion) => {
    vi.stubGlobal('Utils', { RPGMAKER_NAME: 'OPENMZ', RPGMAKER_VERSION: version });
    expect(() => assertOpenMzRuntime({ pluginName: 'OpenMzPixi3D', minEngineVersion })).toThrow(
      `OpenMzPixi3D requires OpenMZ ${minEngineVersion} or later (detected OPENMZ ${version}).`,
    );
  });
});
