# 开发、测试与发布

[返回目录](README.md)

以下命令从仓库根目录执行。先运行 `corepack enable` 和 `pnpm install`。

## 常用开发命令

```bash
pnpm --filter screen-mirror-mac dev:verify   # 验收工作台
pnpm --filter screen-mirror-mac dev          # Mac 开发模式
pnpm --filter figma-node-schema-exporter build
pnpm --filter figma-node-schema-exporter typecheck
pnpm --filter screen-mirror-mac build
```

Mac 的 `dev`、`dev:verify`、`build` 带有前置脚本，会准备内置 Figma 插件包。项目源码和 package scripts 是命令的最终依据。

## 验证

```bash
pnpm check:protocol
pnpm check:mac
pnpm check:figma
pnpm check:rn
pnpm check:vscode
pnpm check:ai-acceptance
pnpm check:all
```

根据变更范围运行针对性测试：

```bash
pnpm --filter screen-mirror-mac test:feishu-client
pnpm --filter screen-mirror-mac test:feishu-integration
pnpm --filter screen-mirror-mac test:issue-capture
pnpm --filter screen-mirror-mac test:sdk-receiver
pnpm --filter screen-mirror-mac test:manual-acceptance
```

自动测试不能替代设备、Figma、真实飞书授权与图形界面的端到端验证。SDK 的独立校验和受支持版本见 [SDK README](../../packages/react-native-ui-acceptance/README.md)。

## 打包与投屏

```bash
pnpm --filter screen-mirror-mac build
pnpm --filter screen-mirror-mac pack
# 需要生成 macOS 分发包时：
pnpm --filter screen-mirror-mac dist
```

投屏打包依赖对应 Mac 架构的 LiveKit 服务程序；准备命令、iPhone ReplayKit、端口和真机检查详见 [Mac README](../../apps/screen-mirror-mac/README.md)。打包成功不意味着完成设备连接或真实网络环境的验收。

## 相关设计文档

- [手动验收实现](../MANUAL-UI-ACCEPTANCE-IMPLEMENTATION.md)
- [节点匹配规则](../../apps/screen-mirror-mac/docs/MATCH-RULES-V2.md)
- [尺寸验收注意事项](../../apps/screen-mirror-mac/docs/SIZE-ACCEPTANCE-PITFALLS.md)
- [独立验收引擎](../../packages/ai-acceptance/README.md)
