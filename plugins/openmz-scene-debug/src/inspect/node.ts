import type { EditorFieldMeta, JsonValue, Node, Node2D, NodeExports } from '@openmz/plugin-scene-core';
import { getSceneCoreRuntime } from '../runtime-globals.ts';

const ALL_COLLISION_LAYERS = 2_147_483_647;
const SUMMARY_SPATIAL_PROPS = new Set(['x', 'y', 'renderLayer', 'zIndex']);

const GROUP_LABELS: Readonly<Record<string, string>> = Object.freeze({
  Transform: '变换',
  Ordering: '排序',
  Appearance: '外观',
  SpriteSheet: '精灵表',
  Collision: '碰撞',
  Shape: '形状',
});

export function isSpatialNode(node: Node): node is Node2D {
  const spatialType = globalThis.$gameScene?.registry.get('Node2D');
  // oxlint-disable-next-line @nkzw/no-instanceof -- Use the optional scene plugin's registered class.
  return !!spatialType && node instanceof spatialType;
}

export type NodeFieldEdit = {
  readonly kind: 'boolean';
  readonly target: 'node';
  readonly key: string;
  readonly value: boolean;
};
// TODO(live-edit): Extend NodeFieldEdit union to support:
// - number / integer / slider / angle steppers (using schema minimum/maximum + x-editor.step)
// - enum cycling (using schema enum values)
// - string / color / resource / rect editors
// - script prop editing (`target: 'script'`)

export interface NodeField {
  readonly label: string;
  readonly value: string;
  readonly visible?: boolean;
  readonly edit?: NodeFieldEdit;
}

export interface NodeInspectionSection {
  readonly title: string;
  readonly fields: ReadonlyArray<NodeField>;
}

export interface NodeInspection {
  readonly name: string;
  readonly metadata: string;
  readonly summary: ReadonlyArray<NodeField>;
  readonly sections: ReadonlyArray<NodeInspectionSection>;
}

const renderLayerLabels = {
  below: '人物下方',
  same: '与人物同层',
  above: '人物上方',
} as const;

function isPlainObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readEditorMeta(schema: NodeExports[string] | undefined): EditorFieldMeta | undefined {
  if (!schema) {
    return undefined;
  }
  return getSceneCoreRuntime()?.getEditorMeta?.(schema);
}

function isBooleanSchema(schema: NodeExports[string]): boolean {
  return 'type' in schema && schema.type === 'boolean';
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return String(value);
  }
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
}

function formatBitmask(value: number): string {
  const mask = Math.trunc(value);
  if (mask <= 0) {
    return '0 (无)';
  }
  if (mask === ALL_COLLISION_LAYERS) {
    return 'ALL (全层)';
  }
  const bits: Array<number> = [];
  for (let bit = 0; bit < 31; bit++) {
    if ((mask & (1 << bit)) !== 0) {
      bits.push(bit);
    }
  }
  if (bits.length <= 6) {
    return `${mask} (${bits.map((bit) => `L${bit}`).join(',')})`;
  }
  return `0x${mask.toString(16)} (${bits.length} 层)`;
}

function isPoint2D(value: unknown): value is { readonly x: number; readonly y: number } {
  return (
    isPlainObject(value) && 'x' in value && 'y' in value && typeof value.x === 'number' && typeof value.y === 'number'
  );
}

function isRectLike(
  value: unknown,
): value is { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  return (
    isPlainObject(value) &&
    'x' in value &&
    'y' in value &&
    'width' in value &&
    'height' in value &&
    typeof value.x === 'number' &&
    typeof value.y === 'number' &&
    typeof value.width === 'number' &&
    typeof value.height === 'number'
  );
}

