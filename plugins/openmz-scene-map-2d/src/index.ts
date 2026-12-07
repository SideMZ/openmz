import { defineParameters, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
import { installSceneMap2D } from './hooks.ts';
import type { TileYSortMappingConfig } from './tile-ysort.ts';

export * from './api.ts';

definePlugin({
  author: 'OpenMZ',
  base: ['OpenMzSceneCore'],
  orderAfter: ['OpenMzSceneCore'],
  plugindesc: {
    default:
      'Integrates SceneCore 2D nodes into Scene_Map with lifecycle, save persistence, shared camera, and overlay layers.',
    zh: '为 Scene_Map 接入 SceneCore 二维节点、地图场景生命周期、存档持久化、共享相机与叠加层主机。',
  },
  help: {
    default: [
      'OpenMzSceneMap2D.js',
      '',
      'Requires OpenMzSceneCore placed above this plugin.',
      '',
      'Map note tag:',
      '  <scene:res://data/scenes/Map001.json>',
      'Loads and mounts the scene JSON on first map entry and persists changes in MZ saves.',
      '',
      'Key globals & extensions:',
      '- $gameMapScenes: query currentRoot() or root(mapId), and configure fixedDeltaTime (default 1/60s) / timeScale.',
      '- Spriteset_Map.mapCamera: shared per-frame quantized camera with wrap projection and culling.',
      '- Spriteset_Map.ensureMapLayer(id, order): register ordered overlay layers above Tilemap.',
      '- Spriteset_Map.pickSceneNode(x, y) / getSceneNodeSprite(node): node picking and sprite lookup.',
      '- View channel "openmz-scene-map/2d": receives { sprite, promptLayer } for Tilemap-sorted 2D views.',
    ].join('\n'),
    zh: [
      'OpenMzSceneMap2D.js',
      '',
      '依赖 OpenMzSceneCore，需将其排在本插件之前。',
      '',
      '地图备注标签：',
      '  <scene:res://data/scenes/Map001.json>',
      '首次进入地图时自动加载并挂载场景 JSON，且所有修改会随 MZ 存档自动持久化。',
      '',
      '主要接口与扩展：',
      '- $gameMapScenes：同步查询 currentRoot() / root(mapId)，并可通过 fixedDeltaTime（默认 1/60s）与 timeScale 控制逻辑步更新。',
      '- Spriteset_Map.mapCamera：共享逐帧像素量化相机快照，支持循环地图投影与视锥裁剪。',
      '- Spriteset_Map.ensureMapLayer(id, order)：在 Tilemap 上方按序注册命名叠加层。',
      '- Spriteset_Map.pickSceneNode(x, y) / getSceneNodeSprite(node)：屏幕拾取节点与查询绑定精灵。',
      '- 视图通道 "openmz-scene-map/2d"：向节点扩展提供 { sprite, promptLayer } 并接入 Tilemap 排序。',
    ].join('\n'),
  },
});

const tileYSortFields = {
  image: MZAnnotationType.File({
    dir: 'img/tilesets',
    default: '',
    text: { default: 'Tileset image', zh: '图块图片' },
    desc: {
      default: 'Tileset image asset under img/tilesets/ (matches tilesetNames).',
      zh: '位于 img/tilesets/ 下的图块图片资源（与图块集 tilesetNames 一致）。',
    },
  }),
  tiles: MZAnnotationType.String({
    default: '',
    text: { default: 'Tile coords', zh: '图块坐标' },
    desc: {
      default: '8-column grid coords or ranges (e.g. "6,0 6,1" or "0,2..3,4").',
      zh: '按 8 列网格指定坐标或选区（如 "6,0 6,1" 或 "0,2..3,4"）。',
    },
  }),
  sortOffsetY: MZAnnotationType.Number({
    default: 0,
    text: { default: 'Sort offset Y (px)', zh: '排序基准向上偏移（像素）' },
    desc: {
      default: 'Pixels above the tile bottom edge used as the ySort baseline.',
      zh: '相对图块底边向上的像素偏移，用作 ySort 遮挡排序基准线。',
    },
  }),
  sortRowOffset: MZAnnotationType.Number({
    default: 0,
    min: 0,
    decimals: 0,
    text: { default: 'Sort row offset', zh: '向下对齐行数偏移' },
    desc: {
      default: 'Rows below this tile used as the sort baseline (set 1 for the upper tile of a 2-tile tall object).',
      zh: '多格高物体上半格向下对齐的行数偏移（2 格高物体上半格填 1）。',
    },
  }),
};

const { tileYSort: rawTileYSort } = defineParameters({
  tileYSort: MZAnnotationType.Array(MZAnnotationType.Struct('TileYSortMapping', tileYSortFields), {
    default: [],
    text: { default: 'Tile ySort mappings', zh: '原版图块 ySort 映射' },
    desc: {
      default: 'Promote selected vanilla tiles (including autotiles) into z=3 ySort layers.',
      zh: '将指定原版图块（含自动图块）提升到 z=3 图层与角色进行 ySort 遮挡排序。',
    },
  }),
});

const tileYSortMappings: ReadonlyArray<TileYSortMappingConfig> = rawTileYSort.map((entry) => ({
  image: entry.image,
  tiles: entry.tiles,
  sortOffsetY: entry.sortOffsetY,
  sortRowOffset: entry.sortRowOffset,
}));

installSceneMap2D(tileYSortMappings);
