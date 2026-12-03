import { dirname, resolve } from 'node:path';
import { loadConfig } from 'c12';
import { defineCommand, runMain } from 'citty';
import { buildPlugin } from './build.ts';
import type { OpenMzConfig } from './index.ts';

const build = defineCommand({
  meta: { name: 'build', description: 'Build an RPG Maker MZ plugin' },
  args: {
    cwd: { type: 'string', description: 'Plugin project directory' },
    config: { type: 'string', description: 'Path to the configuration file' },
    entry: { type: 'string', description: 'Plugin entry file' },
    'out-file': { type: 'string', description: 'Output plugin JS file' },
  },
  async run({ args }) {
    const cwd = resolve(args.cwd ?? '.');
    const { config, configFile } = await loadConfig<OpenMzConfig>({
      name: 'openmz',
      cwd,
      configFile: args.config,
      configFileRequired: Boolean(args.config),
      defaults: { plugin: { entry: 'src/index.ts' } },
      overrides: {
        plugin: {
          ...(args.entry !== undefined && { entry: args.entry }),
          ...(args['out-file'] !== undefined && { outFile: args['out-file'] }),
        },
      },
    });
    const { entry, outFile, ...options } = config.plugin ?? {};
    if (!entry || !outFile) {
      throw new Error('Set plugin.entry and plugin.outFile in openmz.config.ts or pass --entry and --out-file.');
    }
    const root = configFile ? dirname(configFile) : cwd;
    const file = await buildPlugin({ ...options, entry: resolve(root, entry), outFile: resolve(root, outFile) });
    console.log('Built plugin:', file);
  },
});

await runMain(
  defineCommand({
    meta: { name: 'openmz', description: 'OpenMZ plugin tools' },
    subCommands: { plugin: defineCommand({ meta: { name: 'plugin' }, subCommands: { build } }) },
  }),
);
