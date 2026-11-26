/** Low-level APIs remain available; the development client and UI provide a simpler integration. */
export { AcceptanceClient, createAcceptanceClient } from './client/AcceptanceClient';
export type { AcceptanceClientOptions, AcceptanceClientStage, AcceptanceUploadHooks } from './client/AcceptanceClient';
export { AcceptanceError } from './client/errors';
export type { AcceptanceErrorCode } from './client/errors';
export { AcceptanceDevTools } from './client/AcceptanceDevTools';
export type { AcceptanceDevToolsProps, AcceptanceAddressStorage } from './client/AcceptanceDevTools';
export { default as UiAcceptanceModule } from "./uiAcceptanceModule";
export type { AcceptanceContext, AcceptanceDesignContract, AcceptanceLength, AcceptanceRule, AcceptanceRules } from './protocol';
export {
  buildAcceptanceConnectionString,
  createAcceptanceCaptureId,
  DEFAULT_ACCEPTANCE_RECEIVER_PORT,
  discoverUsbAcceptanceReceiver,
  // iOS 上「USB 直传走不通」的完整解释。宿主拿它做前置判断，
  // 就能省掉 iOS 上那次注定失败的 4 秒探测（见 discoverUsbAcceptanceReceiver）。
  IOS_USB_UPLOAD_UNSUPPORTED,
  parseAcceptanceConnectionString,
  parseAcceptanceTarget,
} from "./uiAcceptanceModule";
export type {
  RecordingOptions,
  RecordingResult,
  AcceptanceCaptureOptions,
  AcceptanceCaptureBundle,
  AcceptanceReceiverConfig,
  AcceptanceUploadOptions,
  AcceptanceScreenshot,
  AcceptanceSnapshotEnvelope,
  AcceptanceUploadResult,
  UiAcceptanceNode,
  UiAcceptanceBoxStyle,
  UiAcceptanceGradient,
  UiAcceptanceGradientPoint,
  UiAcceptanceOptions,
  UiAcceptanceSnapshot,
} from "./uiAcceptanceModule";
export { default as UiAcceptanceBoundsOverlay } from "./components/uiAcceptance/UiAcceptanceBoundsOverlay";
export { useUiAcceptanceSelection } from "./components/uiAcceptance/selection";
export {
  UiInspector,
  createUiInspector,
  type UiInspectorOptions,
  type UiInspectorStatus,
} from './inspector';
export type {
  UiAcceptanceDistanceAxis,
  UiAcceptanceNodeDistance,
  UiAcceptancePoint,
  UiAcceptanceRect,
  UiAcceptanceRenderableNode,
} from "./components/uiAcceptance/geometry";
export {
  getUiAcceptanceBorderSegments,
  getUiAcceptanceDrawableNodes,
  getUiAcceptanceNodeDistance,
  getUiAcceptanceNodeRect,
  getUiAcceptanceVisibleRect,
  intersectUiAcceptanceRects,
} from "./components/uiAcceptance/geometry";
