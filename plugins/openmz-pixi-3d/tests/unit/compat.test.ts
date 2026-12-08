import vm from 'node:vm';
import { rolldown } from 'rolldown';
import { describe, expect, it } from 'vitest';
import config from '../../rolldown.config.ts';

describe('OpenMzPixi3D bundle preflight', () => {
  it('throws OpenMZ compatibility error before evaluating @pixi/3d internals', async () => {
    const { output, ...input } = config;
    const bundle = await rolldown(input);
    let bundled: string;
    try {
      const result = await bundle.generate(output);
      bundled = result.output[0].code;
    } finally {
      await bundle.close();
    }

    const vanillaMz = vm.createContext({
      Utils: { RPGMAKER_NAME: 'MZ', RPGMAKER_VERSION: '1.8.0' },
      PIXI: { VERSION: '5.3.12' },
    });

    expect(() => {
      vm.runInContext(bundled, vanillaMz);
    }).toThrow(/OpenMzPixi3D requires OpenMZ 2\.0\.0 or later \(detected MZ 1\.8\.0\)\./);
  });
});
