# 快速开始

[返回目录](README.md)

## 启动 Mac 应用

需要 macOS、Node.js、Corepack 和 pnpm；此仓库在根 `package.json` 中固定 pnpm 版本。首次在仓库根目录执行：

```bash
corepack enable
pnpm install
pnpm --filter screen-mirror-mac dev:verify
```

`dev:verify` 启动验收工作台的开发模式，并先构建随应用提供的 Figma 插件包。需要完整投屏能力时，LiveKit 的准备和真机条件见 [Mac 投屏说明](../../apps/screen-mirror-mac/README.md)。开发构建与打包应用的数据目录可能不同。

## 完成一次验收

1. 启动应用，点击右上角“新建需求”，填写名称。飞书关联是可选项，详见[飞书多维表格](feishu.md)。
2. 在页面匹配的设计稿区域查看插件安装引导；下载插件包，按引导导入 Figma，在 Figma 中选择设计稿并发送到当前打开的需求。
3. 将 [React Native SDK](react-native.md) 接入 App，重新编译并安装开发包。在 Mac 打开该需求，手机进入目标页面后点击“验收上传”上传。
4. 在页面匹配中选中一张设计稿和一张 App 截图建立配对。
5. 切换画布验收，选中画布或图层节点查看属性、节点叠图和全页叠图。需要记录问题时填写描述、截图并保存。
6. 打开配对侧栏的问题列表查看记录；如果已关联飞书，等待同步状态更新。

没有设备时，可以先验证需求创建、插件导出与 ZIP 导入；手机采集和上传需要真实宿主开发包及相应连接。
