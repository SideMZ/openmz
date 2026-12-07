import { defaultCharacterHitbox } from './character-hitbox.ts';
import type { CharacterHitboxConfig, CharacterHitboxShape } from './character-hitbox.ts';

export type ParsedHitboxResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'config'; readonly config: CharacterHitboxConfig };

const HITBOX_NONE_RE = /<hitbox\s*:\s*none\s*\/?>/i;
const HITBOX_TAG_RE = /<hitbox(?:\s*:\s*(circle|rect|capsule))?([^>]*)>/i;
const ATTR_RE = /([a-zA-Z]+)\s*=\s*"?(-?\d+(?:\.\d+)?|circle|rect|capsule)"?/g;

function clampPositive(value: number, fallback: number): number {
  return Number.isFinite(value) && value >= 1 ? value : fallback;
}

function clampMask(value: number, fallback: number): number {
  return Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647 ? value : fallback;
}

/**
 * Parse `<hitbox:...>` metadata from an event note or page comments.
 *
 * Supported formats:
 * - `<hitbox:none>`
 * - `<hitbox:circle radius=16 offsetX=0 offsetY=-2 mask=1>`
 * - `<hitbox:rect width=32 height=20 offsetX=0 offsetY=0 mask=1>`
 * - `<hitbox:capsule width=28 height=14 offsetX=0 offsetY=0 mask=1>`
 * - `<hitbox shape="rect" width="32" height="20" />`
 */
export function parseHitboxNote(
  text: string,
  base: CharacterHitboxConfig = defaultCharacterHitbox,
): ParsedHitboxResult | undefined {
  if (!text) {
    return undefined;
  }
  if (HITBOX_NONE_RE.test(text)) {
    return { kind: 'none' };
  }
  const match = HITBOX_TAG_RE.exec(text);
  if (!match) {
    return undefined;
  }

  const tagShape = match[1]?.toLowerCase();
  let shape: CharacterHitboxShape =
    tagShape === 'rect' || tagShape === 'circle' || tagShape === 'capsule' ? tagShape : base.shape;
  let radius = base.radius;
  let width = base.width;
  let height = base.height;
  let offsetX = base.offsetX;
  let offsetY = base.offsetY;
  let mask = base.mask;
  let layer = base.layer;

  const attrs = match[2] ?? '';
  for (const attrMatch of attrs.matchAll(ATTR_RE)) {
    const key = attrMatch[1].toLowerCase();
    const raw = attrMatch[2].toLowerCase();
    const num = Number(raw);
    if (key === 'shape' && (raw === 'circle' || raw === 'rect' || raw === 'capsule')) {
      shape = raw;
    } else if (key === 'radius' || key === 'r') {
      radius = clampPositive(num, radius);
    } else if (key === 'width' || key === 'w') {
      width = clampPositive(num, width);
    } else if (key === 'height' || key === 'h') {
      height = clampPositive(num, height);
    } else if (key === 'offsetx' || key === 'ox') {
      if (Number.isFinite(num)) {
        offsetX = num;
      }
    } else if (key === 'offsety' || key === 'oy') {
      if (Number.isFinite(num)) {
        offsetY = num;
      }
    } else if (key === 'mask') {
      mask = clampMask(num, mask);
    } else if (key === 'layer') {
      layer = clampMask(num, layer ?? mask);
    }
  }

  return {
    kind: 'config',
    config: Object.freeze(
      layer !== undefined
        ? { shape, radius, width, height, offsetX, offsetY, mask, layer }
        : { shape, radius, width, height, offsetX, offsetY, mask },
    ),
  };
}

/**
 * Extract comment text from an RMMZ event command list (codes 108 and 408).
 */
export function extractPageComments(
  list: ReadonlyArray<{ readonly code: number; readonly parameters: ReadonlyArray<unknown> }>,
): string {
  const lines: Array<string> = [];
  for (const command of list) {
    if ((command.code === 108 || command.code === 408) && typeof command.parameters[0] === 'string') {
      lines.push(command.parameters[0]);
    }
  }
  return lines.join('\n');
}

/**
 * Resolve an event's hitbox configuration from its event-level note and active page comments.
 * Page comments take precedence over the event note.
 */
export function resolveEventHitbox(
  note: string,
  pageComments: string,
  base: CharacterHitboxConfig = defaultCharacterHitbox,
): ParsedHitboxResult | undefined {
  const fromComments = parseHitboxNote(pageComments, base);
  if (fromComments) {
    return fromComments;
  }
  return parseHitboxNote(note, base);
}
