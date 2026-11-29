# LuminaMZ 地图光照插件设计

v1.7 · OpenMZ / PixiJS 8.23 · WebGL2

LuminaMZ 为 3/4 俯视地图提供动态点光源、聚光灯、2.5D 法线、软阴影、精灵轮廓投影、环境光遮蔽（AO）、自发光与 Bloom。地图作者通过地图与图块集 XML 备注、事件页注释、原生 A3/A4 墙体自动推导、Terrain Tag 规则、B–E 多格 Prop 自动合并及同名材质图配置效果；核心架构以仓库构建的运行时为基准，第 8 节给出分阶段验收标准与性能基准。

## 1. 运行环境与画质

### 1.1 WebGL2 与浮点目标支持

初始化时从 `Graphics.app.renderer.context` 读取能力状态。

1. `webGLVersion` 为 `2` 时继续选档，否则沿用引擎原生地图绘制。
2. 在 WebGL2 下，使用 PixiJS 已查询的 `extensions.colorBufferFloat`（`EXT_color_buffer_float`）判定中、高档能否使用 `RGBA16F`。扩展缺失时，有效档位为使用 `RGBA8` 的低档。

### 1.2 画质档位矩阵

| 有效档位      | Lightmap      | 自发光目标 | 法线 / 高光 | 2.5D 软阴影                          | Bloom |
| ------------- | ------------- | ---------- | ----------- | ------------------------------------ | ----- |
| 高            | RGBA16F，1×   | RGBA16F    | 开启        | 开启（完整软影采样预算，按实测定档） | 4 层  |
| 中            | RGBA16F，0.5× | RGBA16F    | 开启        | 开启（轻量软影采样预算，按实测定档） | 2 层  |
| 低 / 浮点回退 | RGBA8，0.5×   | RGBA8      | 关闭        | 关闭                                 | 关闭  |

- **按需分配与全档支持**：三个档位均支持材质 AO；无论处于哪个档位，AO 与自发光目标均仅在当前地图实际用到对应素材或标记时分配，否则跳过采集并在合成阶段分别取 `1`（无遮蔽）与 `0`（无自发光）。
- **低档 / 浮点回退路径**：关闭法线/高光、2.5D 软阴影与 Bloom，保留环境光、光源颜色与动画、聚光锥和自发光。Lightmap 在线性空间累加并于 `[0, 1]` 饱和（硬件截断），随后按 SDR 流程输出。
- **选档与有效档位**：`ConfigManager.luminaQuality` 持久化玩家选定的档位。运行时结合玩家选档与第 1.1 节的扩展支持确定有效档位。原生选项界面展示玩家选档，测试检查器同时展示玩家选档与有效档位（见第 7 节）。

## 2. 模块与状态归属

| 模块 / 数据对象                                                 | 职责与生命周期                                                                                                                                                                                          |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LightingConfig`、`PbrTextureRegistry`                          | 静态配置与材质资源索引：读取插件参数、光源预设、昼夜色温曲线及 Terrain Tag / Tileset 遮挡与材质规则；按需加载材质贴图，并在切换 Tileset 时重建图集绑定。                                                 |
| `$gameSystem._luminaState`                                      | 跨地图全局持久状态（纯 JSON）：总开关、全局基础环境色、色调负偏移模式、曝光、Bloom 阈值与强度、自发光倍率、昼夜开关及分钟数（0–1439）。随全局存档保存。                                                 |
| `$gameMap._luminaLighting`                                      | 地图级光照状态（纯 JSON）：插件指令创建的地图光源、地图环境色覆写、当前缓动进度与剩余帧。随当前地图存档；切换地图执行 `Game_Map.setup` 时按新地图重建。                                                 |
| `Game_CharacterBase._luminaLight`、`Game_Event._luminaOccluder` | 角色/事件当前页解析出的纯 JSON 光源与遮挡描述。随角色/事件存档；事件换页时重新解析，切换地图时随新地图重建。                                                                                            |
| `LightingManager`、`LightingPipeline`、`RenderTargetPool`       | 隶属于 `Spriteset_Map` 的运行时渲染对象与 GPU 资源：管理可见光源实例、遮挡缓存、材质代理、着色器、离屏纹理及合成 Mesh。进入地图或读档创建 `Spriteset_Map` 时初始化，在 `Spriteset_Map.destroy` 时释放。 |
| `LightingInspector`                                             | 仅在测试游玩时隶属于 `Scene_Map`：挂载于 `_windowLayer`，按快捷键打开时创建原生调试窗口，关闭调试器或退出地图时销毁窗口与事件监听。                                                                     |

**逻辑更新与渲染采样分离**：昼夜时钟推进、环境色缓动及光源动画相位仅在游戏逻辑更新（`update`）中步进；渲染阶段（主屏渲染与 `Bitmap.snap` 截图）只读取当前逻辑状态快照。同一逻辑帧内的主屏绘制、战斗背景/菜单截图及循环地图镜像必须得到完全一致的光照与火焰相位。

## 3. 渲染入口与坐标

### 3.1 主帧、截图和销毁

OpenMZ 的 `Graphics._onTick` 先调用 `SceneManager.update` 推进逻辑，再调用 `Graphics.app.render()` 绘制主屏；场景截图由 `Bitmap.snap(stage)` 直接调用 `Graphics.app.renderer.render()` 完成。插件在 `SceneManager.initGraphics` 完成后包装当前 `Application` 实例的 `render` 方法，并包装 `Bitmap.snap`。内部离屏渲染通道直接调用 `renderer.render(...)`，不会重入这两个入口。

```js
function renderMap(stage, draw) {
  const manager = stage instanceof Scene_Map && stage._spriteset?._lightingManager;
  return manager ? manager.renderFrame(draw) : draw();
}

const initGraphics = SceneManager.initGraphics;
SceneManager.initGraphics = async function () {
  await initGraphics.call(this);
  const app = Graphics.app;
  const render = app.render;
  app.render = function () {
    return renderMap(this.stage, () => render.call(this));
  };
};

