import type { Game_SceneCore } from '../../src/scene/scene.ts';
import type { Material2D } from '../../src/schema/schema.ts';
import type { Surface } from './surface.ts';

export interface LitSpriteView {
  normalTexture: string;
}

declare module '../../src/scene/extension' {
  interface SceneViewMap {
    'lighting/2d': LitSpriteView;
  }
}

const members = {
  get normalMap(): string {
    return this.material.textures.normal ?? '';
  },
  set normalMap(path: string) {
    this.material.textures.normal = path;
  },
  clearNormalMap(): void {
    delete this.material.textures.normal;
  },
} satisfies ThisType<{ material: Material2D }>;

type LightingMembers = typeof members;

declare module './surface' {
  // oxlint-disable-next-line typescript/no-empty-object-type -- Augment the class with the inferred members.
  interface Surface extends LightingMembers {}
}

export function installLighting(scene: Game_SceneCore): void {
  scene.extendNode<Surface>('Surface', {
    members,
    views: {
      'lighting/2d'(node, view) {
        view.normalTexture = node.normalMap;
        return () => {
          view.normalTexture = '';
        };
      },
    },
  });
}
