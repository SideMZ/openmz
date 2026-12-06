import { defaultCharacterHitbox } from './character-hitbox.ts';
import type { CharacterHitboxConfig } from './character-hitbox.ts';

export interface PixelMovementOptions {
  readonly enabled: boolean;
  readonly playerHitbox: CharacterHitboxConfig;
  readonly eventHitbox: CharacterHitboxConfig;
  readonly cornerNudge: number;
  readonly normalizeDiagonal: boolean;
  readonly followerSpacing: number;
}

export const defaultPixelMovementOptions: PixelMovementOptions = Object.freeze({
  enabled: true,
  playerHitbox: defaultCharacterHitbox,
  eventHitbox: defaultCharacterHitbox,
  cornerNudge: 6,
  normalizeDiagonal: true,
  followerSpacing: 1,
});
