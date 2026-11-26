import { Platform } from 'react-native';

/**
 * Mac 接收端凭据。
 *
 * 与旧模型（每次采集现生成一次性的 endpoint/token/sessionId，再想办法送到手机上）相比，
 * 这里只有一份**长期有效**的地址与密钥：Mac 上生成一次、落盘保存，手机配对一次即可反复使用。
 * 旧模型要求人工把三个随机值抄进手机，而等待窗口只有十几秒 —— 实际用起来基本必失败。
 */
export interface AcceptanceReceiverConfig {
  /** Mac 的局域网地址，IPv4 或主机名。 */
  host: string;
  port: number;
  /**
   * 长期密钥。**可以没有** —— 2026-09-24 起接收器对来自局域网私有地址的请求免密钥，
   * 所以「只填一个地址」的配置不带 token。只有两种情况下还需要它：
   * ① 显式粘贴过整行连接串（含旧版 App 的习惯）；② 手机与 Mac 不在同一网段。
   */
  token?: string;
}

/**
 * 接收器默认端口。
 *
 * 固定是有意的：Mac 侧 `AcceptanceReceiver.start()` 不传参就走这个端口，不会漂移，
 * 所以「只填 IP」时端口由 SDK 兜底，用户不必知道 23458 这个数字。
 */
export const DEFAULT_ACCEPTANCE_RECEIVER_PORT = 23458 as const;

/**
 * USB reverse 通道固定把手机侧的 localhost:23458 映射到 Mac 接收器。
 * 端口固定是为了 App 不需要再保存或输入任何 Mac 地址。
 *
 * ⚠️ **这条通道只对 Android 存在**（见 `IOS_USB_UPLOAD_UNSUPPORTED`）。
 */
export const USB_ACCEPTANCE_RECEIVER_HOST = '127.0.0.1' as const;
export const USB_ACCEPTANCE_RECEIVER_PORT = DEFAULT_ACCEPTANCE_RECEIVER_PORT;

/**
 * 「iOS 没有 USB 直传」这件事的完整解释，USB 两个入口（`discoverUsbAcceptanceReceiver` /
 * `uploadBundleViaUsb`）都以它作为错误文案，宿主也可以直接拿它做前置判断
 * （省掉 iOS 上那次注定失败的 4 秒探测）。
 *
 * 原因：安卓那条路靠 `adb reverse tcp:23458 tcp:23458`，方向是**设备 → Mac**
 * （手机连自己的 localhost，被 adb 转发到 Mac 的接收器）。iOS 侧的对应工具是
 * libimobiledevice 的 `iproxy`，而它只能反向绑定 —— 在 Mac 上监听、把连接转进设备，
 * 也就是 `adb forward` 那个方向。usbmuxd 协议本身不提供「设备发起、经 USB 打到 Mac 端口」
 * 的通道，所以 iOS 上不存在零配置直连，只能走局域网（同一 Wi-Fi 或 iPhone 热点）。
 */
export const IOS_USB_UPLOAD_UNSUPPORTED =
  'iOS 不支持 USB 直连上传（经 USB 让手机主动连上 Mac 需要 adb reverse 这类反向隧道，' +
  '而 iOS 侧的 iproxy 只能 Mac→设备）。请改用局域网：手机与 Mac 连同一个 Wi-Fi（或手机开热点、' +
  'Mac 连上去），在 Mac 验收页取局域网地址后用 uploadBundle(receiver) 上传。';

/**
 * 解析 Mac 上那一行连接串。
 *
 * 格式与 Mac 侧 `buildConnectionString` 严格一致：`smacceptance://<host>:<port>?token=<token>`。
 * 让用户复制/粘贴一整行，而不是分两个框填地址和密钥 —— 后者要求用户自己判断
 * 「冒号后面那段是端口还是密钥」，错一次的表现是「连接失败」，没有任何线索指向哪里填错了。
 *
 * 这里刻意**不用 `URL`**：RN 的 URL polyfill 对自定义协议的解析在不同版本上并不一致，
 * 而我们要的只是三个字段，正则足够且行为完全可预期。
 */
export function parseAcceptanceConnectionString(value: string): AcceptanceReceiverConfig {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error('连接串为空。请从 Mac 的验收页复制那一行「smacceptance://…」');
  }
  const matched = /^smacceptance:\/\/([^:/\s]+):(\d{1,5})\?token=([A-Za-z0-9]+)$/.exec(trimmed);
  if (!matched) {
    throw new Error(
      '连接串格式不对。应形如 smacceptance://192.168.1.5:23458?token=<密钥>，' +
        '请从 Mac 的验收页直接复制，不要手工删改。',
    );
  }
  const port = Number(matched[2]);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`连接串里的端口不合法：${matched[2]}`);
  }
  return { host: matched[1]!, port, token: matched[3]! };
}

/**
 * 与 Mac 侧 `buildConnectionString` 对称，主要用于回显与自测。
 * 没有密钥时退化成 `host:port` —— 那正是「只填地址」的写法，`parseAcceptanceTarget` 能原样读回来。
 */
export function buildAcceptanceConnectionString(receiver: AcceptanceReceiverConfig): string {
  if (!receiver.token) return `${receiver.host}:${receiver.port}`;
  return `smacceptance://${receiver.host}:${receiver.port}?token=${receiver.token}`;
}

