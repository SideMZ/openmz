import type { Node } from '@openmz/plugin-scene-core';
import { MapRenderer } from './map.ts';

const roots = new Map<number, Node>();

/** Assign a caller-owned scene tree, or clear this map's binding with null. */
export function setMapRoot(mapId: number, root: Node | null): void {
  if (root) {
    roots.set(mapId, root);
  } else {
    roots.delete(mapId);
  }
}

export function installSceneMap2D(): void {
  // oxlint-disable-next-line typescript/unbound-method -- Preserve the scene receiver and earlier plugins.
  const { createSpriteset } = Scene_Map.prototype;
  Scene_Map.prototype.createSpriteset = function () {
    createSpriteset.call(this);
    const spriteset = this._spriteset;
    const mapId = $gameMap.mapId();
    const renderer = new MapRenderer(spriteset._tilemap, spriteset._baseSprite, $gameMap);
    // Scene_Map also updates this instance directly before taking the menu background snapshot.
    // oxlint-disable-next-line typescript/unbound-method -- Only wrap this scene's spriteset instance.
    const { update, destroy } = spriteset;
    spriteset.update = function () {
      update.call(this);
      renderer.update(roots.get(mapId));
    };
    spriteset.destroy = function (options) {
      try {
        renderer.unmount();
      } finally {
        destroy.call(this, options);
      }
    };
    renderer.update(roots.get(mapId));
  };
}
