# Gaze Web

做「目光跟随」头像图集的纯前端工具网页。没有后端：素材存在浏览器的 IndexedDB 里，抽帧、打包、待机、回正、抠图都在浏览器里用 Pyodide 运行本目录自带的 Python 脚本。

本项目自包含，不读取、不修改任何外部目录。

## 运行

```bash
pnpm install
pnpm build                 # 自托管 Pyodide（约 27 MB），再构建到 dist/
pnpm preview               # 在 0.0.0.0:8790 提供 dist/
```

`dist/` 是纯静态文件，放到任何静态服务器、任何子路径下都能用，局域网 http 也可以。但不能双击 `index.html` 用 `file://` 打开，因为浏览器在 `file://` 下不加载 WASM 和 Worker。

开发时用 `pnpm dev`。

## 自带的资源

| 位置 | 内容 |
| --- | --- |
| `src/engine/py/` | 全部 Python 脚本。`studio_frames.py` 负责抽帧、动作量曲线和预填选帧，其余是打包、待机、九宫格、回正、抠图、平视图合成 |
| `src/engine/workbench.html` | 图集页面模板，打包时复制成最终的 `index.html`。`assetURL()` 优先查 `window.__GAZE_FILES__`：预览时把内存里的图集文件做成 blob 地址交给它，导出后单独部署时退回相对路径 |
| `src/core/prompts.ts` | 五段生图生视频提示词 |
| `public/showcase/` | 首页全屏开屏的示例角色，每个子目录是一份最终图集，以展示模式嵌入，右上角切换。`test3/` 是 skill 做出的成品；`test1/` 用 test1 的 `plan.json`、`video.mp4`、`video2.mp4` 以当前脚本重新打包、接回正、抠图（test1 当年的待机取自另一段视频，现在的脚本接不上，所以没有眨眼和呼吸）。加角色时放一个新目录，再在 `src/pages/Projects.tsx` 的 `CHARACTERS` 里登记 |

这些文件最初复制自 `video-gaze-follow` skill，之后在这里独立维护，两边互不影响。

## 结构

| 位置 | 作用 |
| --- | --- |
| `src/engine/` | Pyodide Worker：在内存文件系统里跑脚本，交回输出目录。任务排队，取消时重启 Worker |
| `src/core/plan.ts` | 选帧 → plan.json、加密、禁停、编号，纯函数，有单元测试 |
| `src/store/pipeline.ts` | 构建链 `pack_atlas → attach_idle → make_boards → attach_return → matte`，每级按「输入 + 参数」的哈希缓存 |
| `src/store/archive.ts` | 最终图集 zip、项目包导入导出 |
| `src/features/PickerStep.tsx` | 选帧找圆：全片小位图常驻内存，三层时间轴，九宫格和快捷键 |
| `src/components/ui.tsx` | 按钮、卡片、提示、表单控件、确认框等基础组件。配色在 `src/index.css` 的 `@theme` 里，图标在 `src/components/icons.tsx`，都不依赖第三方组件库 |

## 数据

项目只存在当前浏览器里。换机器、给别人或者备份，用顶栏的「导出项目包」，在首页「导入项目包」。局域网 http 下浏览器不保证持久存储，重要项目请导出备份。顶栏「清理」会删掉不再使用的旧构建。

## 测试

```bash
pnpm test                                    # 单元测试
pnpm build && pnpm preview &                 # 端到端：无头 Chromium 走完五步，约 2 分钟
CHROME=/path/to/chrome node e2e/full.mjs http://127.0.0.1:8790/ /path/to/素材目录/
CHROME=/path/to/chrome node e2e/drop.mjs http://127.0.0.1:8790/   # 拖放上传的各种情况，约 50 秒
```

端到端测试的素材目录需要有 `image.png`（角色原图）、`video1.mp4`（环转视频）、`video2.mp4`（回正视频），默认取 `../tests/test3/`。
