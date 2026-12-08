import type { Plugin } from 'rolldown';
import type { RuntimeMetadata } from '@openmz-internal/release-spec';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Lang, parse } from '@ast-grep/napi';
import { coreScripts, isVersion, runtimeFormat, statePath } from '@openmz-internal/release-spec';
import { rolldown } from 'rolldown';
// Core types must be generated before the plugin package can compile its public entry points.
import { formatPlugin, prototypePlugin } from '../../plugin/src/rolldown.ts';
import { emitEngineSource } from './emit-engine.ts';
import { restorePixiInitializers } from './restore-pixi.ts';
import packageInfo from '../package.json' with { type: 'json' };

export interface BuildRuntimeOptions {
  outDir?: string;
  version?: string;
}

export const packageRoot = fileURLToPath(new URL('../', import.meta.url));
export const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
export const runtimeDir = join(packageRoot, 'dist/runtime');

const engineDir = join(packageRoot, 'src');
const vendorLibraryDir = join(repoRoot, 'vendor/js/libs');
const sourceLibraryDir = join(engineDir, 'libs');
const pixiPath = 'js/libs/pixi.js';
const pixiPackage: unknown = JSON.parse(await readFile(join(packageRoot, 'node_modules/pixi.js/package.json'), 'utf8'));
if (
  !pixiPackage ||
  typeof pixiPackage !== 'object' ||
  !('version' in pixiPackage) ||
  typeof pixiPackage.version !== 'string' ||
  !('license' in pixiPackage) ||
  typeof pixiPackage.license !== 'string'
) {
  throw new Error('PixiJS package metadata is missing its version or license.');
}
const { version: pixiVersion, license: pixiLicense } = pixiPackage;

function stripContainerNameAccessor(code: string) {
  const root = parse(Lang.JavaScript, code).root();
  const accessors = root.findAll({
    rule: {
      kind: 'method_definition',
      has: { field: 'name', regex: '^name$' },
    },
  });
  if (accessors.length !== 2) {
    throw new Error(`Expected 2 Container#name accessors in findMixin.mjs, found ${accessors.length}`);
  }
  return root.commitEdits(
    accessors.map((node) => {
      const next = node.next();
      if (next?.text() === ',') {
        return { startPos: node.range().start.index, endPos: next.range().end.index, insertedText: '' };
      }
      return node.replace('');
    }),
  );
}

function runtimePlugin(librarySources: Map<string, string>, metadata: RuntimeMetadata): Plugin {
  return {
    name: 'openmz-runtime',
    async buildStart() {
      this.emitFile({ type: 'asset', fileName: statePath, source: JSON.stringify(metadata) });
      await Promise.all([
        ...coreScripts.map(async (name) => {
          const sourcePath = join(engineDir, name.replace(/\.js$/, '.ts'));
          this.addWatchFile(sourcePath);
          let source = emitEngineSource(await readFile(sourcePath, 'utf8'));
          if (name.startsWith('rmmz_')) {
            source = restorePixiInitializers(source, name);
          }
          // Assets preserve cross-script globals instead of entering the module bundling graph.
          this.emitFile({ type: 'asset', fileName: `js/${name}`, source });
        }),
        ...[...librarySources].map(async ([fileName, sourcePath]) => {
          if (fileName === pixiPath) {
            return;
          }
          this.addWatchFile(sourcePath);
          const source = await readFile(sourcePath, fileName.endsWith('.js') ? 'utf8' : null);
          this.emitFile({ type: 'asset', fileName, source });
        }),
      ]);
    },
    transform(code, id) {
      return /[\\/]findMixin\.mjs$/.test(id) ? stripContainerNameAccessor(code) : null;
    },
  };
}

export function resolveVersion(version: string = packageInfo.version) {
  const value = version.replace(/^v/, '');
  if (!isVersion(value)) {
    throw new Error(`Invalid release version: ${version}`);
  }
  return value;
}

export async function buildRuntime({ outDir = runtimeDir, version }: BuildRuntimeOptions = {}) {
  const metadata: RuntimeMetadata = {
    name: 'OpenMZ',
    version: resolveVersion(version),
    format: runtimeFormat,
    pixiVersion,
  };
  const librarySources = new Map<string, string>();
  for (const directory of [vendorLibraryDir, sourceLibraryDir]) {
    for (const name of await readdir(directory)) {
      librarySources.set(`js/libs/${name}`, join(directory, name));
    }
  }
  const files = [...coreScripts.map((name) => `js/${name}`), ...librarySources.keys(), statePath].sort();
  const bundle = await rolldown({
    input: librarySources.get(pixiPath),
    platform: 'browser',
    plugins: [
      runtimePlugin(librarySources, metadata),
      prototypePlugin({ includeAssets: /^js\/rmmz_.*\.js$/ }),
      formatPlugin(),
    ],
  });
  try {
    await bundle.write({
      dir: outDir,
      entryFileNames: pixiPath,
      format: 'iife',
      name: 'PIXI',
      codeSplitting: false,
      strict: false,
      banner: `/*! PixiJS v${metadata.pixiVersion} | ${pixiLicense} | https://pixijs.com
 * Modified by OpenMZ v${metadata.version} | https://github.com/enpitsuLin/openmz
 * Runtime format: ${metadata.format}; modern JavaScript syntax preserved.
 * Classes converted to functions/prototypes for legacy plugin construction.
 */`,
    });
  } finally {
    await bundle.close();
  }
  return { outDir, files, metadata };
}

if (import.meta.main) {
  const { metadata, files, outDir } = await buildRuntime();
  console.log(`Built OpenMZ ${metadata.version}: ${files.length} runtime files in ${outDir}`);
}
