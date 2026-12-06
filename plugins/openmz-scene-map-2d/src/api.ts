import type { Node2D } from '@openmz/plugin-scene-core';

declare global {
  interface Spriteset_Map {
    getSceneNodeSprite?(node: Node2D): Sprite | undefined;
    pickSceneNode?(x: number, y: number): Node2D | undefined;
  }
}

export { Game_MapScenes } from './map-scenes.ts';
export type { MapSceneSaveData } from './map-scenes.ts';
export { MapRenderer } from './map-renderer.ts';
export type { MapSpriteView } from './map-renderer.ts';