export function formatPropValue(key: string, value: unknown, meta?: EditorFieldMeta, group?: string): string {
  if (value === null || value === undefined) {
    return '无';
  }
  if (typeof value === 'boolean') {
    return value ? '开' : '关';
  }
  if (typeof value === 'number') {
    if (group === 'Collision' && (key === 'layer' || key === 'mask')) {
      return formatBitmask(value);
    }
    if (meta?.widget === 'angle') {
      const deg = formatNumber((value * 180) / Math.PI);
      return `${formatNumber(value)} rad (${deg}°)`;
    }
    const formatted = formatNumber(value);
    return meta?.unit ? `${formatted} ${meta.unit}` : formatted;
  }
  if (typeof value === 'string') {
    if (value.length === 0) {
      return meta?.widget === 'resource' ? '(未设置)' : '(空)';
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return '[]';
    }
    if (value.every(isPoint2D)) {
      const preview = value
        .slice(0, 2)
        .map((pt) => `(${formatNumber(pt.x)},${formatNumber(pt.y)})`)
        .join(' ');
      return `[${value.length} 点] ${preview}${value.length > 2 ? ' …' : ''}`;
    }
    return `[${value.length} 项]`;
  }
  if (isRectLike(value)) {
    return `(${formatNumber(value.x)}, ${formatNumber(value.y)}) ${formatNumber(value.width)}×${formatNumber(value.height)}`;
  }
  if (isPlainObject(value)) {
    const serialized = JSON.stringify(value);
    return serialized.length > 48 ? `${serialized.slice(0, 45)}...` : serialized;
  }
  return String(value);
}

function hasExportedProp<K extends string>(node: Node, key: K): node is Node & Record<K, JsonValue> {
  return key in node;
}

function readNodeProp(node: Node, key: string): JsonValue | undefined {
  return hasExportedProp(node, key) ? node[key] : undefined;
}

function isTriggerAreaNode(node: Node): boolean {
  return node.type === 'TriggerArea2D' || ('isTrigger' in node && node.isTrigger === true);
}

export function hasDynamicDebugState(node: Node): boolean {
  return Boolean(node.scriptSource) || isTriggerAreaNode(node);
}

function collectExportedSections(node: Node, spatial: boolean): Array<NodeInspectionSection> {
  const ctor = node.getNodeConstructor();
  const exportsRecord: NodeExports | undefined = ctor?.exports;
  if (!exportsRecord) {
    return [];
  }

  interface GroupedItem {
    readonly order: number;
    readonly index: number;
    readonly field: NodeField;
  }

  const groups = new Map<string, Array<GroupedItem>>();
  let entryIndex = 0;

  for (const [key, schema] of Object.entries(exportsRecord)) {
    if (spatial && SUMMARY_SPATIAL_PROPS.has(key)) {
      continue;
    }
    const meta = readEditorMeta(schema);
    if (meta?.hidden) {
      continue;
    }
    const groupKey = meta?.group ?? '属性';
    const value = readNodeProp(node, key);
    let edit: NodeFieldEdit | undefined;
    if (isBooleanSchema(schema) && typeof value === 'boolean' && !meta?.readOnly) {
      edit = { kind: 'boolean', target: 'node', key, value };
    }
    // TODO(live-edit): Build edit descriptors for numeric, enum, string, color, resource, and rect schemas here.
    const label = 'title' in schema && typeof schema.title === 'string' && schema.title.length > 0 ? schema.title : key;
    const field: NodeField = {
      label,
      value: formatPropValue(key, value, meta, meta?.group),
      edit,
    };
    const items = groups.get(groupKey) ?? [];
    items.push({ order: meta?.order ?? Infinity, index: entryIndex++, field });
    groups.set(groupKey, items);
  }

  const sections: Array<NodeInspectionSection> = [];
  for (const [groupKey, items] of groups) {
    items.sort((a, b) => a.order - b.order || a.index - b.index);
    sections.push({
      title: GROUP_LABELS[groupKey] ?? groupKey,
      fields: items.map((item) => item.field),
    });
  }
  return sections;
}

function collectScriptSection(node: Node): NodeInspectionSection | undefined {
  const source = node.scriptSource;
  if (!source) {
    return undefined;
  }
  const fields: Array<NodeField> = [{ label: '脚本源', value: source }];
  const scriptProps = node.scriptProps;
  const scriptSchemas = globalThis.$gameScene?.getScript(source)?.props;
  if (scriptProps) {
    for (const [key, value] of Object.entries(scriptProps)) {
      const schema = scriptSchemas?.[key];
      const meta = readEditorMeta(schema);
      if (meta?.hidden) {
        continue;
      }
      // TODO(live-edit): Support toggling/editing scriptProps using scriptSchemas metadata.
      fields.push({
        label: key,
        value: formatPropValue(key, value, meta, meta?.group),
      });
    }
  }
  return { title: '脚本', fields };
}

