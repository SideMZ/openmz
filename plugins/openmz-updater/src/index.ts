import { defineParameters, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
import { setupUpdater } from './ui.ts';

definePlugin({
  default: {
    plugindesc: 'Check for OpenMZ updates and install the prototype runtime.',
    author: 'OpenMZ',
    help: [
      'OpenMzUpdater.js',
      '',
      "Install OpenMzUpdater.js in your project's js/plugins/ directory.",
      'In NW.js, checks the configured manifest when the title scene first opens.',
      'Prompts only when a newer version is available. Installation verifies the',
      'archive, backs up replaced files, and rolls back on failure.',
      'Installed version metadata is stored in js/openmz.json. The updater remains',
      'enabled and never rewrites js/plugins.js. Restart to use an installed update.',
    ].join('\n'),
  },
  zh: {
    plugindesc: '检查 OpenMZ 更新并安装原型式引擎和 PixiJS 8。',
    author: 'OpenMZ',
    help: [
      'OpenMzUpdater.js',
      '',
      '将 OpenMzUpdater.js 放入工程的 js/plugins/ 并启用。',
      '在 NW.js 中首次进入标题画面时检查更新，有新版本时显示版本并询问安装。',
      '安装前校验压缩包，备份被替换的文件；安装失败则回滚。',
      'js/openmz.json 保存已安装版本。插件保持启用，不修改 js/plugins.js。',
      '安装完成后重启游戏生效。留空更新清单地址时不检查更新。',
    ].join('\n'),
  },
});

const { manifestUrl } = defineParameters({
  manifestUrl: MZAnnotationType.String({
    default: '',
    text: {
      default: 'Manifest URL',
      zh: '更新清单地址',
    },
    desc: {
      default: 'URL of an OpenMZ schemaVersion 1 release manifest.',
      zh: 'OpenMZ schemaVersion 1 发布清单的 URL。',
    },
  }),
});

setupUpdater(manifestUrl);
