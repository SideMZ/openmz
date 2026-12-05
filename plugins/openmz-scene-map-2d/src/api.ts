import type { Node2D } from '@openmz/plugin-scene-core';

declare global {
  interface Spriteset_Map {
    getSceneNodeSprite?(node: Node2D): Sprite | undefined;
    pickSceneNode?(x: number, y: number): Node2D | undefined;
  }
}

export { Game_MapScenes } from './manager.ts';
export type { MapSceneSaveData } from './manager.ts';
export { MapRenderer } from './renderer.ts';
export type { MapSpriteView } from './renderer.ts';
