# AI 维护指南

## 目标和边界

这是本地运行的 Chrome MV3 数据处理工具栏。页面适配器负责具体网站的请求和数据处理，通用交互脚本负责将工具入口注入页面已有操作区、显示状态和发送命令。尊重站点当前账号权限和用户授权；不要绕过验证码、权限或反爬机制，不要将真实 Cookie、签名、手机号或客户数据写入源码、测试、日志或文档。导出文件和运行状态不得上传到第三方。

## 文件和数据流

- `manifest.json`：按精确 URL 分别加载适配器（`world: MAIN`，`document_start`）和通用 UI（默认隔离世界，`document_idle`）。`all_frames` 支持目标页面作为 iframe；只有匹配的 frame 被注入。
- `registry.js`：工具 ID、显示名称、URL 匹配、按钮文案及页面挂载点，执行于隔离世界。
- `page-action.js`：查找页面已有按钮、克隆其 DOM 和样式、插入工具按钮并映射任务状态；不接收客户数据。
- `adapters/dianping.js`：在页面主世界记录选中的客资状态标签，执行网页查询后恢复非“全部”标签并捕获其请求体，再执行分页、号码合并、任务状态和本地 XLSX 下载；无法确认标签条件时暂停，不能回退到全部客资。
- `xlsx-export.js`：使用本地 JSZip 和内置模板生成商机导入表；首列为列表接口的 `mtShopId`，门店 ID 和手机号均以文本写入。
- `assets/opportunity-import-template.xlsx`：清空示例数据及未引用字符串后的导入模板；`vendor/` 包含 JSZip 和许可证。
- `popup.html`：扩展图标上的静态说明。
- `tests/dianping.test.cjs`：模拟 XHR 和页面消息的行为测试。

两个世界使用同一 frame 的 `window.postMessage`。消息包含 `channel: 'data-processing-toolbar:v1'`、`direction`（`command`、`status`、`template-request` 或 `template-response`）和工具 `tool` ID。模板请求仅能读取固定的本地模板文件，不提供任意扩展资源访问。命令仅有 `status`、`start`、`pause`、`resume`、`download`；状态包括 `label`、`detail`、`count`、`total`、`complete`、`busy`、`canPause`、`canResume`。交互脚本和适配器都检查来源窗口、origin、channel 与工具 ID。页面自身也可以伪造消息，所以该通道不是安全认证边界：不得通过它暴露扩展特权、敏感数据或跨站操作。

注入按钮带有 `data-processing-tool-action` 属性。脚本克隆目标页面按钮以继承 Vue scoped 属性和站点样式，同时移除原按钮的埋点属性并阻止事件冒泡。`MutationObserver` 会在页面重新渲染后恢复按钮，适配器另有重复注入保护。

## 新增工具

1. 核实目标页面 URL、iframe 和网站正常使用的数据接口；只处理当前账号有权访问的数据。
2. 在 `adapters/` 中添加独立适配器，保持上述消息契约；实现开始、暂停、恢复、下载和状态，任务运行状态留在当前页面。请求失败时保留进度，避免重复并发和静默截断。
3. 在 `registry.js` 注册唯一 ID、名称、匹配规则、开始文案和 `mount`。`mount.selector` 应尽量稳定，`mount.text` 用于避免选中同类错误按钮，`placement` 为 `before` 或 `after`。页面结构差异过大时新增独立交互适配器，不要把复杂站点判断塞进通用脚本。
4. 在 `manifest.json` 增加最小范围的匹配规则与对应主世界脚本，并让同一匹配规则加载 `registry.js` 和 `page-action.js`。避免同一 frame 重复注入通用脚本；不要把匹配范围扩大到所有网站。
5. 添加无需真实账号和个人信息的行为测试，覆盖成功、空结果、分页、暂停、恢复和错误；运行 README 中的命令。再使用已授权账号验证真实页面、iframe、下载与页面更新行为，并说明无法验证的部分。
6. 更新 README 的支持范围与交互说明。不要假定页面的签名算法、鉴权策略或接口返回结构；根据实际可核验的行为更新适配器。

任务依赖页面生命周期：页面刷新或导航会丢失任务及内存数据。页面主世界脚本可以被网站干预；所有 UI 状态均只作提示，服务端始终决定访问权限。
