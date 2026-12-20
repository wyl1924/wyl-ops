# WYL Ops 界面原型

[English](README.en.md) · [客户端实测截图](../screenshots/)

这里保存了 macOS、Windows 和 Android 的界面原型。原型使用示例数据，包含部分仍在规划的功能。客户端打包时不会读取这个目录。

## 在本地查看

在项目根目录执行以下命令。需要 Node.js 22.12 或更高版本。

```sh
cd design-src
npm ci
npx playwright install chromium
npm run build
npm run verify
```

如果已有 Chrome，可把环境变量 `CHROME_PATH` 设为浏览器可执行文件的完整路径，跳过安装 Chromium 这一步。

打开 `dist/index.html`，按平台和页面编号浏览。编号和功能的对应关系在 `dist/页面与需求对照.md` 中。只改了一个页面时，可以单独预览，例如运行 `npm run render -- "^B01$" "^Android$"`，然后打开 `dist/Android/B01.png`。

## 修改原型

- 各模块的 `.cjs` 文件定义页面。[ui.cjs](ui.cjs) 提供共用组件，[style.css](style.css) 控制布局和配色。
- [features.json](features.json) 列出功能编号。新增页面时，用 `refs` 关联这些编号。
- 远程桌面默认显示占位区。如需本地预览，可自行放入 `assets/rdp-guest.png` 和 `assets/rdp-files.png`。Git 会忽略该目录和构建产物。