const snap = Bitmap.snap;
Bitmap.snap = function (stage) {
  return renderMap(stage, () => snap.call(this, stage));
};
```

1. **场景树挂接与非受光覆盖层（`_lightingOverlay`）**
   `Spriteset_Map.createLowerLayer` 完成后创建 `LightingManager`，将全屏合成 Mesh 插入 `_baseSprite` 之后，并在合成 Mesh 之后紧接插入独立的覆盖层容器 `_lightingOverlay`（位于 `_weather` 之前）。天气、图片与窗口维持原有场景树顺序。
   - **天气受光选项**：天气默认绘制于光照之上；当启用天气受光时，仅在底色采集阶段纳入 `_weather` 并跳过主场景重复绘制。
   - **覆盖元素的更新与归属**：`_lightingOverlay` 使用引擎 `Sprite`。它与原 `Tilemap` 都会在逻辑帧调用子节点的 `update()`。启用光照时，将已有气泡、MZ/MV 动画和 `_destinationSprite` 原实例移入覆盖层，把 `_effectsContainer` 指向该层供后续创建与移除使用；停用、回退或销毁前，将仍存活的实例及 `_effectsContainer` 归还原 `_tilemap`。在子节点更新遍历之外完成迁移，沿用引擎的气泡与动画列表、播放进度及 `z/y/spriteId` 绘制次序。每个实例始终只有一个父节点，截图只绘制，不推进动画。
   - **覆盖元素定位**：气泡、动画和点击框在合成 Mesh 之后绘制，Effekseer 使用场景视口；`Sprite_Animation.targetSpritePosition` 继续通过 `sprite.toGlobal` 定位目标。
   - **MV 画面动画中心修正**：挂在 `_lightingOverlay` 下且位置为「画面」（`_animation.position === 3`）的 `Sprite_AnimationMV`，在 `updatePosition` 时取原 `_tilemap` 的局部中心 `(_tilemap.width / 2, _tilemap.height / 2)` 并转换至 `_lightingOverlay` 局部坐标后赋给 `x`、`y`，避免气泡出现或点击框移动引起覆盖层包围盒变化时带动动画偏移。其他位置模式的 MV 动画沿用引擎原有分支（见 [引擎动画定位](../../packages/openmz/src/rmmz_sprites.ts)）。

2. **单帧采集与合成切换（`prepare()`）**
   `renderFrame(draw)` 将一次主屏绘制或一次截图作为可见性的作用范围。入口保留 `_baseSprite`、受管天气与滤镜的当前状态，合成 Mesh 平时隐藏。`prepare()` 在底图仍可见时重新采集，并尊重各子节点当下的可见性。若底图在入口已隐藏，本次按原场景绘制，覆盖元素随原 `_tilemap` 一起隐藏。
   - **提交与还原**：采集成功后才临时隐藏 `_baseSprite`、显示合成 Mesh，并在天气已纳入底色时隐藏 `_weather`。调用原始 `draw()` 一次并返回其结果，在 `finally` 中恢复入口状态、隐藏 Mesh。下一帧与同帧紧接的 `Bitmap.snap` 均可重新采集底图。
   - **滤镜隔离与色调应用**：采集 `_baseSprite` 时，仅通过 PixiJS 8 的 `filter.enabled = false` 临时关闭 `_baseColorFilter`（不清空 `_baseSprite.filters`，从而完整保留第三方插件附加的滤镜），避免 `FilterSystem` 在自定义 `transform` 离屏渲染下出现裁切或偏移。光照启用时，所有画质档位均响应「更改画面色调」，由第 4.4 节合成阶段读取当帧 `$gameScreen.tone()` 并确保每个分量仅应用一次；父层闪光与亮度（`_overallColorFilter`）仍在合成之后按引擎原有链路生效。材质与遮挡数据采集直接读取原始图像，绕开颜色滤镜。
   - **异常回退**：关闭插件或 `prepare()` 失败时，先恢复底图、天气和滤镜状态，隐藏 Mesh，并归还覆盖元素，再执行本次原始 `draw()`。原始绘制自身抛错时同样还原临时状态，异常向调用方传播。

3. **截图时机与 GPU 资源释放边界**
   `Bitmap.snap` 按调用瞬间场景节点的实际可见性重新采集（例如遇敌切换时引擎会先隐藏角色，生成的战斗背景会正确反映角色隐藏状态）。由于 `Scene_Map.terminate` 执行期间及之后仍可能触发截图，GPU 资源的销毁统一推迟至 `Spriteset_Map.destroy`。

引擎生命周期参考：[Graphics 帧循环](../../packages/openmz/src/rmmz_core.ts)、[SceneManager 生命周期](../../packages/openmz/src/rmmz_managers.ts) 与 [地图场景截图](../../packages/openmz/src/rmmz_scenes.ts)。

### 3.2 统一局部空间

**作者配置的空间尺寸统一采用地图局部像素（px）。** 插件参数、光源预设、XML 备注、事件页注释、插件指令、存档字段与测试检查器共用同一像素单位：光照半径 `radius`、灯高 `z`、遮挡高度 `height`、挂点偏移 `offsetX/Y`、软影光源半径 `shadowSoftness` 及遮挡边距 `shadowMargin` 均遵守此约定。例如 `radius="240"` 在 48、32、24、16 px 图块工程中均表示 240 px（分别对应 5、7.5、10、15 格）。

1. **坐标系基准**：以 `Spriteset_Map` 的局部像素为基准（未施加 `Spriteset_Base` 的缩放与震屏变换），X 向右、Y 向下、Z 向上。地图格点按 `$gameMap.tileWidth()`、`tileHeight()` 换算：固定光源取图块中心，角色光源取当帧角色精灵脚点并叠加 `offsetX/Y`，从而自动跟随跳跃、角色图偏移与移动插值。
2. **采集视口 `view` 与纹理映射**：使用当前场景树世界变换的逆矩阵将屏幕四角投回 `Spriteset_Map` 局部空间，向外取整得到采集矩形 `view`（尺寸为 `viewSize`）。所有 `view` 空间离屏目标按 `viewSize`（及对应画质缩放比）分配，仅在尺寸变化或切档时重建。底色与材质采集使用 `translate(-view.x, -view.y) × baseSprite.localTransform` 铺满目标纹理；光源实例 XY 为局部锚点减去 `view` 原点，半径与高度保留局部像素值。后续 Pass 均使用标准 `[0, 1]` UV 采样，半分辨率目标依靠 `clamp-to-edge` 双线性滤波上采样。
3. **投影矩阵与场景树变换**：离屏几何使用当前渲染目标的 `uProjectionMatrix`（将目标像素坐标映射到 NDC）。Lightmap 将局部坐标乘以 `uLightmapScale`（高档 `1.0`，中/低档 `0.5`）后直接投影铺满目标。最终合成 Mesh 覆盖局部 `view` 区域，顶点经过 Pixi 的局部、世界与目标投影矩阵；主屏与截图各自使用自身目标的投影，镜头缩放与震屏由 `Spriteset_Map` 场景树节点统一施加一次。
4. **循环地图周期展开**：对于水平或垂直循环地图，按视口 `view` 展开**全部可见周期**。单轴上设基础中心为 `c`、地图周期为 `p` 像素、光半径为 `r`、局部范围为 `[lo, hi]`，遍历整数 `k ∈ [ceil((lo - r - c) / p), floor((hi + r - c) / p)]`，生成实例中心 `c + k * p`；非循环轴仅检查基础中心是否与视口相交。两轴组合后直接写入复用的实例缓冲。图块按 `view` 展开，投影遮挡体按第 4.2 节的 `shadowBounds` 展开，两者共用同一地图周期与原点。

## 4. 四个渲染阶段

单帧光照渲染按数据依赖划分为四个阶段：**阶段 1（底色与材质采集）→ 阶段 2（遮挡体与接收面构建）→ 阶段 3（实例化光源与阴影累加）→ 阶段 4（HDR/SDR 合成与 Bloom）**。其中材质采集、软阴影滤波（若采用屏幕空间降噪）与 Bloom 上下采样各自包含多次 GPU 绘制。

| 目标            | 格式、范围、采样                                    | 通道约定                                                                                                         |
| --------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `albedoRT`      | RGBA8，`view` 1×，Linear                            | 已绘制的地图底色，合成阶段转至线性空间                                                                           |
| `normalRT`      | RGBA8，`view` 1×，Nearest                           | RG 为八面体编码的单位法线，B 为高光强度；RGB 按主图覆盖率混合，目标 A 清屏为 1 并保持不透明                      |
| `aoRT`          | R8，`view` 1×，Nearest                              | R 为可见表面的环境光可达比例（1 表示无遮蔽）                                                                     |
| `emissiveRT`    | RGBA16F（HDR 档）/ RGBA8（低档），`view` 1×，Linear | 线性自发光 RGB（HDR 档乘以 `emissiveIntensity` 后可超过 1 以触发 Bloom），A 为覆盖率；无发光素材或标记时跳过分配 |
| `receiverRT`       | RGBA8，`view` 1×，Nearest                           | R 为表面类型位掩码（`0` 为纯地面，`bit 0` 为 `wallFront` 墙正面，`bit 1` 为角色/事件/B–E 合并 Prop 立面），G 为像素到墙脚的向南偏移 / 256，BA 为所属 16 位实体 ID 的高低字节（0 表示无） |
| `casterRT`         | RGBA8，`shadowBounds` 0.5×，Nearest                 | R 为实体高度 / 256，G 固定为 0，BA 为同一套 16 位实体 ID（0 表示空地）                                                                                                               |
| `occupiedTiles`    | R8，`shadowBounds` 每图块 1 像素，Nearest           | 当前图块内是否存在正高度的静态或动态遮挡，供阴影射线跳过空块                                                                                                                       |
| `silhouetteMaskRT` | R8，与 `lightmapRT` 同缩放（0.5×/1×），Linear       | 单灯复用的精灵轮廓影遮蔽蒙版（`0` 无影，`1` 全影）；仅在中/高档且当前帧存在需要精灵轮廓影的主导投影灯时按需分配                                                                        |
| `lightmapRT`       | 格式与尺寸见第 1 节，Linear                         | 线性 RGB 直接光辐照度                                                                                                                                                                  |
| `bloomMipRT`    | RGBA16F，Linear                                     | 降采样/升采样链：高档为 1/2、1/4、1/8、1/16 四层，中档使用前两层                                                 |

### 4.1 阶段 1：底色、法线、环境光遮蔽与自发光

底色采集整个 `_baseSprite`（包含视差、上下层图块、角色与事件）。各材质 Pass 复用**完全一致的绘制深度顺序、帧裁切与透明轮廓**。为贴合 PixiJS 8 单附件 `RenderTexture` 与 `MeshPipe` 封装，基线实现按通道分趟绘制；若后续性能剖析显示场景遍历与图块提交成为瓶颈，可利用 WebGL2 原生 MRT（规范保证至少 4 个颜色附件）将同为 `view` 1× 的材质 Pass 合并。

- **几何与渲染树来源**：
  - **图块**：沿用 `TilemapLayer` 的顶点几何、`aTextureId`、`aFrame` 与源 UV。OpenMZ 将 Tileset 打包为多张 2048×2048 图集（每张容纳 4 个 1024×1024 象限，通过 `uSampler0…2` 取样）。插件为同一 Tileset 按完全相同的槽位构建材质图集，在对应 Pass 中同时绑定主图集（取覆盖率 Alpha）与材质图集。自动图块拼片与动画帧直接由原有几何驱动；引擎内置的图块阴影（`vTextureId < 0`）仅属于底色效果，在材质着色器中直接 `discard` 跳过写入（见 [Tilemap 图集与着色器](../../packages/openmz/src/rmmz_core.ts)）。
  - **角色、事件与视差图**：沿用原颜色纹理的 frame、UV、锚点、透明度与覆盖轮廓。角色位于草丛中（`_bushDepth > 0`）时，沿用其 `_upperBody` 与 `_lowerBody` 子精灵采集材质；图块事件（当前 `tileId() > 0`，含与人物同层的事件）按所属 Tileset 查询 `tilesetMaterials`，而非 `characterMaterials`。
  - **扩展渲染器**：可为骨骼动画、粒子或第三方 Tilemap 接入材质采集适配器。底色始终来自实际渲染树，仅对已实现几何与覆盖率接口的渲染器执行材质写入。
- **法线与高光（`normalRT`）**：
  - `*_n.png` 提供切线空间法线（按线性数据读取，缺图取中性法线 `(0, 0, 1)`，无自定义法线的 `wallFront` 朝南墙面取近似归一化的 `(0, 0.85, 0.52)`）；`*_s.png` 红通道提供高光强度（按线性数据读取，缺图取 `0`）。项目约定法线绿通道 Y 朝南，Y 朝上的素材在读入时反转绿色分量；旋转或镜像的精灵将局部法线变换至地图坐标轴后再进行八面体编码。
  - 清屏为不透明中性平面法线与零高光，绘制时用主图覆盖率 `a` 做预乘混合（保持目标 Alpha 为 `1`），使完全不透明的前景角色能够完全覆盖脚下石砖的法线与高光。
- **自发光（`emissiveRT`）**：
  - 清屏为黑色，按同一渲染顺序绘制：`*_e.png` 解码至线性空间并乘以可配置的 `emissiveIntensity`（默认 `1.5`，HDR 档下允许大于 `1.0` 以在暗室独立触发 Bloom）；挡在发光物前方的普通角色按自身主图轮廓写黑遮挡。当前地图无自发光素材且无批量发光标记时跳过此 Pass。
- **环境光遮蔽（`aoRT`）**：
  - 取自与主图同布局的 `*_ao.png`（红通道按线性数据读取，`1` 表示完全开放，`0` 表示完全遮蔽）。作者可将环境遮蔽绘制于接收表面（如三角屋顶檐底暗部、墙脚地面的接触阴影）；AO 随图块拼片或精灵帧同步取样，在昼夜变化时沿用同一遮蔽比例。
  - 地图存在 AO 素材时，将 `aoRT` 清为白色并按底色顺序用主图覆盖率 `a` 混合：`aoOut = a * surfaceAO + (1 - a) * aoBehind`。无 AO 贴图的表面默认取 `1`，因此普通角色走过墙脚时仅透过其透明边缘显示地面 AO。无 AO 素材时跳过采集，合成阶段直接取 `1`。

### 4.2 阶段 2：遮挡体、接收面、B–E 精灵 Prop 合并与屏外范围

**双轨阴影职责划分**：
- **2.5D 高度场遮挡（`casterRT`）**：面向墙体（原生 A3/A4 自动推导、自定义装饰墙）、门、矮墙与围栏等建筑结构，负责真正阻断多光源光线、计算接触硬化软影与墙面爬影；`*_occ.png` 保留为亚图块级底面遮挡的可选精确手段。
- **精灵 Alpha 轮廓投影（角色、事件与 B–E 合并 Prop）**：面向人物、可动事件以及 B–E 图集中的大树、柱子、雕像、书架、木桶等立体摆件。静态烘焙时将散装 B–E 图块按图集连续性自动合并为完整逻辑精灵（保留真实轮廓与统一脚点），直接复用原图集区域投射 Alpha 轮廓影，免去将多格 Prop 拆成事件或手画 `*_occ.png` 的工作量。

**静态烘焙与动态更新**：地图加载及执行 `$gameMap.changeTileset` 时，同步执行两项静态烘焙：（1）烘焙 `casterRT` 静态遮挡实体（按优先级合并 `*_occ.png` 遮挡贴图、Tileset 备注 `<lumina-terrain />`、插件全局 `terrainTagRules` 及原生 A3/A4 墙体自动推导，**不占用地图 Region ID**），按 16×16 图块分块管理；（2）烘焙 B–E 静态精灵 Prop 列表（见下文合并规则）。动态事件在移动、换页或消失时增量更新受影响图块。每个 `casterRT` 实体记录地面占地、底边、像素高度与 16 位局部 ID，同一实体跨多个采样格仍共享同一 ID；循环地图跨周期展开时按 `(entityId, periodIndex)` 分配独立 ID，防止横跨窄循环地图的墙体在首尾相接处误合并。

两个数据目标均关闭混合，采用覆盖写入与最近邻采样：`casterRT` 与 `occupiedTiles` 按 `shadowBounds` 缓存并在图块范围或遮挡实体变化时更新；`receiverRT` 在每帧阶段 1 同步按 `view` 1× 实时写入。前景精灵（角色、事件，含草丛半透明 `_lowerBody`）以及属于 B–E 合并 Prop `tileCells` 的图块写入 `receiverRT` 时均执行 Alpha 裁切（主图 `alpha < 0.5` 时 `discard`），并在 `R` 通道写入 `bit 1`（若为 `wallFront="true"` 的门则同时置 `bit 0 | bit 1` 并写入墙脚偏移与实体 ID），既防止透明留白擦除背后墙面数据，又让阶段 3 可凭 `receiverRT.r == 0` 精确区分纯地面与立面/精灵自身像素。

**遮挡来源与细节约定**（静态图块逐格取第一个生效来源：该格有绘制的 `*_occ.png` > 图块集备注 `<lumina-terrain />` > 插件 `terrainTagRules` > 原生 A3/A4 自动推导）：

1. **原生 A3/A4 墙体自动推导（默认主力，零手刷）**：当 `autoWallOcclusion` 开启时，静态烘焙直接利用 MZ 原生自动图块分类（A3 屋顶/建筑墙面、A4 墙顶/墙面，对应 `Tilemap.isWallSideTile`、`Tilemap.isWallTopTile` 与 `Tilemap.isRoofTile`）：
   - 纵向连续的墙面图块列自动标记为朝南接收面（`wallFront`），其最南侧底边即墙脚 `wallFootY`，墙面可见像素按 `wallFootY - pixelY` 计算接收高度（最大编码 256 px；地面像素为 `0`）。
   - 该纵列的墙体高度直接按 `min(连续墙面格数 × $gameMap.tileHeight(), 256)` 自动推导，并与正北侧紧邻的墙顶/屋顶占地合并为同一墙体实体（共享实体 ID），无需在地图上手刷任何额外标记。
2. **Terrain Tag 与图块集规则（`terrainTagRules` / `<lumina-terrain />`）**：面向 B–E 图集中的装饰墙、矮墙/围栏，或需要覆写/关闭原生 A3/A4 推导的图块。规则归属在 Tileset 资产层（在 MZ 数据库「图块集 → 地形标志（1–7）」标定一次，全图复用），由插件默认 `terrainTagRules` 与图块集备注 `<lumina-terrain />` 按 `tag` 合并（见第 6.2、6.3 节）：
   - `role="wallTop"`（墙顶占地）：可显式指定 `height`，缺省高度时按其正南侧连续 `wallFront` 格数自动推算；
   - `role="wallFront"`（朝南墙面接收面）：向北关联相邻 `wallTop` / `occluder` 实体并沿用其 ID 与高度，将遮挡延伸至墙脚 `wallFootY`；
   - `role="occluder"`（独立整格遮挡体，如 58 px 矮墙）：显式指定 `height`（0–256 px）；
   - `role="none"`：显式清除该地形标志的全局规则及原生 A3/A4 自动推导（例如用于纯装饰、不挡光的假墙图块）。
3. **图块遮挡贴图（`*_occ.png`）**：将与主图尺寸、槽位、拼片布局相同的贴图放在主图同目录下（如 `img/tilesets/Inside_B_occ.png`），并在插件参数「图块材质图」中选定。普通图块、自动图块与图块事件均按主图当帧实际采样的完整一格判定，自动图块先合并该格的所有拼片：
   - **整格全透明**：该格沿用原遮挡规则。例如只画 B 图集中的柱脚时，同图集留白的墙仍按其 Terrain Tag 挡光。要停用留白墙格原有的遮挡，可给对应地形标志设置 `role="none"`。
   - **格内有任一像素 `alphaByte > 0`**：贴图接管该格的整个占地。Alpha 为零的像素是空隙，所有非零 Alpha 都标记占地。高度取未预乘灰度 `heightPx = grayByte × 256 / 255`，最终高度为零的位置通光。例如用不透明 `#3A3A3A` 只画柱脚，约 58 px 高的柱脚挡光，周围留白透光，即使该格原有整格遮挡规则亦如此。
