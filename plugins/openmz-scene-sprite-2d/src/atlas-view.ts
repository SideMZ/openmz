import type { Sprite2D } from './sprite-2d.ts';

type Spritesheet = InstanceType<typeof PIXI.Spritesheet>;
type Texture = InstanceType<typeof PIXI.Texture>;

export function createAtlasView(node: Sprite2D, parent: Sprite) {
  const sprite = new PIXI.Sprite();
  parent.addChild(sprite);
  let textures = new Map<string, Texture>();
  let frames: Array<Texture> = [];
  let revision = 0;

  function syncFrame(): void {
    const { frame } = node;
    const texture = typeof frame === 'string' ? textures.get(frame) : frames[Math.min(frame, frames.length - 1)];
    sprite.texture = texture ?? PIXI.Texture.EMPTY;
    sprite.anchor.set(texture?.defaultAnchor?.x ?? 0.5, texture?.defaultAnchor?.y ?? 1);
  }

  function load(): void {
    const current = ++revision;
    const source = node.atlas;
    textures.clear();
    frames = [];
    syncFrame();
    void PIXI.Assets.load<Spritesheet>(source)
      .then((sheet) => {
        if (current !== revision) {
          return;
        }
        if (!sheet?.textures) {
          throw new TypeError(`Sprite2D atlas "${source}" is not a PixiJS spritesheet.`);
        }
        textures = new Map(Object.entries(sheet.textures));
        frames = [...textures.values()];
        syncFrame();
      })
      .catch((error: unknown) => {
        if (current === revision) {
          SceneManager.catchException(error);
        }
      });
  }

  return {
    load,
    syncFrame,
    destroy(): void {
      revision++;
      sprite.destroy();
    },
  };
}
