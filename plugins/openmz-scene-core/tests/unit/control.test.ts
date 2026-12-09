import { describe, expect, it, vi } from 'vitest';
import { Control, Game_SceneCore, Node } from '../../src/api.ts';

describe('Control base node', () => {
  it('registers by default and round-trips anchor, offset, display, input, and focus props', () => {
    const scene = new Game_SceneCore();
    const data = {
      type: 'Control',
      id: 'hud',
      props: {
        anchorLeft: 0.1,
        anchorTop: 0.2,
        anchorRight: 0.9,
        anchorBottom: 0.8,
        offsetLeft: 12,
        offsetTop: 8,
        offsetRight: -12,
        offsetBottom: -8,
        minWidth: 120,
        minHeight: 40,
        visible: false,
        opacity: 180,
        zIndex: 10,
        clipContent: true,
        mouseFilter: 'pass',
        focusable: true,
        focusUp: '../top',
        focusDown: '../bottom',
        focusLeft: '',
        focusRight: '',
      },
      children: [],
    };

    const restored = scene.instantiate(data);
    expect(restored).toBeInstanceOf(Control);
    expect(scene.serialize(restored)).toEqual(data);

    expect(() => scene.instantiate({ ...data, props: { anchorLeft: -0.1 } })).toThrow(/Control\.anchorLeft/u);
    expect(() => scene.instantiate({ ...data, props: { anchorRight: 1.5 } })).toThrow(/Control\.anchorRight/u);
    expect(() => scene.instantiate({ ...data, props: { minWidth: -1 } })).toThrow(/Control\.minWidth/u);
    expect(() => scene.instantiate({ ...data, props: { mouseFilter: 'block' } })).toThrow(/Control\.mouseFilter/u);
  });

  it('computes local rects from anchors, offsets, and min size clamping', () => {
    const fixed = new Control('fixed');
    fixed.offsetLeft = 24;
    fixed.offsetTop = 16;
    fixed.offsetRight = 124;
    fixed.offsetBottom = 66;
    expect(fixed.computeLocalRect(816, 624)).toEqual({ x: 24, y: 16, width: 100, height: 50 });

    const stretched = new Control('stretched');
    stretched.anchorLeft = 0;
    stretched.anchorTop = 0;
    stretched.anchorRight = 1;
    stretched.anchorBottom = 1;
    stretched.offsetLeft = 10;
    stretched.offsetTop = 20;
    stretched.offsetRight = -10;
    stretched.offsetBottom = -20;
    expect(stretched.computeLocalRect(800, 600)).toEqual({ x: 10, y: 20, width: 780, height: 560 });

    const clamped = new Control('clamped');
    clamped.anchorLeft = 0.5;
    clamped.anchorRight = 0.5;
    clamped.offsetLeft = -20;
    clamped.offsetRight = 10;
    clamped.minWidth = 80;
    clamped.minHeight = 32;
    expect(clamped.computeLocalRect(800, 600)).toEqual({ x: 380, y: 0, width: 80, height: 32 });
  });

  it('cascades worldVisible and worldOpacity across logical Node groups and supports actions and signals', () => {
    const root = new Control('root');
    const group = root.addChild(new Node('group'));
    const child = group.addChild(new Control('child'));

    root.opacity = 127.5;
    child.opacity = 127.5;
    expect(child.worldVisible).toBe(true);
    expect(child.worldOpacity).toBeCloseTo(63.75, 5);

    root.invokeAction('hide');
    expect(root.visible).toBe(false);
    expect(child.worldVisible).toBe(false);

    root.invokeAction('toggleVisible');
    expect(child.worldVisible).toBe(true);

    const onResized = vi.fn();
    child.resized.connect(onResized);
    child.emitSignal('resized');
    expect(onResized).toHaveBeenCalledOnce();
  });

  it('preserves exact worldOpacity without floating-point drift under opaque ancestors and returns 0 on zero opacity', () => {
    const root = new Control('root');
    const panel = root.addChild(new Control('panel'));
    const label = panel.addChild(new Control('label'));

    // 29 / 255 * 255 in IEEE-754 produces 28.999999999999996 if divided/re-multiplied unnecessarily.
    label.opacity = 29;
    expect(label.worldOpacity).toBe(29);

    root.opacity = 255;
    panel.opacity = 255;
    expect(label.worldOpacity).toBe(29);

    panel.opacity = 0;
    expect(label.worldOpacity).toBe(0);

    panel.opacity = 255;
    label.opacity = 0;
    expect(label.worldOpacity).toBe(0);
  });

  it('tracks class-field onUpdate initializers, reassignments, and static non-leaf skipping in updateTree', () => {
    const rootHits: Array<number> = [];
    const childHits: Array<number> = [];

    class FieldRoot extends Control {
      onUpdate = (dt: number): void => {
        rootHits.push(dt);
      };
    }

    class FieldChild extends Control {
      onUpdate: ((dt: number) => void) | undefined = (dt: number): void => {
        childHits.push(dt);
      };
    }

    const root = new FieldRoot('root');
    const container = root.addChild(new Control('container'));
    const staticGrandchild = container.addChild(new Control('static'));
    const fieldChild = container.addChild(new FieldChild('fieldChild'));
    const updateTreeSpy = vi.spyOn(staticGrandchild, 'updateTree');

    root.activateTree();
    root.updateTree(0.25);
    expect(rootHits).toEqual([0.25]);
    expect(childHits).toEqual([0.25]);
    expect(updateTreeSpy).not.toHaveBeenCalled();

    // Clearing a class-field onUpdate removes it from the active updater count; reassigning restores it.
    fieldChild.onUpdate = undefined;
    root.updateTree(0.5);
    expect(rootHits).toEqual([0.25, 0.5]);
    expect(childHits).toEqual([0.25]);

    const containerSpy = vi.spyOn(container, 'updateTree');
    root.updateTree(0.75);
    expect(containerSpy).not.toHaveBeenCalled();

    fieldChild.onUpdate = (dt) => {
      childHits.push(dt * 2);
    };
    root.updateTree(1);
    expect(childHits).toEqual([0.25, 2]);
  });
});
