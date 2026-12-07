import type { ReadonlyMapCamera2D } from '@openmz/plugin-scene-map-2d';

export const DEBUG_OVERLAY_CHANNEL = 'openmz-scene-debug/overlay';

/** View payload passed to `'openmz-scene-debug/overlay'` node view binders while playtest debug is active. */
export interface DebugOverlayView {
  readonly container: PIXI.Container;
  readonly camera: ReadonlyMapCamera2D;
}

declare module '@openmz/plugin-scene-core' {
  interface SceneViewMap {
    'openmz-scene-debug/overlay': DebugOverlayView;
  }
}
