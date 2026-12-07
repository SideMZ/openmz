import type { buildActionProbeShape, shapeBounds } from '@openmz/plugin-scene-collision-2d';
import type { getEditorMeta, SceneTree2D } from '@openmz/plugin-scene-core';
import type { snapCameraPixel as mapSnapCameraPixel } from '@openmz/plugin-scene-map-2d';

interface SceneCoreRuntime {
  readonly SceneTree2D?: typeof SceneTree2D;
  readonly getEditorMeta?: typeof getEditorMeta;
}

interface SceneMap2DRuntime {
  readonly MAP_LAYER_ORDER?: { readonly DEBUG?: number };
  readonly snapCameraPixel?: typeof mapSnapCameraPixel;
}

interface SceneCollision2DRuntime {
  readonly shapeBounds?: typeof shapeBounds;
  readonly buildActionProbeShape?: typeof buildActionProbeShape;
}

interface OpenMzRuntimeNamespace {
  readonly SceneCore?: SceneCoreRuntime;
  readonly SceneMap2D?: SceneMap2DRuntime;
  readonly SceneCollision2D?: SceneCollision2DRuntime;
}

declare global {
  var OpenMz: OpenMzRuntimeNamespace | undefined;
}

const CAMERA_SNAP_EPSILON = 1e-9;
const DEFAULT_DEBUG_LAYER_ORDER = 400;

export function getSceneCoreRuntime(): SceneCoreRuntime | undefined {
  return globalThis.OpenMz?.SceneCore;
}

export function getSceneMap2DRuntime(): SceneMap2DRuntime | undefined {
  return globalThis.OpenMz?.SceneMap2D;
}

export function getSceneCollision2DRuntime(): SceneCollision2DRuntime | undefined {
  return globalThis.OpenMz?.SceneCollision2D;
}

/** Reuse `OpenMz.SceneMap2D.snapCameraPixel` when loaded, with a standalone fallback for vanilla maps. */
export function snapCameraPixel(origin: number): number {
  const upstream = getSceneMap2DRuntime()?.snapCameraPixel;
  return upstream ? upstream(origin) : Math.ceil(origin - CAMERA_SNAP_EPSILON) + 0;
}

/** Reuse `OpenMz.SceneMap2D.MAP_LAYER_ORDER.DEBUG` when loaded, defaulting to 400. */
export function resolveDebugLayerOrder(): number {
  return getSceneMap2DRuntime()?.MAP_LAYER_ORDER?.DEBUG ?? DEFAULT_DEBUG_LAYER_ORDER;
}
