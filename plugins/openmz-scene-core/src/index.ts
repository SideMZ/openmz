import { defineParameters, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
import { Game_SceneCore, ResourceManager } from './api';

export * from './api';

definePlugin({
  default: { plugindesc: 'Scene core for OpenMZ.', author: 'OpenMZ' },
  zh: { plugindesc: 'OpenMZ 场景核心插件。' },
});

const { resourceDir } = defineParameters({
  resourceDir: MZAnnotationType.String({
    default: '',
    text: {
      default: 'Resource directory',
      zh: '资源目录',
    },
    desc: {
      default:
        'The directory where the resources are located. Used for resolving res:// resource paths. Defaults to the project root directory.',
      zh: '资源所在的目录。用于 res:// 资源路径的解析。默认为项目根目录。',
    },
  }),
});

ResourceManager.resourceDir = resourceDir;
globalThis.ResourceManager = ResourceManager;
globalThis.$gameScene = new Game_SceneCore();
