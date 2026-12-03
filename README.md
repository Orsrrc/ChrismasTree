# ChrismasTree

> 这个项目是抖音上很火的根据手势来控制圣诞树项目。成百上千个粒子、璀璨的彩灯和悬浮的拍立得照片共同组成了一棵奢华的圣诞树。用户可以通过手势控制树的形态（聚合/散开）和视角旋转，体验电影级的视觉盛宴。

## 核心特性

- **手势交互**：握拳聚合、张手散开、挥动旋转、捏合聚焦照片，张手即可退出聚焦。
- **本地手势识别**：MediaPipe HandLandmarker 逐帧分类，七帧投票去抖；捏合采用独立的进入/退出阈值，避免临界抖动造成误触。
- **照片画廊**：支持上传任意张本地照片，按视口槽位与低差异序列分布在可交互区域；照片始终朝向相机，星云旋转后仍可按屏幕位置捏合选中。
- **完全离线**：Three.js、MediaPipe、WASM 与手部模型全部内置在 `vendor/`，运行期不发起任何网络请求，可直接以 `file://` 打开。
- **渲染管线**：InstancedMesh 粒子（金 / 银 / 宝石 / 祖母绿，加上升尘埃与远景星空）、UnrealBloom 泛光、ACES 色调映射、PMREM 环境光照。
- **自动降级**：WASM 按 SIMD 能力择一加载；GPU delegate 不可用时自动回退 CPU。
- **可观测性**：`window.ChristmasTree.getDiagnostics()` 返回当前状态、手势、捏合比例、推理耗时与摄像头状态。

## 技术栈

- **Three.js 0.160.0** — InstancedMesh、EffectComposer、UnrealBloomPass、RoomEnvironment + PMREM。
- **@mediapipe/tasks-vision 0.10.0** — HandLandmarker（VIDEO 模式，21 个手部关键点）。
- **原生 JavaScript（ES Module）+ esbuild 0.28.2** — 打包为单个 IIFE 文件。
- **node:test** 单元测试 + 基于 Chrome DevTools Protocol 的离线冒烟脚本。
- **运行环境**：Chrome / Edge 110+（WebGL2 + 摄像头）；构建需 Node.js 18+，离线验证脚本需 Node.js 22+。

## 快速开始

**直接运行**：仓库已包含 `vendor/` 构建产物，用 Chrome / Edge 双击 `index.html` 即可（`file://` 属于安全上下文，无需本地服务器即可调用摄像头）。首次打开时在弹窗中允许摄像头权限。

> 手势交互依赖摄像头。机器上没有摄像头时，页面底部会显示一条可关闭的提示，3D 场景与「上传纪念照片」仍然可用。

| 手势 | 作用 |
| --- | --- |
| 握拳 | 粒子聚合为圣诞树 |
| 张手 | 星云散开 / 退出照片聚焦 |
| 挥动 | 散开状态下带惯性衰减地旋转星云 |
| 捏合 | 选中并聚焦照片 |

## License

Apache-2.0，全文见 [LICENSE](LICENSE)。

第三方组件：Three.js（MIT）、MediaPipe（Apache-2.0），许可全文见 `vendor/THREE-LICENSE.txt` 与 `vendor/MEDIAPIPE-LICENSE.txt`。
