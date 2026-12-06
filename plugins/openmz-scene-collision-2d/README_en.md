# OpenMzSceneCollision2D

[← Back to Plugins](../README_en.md) · [简体中文](./README.md) | **English**

The 2D collision and pixel-movement plugin of the `OpenMzScene*` series. Depending on `OpenMzSceneCore` and `OpenMzSceneMap2D`, it provides a two-tier 2D collision node hierarchy (semantic containers + geometry shapes), spatial hashing, raycasting, 8-direction pixel-level player movement, event pixel movement/triggers, and playtest debug wireframes.

Enable plugins in the following order in the Plugin Manager:

1. `OpenMzSceneCore`
2. `OpenMzSceneMap2D`
3. Node plugins (such as `OpenMzSceneSprite2D`)
4. `OpenMzSceneCollision2D`
5. `OpenMzSceneDebug` (optional)

## Two-Tier Collision Node Hierarchy

Collision nodes are split into **semantic containers** and **pure geometry shapes**. Both extend `Node2D`, automatically inherit relative offsets, world coordinates, and `worldVisible` cascading, and persist in MZ saves via `$gameMapScenes`.

### Semantic Containers (`SolidBody2D` / `TriggerArea2D`)

- `SolidBody2D`: Blocking solid collider that stops characters, events, and raycasts; includes `enable`, `disable`, and `toggleDisabled` actions.
- `TriggerArea2D`: Non-blocking trigger volume; regardless of how many child shapes are attached beneath it, the container emits `bodyEntered` / `bodyExited` directly on the node (supporting serializable scene JSON `connections`).

| Property   | Default | Description                                                                            |
| ---------- | ------- | -------------------------------------------------------------------------------------- |
| `layer`    | `1`     | Collision layer bitmask                                                                |
| `mask`     | `1`     | Collision filter bitmask                                                               |
| `disabled` | `false` | Removes the entire container from the collision index when `true` (persisted in saves) |

### Geometry Shapes (Children of `SolidBody2D` or `TriggerArea2D`)

- `RectShape2D`: `width`, `height`, `anchorX`, `anchorY`, `angle` (automatically solved as a rotated rectangle when non-zero)
- `CircleShape2D`: `radius`, `anchorX`, `anchorY`
- `CapsuleShape2D`: `width`, `height`, `anchorX`, `anchorY`, `angle` (ideal for 3/4-view flattened feet, round tables, fountains, logs, and diagonal fences)
- `PolygonShape2D`: `points` (convex polygon with ≥3 vertices relative to local origin), `angle`
- `PolylineShape2D`: `points` (polyline with ≥2 vertices), `closed`, `thickness` (ideal for parallax map walls, cliffs, and riverbanks)

```json
{
  "type": "Sprite2D",
  "id": "oak",
  "props": { "x": 168, "y": 144, "texture": "res://img/pictures/Oak.png" },
  "children": [
    {
      "type": "SolidBody2D",
      "id": "trunk",
      "children": [{ "type": "CapsuleShape2D", "id": "base", "props": { "width": 32, "height": 18, "y": -2 } }]
    }
  ]
}
```

## Plugin Parameters

Parameters are organized into three groups:

- **Collision World**: `spatialCellSize` (cell size in pixels for the 2D spatial hash grid).
- **Pixel Movement**: `enablePixelMovement` (enable 8-direction player pixel movement), `cornerNudge` (automatic sideways corner nudge), `normalizeDiagonal` (keep diagonal speed equal to cardinal speed), and `followerSpacing` (trail distance in tiles between consecutive followers, default `1`).
- **Character Hitboxes & Triggers**: `playerHitbox` (player hitbox struct), `eventHitbox` (default hitbox struct for events without a `<hitbox:...>` tag), `actionReach` (forward probe distance for OK-button interaction), and `touchExpand` (extra pixels around the hitbox for flush-contact touch triggers). The `CharacterHitbox` struct contains `shape`, `radius`, `width`, `height`, `offsetX`, `offsetY`, and `mask`.

## Event Note & Active-Page Comment Hitboxes

Events use the `eventHitbox` plugin parameter by default and can override it in the event Note box or in a Comment command on the active event page (active-page comments take priority over the event Note):

- `<hitbox:circle radius=16 offsetX=0 offsetY=-2 mask=1>`
- `<hitbox:rect width=36 height=20 offsetX=0 offsetY=0 mask=1>`
- `<hitbox:capsule width=28 height=14 offsetX=0 offsetY=0 mask=1>`
- `<hitbox:none>` (disables the event's solid hitbox)

## Plugin Commands (Character / Event Pixel Movement)

Five built-in commands follow the standard MZ character ID convention (`-1` Player, `0` This Event, `>0` Event ID):

- **Move Character By Pixels (`MoveByPixels`)**: Smoothly move by a relative pixel offset `(dx, dy)`, with `ignoreCollision`, `skippable`, and `wait` options.
- **Move Character To Pixel (`MoveToPixel`)**: Smoothly move bottom-center foot position to map pixel `(x, y)`.
- **Move Toward Character (`MoveTowardCharacter`)**: Smoothly approach `targetId` with `stopDistance`, `maxDistance`, `skippable`, and `wait`.
- **Stop Pixel Move (`StopPixelMove`)**: Immediately cancel any active pixel movement task.
- **Set Character Pixel Position (`SetPixelPosition`)**: Instantly place a character at map pixel `(x, y)`.

## Node Signals & Script API

- `area.bodyEntered.connect((body) => { ... })` / `area.bodyExited` (or declarative scene JSON `connections` with `signal: 'bodyEntered'` / `'bodyExited'`): Subscribe to or wire up `TriggerArea2D` enter/exit events.
- `$gameMapCollision.queryColliders(shape, options)` / `moveAndSlide(shape, dx, dy, options)` / `canSweep(shape, dx, dy, options)` / `raycast(ox, oy, dx, dy, maxDist, options)`: Directly query colliders, sweep tests, raycasts, and tile passability.
- `character.moveByPixelVector(dx, dy)` / `character.moveTowardPixel(x, y)` / `character.startPixelMoveBy(dx, dy)`: Drive pixel movement from event scripts.

## Playtest Collision Debugging

When `OpenMzSceneDebug` is also enabled, pressing `F6` during playtest overlays collision wireframes automatically:

- Red: Solid shapes under `SolidBody2D`
- Gold: Trigger shapes under `TriggerArea2D`
- Green: Active event hitboxes
- Cyan / Light green: Player hitbox and forward OK-button interaction probe
