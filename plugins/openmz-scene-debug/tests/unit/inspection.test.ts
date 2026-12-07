import { PolygonShape2D, RectShape2D, SolidBody2D, TriggerArea2D } from '@openmz/plugin-scene-collision-2d';
import {
  defineScript,
  defineSignal,
  Game_SceneCore,
  getEditorMeta,
  Node,
  Node2D,
  Prop,
} from '@openmz/plugin-scene-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inspectCell } from '../../src/inspect/map-cell.ts';
import { buildMapTreeEntries, findNearestPassableTile } from '../../src/inspect/map-tree.ts';
import { applyNodeFieldEdit, formatPropValue, inspectNode } from '../../src/inspect/node.ts';
import { resolveDebugLayerOrder, snapCameraPixel } from '../../src/runtime-globals.ts';

describe('node inspection and boolean live edit', () => {
  const previousScene = globalThis.$gameScene;
  const previousOpenMz = globalThis.OpenMz;

  beforeEach(() => {
    const scene = new Game_SceneCore();
    scene.register(SolidBody2D);
    scene.register(TriggerArea2D);
    scene.register(RectShape2D);
    scene.register(PolygonShape2D);
    globalThis.$gameScene = scene;
    globalThis.OpenMz = {
      SceneCore: { getEditorMeta },
    };
  });

  afterEach(() => {
    globalThis.$gameScene = previousScene;
    globalThis.OpenMz = previousOpenMz;
  });

  it('introspects exported properties grouped by x-editor metadata and toggles booleans', () => {
    class CustomLamp extends Node.make({
      type: 'CustomLamp',
      extends: Node2D,
      exports: {
        lit: Prop.bool({ default: true, group: 'Lighting', order: 1 }),
        locked: Prop.bool({ default: false, group: 'Lighting', order: 2, readOnly: true }),
        secret: Prop.string({ default: 'hidden', group: 'Lighting', hidden: true }),
        radius: Prop.number({ default: 64, group: 'Lighting', order: 3, unit: 'px' }),
        angle: Prop.angle({ default: Math.PI / 2, group: 'Lighting', order: 4 }),
        icon: Prop.resource({ default: '', group: 'Lighting', order: 5, kind: 'texture' }),
      },
      signals: {
        switched: defineSignal<[on: boolean]>(),
      },
    }) {}
    $gameScene.register(CustomLamp);

    const lamp = new CustomLamp('lamp1');
    lamp.x = 12;
    lamp.y = 24;

    const info = inspectNode(lamp);
    expect(info.name).toBe('lamp1');
    expect(info.summary.map((field) => field.label)).toEqual(['局部', '世界', '层级']);

    const lighting = info.sections.find((section) => section.title === 'Lighting');
    expect(lighting).toBeDefined();
    expect(lighting?.fields.map((field) => field.label)).toEqual(['lit', 'locked', 'radius', 'angle', 'icon']);

    const litField = lighting?.fields[0];
    expect(litField?.value).toBe('开');
    expect(litField?.edit).toEqual({ kind: 'boolean', target: 'node', key: 'lit', value: true });

    const lockedField = lighting?.fields[1];
    expect(lockedField?.edit).toBeUndefined();

    expect(lighting?.fields[2]?.value).toBe('64 px');
    expect(lighting?.fields[3]?.value).toBe('1.571 rad (90°)');
    expect(lighting?.fields[4]?.value).toBe('(未设置)');

    const changes: Array<string> = [];
    lamp.propertyChanged.connect((prop) => changes.push(prop));
    expect(litField?.edit && applyNodeFieldEdit(lamp, litField.edit)).toBe(true);
    expect(lamp.lit).toBe(false);
    expect(changes).toEqual(['lit']);

    const transform = info.sections.find((section) => section.title === '变换');
    const visibleField = transform?.fields.find((field) => field.label === 'visible');
    expect(visibleField?.edit).toEqual({ kind: 'boolean', target: 'node', key: 'visible', value: true });
    expect(visibleField?.edit && applyNodeFieldEdit(lamp, visibleField.edit)).toBe(true);
    expect(lamp.visible).toBe(false);
  });

  it('formats collision bitmasks, shape points, scripts, and signal connections', () => {
    const root = new Node2D('root');
    const body = new SolidBody2D('wall');
    body.layer = 5;
    body.mask = 2_147_483_647;
    const poly = new PolygonShape2D('poly');
    body.addChild(poly);
    root.addChild(body);

    const script = defineScript({
      props: {
        speed: Prop.number({ default: 3, unit: 'px/s' }),
      },
      signals: {
        ping: defineSignal(),
      },
    });
    $gameScene.registerScript('test/mover', script);
    body.attachScript('test/mover', script, { speed: 4.5 });
    body.connectAction({ from: '.', signal: 'ping', to: '.', action: 'disable', oneShot: true });

    const bodyInfo = inspectNode(body);
    const collisionSection = bodyInfo.sections.find((section) => section.title === '碰撞');
    expect(collisionSection?.fields).toEqual([
      { label: 'layer', value: '5 (L0,L2)', edit: undefined },
      { label: 'mask', value: 'ALL (全层)', edit: undefined },
      {
        label: 'disabled',
        value: '关',
        edit: { kind: 'boolean', target: 'node', key: 'disabled', value: false },
      },
    ]);

    const scriptSection = bodyInfo.sections.find((section) => section.title === '脚本');
    expect(scriptSection?.fields).toEqual([
      { label: '脚本源', value: 'test/mover' },
      { label: 'speed', value: '4.5 px/s' },
    ]);

    const connSection = bodyInfo.sections.find((section) => section.title === '信号连线 (1)');
    expect(connSection?.fields).toEqual([{ label: '#1', value: '..ping → ..disable [单次]' }]);
    // Self-owned connection is not duplicated into incoming connections.
    expect(bodyInfo.sections.find((section) => section.title.startsWith('入向连线'))).toBeUndefined();

    // External connection owned by root appears in body's incoming connections section.
    root.connectAction({ from: '.', signal: 'propertyChanged', to: 'wall', action: 'disable' }, { persistent: false });
    const bodyInfoWithIncoming = inspectNode(body);
    const incomingSection = bodyInfoWithIncoming.sections.find((section) => section.title === '入向连线 (1)');
    expect(incomingSection?.fields).toEqual([{ label: '#1', value: '[root] ..propertyChanged → wall.disable [临时]' }]);

    const polyInfo = inspectNode(poly);
    const shapeSection = polyInfo.sections.find((section) => section.title === '形状');
    expect(shapeSection?.fields[0]?.value).toBe('[3 点] (-16,0) (16,0) …');
  });

  it('formats rect objects cleanly and reuses OpenMz.SceneMap2D runtime helpers when present', () => {
    expect(formatPropValue('region', { x: 8, y: 16, width: 32, height: 48 })).toBe('(8, 16) 32×48');
    expect(resolveDebugLayerOrder()).toBe(400);
    expect(snapCameraPixel(48 + 1e-10)).toBe(48);

    globalThis.OpenMz = {
      SceneMap2D: {
        MAP_LAYER_ORDER: { DEBUG: 450 },
        snapCameraPixel: (origin: number) => Math.floor(origin) + 1000,
      },
    };
    expect(resolveDebugLayerOrder()).toBe(450);
    expect(snapCameraPixel(12.4)).toBe(1012);
  });

  it('includes event trigger and active self-switches in inspectCell', () => {
    vi.stubGlobal('$gameMap', {
      mapId: () => 3,
      regionId: () => 5,
      terrainTag: () => 2,
      isValid: () => true,
      roundXWithDirection: (x: number) => x,
      roundYWithDirection: (y: number) => y,
      isPassable: () => true,
      eventsXyNt: () => [],
      eventsXy: () => [
        {
          eventId: () => 7,
          event: () => ({ name: 'HiddenChest' }),
          _pageIndex: 0,
          _priorityType: 1,
          page: () => ({ trigger: 0 }),
          isThrough: () => false,
        },
      ],
    });
    vi.stubGlobal('$gamePlayer', {
      reverseDir: (d: number) => d,
      isCollidedWithVehicles: () => false,
    });
    vi.stubGlobal('$gameSelfSwitches', {
      value: ([, , key]: [number, number, string]) => key === 'A' || key === 'C',
    });

    const result = inspectCell(4, 5);
    expect(result.regionId).toBe(5);
    expect(result.terrainTag).toBe(2);
    expect(result.details).toBe('#7 HiddenChest · 第 1 页 · 同层 · 确定键 · 开关:AC');
    vi.unstubAllGlobals();
  });

  it('orders map tree entries by parent and order, and finds nearest passable tile', () => {
    const entries = buildMapTreeEntries([
      null,
      { id: 1, name: 'World', parentId: 0, order: 2, expanded: true, scrollX: 0, scrollY: 0 },
      { id: 2, name: 'Town', parentId: 1, order: 1, expanded: false, scrollX: 0, scrollY: 0 },
      { id: 3, name: 'Intro', parentId: 0, order: 1, expanded: false, scrollX: 0, scrollY: 0 },
      { id: 4, name: 'Inn', parentId: 2, order: 1, expanded: false, scrollX: 0, scrollY: 0 },
    ]);
    expect(entries).toEqual([
      { id: 3, name: 'Intro', depth: 0 },
      { id: 1, name: 'World', depth: 0 },
      { id: 2, name: 'Town', depth: 1 },
      { id: 4, name: 'Inn', depth: 2 },
    ]);

    vi.stubGlobal('$gameMap', {
      width: () => 5,
      height: () => 5,
      isValid: (x: number, y: number) => x >= 0 && y >= 0 && x < 5 && y < 5,
      isPassable: (x: number, y: number) => x === 3 && y === 2,
    });
    expect(findNearestPassableTile(2, 2)).toEqual({ x: 3, y: 2 });
    vi.unstubAllGlobals();
  });
});
