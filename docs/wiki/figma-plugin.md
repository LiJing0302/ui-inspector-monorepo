# Figma 插件

[返回目录](README.md)

## 安装和使用

1. 在 Mac 工作台的页面匹配中，打开设计稿区域的插件安装引导并下载插件包。
2. 解压下载的 ZIP，在 Figma 桌面版使用“导入开发中的插件”，选择插件目录中的 `manifest.json`。工作台提供视频引导。
3. 在 Figma 选择需要导出的 Frame 或其他节点，打开插件并选择要导出的内容。
4. 在 Mac 打开目标需求，使用插件直传；也可以从插件导出 ZIP 后，在 Mac 中导入。

导出包包含 `manifest.json`、设计稿截图和节点 schema，可选包含预览文件。节点 ID、结构、坐标和图片共同用于画布呈现与后续对比。直传目标以 Mac 当前打开的需求为准，导入后可在页面匹配查看。

## 开发

```bash
pnpm --filter figma-node-schema-exporter typecheck
pnpm --filter figma-node-schema-exporter build
```

构建脚本和插件目录结构见 [Figma 插件 README](../../apps/figma-plugin/README.md)。Mac 应用的开发和构建前置脚本会生成应用内提供的插件 ZIP；修改插件后请重新构建或重启对应开发流程。
