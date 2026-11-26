/**
 * 画布比对模式。
 *
 * 分成两层，因为它们是**两个不同的问题**：
 * - `VerifyMode` 决定「画布上摆几块、怎么摆」——全页是设计稿与截图并排，叠图是把两者压在同一处；
 * - `OverlayCompare` 只在叠图下有意义，决定「压在一起之后用哪种方式看差异」。
 *
 * 把这两层混成一个枚举（`full | opacity | difference | wipe`）会立刻出问题：
 * 「并排 + 差值」这种组合在类型上成立、在屏幕上没有意义，于是每个消费点都要
 * 自己判一遍「这个组合合法吗」。分开之后非法组合压根表达不出来。
 */

export type VerifyMode = 'full' | 'region' | 'overlay';

/** 叠图的三种看法。三者对同一份数据的呈现不同，但都不改变数据本身。 */
export type OverlayCompare = 'opacity' | 'difference' | 'wipe';

/** 截图相对设计稿的位移，单位是画布逻辑像素（不随视口 zoom 改变）。 */
export interface OverlayOffset {
  x: number;
  y: number;
}

export const DEFAULT_OVERLAY_OFFSET: OverlayOffset = { x: 0, y: 0 };

export const VERIFY_MODE_LABEL: Record<VerifyMode, string> = {
  full: '全页验收',
  region: '区域验收',
  overlay: '叠图验收',
};

export const OVERLAY_COMPARE_LABEL: Record<OverlayCompare, string> = {
  opacity: '透明度',
  difference: '差值',
  wipe: '擦拭',
};

/**
 * 透明度模式下的默认取值。
 *
 * 取 0.5 而不是 1 或 0：这个模式存在的意义就是「两张图同时可见」，
 * 而 1 = 只看截图（等于全页并排少了一半）、0 = 只看设计稿，两头都退化成单图。
 */
export const DEFAULT_OVERLAY_OPACITY = 0.5;

/**
 * 透明度下限不取 0：滑块拖到底就只剩设计稿一张图，而**界面上没有任何提示**
 * 说明「你现在看不到截图了」——用户会以为是截图丢了。留 0.05 让两张图始终都在。
 */
export const MIN_OVERLAY_OPACITY = 0.05;

/**
 * 擦拭位置（左侧显示设计稿的比例）。
 *
 * 两端不收成 0 / 1：拖到边界后手柄会贴到帧边缘，再想拖回来得刚好点中那一条，
 * 极难操作。留 2% 让手柄始终有一块可见、可抓的区域。
 */
export const MIN_WIPE_RATIO = 0.02;
export const MAX_WIPE_RATIO = 0.98;
export const DEFAULT_WIPE_RATIO = 0.5;

export function clampOverlayOpacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_OVERLAY_OPACITY;
  return Math.min(1, Math.max(MIN_OVERLAY_OPACITY, value));
}

export function clampWipeRatio(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_WIPE_RATIO;
  return Math.min(MAX_WIPE_RATIO, Math.max(MIN_WIPE_RATIO, value));
}

/**
 * 把屏幕拖拽量换成整数逻辑像素偏移。
 *
 * 偏移存世界坐标而不是屏幕坐标：切换缩放后两张图仍保持同一个像素关系。
 * 取整让拖拽结果落在像素边界上；需要精调时方向键与这里使用同一单位。
 */
export function overlayOffsetFromDrag(input: {
  start: OverlayOffset;
  screenDeltaX: number;
  screenDeltaY: number;
  zoom: number;
}): OverlayOffset {
  const { start, screenDeltaX, screenDeltaY, zoom } = input;
  if (
    !Number.isFinite(start.x) ||
    !Number.isFinite(start.y) ||
    !Number.isFinite(screenDeltaX) ||
    !Number.isFinite(screenDeltaY) ||
    !Number.isFinite(zoom) ||
    zoom <= 0
  ) {
    return start;
  }
  return {
    x: Math.round(start.x + screenDeltaX / zoom),
    y: Math.round(start.y + screenDeltaY / zoom),
  };
}

/**
 * 擦拭线以设计稿为基准。截图移动后，将该世界坐标换算为截图自身的裁剪比例，
 * 并允许 0% / 100%，以正确处理截图完全位于分隔线一侧的情况。
 */
export function wipeClipPath(ratio: number, frames?: {
  designX: number;
  designWidth: number;
  appX: number;
  appWidth: number;
}): string {
  const clamped = clampWipeRatio(ratio);
  let cut = clamped;
  if (frames && Number.isFinite(frames.designX) && Number.isFinite(frames.designWidth) && frames.designWidth > 0 &&
      Number.isFinite(frames.appX) && Number.isFinite(frames.appWidth) && frames.appWidth > 0) {
    cut = Math.max(0, Math.min(1, (frames.designX + frames.designWidth * clamped - frames.appX) / frames.appWidth));
  }
  return `inset(0 0 0 ${(cut * 100).toFixed(3)}%)`;
}

/** 把光标在视口内容里的横坐标换算成擦拭比例；帧宽非法时返回 null（不动，而不是跳到 0）。 */
export function wipeRatioFromX(input: {
  localX: number;
  frameWorldX: number;
  frameWorldWidth: number;
  zoom: number;
}): number | null {
  const { localX, frameWorldX, frameWorldWidth, zoom } = input;
  if (!Number.isFinite(localX) || !Number.isFinite(zoom) || zoom <= 0) return null;
  if (!Number.isFinite(frameWorldWidth) || frameWorldWidth <= 0) return null;
  const screenWidth = frameWorldWidth * zoom;
  if (screenWidth <= 0) return null;
  return clampWipeRatio((localX - frameWorldX * zoom) / screenWidth);
}

/**
 * 叠图只对**两张图都在**的配对成立。
 *
 * 缺图时不能「照常进入叠图模式」：那时屏幕上只有一张图，用户点「差值」什么变化都看不到，
 * 而工具栏却是选中态—— 看起来像功能坏了。判据交给调用方在禁用按钮时用。
 */
export function canOverlay(pair: { design: { imageUrl?: string }; app: { imageUrl?: string } }): boolean {
  return Boolean(pair.design.imageUrl && pair.app.imageUrl);
}
