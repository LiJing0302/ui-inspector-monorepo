# React Native SDK 接入

[返回目录](README.md)

SDK 采集 Android 原生 View 或 iOS UIView 节点及页面截图，并上传至 Mac 工作台。当前包的 README 声明支持 React Native 0.81.x；接入后需要重新构建原生 App。

## 安装与普通 App 接入

```bash
npm install react-native-ui-acceptance
cd ios && pod install
```

```tsx
import React from 'react';
import { AcceptanceDevTools, createAcceptanceClient } from 'react-native-ui-acceptance';

const acceptance = createAcceptanceClient({ appName: '你的应用名称' });

export default function App() {
  return <>
    <YourApp />
    {__DEV__ && <AcceptanceDevTools client={acceptance} />}
  </>;
}
```

客户端在组件外创建一次；系统平台自动识别，普通 App 的应用形态为 App。`YourApp` 代表宿主已有页面。调试入口仅用于开发环境；如需生产包不包含原生调试模块，还需在宿主构建配置中排除模块。

## 上传

先在 Mac 中打开目标需求，再在手机目标页面点击“验收上传”。Android 优先尝试 USB；无可用 USB 时使用已配置的无线地址。iOS 使用无线地址。没有可用 USB 且尚未配置无线地址时会提示填写；点击“设置”可修改地址，两个悬浮按钮可一起拖动。无线模式需要设备可访问 Mac，并在宿主开发构建中配置相应本地网络及明文访问权限。

已有调试菜单可使用 `await acceptance.upload()`，并在采集前隐藏宿主自己的菜单、采集后恢复。默认入口自行处理其自身的隐藏和恢复。地址存储、底层接口、错误码及坐标说明见 [SDK README](../../packages/react-native-ui-acceptance/README.md)。

## 可选源码定位

Android 开发环境可启用 SDK Babel 插件和 VS Code 扩展，把原生节点映射到 React Native 源码。此能力与截图上传相互独立，详细配置见 [SDK README](../../packages/react-native-ui-acceptance/README.md#react-native-source-inspector-development-only) 和 [VS Code 扩展说明](../../apps/vscode-extension/README.md)。
