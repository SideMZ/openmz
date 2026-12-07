import { defineCommand, MZAnnotationType } from '@openmz/plugin/macro';

function waitForPixelMove(interpreter: Game_Interpreter, characterId: number): void {
  interpreter._pixelMoveCharacterId = characterId;
}

export function registerCollisionPluginCommands(): void {
  defineCommand({
    name: 'MoveByPixels',
    text: { default: 'Move Character By Pixels', zh: '按像素相对移动角色/事件' },
    desc: {
      default: 'Smoothly move the player (-1), this event (0), or a specific event (>0) by a relative pixel offset.',
      zh: '让玩家（-1）、本事件（0）或指定事件（>0）按相对像素位移平滑移动。',
    },
    args: {
      characterId: MZAnnotationType.Number({
        default: 0,
        min: -1,
        text: { default: 'Character ID', zh: '角色 ID' },
        desc: { default: '-1: Player, 0: This Event, >0: Event ID', zh: '-1 为玩家，0 为本事件，大于 0 为事件 ID。' },
      }),
      dx: MZAnnotationType.Number({
        default: 0,
        text: { default: 'Delta X (px)', zh: 'X 位移（像素）' },
        desc: { default: 'Horizontal pixel offset (positive = right).', zh: '水平像素位移（正数向右）。' },
      }),
      dy: MZAnnotationType.Number({
        default: 0,
        text: { default: 'Delta Y (px)', zh: 'Y 位移（像素）' },
        desc: { default: 'Vertical pixel offset (positive = down).', zh: '垂直像素位移（正数向下）。' },
      }),
      ignoreCollision: MZAnnotationType.Boolean({
        default: false,
        text: { default: 'Ignore collision', zh: '无视碰撞' },
        desc: { default: 'Pass through walls and colliders during this move.', zh: '移动期间是否穿透墙体与碰撞节点。' },
      }),
      skippable: MZAnnotationType.Boolean({
        default: true,
        text: { default: 'Skip if blocked', zh: '遇阻跳过' },
        desc: { default: 'Finish the move task if blocked by an obstacle.', zh: '被障碍阻挡无法推进时直接结束移动。' },
      }),
      wait: MZAnnotationType.Boolean({
        default: false,
        text: { default: 'Wait for completion', zh: '等待移动完成' },
        desc: {
          default: 'Pause the event interpreter until the move completes.',
          zh: '等待本次像素移动完成后再执行后续指令。',
        },
      }),
    },
    handler(args) {
      const character = this.character(args.characterId);
      if (!character) {
        return;
      }
      character.startPixelMoveBy(args.dx, args.dy, {
        ignoreCollision: args.ignoreCollision,
        skippable: args.skippable,
      });
      if (args.wait) {
        waitForPixelMove(this, args.characterId);
      }
    },
  });

  defineCommand({
    name: 'MoveToPixel',
    text: { default: 'Move Character To Pixel', zh: '移动角色/事件到像素坐标' },
    desc: {
      default: 'Smoothly move a character to a target map pixel coordinate (bottom-center foot position).',
      zh: '让角色或事件平滑移动到指定地图像素坐标（脚底中央对齐）。',
    },
    args: {
      characterId: MZAnnotationType.Number({
        default: 0,
        min: -1,
        text: { default: 'Character ID', zh: '角色 ID' },
        desc: { default: '-1: Player, 0: This Event, >0: Event ID', zh: '-1 为玩家，0 为本事件，大于 0 为事件 ID。' },
      }),
      x: MZAnnotationType.Number({
        default: 0,
        text: { default: 'Target X (px)', zh: '目标像素 X' },
        desc: { default: 'Target map X coordinate in pixels.', zh: '目标地图像素 X 坐标。' },
      }),
      y: MZAnnotationType.Number({
        default: 0,
        text: { default: 'Target Y (px)', zh: '目标像素 Y' },
        desc: { default: 'Target map Y coordinate in pixels.', zh: '目标地图像素 Y 坐标。' },
      }),
      ignoreCollision: MZAnnotationType.Boolean({
        default: false,
        text: { default: 'Ignore collision', zh: '无视碰撞' },
        desc: { default: 'Pass through walls and colliders during this move.', zh: '移动期间是否穿透墙体与碰撞节点。' },
      }),
      skippable: MZAnnotationType.Boolean({
        default: true,
        text: { default: 'Skip if blocked', zh: '遇阻跳过' },
        desc: { default: 'Finish the move task if blocked by an obstacle.', zh: '被障碍阻挡无法推进时直接结束移动。' },
      }),
      wait: MZAnnotationType.Boolean({
        default: false,
        text: { default: 'Wait for completion', zh: '等待移动完成' },
        desc: {
          default: 'Pause the event interpreter until the move completes.',
          zh: '等待本次像素移动完成后再执行后续指令。',
        },
      }),
    },
    handler(args) {
      const character = this.character(args.characterId);
      if (!character) {
        return;
      }
      character.startPixelMoveTo(args.x, args.y, {
        ignoreCollision: args.ignoreCollision,
        skippable: args.skippable,
      });
      if (args.wait) {
        waitForPixelMove(this, args.characterId);
      }
    },
  });

  defineCommand({
    name: 'MoveTowardCharacter',
    text: { default: 'Move Toward Character (Pixel)', zh: '向指定角色像素追踪移动' },
    desc: {
      default: 'Move a character smoothly toward another character in pixel space.',
      zh: '让角色或事件在像素空间平滑向目标角色移动。',
    },
    args: {
      characterId: MZAnnotationType.Number({
        default: 0,
        min: -1,
        text: { default: 'Mover Character ID', zh: '移动者角色 ID' },
        desc: { default: '-1: Player, 0: This Event, >0: Event ID', zh: '-1 为玩家，0 为本事件，大于 0 为事件 ID。' },
      }),
      targetId: MZAnnotationType.Number({
        default: -1,
        min: -1,
        text: { default: 'Target Character ID', zh: '目标角色 ID' },
        desc: { default: '-1: Player, 0: This Event, >0: Event ID', zh: '-1 为玩家，0 为本事件，大于 0 为事件 ID。' },
      }),
      stopDistance: MZAnnotationType.Number({
        default: 24,
        min: 0,
        text: { default: 'Stop distance (px)', zh: '停止距离（像素）' },
        desc: {
          default: 'Stop once within this pixel distance of the target.',
          zh: '与目标脚底距离小于等于该像素时停止。',
        },
      }),
      maxDistance: MZAnnotationType.Number({
        default: 0,
        min: 0,
        text: { default: 'Max travel distance (px)', zh: '最大移动路程（像素）' },
        desc: { default: 'Maximum pixels to travel (0 = unlimited).', zh: '最多移动的像素距离（0 为不限）。' },
      }),
      skippable: MZAnnotationType.Boolean({
        default: true,
        text: { default: 'Skip if blocked', zh: '遇阻跳过' },
        desc: { default: 'Finish the move task if blocked by an obstacle.', zh: '被障碍阻挡无法推进时直接结束移动。' },
      }),
      wait: MZAnnotationType.Boolean({
        default: false,
        text: { default: 'Wait for completion', zh: '等待移动完成' },
        desc: {
          default: 'Pause the event interpreter until the move completes.',
          zh: '等待移动完成后再执行后续指令。',
        },
      }),
    },
    handler(args) {
      const character = this.character(args.characterId);
      if (!character) {
        return;
      }
      const resolvedTargetId = args.targetId === 0 ? this._eventId : args.targetId;
      character.startPixelMoveTowardCharacter(resolvedTargetId, {
        stopDistance: args.stopDistance,
        maxDistance: args.maxDistance,
        skippable: args.skippable,
      });
      if (args.wait) {
        waitForPixelMove(this, args.characterId);
      }
    },
  });

  defineCommand({
    name: 'StopPixelMove',
    text: { default: 'Stop Pixel Move', zh: '停止像素移动' },
    desc: {
      default: 'Cancel any active pixel movement task on the specified character.',
      zh: '立即取消指定角色或事件当前正在进行的像素移动任务。',
    },
    args: {
      characterId: MZAnnotationType.Number({
        default: 0,
        min: -1,
        text: { default: 'Character ID', zh: '角色 ID' },
        desc: { default: '-1: Player, 0: This Event, >0: Event ID', zh: '-1 为玩家，0 为本事件，大于 0 为事件 ID。' },
      }),
    },
    handler(args) {
      this.character(args.characterId)?.stopPixelMove();
    },
  });

  defineCommand({
    name: 'SetPixelPosition',
    text: { default: 'Set Character Pixel Position', zh: '设置角色/事件像素坐标' },
    desc: {
      default: 'Immediately place a character at the given map pixel coordinate (bottom-center foot position).',
      zh: '将角色或事件瞬间定位到指定地图像素坐标（脚底中央对齐）。',
    },
    args: {
      characterId: MZAnnotationType.Number({
        default: 0,
        min: -1,
        text: { default: 'Character ID', zh: '角色 ID' },
        desc: { default: '-1: Player, 0: This Event, >0: Event ID', zh: '-1 为玩家，0 为本事件，大于 0 为事件 ID。' },
      }),
      x: MZAnnotationType.Number({
        default: 0,
        text: { default: 'Map X (px)', zh: '地图像素 X' },
        desc: { default: 'Map X coordinate in pixels.', zh: '地图像素 X 坐标。' },
      }),
      y: MZAnnotationType.Number({
        default: 0,
        text: { default: 'Map Y (px)', zh: '地图像素 Y' },
        desc: { default: 'Map Y coordinate in pixels.', zh: '地图像素 Y 坐标。' },
      }),
    },
    handler(args) {
      this.character(args.characterId)?.setPixelPosition(args.x, args.y);
    },
  });
}
