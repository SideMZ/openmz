/**
 * Recommended `zIndex` bands for map overlay layers mounted on `MapLayerHost`.
 * Plugins may choose any finite numeric order between these bands to insert custom layers deterministically.
 */
export const MAP_LAYER_ORDER = Object.freeze({
  /** Ground decals or map-surface effects rendered immediately above `Tilemap` and below atmosphere passes. */
  BELOW_ATMOSPHERE: 0,
  /** Lighting, fog, shadows, and ambient atmosphere passes. */
  ATMOSPHERE: 100,
  /** Emissive effects, particles, and highlights rendered above atmosphere passes. */
  EFFECTS: 200,
  /** Built-in `PIXI.RenderLayer` for interaction prompts and overhead world UI. */
  PROMPT: 300,
  /** Playtest debug overlays (colliders, passage grids, selection outlines). */
  DEBUG: 400,
});

/** Order-based dynamic map layer host mounted immediately above `Tilemap` on `Spriteset_Map._baseSprite`. */
export class MapLayerHost {
  /** Root sortable container holding all registered overlay layers. */
  readonly root: PIXI.Container;
  /** Built-in `prompt` render layer (`zIndex = MAP_LAYER_ORDER.PROMPT`). */
  readonly promptLayer: InstanceType<typeof PIXI.RenderLayer>;
  readonly #layers = new Map<string, PIXI.Container>();
  #destroyed = false;

  constructor(base: PIXI.Container, tilemap: PIXI.Container) {
    const root = new PIXI.Container({ eventMode: 'none', sortableChildren: true });
    root.label = 'openmz-map-layers';

    const promptLayer = new PIXI.RenderLayer();
    promptLayer.label = 'prompt';
    promptLayer.zIndex = MAP_LAYER_ORDER.PROMPT;

    root.addChild(promptLayer);
    base.addChildAt(root, base.getChildIndex(tilemap) + 1);

    this.root = root;
    this.promptLayer = promptLayer;
    this.#layers.set('prompt', promptLayer);
  }

  /** Return an already-registered layer by `id`, or `undefined` if it has not been created. */
  get(id: string): PIXI.Container | undefined {
    return this.#layers.get(id);
  }

  /**
   * Return the named layer `id`, creating and sorting it at `zIndex = order` on first request.
   * Subsequent calls with the same `id` return the existing container idempotently.
   */
  ensure(id: string, order: number): PIXI.Container {
    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new TypeError('Map layer id must be a non-empty string.');
    }
    if (typeof order !== 'number' || !Number.isFinite(order)) {
      throw new TypeError(`Map layer "${id}" order must be a finite number.`);
    }
    const existing = this.#layers.get(id);
    if (existing) {
      return existing;
    }
    const layer = new PIXI.Container({ eventMode: 'none' });
    layer.label = id;
    layer.zIndex = order;
    this.root.addChild(layer);
    this.root.sortChildren();
    this.#layers.set(id, layer);
    return layer;
  }

  /** Destroy the root container and all mounted layers. Safe to call multiple times. */
  destroy(): void {
    if (this.#destroyed) {
      return;
    }
    this.#destroyed = true;
    this.#layers.clear();
    this.root.destroy({ children: true });
  }
}