function collectConnectionsSection(node: Node): NodeInspectionSection | undefined {
  const connections = node.connections;
  if (!connections || connections.length === 0) {
    return undefined;
  }
  const fields: Array<NodeField> = connections.map((conn, index) => {
    const flags: Array<string> = [];
    if (conn.oneShot) {
      flags.push('单次');
    }
    if (conn.deferred) {
      flags.push('延迟');
    }
    const suffix = flags.length > 0 ? ` [${flags.join(',')}]` : '';
    return {
      label: `#${index + 1}`,
      value: `${conn.from}.${conn.signal} → ${conn.to}.${conn.action}${suffix}`,
    };
  });
  return { title: `信号连线 (${connections.length})`, fields };
}

function collectIncomingConnectionsSection(node: Node): NodeInspectionSection | undefined {
  const incoming = node.getIncomingConnections().filter((entry) => entry.owner !== node);
  if (incoming.length === 0) {
    return undefined;
  }
  const fields: Array<NodeField> = incoming.map(({ owner, connection, persistent }, index) => {
    const flags: Array<string> = [];
    if (connection.oneShot) {
      flags.push('单次');
    }
    if (connection.deferred) {
      flags.push('延迟');
    }
    if (!persistent) {
      flags.push('临时');
    }
    const suffix = flags.length > 0 ? ` [${flags.join(',')}]` : '';
    return {
      label: `#${index + 1}`,
      value: `[${owner.id}] ${connection.from}.${connection.signal} → ${connection.to}.${connection.action}${suffix}`,
    };
  });
  return { title: `入向连线 (${incoming.length})`, fields };
}

export function applyNodeFieldEdit(node: Node, edit: NodeFieldEdit): boolean {
  if (edit.kind === 'boolean' && edit.target === 'node') {
    node.invokeAction('toggleProp', edit.key);
    return true;
  }
  // TODO(live-edit): Dispatch non-boolean edits via `node.invokeAction('setProp', edit.key, nextValue)`.
  return false;
}

export function inspectNode(node: Node): NodeInspection {
  const summary: Array<NodeField> = [];
  const spatial = isSpatialNode(node);
  if (spatial) {
    const layerLabel = renderLayerLabels[node.worldRenderLayer];
    const orderParts = [layerLabel, `zIndex ${node.worldZIndex}`];
    if (node.worldYSort) {
      orderParts.push('Y排序');
    }
    summary.push(
      { label: '局部', value: `(${node.x}, ${node.y}) px`, visible: node.visible },
      { label: '世界', value: `(${node.worldX}, ${node.worldY}) px`, visible: node.worldVisible },
      { label: '层级', value: orderParts.join(' · ') },
    );
  }
  if (node.parent) {
    const path = [];
    for (let ancestor: Node | undefined = node; ancestor; ancestor = ancestor.parent) {
      path.push(ancestor.id);
    }
    summary.push({ label: '路径', value: path.reverse().join('/') });
  }
  const source = globalThis.$gameScene?.getInstanceScene(node);
  if (source) {
    summary.push({ label: '来源', value: source });
  }
  if (isTriggerAreaNode(node) && globalThis.$gameMapCollision && globalThis.$gamePlayer) {
    const activeTriggers = globalThis.$gameMapCollision.activeTriggersFor($gamePlayer);
    const triggered = activeTriggers.some((area) => area === node);
    summary.push({ label: '触发', value: triggered ? '玩家在区域内' : '未触发' });
  }

  const sections = collectExportedSections(node, spatial);
  const scriptSection = collectScriptSection(node);
  if (scriptSection) {
    sections.push(scriptSection);
  }
  const connectionsSection = collectConnectionsSection(node);
  if (connectionsSection) {
    sections.push(connectionsSection);
  }
  const incomingConnectionsSection = collectIncomingConnectionsSection(node);
  if (incomingConnectionsSection) {
    sections.push(incomingConnectionsSection);
  }

  return {
    name: node.id,
    metadata: `${node.type} · ${node.children.length} 个子节点`,
    summary,
    sections,
  };
}