4. **事件页遮挡（`<lumina-occluder />`）**：事件换页时重新解析当前页图像与注释。图块事件所在格有 `_occ` 绘制时，注释中显式填写的 `height` 仅覆写贴图所标记占地的高度。该格全透明或缺贴图时，按事件页原规则处理：有遮挡注释则以整格作为占地，无注释则移除该事件遮挡。关门事件可通过 `<lumina-occluder ... wallFront="true" />` 同时提供遮挡体与朝南接收面；门框两侧使用常规墙体或矮柱图块，门洞格本身铺设普通地面图块，即可实现开门透光。
5. **重叠与优先级规则**：从同一地面起算的实体占地重叠时，`casterRT` 在各采样点写入最大正高度与所属实体 ID。高墙覆盖矮事件的重叠部分，结果与两者的提交顺序无关。事件完全落在墙内时墙面不会产生多余阴影；伸出墙脚南侧的部分写入事件自身参数并按射线高度参与投影。事件移动、换页或消失时仅重算受影响区域，墙体所在采样点保持不变。接收面跟随最上方可见表面，满足 Alpha 裁切的前景精灵可遮盖背后的墙面标记。


**B–E 多格图块合并为逻辑精灵（静态 Prop 烘焙）**：

当 `autoPropSilhouette` 开启或图块集存在 `<lumina-prop />` 声明时，静态烘焙逐坐标扫描四个地图层（`z = 0…3`）。按 `tileId` 筛出非空的 B–E 图块及显式模板引用的 A5 图块，使用引擎 `_addNormalTile` 的映射确定来源图集与图集行列。每个合并后的 Prop 记录 `{ sheet, bounds, footX, footY, tileCells }`。`tileCells` 中每项保存命中图块的地图坐标 `(x, y, z)` 和原图集 UV，供接收面标记与轮廓投影共用。

1. **显式模板优先（`<lumina-prop />`）**：模板通过 `sheet` 指定 B–E 或 A5 图集。对模板内每个偏移 `(dx, dy)`，在对应地图坐标的四层中查找来自该图集 `(col + dx, row + dy)` 的图块。完整匹配 `w × h` 区域后，仅锁定命中的 `(x, y, z)` 并合并为一个 Prop。`shadow="false"` 同样只排除命中的图块，同坐标其他层的图块仍可独立匹配。
2. **自动启发式聚类（图集相对坐标 + 边缘 Alpha 桥接）**：从四层候选中选取 B–E 图块，对未被显式模板锁定、未作为 `casterRT` 墙体/遮挡体、且非纯地面平贴的图块执行四邻域连通分量合并。地图上相邻的两格 `A(mx, my)` 与 `B(mx + dx, my + dy)` 可以来自不同地图层，同时满足以下两项条件时合并为同一 Prop：
   - **同图集且图集偏移一致**：同属一张 B/C/D/E 图集，且 `atlasCol(B) - atlasCol(A) == dx`、`atlasRow(B) - atlasRow(A) == dy`（因此紧挨着摆放的两棵相同 2×2 大树在接缝处因列号跳变自动断开，不会粘连）；
   - **共享边缘 Alpha 桥接**：`A` 贴近 `B` 的边缘像素与 `B` 贴近 `A` 的边缘像素存在相邻的非透明像素（`alpha >= 0.5`），防止把图集里恰好并排绘制的两个独立 1×1 摆件误合并。
3. **逐格提交、零拼图与脚点约定（支持 L 形等非矩形连通块）**：为避免 L 形、T 形或缺角连通块用单一包围盒矩形采样时把图集缺角处的无关图块带入阴影，阶段 3 仅按 `tileCells` 中真实存在的格子逐格提交 Quad（各自采样原图集 UV，所有可见 Prop 合入同一批次绘制，依然无需离屏拼图），并在顶点着色器中令同一 Prop 内的全部格子**共享同一脚点 `(footX, footY)` 与斜切向量**，确保相邻格公共边变换后严格重合、零接缝不断裂。默认脚点取该 Prop 最南端底行贴地格的水平中心与底边（再叠加 `footOffsetY`），避免上方单侧悬空翼拉偏脚点；循环地图按视口可见周期同步展开 Prop 实例。
4. **面向 Tileset 的离线持久化烘焙与运行时加载（`bakeStaticProps`）**：静态 Prop 烘焙中最耗时的是将 B–E 图集读回 2D Canvas 采样像素以计算边缘 Alpha 桥接与非透明底边，而该数据仅依赖图块集图片本身、与具体地图无关。为此插件提供 `bakeStaticProps` 开关（默认 `false`）：
   - **开发期离线烘焙**：开启该开关并在 NW.js 环境（编辑器测试游玩或手动 NW.js 启动）下运行一次时，插件在数据库就绪后遍历 `$dataTilesets` 引用的全部 B–E 图集图片（去重），采样每张图集 256 个图块的四方向边缘 Alpha 桥接位掩码（4 bit/格）、非透明像素标记与底边偏移，连同图片尺寸/修改指纹（`sheetHash`）原子写入 `data/LuminaTilesetBake.json`（先写临时文件再重命名），并在控制台输出完成汇总；纯 Web 环境不执行写盘。
   - **运行时零像素采样与安全回退**：关闭开关后（含正式发布至 Web / 移动端 / NW.js），启动时异步加载 `data/LuminaTilesetBake.json`（文件不存在时静默跳过）。进图或执行 `$gameMap.changeTileset` 时直接查该表与当前图块集备注 `<lumina-prop />` 做纯内存整数连通合并（完全跳过 Canvas 像素读回，且修改地图或新建地图均无需重烘）；若文件缺失、某张图集未收录，或在测试游玩（`Utils.isOptionValid('test')`）下检测到 `sheetHash` 过期（图块集 PNG 已改动），则自动回退至运行时像素采样并在测试控制台提示重新烘焙。

