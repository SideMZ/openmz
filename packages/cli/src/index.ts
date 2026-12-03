import type { BuildPluginOptions } from './build.ts';
import { createDefineConfig } from 'c12';

export interface OpenMzConfig {
  build?: Partial<BuildPluginOptions>;
}

export const defineConfig: (config: OpenMzConfig) => OpenMzConfig = createDefineConfig<OpenMzConfig>();