/**
 * 解析 App 侧填的「Mac 地址」——**只填 IP 也认**。
 *
 * 2026-09-24 起接收器对来自局域网私有地址的请求免密钥，用户只需要给一个地址。
 * 四种写法都收，因为用户手上会有不同来源的字符串：
 *   `192.168.1.5`               → host + 默认端口（接收器不会漂移，见 DEFAULT_ACCEPTANCE_RECEIVER_PORT）
 *   `192.168.1.5:23458`         → host + 显式端口
 *   `http://192.168.1.5:23458/` → 从浏览器地址栏复制来的那种，允许带协议与路径
 *   `smacceptance://…?token=…`  → 旧版整行连接串（向后兼容，带密钥）
 *
 * ⚠️ 不支持 IPv6 字面量：`fe80::1:23458` 里哪个冒号是端口分隔符没有公认答案，
 * 与其猜错，不如报错说清楚。
 */
export function parseAcceptanceTarget(value: string): AcceptanceReceiverConfig {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error('请填写 Mac 的局域网地址，例如 192.168.1.5');
  }
  if (/^smacceptance:\/\//i.test(trimmed)) {
    return parseAcceptanceConnectionString(trimmed);
  }

  const withoutScheme = trimmed.replace(/^https?:\/\//i, '');
  // 路径 / 查询串一并丢掉：`http://10.0.0.9:23458/v1/acceptance/ping` 也应当能填。
  const bare = withoutScheme.split(/[/?#]/)[0] ?? '';
  const matched = /^([A-Za-z0-9._-]+)(?::(\d{1,5}))?$/.exec(bare);
  if (!matched) {
    throw new Error(
      `地址格式不对：${trimmed}。填 Mac 的局域网 IPv4 地址即可，` +
        '例如 192.168.1.5，或带端口 192.168.1.5:23458；IPv6 请改用连接串。',
    );
  }
  const port = matched[2] === undefined ? DEFAULT_ACCEPTANCE_RECEIVER_PORT : Number(matched[2]);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`端口不合法：${matched[2]}`);
  }
  return { host: matched[1]!, port };
}

/** 有密钥就带上；「只填地址」的配置不带 —— 接收器按来源判定是否放行。 */
export function authHeaders(receiver: AcceptanceReceiverConfig): Record<string, string> {
  return receiver.token ? { Authorization: `Bearer ${receiver.token}` } : {};
}

export function uploadUrl(receiver: AcceptanceReceiverConfig): string {
  return `http://${receiver.host}:${receiver.port}/v1/acceptance/upload`;
}

export function pingUrl(receiver: AcceptanceReceiverConfig): string {
  return `http://${receiver.host}:${receiver.port}/v1/acceptance/ping`;
}

function usbConfigUrl(): string {
  return `http://${USB_ACCEPTANCE_RECEIVER_HOST}:${USB_ACCEPTANCE_RECEIVER_PORT}/v1/acceptance/usb-config`;
}

/** 把 fetch 层的各种失败翻译成「该去检查什么」，而不是把 `Network request failed` 抛给用户。 */
export function describeNetworkError(error: unknown, receiver: AcceptanceReceiverConfig): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (receiver.host === USB_ACCEPTANCE_RECEIVER_HOST) {
    if (/aborted|abort/i.test(message)) {
      return new Error('USB 上传超时：请确认数据线仍已连接，且 Mac 验收页正打开着某个需求。');
    }
    return new Error(
      `无法通过 USB 连接 Mac（${receiver.host}:${receiver.port}）：${message}。` +
        '请确认数据线已连接并允许 Android USB 调试 —— Mac 侧不需要任何额外操作。',
    );
  }
  if (/aborted|abort/i.test(message)) {
    return new Error(
      `上传超时（${receiver.host}:${receiver.port}）。截图有几 MB，弱网下可能不够；` +
        '也可能是 Mac 验收页当前没打开任何需求（打开一个就会自动开始等待）。',
    );
  }
  return new Error(
    `连不上 Mac（${receiver.host}:${receiver.port}）：${message}。` +
      '请确认手机与 Mac 在同一局域网、Mac 的验收页开着，' +
      '且填的是 Mac 在手机所在局域网里的那个地址（Mac 验收页上那一串）。',
  );
}

/**
 * 通过 ADB reverse 后的 localhost 通道自动读取 Mac 接收器凭据。
 * 这条请求只适用于 USB 模式，局域网模式仍使用手动配对的 receiver。
 *
 * iOS 上直接抛错而不去探一次：那条 localhost 通道在 iOS 上不存在，探测必然超时，
 * 而调用方（工具条）拿到的只会是 4 秒后的一句「连不上」—— 不如立刻说清是「这条路本来就走不通」。
 */
export async function discoverUsbAcceptanceReceiver(timeoutMs = 4000): Promise<AcceptanceReceiverConfig> {
  if (Platform.OS === 'ios') {
    throw new Error(IOS_USB_UPLOAD_UNSUPPORTED);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(usbConfigUrl(), { signal: controller.signal });
    const body = (await response.json().catch(() => ({}))) as Partial<AcceptanceReceiverConfig> & {
      ok?: boolean;
      error?: string;
    };
    if (!response.ok || body.ok !== true || typeof body.token !== 'string') {
      throw new Error(body.error || `Mac 返回 ${response.status}`);
    }
    const port = body.port;
    if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error('Mac 返回的 USB 接收端口不合法');
    }
    return {
      host: USB_ACCEPTANCE_RECEIVER_HOST,
      port,
      token: body.token,
    };
  } catch (error) {
    if (error instanceof Error && !/aborted|abort|Network request failed/i.test(error.message)) {
      throw error;
    }
    throw new Error(
      '无法通过 USB 连接 Mac 验收服务：请确认 Mac 验收页已打开、数据线已连接并允许 USB 调试（Mac 侧不需要点任何按钮）。',
    );
  } finally {
    clearTimeout(timeout);
  }
}