**遮挡采集范围（`shadowBounds`）与缓存复用**：

启用投影时，在更新 `casterRT` 与 `occupiedTiles` 前按以下三步确定局部像素包围盒 `shadowBounds`：

1. 以 `view` 四周外扩 `shadowMargin`（默认 `256 px`）作为最小范围，保证南侧至少覆盖 `view` 底边以南 256 px（匹配 `receiverRT` 最大墙脚偏移），使地面与可见墙面的射线起点全部落入范围内。
2. 遍历第 3.2 节筛出且光照范围与 `view` 相交的投影灯实例，逐边合并其展开后的地面 XY 位置：硬阴影纳入灯心 XY，软阴影纳入可能射线终点的包围盒（圆盘采样时为灯心 XY ± `shadowSoftness`）。无阴影灯跳过此步。
3. 将合并矩形向外对齐至地图图块边界，作为 `shadowBounds`。收集该范围内的静态与动态实体，着色器使用 `(localPx - shadowBounds.xy) / shadowBounds.size` 采样遮挡纹理。

遮挡缓存按以下条件更新：

1. **范围与内容**。卷屏或调整灯的位置、软影半径后，对齐的图块集合、实体、材质版本及实际 `_occ` 采样帧均相同时，只更新映射原点。仅修改灯光颜色或强度可直接复用缓存。
2. **材质就绪**。`*_occ.png` 的 `Bitmap.addLoadListener` 回调确认仍属当前地图后，将引用该图集的 16×16 分块与事件标脏并递增材质遮挡版本。下次 `prepare()` 局部重烘并刷新 `casterRT` 与 `occupiedTiles`；加载失败时沿用回退结果。实时采样 B–E 主图时，同样在主图就绪后重烘受影响的 Prop。
3. **动画换帧**。分块登记任一源帧有 `_occ` 绘制的动画自动图块，即使进图时该帧全透明。每次 `prepare()` 从当前 `Tilemap.animationFrame` 取与底色拼片相同的源帧（水面 `[0,1,2,1]`，瀑布三帧循环），与该分块上次烘焙的源帧比较。换帧时重新判定该格取贴图还是原规则，据此重算高度和逐格占用，连同重叠事件更新两张遮挡纹理。静态拼片继续复用；屏外缓存块重新进入范围时也按当前源帧比较。同一逻辑帧内、遮挡内容未变的截图复用已更新的缓存。

### 4.3 阶段 3：实例化光源、高度遮挡与软阴影

**实例数据布局**：每盏可见灯实例占用 `48` 字节（3 个 `vec4`，`instance: true`，stride 为 `48`，offset 分别为 `0`、`16`、`32`）：

- `aLightPosRad`：`(viewX, viewY, z, radius)`
- `aLightColorInt`：`(linearR, linearG, linearB, intensity)`
- `aLightExtra`：`(angleRad, cosInner, cosOuter, shadowSoftness)`（点光源 `cosOuter = -1.0`；关闭投影时 `shadowSoftness = 0.0`）

几何共享 `[-1, 1]²` 单位方形的 4 个顶点与 6 个索引，仅提交包围盒与视口相交的灯实例。复用 `Float32Array` 与 GPU 缓冲（初始容量 `256` 实例，超出时扩容并复用），每帧仅上传 `count * 48` 字节并更新 `geometry.instanceCount`。将 `lightmapRT` 清为黑色后，使用 **`mesh.blendMode = 'add'`** 累加光照（PixiJS 8.23 的 `MeshPipe` 按 Mesh 混合模式设置 GPU 状态）。

**双批次着色与着色器基准**：

无阴影基线着色器（第 8 节阶段 1 最小闭环及无阴影纯光照路径）如下所示；其中 `uLightmapScale` 为相对局部像素的缩放比（高档 `1.0`，中/低档 `0.5`），`uProjectionMatrix` 将目标像素坐标映射到 NDC：

```glsl
#version 300 es
precision highp float;

in vec2 aPosition;
in vec4 aLightPosRad;
in vec4 aLightColorInt;
in vec4 aLightExtra;
uniform mat3 uProjectionMatrix;
uniform float uLightmapScale;
out vec2 vDelta;
flat out vec4 vPosRad;
flat out vec4 vColorInt;
flat out vec4 vExtra;

void main() {
    vec2 viewPx = aLightPosRad.xy + aPosition * aLightPosRad.w;
    gl_Position = vec4((uProjectionMatrix * vec3(viewPx * uLightmapScale, 1.0)).xy, 0.0, 1.0);
    vDelta = aLightPosRad.xy - viewPx;
    vPosRad = aLightPosRad;
    vColorInt = aLightColorInt;
    vExtra = aLightExtra;
}
```

```glsl
#version 300 es
precision highp float;

in vec2 vDelta;
flat in vec4 vPosRad;
flat in vec4 vColorInt;
flat in vec4 vExtra;
out vec4 fragColor;

void main() {
    float r = length(vDelta) / vPosRad.w;
    if (r >= 1.0) discard;
    float window = 1.0 - pow(r, 4.0);
    float falloff = window * window / (1.0 + r * r / 0.15);
    float cone = 1.0;
    if (vExtra.z > -1.0 && dot(vDelta, vDelta) > 0.0) {
        vec2 forward = vec2(cos(vExtra.x), sin(vExtra.x));
        cone = smoothstep(vExtra.z, vExtra.y, dot(forward, -normalize(vDelta)));
    }
    fragColor = vec4(vColorInt.rgb * vColorInt.w * falloff * cone, 1.0);
}
```

完整管线沿用同一 48 字节实例缓冲布局，并按是否启用投影将可见灯拆分为两个绘制批次：**无阴影批次**仅计算衰减、聚光锥与法线/高光响应，免除阴影循环的寄存器与分支开销；**投影批次**在此基础上计算高度遮挡与软阴影（不强制同时串联 DDA、JFA 与实体内步进）：

1. **单条射线的可见度**：从接收点地面投影追踪至光源地面投影，射线高度按 `mix(receiverZ, lightZ, t / rayLength)` 线性插值。利用 2D 网格 DDA 访问 `occupiedTiles` 快速跳过空块，仅在非空图块内采样 `casterRT`（并限制单射线最大步数以约束重度叠灯场景的最坏带宽）。
   - **高度判定**：空隙和越过实体顶部的射线继续前进。首次命中正高度实体且未获墙面起点豁免时立即返回 `0`，到达光源时返回 `1`。光源位于接收点正上方时，直接判定垂直线段与实体高度区间是否相交。
2. **墙面自遮挡**：当光源位于墙脚南侧或掠射容差范围内（`lightY >= wallFootY - eps`，`eps = 2 px` 即 1 个 `casterRT` 采样格）时，射线起点仅豁免与 `receiverRT` 同 ID 的连续实体区间，消除 0.5× 栅格舍入导致的掠射自遮挡闪烁；射线离开该实体后恢复正常检测，墙前柱子仍可正常投影。光源位于墙北侧（`lightY < wallFootY - eps`）时按实体高度严格遮挡。
3. **软阴影目标与算法约束**：软影须同时满足两项可观察约束——（1）固定灯与柱子时，接收面离柱子越远影缘越宽（接触硬化）；（2）射线旁存在矮栏、稍远处存在高墙时，高墙半影不被近处矮栏吞没（因此不采用仅记录平面最近种子的单层 2D JFA 估算半影）。具体算法经第 8 节原型实测后定档，候选基线为对光源圆盘发射少量抖动射线，以到达光源的射线占比计算半影，并配合 0.5× Lightmap 与基于 `receiverRT` 的边缘保持滤波。
4. **材质响应**：在地图轴构造向量 `L = normalize(vec3(lightXY - receiverXY, lightZ - receiverZ))`，漫反射采用 `max(dot(N, L), 0)` 叠加少量 Half-Lambert 补光；Blinn–Phong 高光固定视线方向 `V = (0, 0, 1)`、高光指数 `24`，并乘以 `normalRT.b`。将光源线性 RGB 乘以强度、距离衰减、锥角因子、材质响应与可见度后累加至 `lightmapRT`。
5. **按灯合成的精灵轮廓斜切投影（角色、事件与 B–E 合并 Prop）**：为避免在已累加的 `lightmapRT` 上事后压暗导致误伤其他光源（如红灯被树挡住而绿灯仍照亮同一地面时损失绿光），精灵轮廓影改为**按灯计算并乘入该灯自身可见度**：
   - **批次拆分与上限控制**：无阴影灯、光照范围内无可见精灵/Prop 的投影灯，以及超出每帧上限（默认按视口内有效亮度取前 `8` 盏主导投影灯）的其余投影灯，均继续走原有实例化合批绘制；
   - **单灯 R8 蒙版合成**：对每盏参与精灵轮廓影的主导投影灯，复用同一张 `silhouetteMaskRT`（R8）：（1）清零；（2）将落在该灯半径内的可见角色、事件及 B–E 合并 Prop（按 `tileCells` 逐格采样原图集并共享同一 `(footX, footY)`，兼容 L 形等非矩形连通块）合批绕脚点朝反光源方向斜切写入 `silhouetteMaskRT`（影长随光源距离与高度 `z` 调制并按距离衰减）；（3）绘制该灯 Light Quad 时，仅在纯地面像素（`receiverRT.r == 0`，自动跳过 `bit 0` 墙面与 `bit 1` 精灵/Prop 自身）采样 `silhouetteMaskRT` 并令 `visibility *= (1.0 - silhouetteMask)`，随后以原有 `add` 模式累加至 `lightmapRT`。由此红灯被树挡住时仅衰减红灯分量、绿光完整保留，且与 `casterRT` 墙体遮挡自然相乘，不会产生负光。

