import type { Node, Node2D, SceneTree2D } from '@openmz/plugin-scene-core';
import type { ReadonlyMapCamera2D } from '@openmz/plugin-scene-map-2d';
import { DEBUG_OVERLAY_CHANNEL } from '../api.ts';
import { getSceneCoreRuntime } from '../runtime-globals.ts';

interface DebugOverlayEntry {
  readonly container: PIXI.Container;
  readonly unbind: () => void;
}

export class NodeDebugOverlayHost {
  readonly container = new PIXI.Container({ eventMode: 'none' });
  #tree?: SceneTree2D<DebugOverlayEntry>;
  #root?: Node;
  #camera?: ReadonlyMapCamera2D;
  #cameraRevision = -1;

  update(root: Node | undefined, camera: ReadonlyMapCamera2D | undefined): void {
    const scene = globalThis.$gameScene;
    const SceneTree2DCtor = getSceneCoreRuntime()?.SceneTree2D;
    if (!root || !camera || !scene || !SceneTree2DCtor) {
      this.clear();
      this.container.visible = false;
      return;
    }

    this.container.visible = true;
    const cameraReplaced = this.#camera !== camera;
    if (this.#root !== root || cameraReplaced || !this.#tree) {
      this.clear();
      this.#root = root;
      this.#camera = camera;
      this.#cameraRevision = -1;
      this.#tree = new SceneTree2DCtor<DebugOverlayEntry>({
        bind: (node) => this.#bindNode(node, camera),
        release: (entry) => this.#releaseEntry(entry),
        update: (entry, transform, changed) => {
          if (changed) {
            entry.container.visible = transform.worldVisible;
          }
          entry.container.position.set(camera.projectX(transform.worldX), camera.projectY(transform.worldY));
        },
      });
    }

    const cameraMoved = camera.revision !== this.#cameraRevision;
    this.#cameraRevision = camera.revision;
    try {
      this.#tree.sync(root, cameraMoved);
    } catch (error) {
      this.clear();
      throw error;
    }
  }

  #bindNode(node: Node2D, camera: ReadonlyMapCamera2D): DebugOverlayEntry | undefined {
    const bindView = globalThis.$gameScene?.resolveNodeView(node, DEBUG_OVERLAY_CHANNEL);
    if (!bindView) {
      return undefined;
    }
    const viewContainer = new PIXI.Container({ eventMode: 'none' });
    this.container.addChild(viewContainer);
    try {
      const unbind = bindView({ container: viewContainer, camera });
      return { container: viewContainer, unbind };
    } catch (error) {
      viewContainer.destroy({ children: true });
      throw error;
    }
  }

  #releaseEntry(entry: DebugOverlayEntry): void {
    try {
      entry.unbind();
    } finally {
      entry.container.destroy({ children: true });
    }
  }

  clear(): void {
    const tree = this.#tree;
    this.#tree = undefined;
    this.#root = undefined;
    this.#camera = undefined;
    this.#cameraRevision = -1;
    tree?.clear();
  }

  destroy(): void {
    this.clear();
    this.container.destroy({ children: true });
  }
}
