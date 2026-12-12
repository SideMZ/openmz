import type { Game_SceneCore } from '../../src/scene/scene.ts';
import { SceneTree2D } from '../../src/scene/scene-tree-2d.ts';
import type { Material2D } from '../../src/schema/schema.ts';
import { Surface } from './surface.ts';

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

export function createLightingTree(scene: Game_SceneCore) {
  return new SceneTree2D<{ node: Surface; view: LitSpriteView; unbind: () => void }>({
    properties: new Set(['material']),
    bind(node) {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Only Surface nodes expose the lighting extension.
      if (!(node instanceof Surface)) {
        return undefined;
      }
      const view = { normalTexture: '' };
      return { node, view, unbind: scene.bindNodeView(node, 'lighting/2d', view) };
    },
    update({ node, view }) {
      view.normalTexture = node.normalMap;
    },
    release({ unbind }) {
      unbind();
    },
  });
}
