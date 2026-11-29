import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildRuntime } from '../packages/openmz/scripts/commands/build/runtime.ts';

const example = new URL('../examples/lumina/', import.meta.url);
const plugin = new URL('../plugins/openmz-lumina/dist/LuminaMZ.js', import.meta.url);

await buildRuntime({ outDir: fileURLToPath(example) });
await mkdir(new URL('js/plugins/', example), { recursive: true });
try {
  await copyFile(plugin, new URL('js/plugins/LuminaMZ.js', example));
  console.log('已复制 LuminaMZ.js，可在示例工程的插件管理器中启用。');
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  console.log('未找到 LuminaMZ 构建产物。当前可运行基础地图。');
}
console.log('工程入口：examples/lumina/game.rmmzproject');