### 4.4 阶段 4：HDR 合成与 Bloom

合成着色器按以下顺序逐像素求值：

1. **读取画面色调与负向偏移**：读取当帧 `$gameScreen.tone()` 的 `[r, g, b, gray]`。默认模式下将负向 RGB 偏移施加于 sRGB 底色再解码为 `albedoLinear`；配置为「环境光模式」时，负向 RGB 偏移仅调整本帧合成使用的环境光线性色，保留原始底色与存档中的环境色。
2. **线性光照合成**：按标准 `[0, 1]` UV 采样 `aoRT` 与 `lightmapRT`（0.5× 时依靠 `clamp-to-edge` 双线性上采样），计算：
   `sceneLinear = albedoLinear * (ambientLinear * ao + lightmap) + emissiveLinear`
3. **去饱和与正向偏移**：全档位按 `gray / 255` 对 `sceneLinear` 执行去饱和，再施加色调的正向 RGB 偏移。
4. **HDR 泛光与色调输出**：
   - **HDR 档（中 / 高）**：以可配置 `bloomThreshold`（默认 `1.0`）提取高光 `max(sceneLinear - bloomThreshold, 0)`（高亮度直射光与乘以 `emissiveIntensity` 后超过 `1.0` 的 `RGBA16F` 自发光均可独立触发，无需压低阈值误伤普通亮面），执行 Dual Kawase 降采样与升采样（每步乒乓读写两张纹理）；加回 `bloom * bloomStrength` 后乘以曝光 `exposure`，经 ACES Filmic 色调映射曲线压缩并编码为 sRGB。
   - **低档 / 回退路径**：将线性结果钳位至显示范围后直接编码为 sRGB 输出。
5. **可选暗角**：若启用暗角效果，在输出前作用于最终地图合成图像。

## 5. 资源生命周期

1. **按需分配与局部重建**：`RenderTargetPool` 依据有效档位、当前地图启用的附件（AO / 自发光）以及 `viewSize` / `shadowBounds` 尺寸决定分配，仅在尺寸变化或切档时重建目标。即使视口尺寸不变，切换画质档位也会因 Lightmap 缩放比例、纹理格式或 Bloom 层数变化而调整目标；仅 `shadowBounds` 尺寸变化时，仅重建 `casterRT` 与 `occupiedTiles`。
2. **安全切换与回退**：重建时先分配新目标与对应 Shader 变体、绑定所有采样器的 `.source` 并更新投影尺寸，再切换为活动管线、使遮挡缓存失效并释放旧目标。若中途失败则立即释放本次新建资源并按第 1 节回退，保证原图层在新输出就绪前可正常显示。
3. **销毁归属**：`LightingManager` 销毁前从场景树移除合成 Mesh 与 `_lightingOverlay`，释放独占 Mesh、Geometry、Shader、池内纹理与事件监听；调用 `geometry.destroy(true)` 一并释放独占的顶点、实例与索引缓冲。每张池内 `RenderTexture` 由 `RenderTargetPool` 统一调用一次 `destroy(true)`；`PbrTextureRegistry` 仅释放自身加载的材质纹理，保留 `ImageManager` 管理的主图；共享 `GlProgram`（与引擎 Tilemap 几何、共享图集）由其各自所有者或最后一个使用者释放。

```js
function destroyLightBatch(mesh) {
  const { geometry, shader } = mesh;
  mesh.removeFromParent();
  mesh.destroy();
  geometry.destroy(true);
  shader.destroy();
}
```

4. **WebGL 上下文丢失与恢复**：监听画布的 `webglcontextlost` 与 `webglcontextrestored` 事件。上下文丢失时标记所有池内 `RenderTexture`、实例缓冲、材质图集与计时查询失效，临时回退至原图层显示；恢复时等 PixiJS 刷新扩展状态后，按第 1.1 节重新确定有效档位，再重建渲染管线与遮挡缓存。

## 6. 地图数据、备注、注释与素材

### 6.1 存档字段

`$gameSystem._luminaState` 的默认值如下（新游戏与旧存档补齐缺省字段时共用）：

```json
{
  "enabled": true,
  "ambientColor": [0.18, 0.22, 0.34],
  "ambientTarget": [0.18, 0.22, 0.34],
  "ambientTweenFrames": 0,
  "exposure": 1.05,
  "bloomStrength": 0.35,
  "bloomThreshold": 1.0,
  "emissiveIntensity": 1.5,
  "timeOfDayMinutes": 720,
  "dayNightEnabled": false
}
```

`$gameMap._luminaLighting` 保存当前地图的纯 JSON 覆写与动态光照数据：地图备注或指令设置的环境色覆写与昼夜开关覆写、本地图环境色缓动进度（当前色、目标色与剩余帧），以及插件指令创建的地图光源表。

`Game_CharacterBase._luminaLight` 保存事件页解析后的纯 JSON 光源描述（角度类字段在 JSON 与 XML 中以**角度制**保存，上传 GPU 时再转弧度/余弦）。例如一支跟随事件的火把：

```json
{
  "id": "ev_12",
  "preset": "torch",
  "type": "point",
  "offsetX": 0,
  "offsetY": -24,
  "z": 32,
  "radius": 220,
  "color": [1.0, 0.62, 0.28],
  "intensity": 1.6,
  "angle": 0,
  "followDir": false,
  "innerConeDeg": 22,
  "outerConeDeg": 40,
  "shadow": true,
  "shadowSoftness": 8,
  "anim": "flicker",
  "animSpeed": 1,
  "animAmp": 0.12,
  "fadeFrames": 15
}
```

`Game_Event._luminaOccluder` 保存事件当前页解析出的纯 JSON 遮挡描述（含 `height` 与 `wallFront` 标记，缺省或未启用遮挡时为 `null`）。所有存档字段仅包含普通对象、数组与原始值，确保可被 `JsonEx` 安全序列化。

### 6.2 XML 备注、事件页注释与插件指令

先确定配置的作用对象：**跟随事件状态生效**，打开该事件并在对应事件页的「执行内容」中添加「注释」；**对整张地图生效**，打开「地图属性 → 备注」；**对某套图块集生效**，打开数据库「图块集 → 备注」。

| 需求                                   | 填写位置                      | 标签                     |
| -------------------------------------- | ----------------------------- | ------------------------ |
| 让火把发光、让守卫拿手电筒             | 事件页 → 执行内容「注释」     | `<lumina-light />`       |
| 让关着的门挡光、打开后透光             | 门的关闭页 → 执行内容「注释」 | `<lumina-occluder />`    |
| 给整张地图设定环境色或昼夜状态         | 地图属性 → 备注               | `<lumina-environment />` |
| 为某套图块集的 Terrain Tag 定义遮挡规则 | 数据库 → 图块集 → 备注        | `<lumina-terrain />`     |
| 显式合并/微调 B–E 多格 Prop 轮廓投影   | 数据库 → 图块集 → 备注        | `<lumina-prop />`        |

每条配置均以 `<` 开头、`/>` 结尾，中间按 `属性名="值"` 填写（数字直接写如 `220`，空间尺寸统一为 px，开关填 `true` 或 `false`）。标签可与普通说明文字混写在同一备注或注释中。

#### 给事件放一支火把

1. 在地图上创建火把事件，打开它的「点燃」页。
2. 在该页添加一条「注释」，粘贴下面整行作为起点调整参数：

```xml
<lumina-light type="point" color="#ff9933" radius="220" z="32" offsetY="-24" intensity="1.6" shadow="true" shadowSoftness="8" anim="flicker" />
```

3. 火把会向四周发射橙光：调大 `radius` 可照得更远，调大 `intensity` 可提升亮度。由于灯芯绘制在事件脚点上方 24 px，因此设置 `offsetY="-24"`；`z="32"` 表示灯芯距地面的高度，用于计算受光角度与投影长度。
4. 要制作「熄灭」状态，为事件新建由开关控制的事件页并将光源注释留空，切页时按 `fadeFrames` 平滑过渡。**每页最多生效一盏灯**（按注释顺序取第一条有效 `<lumina-light />`）；同页仍可另写一条 `<lumina-occluder />`。

若已在插件管理器的「命名光源预设」中定义名为 `torch` 的预设，可直接引用并仅覆写局部差异字段（如将这支火把的半径改为 `240` px）：

```xml
<lumina-light preset="torch" radius="240" />
```

#### 让守卫的手电筒随转身照射

在守卫巡逻的事件页添加注释：

```xml
<lumina-light type="spot" followDir="true" angle="0" radius="320" innerConeDeg="18" outerConeDeg="38" color="#e8f4ff" intensity="2.0" shadow="true" />
```

守卫面朝哪个方向，光束就照向哪个方向：`angle="0"` 对准正前方；光束中轴两侧各 `18°` 内保持完整亮度，`18°` 到 `38°` 之间平滑衰减，总开口 `76°`。若要放置朝下的固定探照灯，将 `followDir` 改为 `false` 并将 `angle` 设为 `90`。

