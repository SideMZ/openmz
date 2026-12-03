import type { BuildPluginOptions } from './build.ts';
import { createDefineConfig } from 'c12';

export interface OpenMzConfig {
  plugin?: Partial<BuildPluginOptions>;
}

export const defineConfig: (config: OpenMzConfig) => OpenMzConfig = createDefineConfig<OpenMzConfig>();
