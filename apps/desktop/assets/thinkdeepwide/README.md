# ThinkDeepWide 图标资产

2026-09-14 按用户要求恢复更名前的白底彩色对话树图标，保留 ThinkDeepWide 产品名和 tdw 命令。原图保存在相邻的 `../icon.png`，历史 ICNS 为 `../icon.icns`；不再使用深蓝底分支图案。

此目录中的文件名保持 ThinkDeepWide。Desktop、Dev、Nightly、macOS 启动器、应用内标志和网页图标均读取这套资产。PNG 使用旧图缩放；SVG 封装内嵌 PNG，不依赖外部图片或字体。此为历史位图恢复，不宣称原生矢量重绘。

| 文件 | 用途 |
| --- | --- |
| `icon.svg` / `icon-small.svg` / `icon-macos.svg` | 自包含的 SVG 图片封装 |
| `mark.svg` / `mark-monochrome.svg` / `mark-white.svg` | 保留既有文件名的彩色旧图封装 |
| `icon-*.png` | 16 至 1024 像素的图标 |
| `favicon.ico` | 16、32、48、256 像素图层 |
| `ThinkDeepWide.icns` / `ThinkDeepWide.iconset/` | macOS 图标包和各尺寸来源 |
| `preview.svg` / `preview.png` | 白底图标预览 |

在仓库根目录重新生成：

```sh
scripts/dev-node node apps/desktop/assets/thinkdeepwide/generate.mjs
iconutil -c icns apps/desktop/assets/thinkdeepwide/ThinkDeepWide.iconset -o apps/desktop/assets/thinkdeepwide/ThinkDeepWide.icns
scripts/dev-node node apps/app/scripts/generate-pwa-icons.mjs
```

生成器使用仓库已有的 sharp；ICNS 打包使用 macOS iconutil。实际启动与本批验证结果见更名审计的后续修复。