| 光源属性                       | 说明与调整建议                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `id`、`preset`                 | `id` 标识光源，省略时默认 `ev_<事件编号>`。`preset` 引用插件预设；同一标签内显式填写的字段优先。                                     |
| `type`、`radius`               | `point` 向四周照射，`spot` 朝指定方向照射。`radius` 从灯心算起，`240` 在 48 px 图块工程中覆盖 5 格半径。                             |
| `offsetX`、`offsetY`、`z`      | 前两项相对事件精灵脚点偏移灯心（右正、下正）；`z` 为灯距地面高度（上正），三者单位均为 px。                                          |
| `color`、`intensity`           | 颜色填 `#RRGGBB`（如 `#ffffff`）；强度为线性倍率（如 `1.6`），动画在此基础上调制亮度。                                               |
| `angle`、`followDir`           | 聚光方向按顺时针度数填写：右 `0°`、下 `90°`、左 `180°`、上 `270°`。开启 `followDir` 时，`angle` 表示相对角色当前朝向的顺时针偏转量。 |
| `innerConeDeg`、`outerConeDeg` | 从聚光中轴到内锥/外锥边缘的半角：需满足 `0° <= innerConeDeg < outerConeDeg < 180°`。                                                 |
| `shadow`、`shadowSoftness`     | `shadow="true"` 启用投影（在中、高画质生效）。`shadowSoftness="0"` 为硬影，`8` 表示用半径 8 px 的发光圆盘计算软影。                  |
| `anim`、`animSpeed`、`animAmp` | 分别选择动画效果、播放倍率与亮度波动幅度（见下方动画表）。                                                                           |
| `fadeFrames`                   | 事件页切换时的灯光过渡逻辑帧数（如 `15` 约为 1/4 秒，`0` 为立即切换）。                                                              |

#### 让门关上挡光，打开透光

在门的**关闭页**添加注释：

```xml
<lumina-occluder height="128" wallFront="true" />
```

- `height="128"`：门从地面向上遮挡 `128` px（范围 0–256 px），越过门顶的光线仍可穿过。
- `wallFront="true"`：将门朝南一面标记为接收面，门前箱子可在门面上投下阴影。

示例地图的铁门位于 `(13,14)`。关闭页使用 `!Door1` 角色图和上述注释，遮挡占事件所在的一整格。与门交互后，独立开关 A 切到开放页；该页保留开门图像，未配置遮挡注释或 `_occ`，因此应立即移除门的遮挡。开放页再次交互仍保持开启，重新开始游戏可复测关门状态。若改用带 `_occ.png` 的图块事件制作门，贴图决定其底面占地，注释仅覆写显式填写的字段。见[示例地图事件数据](../../examples/lumina/data/Map001.json)。

#### 设置整张地图的环境色

若要让洞穴始终保持冷蓝色调，在 MZ 编辑器「地图属性 → 备注」中填写：

```xml
<lumina-environment ambientColor="#24334d" dayNightEnabled="false" />
```

两个属性分别独立继承 `$gameSystem._luminaState` 的同名字段，仅将显式填写的字段写入 `$gameMap._luminaLighting`。例如仅填 `dayNightEnabled="false"` 时，洞穴关闭昼夜并沿用全局基础环境色；省略整个标签则全部继承全局设置。

**环境色求值优先级**：每帧依次取（1）本图指令设置的颜色（含缓动中间值）→（2）地图备注显式填写的 `ambientColor` →（3）当前启用时的昼夜曲线色 →（4）全局基础环境色（`$gameSystem._luminaState.ambientColor` 仅作为基础回退色，不作为手动覆写判定依据）。手动色仅接管显示，已启用的昼夜时钟仍在后台推进；从昼夜色启动缓动时，自动以指令触发瞬间实际显示的环境色为起点。地图手动色与缓动进度随 `$gameMap._luminaLighting` 存档，离图后按新地图重新求值。

#### 为图块集的 Terrain Tag 指定遮挡与墙面规则

常规 A3/A4 墙壁在 `autoWallOcclusion` 开启时会自动识别墙面与高度，无需额外配置。当需要为 B–E 图集中的装饰墙、矮墙配置遮挡，或覆写某套图块集的默认墙高时，在 MZ 数据库「图块集 → 地形标志」中为对应图块标号（1–7），再在「图块集 → 备注」中填写 `<lumina-terrain />`。图块集备注按 `tag` 与插件全局 `terrainTagRules` 合并：**同 `tag` 覆写、新 `tag` 追加、`role="none"` 停用该标志的全局规则及原生 A3/A4 自动推导**：

```xml
<lumina-terrain tag="1" role="wallTop" height="144" />
<lumina-terrain tag="2" role="wallFront" />
<lumina-terrain tag="3" role="occluder" height="58" />
<lumina-terrain tag="4" role="occluder" height="96" />
<lumina-terrain tag="5" role="none" />
```

上例中：地形标志 1 覆盖为 144 px 高墙顶；2 标记自定义朝南墙面；3 用于 58 px 矮墙/围栏；4 用于 96 px 高的隔断；5 关闭对应图块的遮挡判定。规则随 Tileset 资产生效，所有使用该图块集的地图自动复用，不占用任何地图 Region ID。

#### 合并 B–E 多格图块为精灵轮廓投影（`<lumina-prop />`）

开启 `autoPropSilhouette` 后，可以在任意地图层铺设 B–E 图集中的树、柱子等摆件。树干画在第 1 层、树冠画在第 2 层时，只要图集位置相邻且边缘像素相接，两格就能自动合并并投射连续的轮廓影。

镂空摆件、脚点微调、地毯排除及 A5 摆件使用图块集备注 `<lumina-prop />`。`sheet` 填来源图集，`col` 和 `row` 是从 `0` 起算的图集列号和行号。模板在使用该图块集的地图上自动跨层匹配，作者无需填写地图层号。

```xml
<lumina-prop sheet="B" col="0" row="4" w="2" h="2" footOffsetY="-6" />
<lumina-prop sheet="C" col="2" row="0" w="1" h="2" />
<lumina-prop sheet="B" col="4" row="1" w="2" h="1" shadow="false" />
```

上例中：第一行将 B 图集 `(0,4)` 起的 2×2 大树锁定为一个整体精灵，并将脚点上移 6 px 对齐树干底部；第二行锁定 1×2 镂空灯柱；第三行关闭一块 2×1 地毯的精灵轮廓投影。可在测试游玩时按 `Shift+L` 切至 `Props` 视图直接检查每个合并框与脚点。

#### 调整火焰、呼吸灯和频闪

