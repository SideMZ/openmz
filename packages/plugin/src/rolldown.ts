import type { Plugin } from 'rolldown';
import { createPluginMacroPlugin } from './rolldown/macro/transform.ts';
import { formatPlugin } from './rolldown/format.ts';
import { transformClasses } from './rolldown/transform-classes.ts';

export { formatPlugin } from './rolldown/format.ts';

export interface PrototypePluginOptions {
  /** Also transform emitted global scripts matching this pattern. */
  includeAssets?: RegExp;
}

/** Converts bundled classes to functions and prototypes for RPG Maker plugin construction. */
export function prototypePlugin({ includeAssets }: PrototypePluginOptions = {}): Plugin {
  return {
    name: 'openmz-prototype',
    renderChunk(code, chunk) {
      return { code: transformClasses(code, chunk.fileName), map: null };
    },
    generateBundle(_options, bundle) {
      if (includeAssets) {
        for (const output of Object.values(bundle)) {
          if (output.type === 'asset' && typeof output.source === 'string' && includeAssets.test(output.fileName)) {
            output.source = transformClasses(output.source, output.fileName);
          }
        }
      }
    },
  };
}

export interface OpenMzPluginOptions {
  /** Convert classes to prototypes. Defaults to true. */
  transformPrototype?: boolean;
}

/** Compiles one RPG Maker MZ plugin, including macros, annotations and formatted output. */
export function openmzPlugin({ transformPrototype = true }: OpenMzPluginOptions = {}): Array<Plugin> {
  return [createPluginMacroPlugin(), ...(transformPrototype ? [prototypePlugin()] : []), formatPlugin()];
}
