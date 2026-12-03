import { describe, expect, it, vi } from 'vitest';
import { resolvePluginName } from '../../plugin/index.ts';
import { defineCommand, defineParameters, definePlugin, MZAnnotationType } from '../../plugin/macro.ts';

describe('openmz/plugin', () => {
  it('resolves plugin names from script URLs with query strings and URI encoding', () => {
    expect(resolvePluginName('Fallback', 'file:///game/js/plugins/OpenMzUpdater.js')).toBe('OpenMzUpdater');
    expect(resolvePluginName('Fallback', 'https://example.com/js/plugins/My%20Plugin.js?v=1')).toBe('My Plugin');
    expect(resolvePluginName('Fallback', '')).toBe('Fallback');
  });
});

describe('openmz/plugin/macro', () => {
  it('constructs all MZAnnotationType schemas and provides TypeBox-backed uncompiled fallback', (t) => {
    const registerCommand = vi.fn();
    vi.stubGlobal('PluginManager', { parameters: () => ({}), registerCommand });
    t.onTestFinished(() => {
      vi.unstubAllGlobals();
    });

    const point = MZAnnotationType.Struct(
      'Point',
      {
        section: MZAnnotationType.Group({ text: 'Coords' }),
        x: MZAnnotationType.Number({ min: -100, max: 100, decimals: 1, default: 0, parent: 'section' }),
        y: MZAnnotationType.Number({ default: 0, parent: 'section' }),
      },
      { default: { x: 1, y: 2 } },
    );

    const schema = {
      header: MZAnnotationType.Group({ text: { default: 'General', zh: '常规' } }),
      text: MZAnnotationType.String({ default: 'hi', parent: 'header' }),
      multiline: MZAnnotationType.MultilineString({ default: 'a\nb' }),
      note: MZAnnotationType.Note({ default: 'note' }),
      file: MZAnnotationType.File({ dir: 'img/pictures', default: '' }),
      num: MZAnnotationType.Number({ min: 0, max: 10, decimals: 0, default: 2 }),
      flag: MZAnnotationType.Boolean({ on: 'Yes', off: 'No', default: true }),
      mode: MZAnnotationType.Select(['fast', { option: { default: 'Safe', zh: '安全' }, value: 'safe' }], {
        default: 'safe',
      }),
      combo: MZAnnotationType.Combo(['alpha', { default: 'Beta', zh: '测试' }], { default: 'alpha' }),
      actor: MZAnnotationType.Actor({ default: 1 }),
      cls: MZAnnotationType.Class({ default: 1 }),
      skill: MZAnnotationType.Skill({ default: 1 }),
      item: MZAnnotationType.Item({ default: 1 }),
      weapon: MZAnnotationType.Weapon({ default: 1 }),
      armor: MZAnnotationType.Armor({ default: 1 }),
      enemy: MZAnnotationType.Enemy({ default: 1 }),
      troop: MZAnnotationType.Troop({ default: 1 }),
      state: MZAnnotationType.State({ default: 1 }),
      animation: MZAnnotationType.Animation({ default: 1 }),
      tileset: MZAnnotationType.Tileset({ default: 1 }),
      commonEvent: MZAnnotationType.CommonEvent({ default: 1 }),
      map: MZAnnotationType.Map({ default: 1 }),
      icon: MZAnnotationType.Icon({ default: 16 }),
      location: MZAnnotationType.Location({ default: { mapId: 1, x: 4, y: 5 } }),
      sw: MZAnnotationType.Switch({ default: 1 }),
      variable: MZAnnotationType.Variable({ default: 1 }),
      points: MZAnnotationType.Array(point, { default: [{ x: 3, y: 4 }] }),
    };

    expect(schema.header.mzType).toBe('group');
    expect(schema.note.mzType).toBe('note');
    expect(schema.icon.mzType).toBe('icon');
    expect(schema.location.mzType).toBe('location');
    expect(schema.points.mzType).toBe('struct<Point>[]');

    definePlugin({ plugindesc: 'Test' });
    const params = defineParameters(schema);
    expect(params.mode).toBe('safe');
    expect(params.points).toEqual([{ x: 3, y: 4 }]);
    expect(params.location).toEqual({ mapId: 1, x: 4, y: 5 });
    expect('header' in params).toBe(false);

    defineCommand({
      name: 'ping',
      text: { default: 'Ping', zh: '测试' },
      handler() {},
    });
    expect(registerCommand).toHaveBeenCalledWith('', 'ping', expect.any(Function));
  });
});
