import { Platform } from 'react-native';
import UiAcceptanceModule, { discoverUsbAcceptanceReceiver, parseAcceptanceTarget, type AcceptanceReceiverConfig, type AcceptanceUploadResult } from '../uiAcceptanceModule';
import { AcceptanceError, errorMessage } from './errors';

declare const __DEV__: boolean;
export type AcceptanceClientStage = 'idle' | 'connecting' | 'capturing' | 'uploading';
export type AcceptanceClientOptions = {
  appName: string;
  /** Explicitly enable the client and floating tools in release builds. */
  allowInRelease?: boolean;
  /** A previously configured LAN IP or smacceptance connection string. */
  address?: string;
  /** Defaults to automatic USB (Android), then configured LAN. */
  mode?: 'auto' | 'usb' | 'lan';
  timeoutMs?: number;
};
export type AcceptanceUploadHooks = {
  /** Hide the caller's own UI and wait for it to finish rendering. */
  beforeCapture?: () => void | Promise<void>;
  /** Called even if capture or upload fails. */
  afterCapture?: () => void | Promise<void>;
};
const isDev = () => typeof __DEV__ !== 'undefined' && __DEV__;

export class AcceptanceClient {
  readonly appName: string;
  readonly enabled: boolean;
  private address: string;
  private readonly mode: 'auto' | 'usb' | 'lan';
  private readonly timeoutMs?: number;
  private stage: AcceptanceClientStage = 'idle';
  private listeners = new Set<(stage: AcceptanceClientStage) => void>();

  constructor(options: AcceptanceClientOptions) {
    if (typeof options?.appName !== 'string' || !options.appName.trim() || options.appName.trim().length > 100) throw new AcceptanceError('INVALID_CONFIG', '请填写应用名称（不超过 100 个字符）');
    if (options.mode && !['auto', 'usb', 'lan'].includes(options.mode)) throw new AcceptanceError('INVALID_CONFIG', '连接方式无效');
    this.appName = options.appName.trim();
    this.enabled = isDev() || options.allowInRelease === true;
    this.address = options.address?.trim() ?? '';
    this.mode = options.mode ?? 'auto';
    this.timeoutMs = options.timeoutMs;
  }
  getStage(): AcceptanceClientStage { return this.stage; }
  getAddress(): string { return this.address; }
  setAddress(address: string): void {
    const trimmed = address.trim();
    try { if (trimmed) parseAcceptanceTarget(trimmed); }
    catch (error) { throw new AcceptanceError('INVALID_CONFIG', errorMessage(error), error); }
    this.address = trimmed;
  }
  subscribe(listener: (stage: AcceptanceClientStage) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  private setStage(stage: AcceptanceClientStage): void {
    this.stage = stage;
    // An observer must never interrupt a capture or leave the client busy.
    for (const listener of this.listeners) { try { listener(stage); } catch { /* observer error */ } }
  }
  private async checkReceiver(receiver: AcceptanceReceiverConfig): Promise<AcceptanceReceiverConfig> {
    let ping: Awaited<ReturnType<typeof UiAcceptanceModule.ping>>;
    try { ping = await UiAcceptanceModule.ping(receiver); }
    catch (error) { throw new AcceptanceError('RECEIVER_UNREACHABLE', errorMessage(error), error); }
    if (!ping.ok || !ping.armed) throw new AcceptanceError('RECEIVER_NOT_READY', '请先在 Mac 验收工作台中打开一个需求');
    if (ping.capabilities && !ping.capabilities.protocols.includes('ui-acceptance-sdk-v2')) throw new AcceptanceError('INCOMPATIBLE_RECEIVER', 'Mac 验收应用与 SDK 不兼容，请更新两端版本');
    return receiver;
  }
  private async chooseReceiver(): Promise<AcceptanceReceiverConfig> {
    let usbError: unknown;
    if (this.mode !== 'lan' && Platform.OS === 'android') {
      try { return await this.checkReceiver(await discoverUsbAcceptanceReceiver(4000)); }
      catch (error) {
        if (error instanceof AcceptanceError && error.code !== 'RECEIVER_UNREACHABLE') throw error;
        usbError = error;
        if (this.mode === 'usb') throw new AcceptanceError('RECEIVER_UNREACHABLE', errorMessage(error), error);
      }
    } else if (this.mode === 'usb') {
      throw new AcceptanceError('INVALID_CONFIG', 'iOS 请使用无线连接');
    }
    if (!this.address) throw new AcceptanceError('ADDRESS_REQUIRED', usbError ? `${errorMessage(usbError)} 请配置 Mac 无线地址后重试。` : '请先配置 Mac 无线地址。', usbError);
    let receiver: AcceptanceReceiverConfig;
    try { receiver = parseAcceptanceTarget(this.address); }
    catch (error) { throw new AcceptanceError('INVALID_CONFIG', errorMessage(error), error); }
    return this.checkReceiver(receiver);
  }
  async upload(hooks: AcceptanceUploadHooks = {}): Promise<AcceptanceUploadResult> {
    if (!this.enabled) throw new AcceptanceError('DISABLED_IN_RELEASE', '验收工具未在当前构建中启用');
    if (this.stage !== 'idle') throw new AcceptanceError('BUSY', '已有上传正在进行');
    this.setStage('connecting');
    let hidden = false;
    let failed = false;
    const progress: { failureStage: AcceptanceClientStage } = { failureStage: 'connecting' };
    try {
      const receiver = await this.chooseReceiver();
      if (hooks.beforeCapture) {
        hidden = true;
        try { await hooks.beforeCapture(); } catch (error) { throw new AcceptanceError('UI_HOOK_FAILED', errorMessage(error), error); }
      }
      return await UiAcceptanceModule.uploadBundle(receiver, {
        appName: this.appName, appCarrier: 'app', timeoutMs: this.timeoutMs,
        onStage: stage => { progress.failureStage = stage; this.setStage(stage); },
      });
    } catch (error) {
      failed = true;
      if (error instanceof AcceptanceError) throw error;
      throw new AcceptanceError(progress.failureStage === 'uploading' ? 'UPLOAD_FAILED' : 'CAPTURE_FAILED', errorMessage(error), error);
    } finally {
      try { if (hidden) await hooks.afterCapture?.(); }
      catch (error) { if (!failed) throw new AcceptanceError('UI_HOOK_FAILED', errorMessage(error), error); }
      finally { this.setStage('idle'); }
    }
  }
}
export function createAcceptanceClient(options: AcceptanceClientOptions): AcceptanceClient { return new AcceptanceClient(options); }
