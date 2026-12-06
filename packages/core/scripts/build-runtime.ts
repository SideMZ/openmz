import type { RuntimeMetadata } from '@openmz-internal/release-spec';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Lang, parse } from '@ast-grep/napi';
import { bundleScript, formatOutput, restorePixiInitializers, transformClasses } from '@openmz-internal/build-utils';
import { coreScripts, isVersion, runtimeFormat, statePath } from '@openmz-internal/release-spec';
import { emitEngineSource } from './emit-engine.ts';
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

const libraryProcessors = new Map<string, (sourcePath: string, metadata: RuntimeMetadata) => Promise<string | Buffer>>([
  [
    'pixi.js',
    async (sourcePath, metadata) => {
      const pixi = await bundleScript(sourcePath, {
        name: 'PIXI',
        plugins: [
          {
            name: 'strip-container-name',
            transform(code, id) {
              if (!/[\\/]findMixin\.mjs$/.test(id)) {
                return null;
              }
              return stripContainerNameAccessor(code);
            },
          },
        ],
        banner: `/*! PixiJS v${metadata.pixiVersion} | ${pixiLicense} | https://pixijs.com
 * Modified by OpenMZ v${metadata.version} | https://github.com/enpitsuLin/openmz
 * Runtime format: ${metadata.format}; modern JavaScript syntax preserved.
 * Classes converted to functions/prototypes for legacy plugin construction.
 */`,
      });
      return transformClasses(pixi, 'js/libs/pixi.js');
    },
  ],
]);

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
  await Promise.all(
    files.map(async (path) => {
      const librarySource = librarySources.get(path);
      let content;
      if (path === statePath) {
        content = `${JSON.stringify(metadata, null, 2)}\n`;
      } else if (librarySource) {
        const processLibrary = libraryProcessors.get(basename(path));
        content = processLibrary
          ? await processLibrary(librarySource, metadata)
          : await readFile(librarySource, path.endsWith('.js') ? 'utf8' : null);
      } else {
        const sourcePath = join(engineDir, path.slice(3).replace(/\.js$/, '.ts'));
        let source = emitEngineSource(await readFile(sourcePath, 'utf8'));
        if (path.startsWith('js/rmmz_')) {
          source = restorePixiInitializers(source, path);
          source = transformClasses(source, path);
        }
        content = source;
      }
      if (typeof content === 'string') {
        content = await formatOutput(path, content);
      }
      const target = join(outDir, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
    }),
  );
  return { outDir, files, metadata };
}

if (import.meta.main) {
  const { metadata, files, outDir } = await buildRuntime();
  console.log(`Built OpenMZ ${metadata.version}: ${files.length} runtime files in ${outDir}`);
}
