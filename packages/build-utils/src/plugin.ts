import type { BundleScriptOptions } from './output.ts';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { Lang, parse } from '@ast-grep/napi';
import { createPluginMacroPlugin, emitPluginBanner } from './macro/index.ts';
import { bundleScript, formatOutput } from './output.ts';
import { transformClasses } from './transform-classes.ts';

export interface BuildPluginOptions {
  entry: string;
  outFile: string;
  transformPrototype?: boolean;
  bundleOptions?: BundleScriptOptions;
}

function extractManualHeader(entrySource: string): string {
  return parse(Lang.TypeScript, entrySource)
    .root()
    .children()
    .filter((node) => {
      if (node.kind() !== 'comment') {
        return false;
      }
      const text = node.text();
      return text.startsWith('/*:') || text.startsWith('/*~struct~');
    })
    .map((node) => node.text())
    .join('\n');
}

export async function buildPlugin({ entry, outFile, transformPrototype = true, bundleOptions }: BuildPluginOptions) {
  const entryPath = resolve(entry);
  const file = resolve(outFile);
  const filename = basename(file);
  const fallbackPluginName = filename.replace(/\.js$/i, '');
  const macroController = createPluginMacroPlugin(fallbackPluginName);

  const userPlugins = bundleOptions?.plugins;
  const mergedPlugins = userPlugins
    ? Array.isArray(userPlugins)
      ? [macroController.plugin, ...userPlugins]
      : [macroController.plugin, userPlugins]
    : [macroController.plugin];

  const bundled = await bundleScript(entryPath, {
    ...bundleOptions,
    plugins: mergedPlugins,
  });

  const header = macroController.hasMacros()
    ? emitPluginBanner(macroController.collected)
    : extractManualHeader(await readFile(entryPath, 'utf8'));

  const body = transformPrototype ? transformClasses(bundled, filename) : bundled;
  const combined = header ? `${header}\n${body}` : body;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, await formatOutput(file, combined));
  return file;
}
