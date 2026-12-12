import { defineParameters, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
import { Game_SceneCore, ResourceManager } from './api.ts';
import { installBitmapLoading } from './resource/bitmap.ts';
import { installEngineFileLoading } from './resource/engine.ts';

export * from './api.ts';

definePlugin({
  author: 'OpenMZ',
  plugindesc: {
    default: 'Scene node tree, Prefab serialization, res:// resource loading, and view extension core for OpenMZ.',
    zh: 'OpenMZ 场景核心：提供节点树、Prefab 序列化、res:// 资源加载与多通道视图扩展。',
  },
  help: {
    default: [
      'OpenMzSceneCore.js',
      '',
      'Base plugin for the OpenMzScene* series. Place it above all plugins that depend on it.',
      '',
      'Key globals:',
      '- $gameScene: register/extend node types, load/instantiate Prefabs, serialize trees, bind views.',
      '- ResourceManager: share cached files with MZ and load res:// text, JSON, binary data, textures, and spritesheets.',
      '- OpenMz.SceneCore: Node, Node2D, Sprite2D, Control, SceneTree2D, Prop, and TypeBox schemas.',
      '',
      'Parameter:',
      '- Resource directory: base directory for res:// URIs (defaults to the project root).',
    ].join('\n'),
    zh: [
      'OpenMzSceneCore.js',
      '',
      'OpenMzScene* 系列插件的基础核心，需在插件管理器中排在所有依赖它的插件之前。',
      '',
      '主要全局对象：',
      '- $gameScene：注册与扩展节点类型、加载/实例化 Prefab、序列化场景树与绑定视图通道。',
      '- ResourceManager：与 MZ 共享文件缓存，加载 res:// 文本、JSON、二进制数据、贴图和图集。',
      '- OpenMz.SceneCore：导出 Node、Node2D、Sprite2D、Control、SceneTree2D、Prop 与 TypeBox schema。',
      '',
      '插件参数：',
      '- 资源目录：res:// 路径的基准目录，留空默认使用工程根目录。',
    ].join('\n'),
  },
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

installBitmapLoading();
installEngineFileLoading();
ResourceManager.resourceDir = resourceDir;
globalThis.ResourceManager = ResourceManager;
globalThis.$gameScene = new Game_SceneCore();
