# 架构与数据

[返回目录](README.md)

## 组件与数据流

```mermaid
flowchart LR
  F[Figma 插件] -->|设计稿图片与节点 / ZIP| M[Mac 验收工作台]
  R[React Native SDK] -->|截图与原生节点| M
  M --> L[(本地 workspace)]
  M -->|问题单向同步| B[飞书多维表格]
  M <--> V[VS Code 扩展：Android 源码定位]
  L --> A[独立验收引擎 / CLI]
```

Mac 应用使用 Electron：主进程负责文件存储、接收器、设备、飞书网络调用和验收服务；renderer 负责需求、页面匹配和画布界面；preload 通过受控 IPC 向界面暴露接口。相关入口分别位于 `apps/screen-mirror-mac/src/main`、`src/preload`、`src/renderer/src`，类型在 `src/types`。

共享协议位于 `packages/inspector-protocol`。Android 源码定位通过 SDK 开发期 Babel 标记、原生视图树和 Mac InspectorBridge 与 VS Code 扩展通信；它不是截图上传的必需部分。

## 本地存储

workspace 根目录由 Electron `app.getPath('userData')/workspace` 决定；安装版使用独立的 `~/Library/Application Support/UI 验收助手/workspace`，与开发版数据隔离：

```text
workspace/
  index.json                          需求、素材索引、配对、问题及同步状态
  requirements/<需求 ID>/
    design/<素材 ID>/                 设计稿 schema、截图与缩略图
    app/<快照 ID>/                    App 节点、截图与缩略图
    issues/<问题 ID>/                 问题截图
    reports/                          验收报告、映射及人工标注
  debug-exports/                      调试导出
  ground-truth-exports/               导出的人工标注
  acceptance-receiver.json            接收器配置
```

具体文件由 `src/main/store/paths.ts` 定义；不要自行拼接不可信路径。workspace 可能含截图、用户信息、连接凭据和报告，备份或分享前应检查内容。删除需求会影响该需求下的本地数据，导出的独立调试或标注文件另有保存位置。

## 同步与一致性

飞书问题同步使用本地状态和重试队列，记录失败原因及下一次重试时间；删除也有独立的持久化队列。应用通过问题 ID 避免重复记录，并处理请求结果不确定时的重试。数据表重建会创建新的关联，并为本地已有问题安排重新同步。详细代码在 `src/main/feishu` 和 `src/main/verifyIpc.ts`。

## 验收引擎

`packages/ai-acceptance` 提供结构整形、对齐、分区、像素检查和可选模型复核，并可从 workspace 或导出的 debug bundle 运行。规则、模型和像素通道各有边界：缺失截图区域不能当作已验收，模型不可替代节点数据。工作台 AI 验收入口目前未开放；参见[引擎说明](../../packages/ai-acceptance/README.md)。