**光源动画**：由 `anim`、`animSpeed` 与相对基础强度 `I` 的振幅 `animAmp`（0–1）控制；未指定时继承预设，无预设时默认 `none`、`1`、`0.12`。`animSpeed = 1` 为原速，`2` 为两倍速，`0.5` 为半速，`0` 暂停于当前相位；`animAmp = 0` 时亮度恒为 `I`。交互方式参考 [Foundry VTT 灯光动画](https://foundryvtt.com/article/lighting/)。

| 效果 `anim`    | 原速节奏（按每秒 60 逻辑帧计）                    | 亮度变化范围（`A = animAmp`）                      |
| -------------- | ------------------------------------------------- | -------------------------------------------------- |
| `none` 常亮    | 恒定使用基础强度                                  | `I`                                                |
| `pulse` 呼吸   | 从 `I` 起向亮处正弦波动，每 2 秒完成一个明暗周期  | `I × (1 − A)` 至 `I × (1 + A)`                     |
| `flicker` 火焰 | 每秒 6 个变化区间，在相邻伪随机目标亮度间平滑插值 | 目标亮度取自 `I × (1 − A)` 至 `I × (1 + A)`        |
| `strobe` 频闪  | 每秒一个周期，前半段亮、后半段暗                  | 亮相为 `I`，暗相为 `I × (1 − A)`（`A = 1` 时熄灭） |

光源初始相位为 `0`，每次逻辑更新按 `animSpeed` 推进内部播放时间。火焰目标亮度基于地图 ID、源光源 ID 与变化区间序号生成稳定伪随机值，确保同一盏灯的主屏绘制、截图与循环镜像完全同步。

#### 事件运行时改变光照与实现约定

- **插件指令**：支持在剧情事件中开关全局光照、缓动地图环境色、设置昼夜时间，以及创建或移除指定 `id` 的地图光源。
- **地图切换与重载**：`Game_Map.setup` 为新地图初始化 `$gameMap._luminaLighting` 并解析该图备注；同图内后续插件指令按字段优先于地图备注，其环境色缓动进度（当前值、目标值、剩余帧）随 `$gameMap._luminaLighting` 持久化，从菜单/战斗返回或读档回到同一地图时延续进度，进入下一张地图后重新从全局设置与新地图备注求值。执行 `$gameMap.changeTileset` 时重建材质图集与静态遮挡体，并保留指令创建的地图光源及当前环境色覆写。
- **批量绑定与存档兼容**：Tileset ID 与 Terrain Tag 可在插件配置中批量绑定自发光或光源预设（如熔岩自动图块）。读档时按第 6.1 节默认值补齐缺省字段，并依据当前数据重建渲染实例。
- **解析约定**：`Game_Event.setupPage` 完成后，合并页内各条 `108` 注释及其紧随的 `408` 续行，按事件命令顺序解析；地图标签直接读取 `$dataMap.note` 原文，图块集标签直接读取 `$dataTilesets[tilesetId].note` 原文。颜色输入（`color`、`ambientColor`）解析时从 sRGB 转为线性 RGB，测试检查器复制 XML 注释时转回 `#RRGGBB`。

### 6.3 在 MZ 编辑器中配置预设、规则与材质图

插件管理器与测试检查器在空间尺寸字段旁均标注 `px` 单位。除全局光照与后处理默认参数（初始环境色、曝光、Bloom 阈值与强度、自发光倍率、昼夜曲线、画面色调负偏移模式及可选特效开关）外，插件核心配置参数如下：

| 插件参数                                 | MZ 类型                 | `@dir` / 说明                                                                                                                                                                         |
| ---------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lightPresets`（命名光源预设）           | `struct<LightPreset>[]` | 供 `preset` 引用；半径、灯高、偏移与软影半径均填 px                                                                                                                                   |
| `shadowMargin`（最小遮挡边距）           | `number`                | 单位 px，默认 `256`；实际采集范围按第 4.2 节扩展                                                                                                                                      |
| `autoWallOcclusion`（自动推导 A3/A4 墙体） | `boolean`               | 默认 `true`；依据 MZ 原生 A3/A4 墙面纵列自动计算墙高（`连续墙面格数 × tileHeight`）与 `wallFront` 接收面，零手刷生效                                                                  |
| `autoPropSilhouette`（自动聚类 B–E 精灵轮廓投影） | `boolean`          | 默认 `true`；按图集相对坐标与边缘 Alpha 桥接自动合并 B–E 多格 Prop 并投射精灵 Alpha 轮廓影，可用 `<lumina-prop />` 精确覆写或排除                                                     |
| `bakeStaticProps`（离线持久化烘焙 Tileset 桥接数据） | `boolean`      | 默认 `false`；开启后下次在 NW.js（测试游玩或手动运行）启动时扫描 `$dataTilesets` 中全部 B–E 图集并持久化边缘 Alpha 桥接表至 `data/LuminaTilesetBake.json`，关闭后与发布版直接查表合并、跳过 Canvas 像素读回 |
| `terrainTagRules`（全局 Terrain Tag 规则） | `struct<TerrainTagRule>[]` | 每条含 `tag`（1–7）、`role`（`wallTop` / `wallFront` / `occluder` / `none`）、`height`（墙顶可留空自动推算）；默认空表，由用户按图块集习惯配置或用 `<lumina-terrain />` 覆写 |
| `tilesetMaterials`（图块材质图）         | `file[]`                | `img/tilesets/`                                                                                                                                                                       |
| `characterMaterials`（角色与事件材质图） | `file[]`                | `img/characters/`                                                                                                                                                                     |
| `parallaxMaterials`（视差材质图）        | `file[]`                | `img/parallaxes/`                                                                                                                                                                     |

作者将材质图放在主图同目录下并在上述 `file[]` 参数中选中实际绘制的文件（如仅绘制了 `Dungeon_A4_n.png`，则仅选中该文件即可）。LuminaMZ 自动识别末尾通道后缀 `_n`（法线）、`_e`（自发光）、`_s`（高光）、`_ao`（环境光遮蔽）及图块专用 `_occ`（遮挡占地）。借助 MZ 原生文件参数，勾选「排除未使用文件」部署时编辑器会自动保留已选中的材质图（参考 [MZ 官方插件参数与部署说明](https://rpgmakerofficial.com/product/mz/plugin/make/annotation.html)）。

**材质索引与按需加载策略**：

1. **启动建立索引**：从 `PluginManager.parameters('LuminaMZ')` 读取三个材质文件数组（默认 `[]`），解析路径并以「目录 + 剥离末尾已知通道后缀（`_n`、`_e`、`_s`、`_ao`、`_occ`）后的主图逻辑名」为键建立索引，完整保留子目录、大小写及角色文件名的 `$`、`!` 前缀（Web 与 NW.js 共用同一索引）。
2. **绘制时按需请求**：地图用到 `Dungeon_A4` 时仅请求已在参数中选中的 `Dungeon_A4_n`；未选中的通道直接使用默认值（默认法线、零高光、黑自发光、白 AO），不产生额外网络请求。通过地图标记指定的自发光可独立生效。
3. **异步就绪联动与加载失败安全回退**：注册表通过 `Bitmap.load` 加载选中材质图，按引擎规则编码逻辑路径并追加 `.png`（由 `Bitmap` 透明处理图片加密）。注册表自行持有这些可选 `Bitmap`，不将其计入 `ImageManager` 的全局就绪阻塞检查；当已选的 `*_occ.png` 异步加载就绪时，通知当前 `LightingManager` 标记受影响的 16×16 静态分块与动态事件为脏并递增遮挡版本号，触发下一帧局部重建 `casterRT` 与 `occupiedTiles`。若已选文件被移动或缺失，仅记录警告路径并对该通道回退至默认值，不重复触发重建。

## 7. 玩家选项与测试调试工具

### 7.1 玩家在原生选项中调整画质

标题画面与游戏菜单共用 MZ 原生 `Window_Options`。插件在 `addGeneralOptions` 中新增「光照画质」选项（右侧显示「低」「中」或「高」），并将 `Scene_Options.maxCommands()` 返回值加一。玩家可通过左右方向键、手柄方向键、确认键或点击切换档位；插件仅针对 `luminaQuality` 扩展状态文本与输入处理，完全沿用原生窗口的绘制、光标与关闭逻辑（见 [引擎选项窗口](../../packages/openmz/src/rmmz_windows.ts)）。

画质默认选择「中」。配置保存于 `ConfigManager.luminaQuality`，经 `makeData` / `applyData` 读写并在 `Scene_Options.terminate()` 落盘。进入地图或下次绘制前，系统依据硬件能力计算并应用有效档位；硬件回退不改写玩家保存的偏好（见 [选项场景](../../packages/openmz/src/rmmz_scenes.ts) · [ConfigManager](../../packages/openmz/src/rmmz_managers.ts)）。

### 7.2 测试地图用原生调试窗口

`LightingInspector` 直接基于引擎原生 `Window_Selectable` / `Window_Base` 体系实现（参考 `Window_DebugEdit` 交互），零第三方 UI 依赖，可在 Web 与 NW.js 环境离线运行。仅在 `Utils.isOptionValid('test')` 且当前处于 `Scene_Map` 时监听 `Shift+L`；打开后在 `_windowLayer` 一侧显示半透明调试窗口，不中断游戏画面实时渲染，再次按 `Shift+L` 或取消键关闭。

窗口通过上下键选定条目、左右键步进数值（按住 Shift 或 PageUp / PageDown 大步进），原生支持键盘、手柄与鼠标；画布光源拾取、拖灯与渲染通道预览由 `LightingManager` 协同处理（见 [引擎调试窗口参考](../../packages/openmz/src/rmmz_windows.ts)）。

| 调试功能     | 操作与行为                                                                                                                                                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 渲染视图     | 左右切换或确认循环预览 `Final`、`Albedo`、`Normal`、`AO`、`Emissive`、`Receiver`、`Caster`、`Lightmap` 或 `Props`（`Props` 在画面上叠加绘制静态合并后的 B–E 精灵包围盒与脚点，便于排查误合并/漏合并；仅列出当前已分配的目标，切档导致目标失效时自动回到 `Final`）。 |
| 光源编辑     | 在画布点击光源或在窗口列表中选中源事件 / 地图光源。拖动时将指针位移换算至 `Spriteset_Map` 局部空间，以 px 更新 `offsetX/Y`；窗口内支持步进调整半径、高度、强度与聚光内外锥角，颜色支持预设切换或 sRGB 步进（渲染边界转为线性 RGB）。循环地图镜像共用源光源预览值。 |
| 复制事件注释 | 按第 6.2 节格式将当前预览值序列化为 `<lumina-light />` XML 片段，经 `navigator.clipboard.writeText` 写入剪贴板（不可用时输出至控制台）。所有调整仅作用于检查器预览，关闭、切图或事件换页时自动丢弃，不污染存档。                                                   |
| 性能面板     | 只读展示玩家选档、有效画质、可见实例数、本帧遮挡/目标重建状态及各阶段 GPU 耗时（通过 `EXT_disjoint_timer_query_webgl2` 异步采样并丢弃 disjoint 结果；扩展不可用时标注「GPU 计时不可用」并单独显示整帧耗时）。                                                      |

窗口激活期间消费自身按键输入并暂停玩家地图移动；画布拾取与拖灯期间消费指针事件，阻止触发点击寻路。关闭时恢复 `Final` 视图、清除临时预览、释放指针捕获与计时查询，并从 `_windowLayer` 移除并销毁窗口实例。

## 8. 实施顺序与验收

### 8.1 交付示例与路线图

[石廊示例工程](../../examples/lumina/game.rmmzproject)包含一张 27×21 格地图，玩家出生在 `(11,10)`。当前仓库已提供地图、事件和材质，光照插件尚待实现。

1. **准备工程。** 在仓库根目录安装依赖后，执行 `node scripts/prepare-lumina-example.ts`。脚本构建示例运行时，并在已有 `plugins/openmz-lumina/dist/LuminaMZ.js` 时复制插件。若提示缺少产物，可在 MZ 编辑器中打开工程查看地图和事件；以下视觉验收待对应阶段的插件产物就绪后，在编辑器「测试游玩」中执行。
2. **双灯与铁门（阶段 1、2）。** 在铁门南侧，从红灯 `(9,16)` 向右看至绿灯 `(13,16)`，中间的石砖 `(11,16)` 应同时受到红光和绿光照射。切到中或高画质，比较铁门 `(13,14)` 开启前后门北侧的石砖 `(13,13)`：关门时应有门影，开门后绿光应穿过门洞。
3. **镜头（阶段 1）。** 与 `(13,4)` 的镜头测试台交互。镜头以玩家为中心放大至 2 倍、震屏，再恢复原比例；全程观察灯光中心是否贴住对应水晶。
4. **材质与检查器（阶段 3、4）。** 示例已登记 `Inside_A2_n` 石砖法线与 `Inside_B_e` 彩窗自发光材质。使用中或高画质，按 `Shift+L`，在 `Normal` 视图查看石砖纹理，在 `Emissive` 视图查看 `(12,1)`、`(12,2)` 两格彩窗。通过原生选项切换画质后，重新进入地图核对有效档位。

Terrain Tag / `_occ.png` 断柱使用第 8.2 节的专项场景；百灯性能测量使用第 8.3 节的固定负载。

| 实施阶段         | 核心交付物                                               | 关键通过标准                                                                                                                                                                                                                                                          |
| ---------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 · 基础管线     | 渲染与截图入口、光源批处理、HDR / SDR、合成、事件绑定    | 32×32 目标 `(16,5)` 放置标记与红绿双灯：零环境光且禁用后处理时，Lightmap 第 5 行同时含红绿分量、第 26 行无光；覆盖两种提交顺序及 0.5× 上采样。2 倍缩放加 6 px 震屏时灯光紧贴标记；菜单截图保留光照，遇敌截图反映已隐藏角色。                                          |
| 2 · 遮挡与软阴影 | 遮挡体、接收面、高度遮挡与软阴影                         | 门关遮光、门开透光；矮墙阻挡低射线、放行越顶射线；墙前柱子在墙面投影；屏外灯与墙仍能在屏内投影。固定灯与柱时呈现接触硬化，近处矮栏不吞没远处高墙半影；范围与内容未变时复用 `casterRT` 与 `occupiedTiles`。                                  |
| 3 · 材质与泛光   | 图块材质图集、角色材质、AO、Dual Kawase、精灵轮廓投影    | 南北等高同亮光源交替点亮时，朝南墙面在南灯下更亮；自动图块动画中法线与底色严格同帧。人物走过发光窗时身体遮住发光核心，窗光仍可在人物边缘形成泛光。B–E 多格树/柱自动合并为整体精灵并投出连续轮廓影，不发生格缝断裂与自遮挡。                                        |
| 4 · 工作流与画质 | 昼夜与指令、原生画质选项、原生测试检查器、编辑器材质参数 | 同窗口「高 → 中 → 低」切换后 Lightmap 尺寸、Bloom 层数与 Shader 绑定正确，缩放窗口与读档后继续正常绘制。5 格宽循环地图覆盖 17 格视口时每个可见周期均有光。仅选 `Dungeon_A4_n` 并「排除未使用文件」部署至 Web/NW.js 后，石墙法线生效且无 `_e`/`_s`/`_ao`/`_occ` 请求。 |

### 8.2 分阶段专项验收

- **阶段 1（基础管线与动画）**：
  - **连续采集与同帧截图**：让可见角色连续移动两帧，每帧底色中的角色位置都与原图层同步。第二帧主屏绘制后立即截图，角色位置应相同；在同一逻辑帧调用 `hideCharacters()` 后再截图，符合隐藏条件的角色消失，地砖仍可见。
  - **覆盖层更新**：同时播放气泡与 MV 动画并显示点击框，在播放中途开启、关闭、再开启光照。与全程原生绘制对照，三者每逻辑帧各更新一次，同帧截图不改变进度；气泡与动画在相同逻辑帧结束并正常移除。
  - **HDR 光照累加**。两盏灯在同一像素的同一颜色通道各贡献 `0.75` 线性亮度。合成前的 Lightmap 中，中、高档应保留 `1.5`，低档应饱和至 `1.0`。
  - **画面色调**：在高、中、低三档固定灯光并在彩色地砖上依次设置色调 `[0,0,0,255]`、`[64,0,0,0]`、`[0,0,0,0]`，画面应依次呈现灰度、红分量增强与恢复原色。随后将环境光归零、以白色点光照亮中灰地砖并设置 `[-64,0,0,0]`：默认模式下地砖红分量降低，环境光模式下受光地砖保持原色。
  - **MV 画面动画对齐**：同一地图与镜头下开关光照分别播放 MV「画面」动画，同帧屏幕中心坐标应一致；保持镜头静止并在角落事件显示气泡（改变覆盖层包围盒），动画中心仍固定于原位。
  - **光源动画与页解析**：固定 `intensity="1"`、`fadeFrames="0"`：`pulse`（`animAmp="0.12"`）原速第 30、90 逻辑帧强度分别为 `1.12`、`0.88`，两倍速对应第 15、45 帧；`strobe`（`animAmp="1"`）原速第 30 帧熄灭、第 60 帧恢复亮相；呼吸峰值处将 `animSpeed` 设为 `0` 经 60 帧仍保持峰值，将 `animAmp` 设为 `0` 恢复基础强度；固定逻辑帧下同一火焰的主屏、截图与循环镜像实例强度一致。同页依次写红灯、绿灯与遮挡注释时，仅红灯与遮挡生效。手电筒页设 `angle="90"`、`outerConeDeg="40"`：固定方向时朝下且总开角 `80°`；开启跟随后角色朝下时灯朝左（`90° + 90° = 180°`）。

- **阶段 2（遮挡、重叠与屏外投影）**：
  - **同图集逐格接管**：同一 B 图集的墙格与柱格均配置整格 Terrain Tag 遮挡，只在 `_occ` 的柱格画柱脚。延迟加载贴图后，墙仍整格挡光；柱脚挡光，柱脚旁留白透光。
  - **动画 `_occ` 局部失效**：选用原规则无遮挡的 A1 水面，首个源帧留白，下一源帧绘制整格不透明的正高度遮挡。固定镜头、光源与事件，换帧当次同一格的 `occupiedTiles` 在 0 与 1 间切换，`casterRT` 与地面硬影同步变化。旁边纯静态分块的重烘次数保持不变，同帧截图也不增加重烘次数。
  - **原生 A4 墙体自动推导与覆写**：2 格高与 3 格高 A4 墙体在不配置任何标签时分别自动生成 `2 × tileHeight` 与 `3 × tileHeight` 的遮挡实体及对应 `wallFront` 接收面；为某墙图块配置 `<lumina-terrain tag="..." role="none" />` 后该格不再挡光。
  - **图块/事件 `_occ`、异步就绪重建**：同一柱底 `_occ` 用于静态图块与图块事件，穿过底面透明区透光、低于柱顶穿过实体被挡；延迟模拟该 `_occ` 在进图首帧后异步就绪，受影响 16×16 分块与事件应自动重烘并更新 `casterRT` 与 `occupiedTiles`（不再停留在缺图状态）。事件移动半格并切至无图无注释页后平滑跟随并移除遮挡。
  - **高墙与矮事件重叠**：128 px 高不透明墙体（原生 A4 或 Terrain Tag 规则）与 32 px 高不透明箱子配合硬阴影：（1）箱子完全在墙内时，交换提交顺序或切页移除箱子，重叠处 `casterRT` 始终保留墙体参数，离地 64 px 射线始终被挡且墙面无多余箱影；（2）箱子部分伸出墙脚南侧、灯在箱子以南时，离地 16 px 穿过伸出部分的墙面射线出现箱影，始终高于 32 px 的射线继续受光，移走箱子后恢复。
  - **超出默认边距的屏外投影**：48 px 图块下视口左缘对齐图块边界并记为 `x = 0`，同行放置灯（`x = -360`，高 32 px，半径 480 px）与地面采样点（`x = 24`），在 `[-336, -288)` 放置 128 px 高不透明墙（默认边距 `-288` 之外）。仅开此灯与硬阴影：有墙时采样点直接光为零、撤墙后大于零；恢复墙并向左卷屏使墙进入基础边距，该地图点始终保持阴影。

- **阶段 3（AO 与 B–E 精灵轮廓投影验收）**：
  - **材质 AO**：在高、中、低三档下，于同底色的屋顶檐底与墙脚地面写入 `0.25` AO、开阔处写入 `1`。仅开环境光时色调映射前暗部线性亮度为开阔处的四分之一（允许 R8 量化误差）。环境光归零、保持火把与发光窗开启时，切换全白 AO 与原 AO 合成结果一致。无 AO 贴图的角色走过墙脚时，AO 预览中角色不透明区域为白色，透明边缘仍透出地面渐变。
  - **B–E 多格 Prop 合并与按灯精灵轮廓投影**：在地图上紧挨着摆放两棵相同 2×2 大树与一根 1×2 柱子（不配 `_occ.png`），打开检查器 `Props` 视图应显示 3 个独立包围盒（两棵树不粘连）及底部脚点；在树左侧放红灯、右侧放绿灯时，右侧地面上的树影仅扣除红光并完整保留绿光，树冠/柱身及角色自身（`receiverRT.r` 含 `bit 1`）不出现自遮挡，轮廓影在格缝处连续不断裂。对镂空多格 Prop 补写 `<lumina-prop />` 后合并为单框，对平贴地毯写 `shadow="false"` 后不再投影。
  - **跨层树与同格地毯**：用 B 图集中上下相邻、边缘 Alpha 相接的两格画树，树干放在 `z = 0`，树冠放在 `z = 1`。在树干同坐标的另一层叠放已声明 `shadow="false"` 的地毯。分别使用自动合并与树的 `1×2` 显式模板验收，两次均应得到一个只含树冠和树干的 Prop，树影连续，地毯轮廓不投影。
  - **Tileset 离线持久化烘焙**：开启 `bakeStaticProps` 并在 NW.js 启动测试游玩后自动生成 `data/LuminaTilesetBake.json`；关闭开关重载进图（含新建/编辑地图与 `$gameMap.changeTileset`）时直接查表合并、不触发 Canvas 像素读回；删除该文件或在测试游玩中替换图集 PNG 导致 `sheetHash` 变更时自动回退至实时像素采样并正常显示。

- **阶段 4（工作流、覆盖与稳定性）**：
  - **统一像素单位**：在 48、32、24、16 px 图块工程中复用 `radius="240"`、`offsetY="-16"`、`height="128"`，三项局部物理尺寸均保持不变；拖灯复制 XML 重载后与检查器像素偏移一致。
  - **地图环境覆写**：全局开启昼夜并进入第 6.2 节示例洞穴，保持冷蓝色；用指令渐变为暖色并在中途存档，读档后延续渐变且昼夜仍关闭；离图进入无备注地图恢复全局昼夜，重进洞穴重新显示冷蓝色。仅填 `ambientColor` 并继承昼夜开启时，跨昼夜变色时刻洞穴仍维持冷蓝色，手动缓动从冷蓝色起步，离图后恢复当前时刻昼夜色。仅填 `dayNightEnabled="false"` 进图则使用全局基础环境色。
  - **正式游玩与检查器**：正式游玩切换「光照画质」重启后保留选择，且创建的调试窗口实例数始终为 `0`。测试游玩按 `Shift+L` 拖灯复制注释并粘贴回事件页重载生效；关闭检查器时视图恢复 `Final`，火把复位至事件页原位置，角色未因拖动而移动。
  - **场景切换稳定性**：连续执行 20 轮「地图 ↔ 菜单 ↔ 战斗 ↔ 读档」循环，在同地图同档位对比活动 `RenderTexture`、`Geometry`、`Buffer`、`Shader` 数量及旧资源销毁状态；设备支持时记录显存趋势，确认无场景持有的内存泄漏。

### 8.3 性能目标与基准测量

**性能目标**：完整渲染管线上 **100 盏动态灯稳定 60 FPS**（对照 16.7 ms 帧预算）。

- **测试基准**：统一在 `1280×720` 分辨率、1× 渲染缩放、光源半径 `220 px` 条件下测量，并注明测试设备/GPU、图形后端、屏幕刷新率及有效画质。
- **对比负载**：以**典型基准配比（20 盏投影灯 + 80 盏无阴影灯）**作为 60 FPS 达标线，另附**全投影压力参考（100 盏投影灯）**（直接验证双批次拆分的收益）。
- **场景矩阵与指标**：覆盖「分散布局」与「集中重叠布局」，分别记录静止、卷屏与动态开关门状态下的整帧中位数、P95 帧时间及可获取的 GPU 分项耗时，重点定量评估两项关键开销并据此确定最终软影算法与档位采样预算：
  1. 卷屏与开关门时的遮挡纹理更新耗时（需注明 `casterRT` 实际尺寸及缓存命中情况）；
  2. 多盏投影灯集中重叠照向同一片地面时的每像素高度遮挡与软影采样耗时。
