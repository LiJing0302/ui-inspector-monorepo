import type { VerifySource } from '@shared/verify';

export const DEFAULT_ANNOTATION_COLOR = '#ef4444';

export type AnnotationTool = 'picker' | 'rect' | 'arrow' | 'text';
export type AnnotationSource = VerifySource | 'canvas';

export interface AnnotationPoint {
  x: number;
  y: number;
}

export interface RasterAnnotation {
  id: string;
  kind: Exclude<AnnotationTool, 'picker'>;
  source: AnnotationSource;
  start: AnnotationPoint;
  end: AnnotationPoint;
  color?: string;
  text?: string;
}

/** Convert a viewport point to unscaled canvas coordinates, including blank space. */
export function canvasAnnotationPoint(point: AnnotationPoint, translation: AnnotationPoint, zoom: number): AnnotationPoint {
  return { x: (point.x - translation.x) / zoom, y: (point.y - translation.y) / zoom };
}

export interface ColorSample {
  source: VerifySource;
  color: string;
  point: AnnotationPoint;
}

export interface PinnedColorSample extends ColorSample { id: string }
export type StoredColorPins = PinnedColorSample[] | ColorSample | null;

/** Preserve a single pin saved by an earlier session. */
export function normalizeColorPins(value: StoredColorPins): PinnedColorSample[] {
  return Array.isArray(value) ? value : value ? [{ ...value, id: 'legacy' }] : [];
}

export function appendColorPin(value: StoredColorPins, sample: ColorSample): PinnedColorSample[] {
  const pins = normalizeColorPins(value);
  const next = pins.reduce((max, pin) => Math.max(max, Number(/^pin-(\d+)$/.exec(pin.id)?.[1] ?? 0)), 0) + 1;
  return [...pins, { ...sample, id: `pin-${next}` }];
}

/** Convert a frame-local sample into viewport coordinates after pan and zoom. */
export function colorSamplePosition(point: AnnotationPoint, frame: { left: number; top: number; width: number },
  viewport: { left: number; top: number }, logicalWidth: number): AnnotationPoint | null {
  if (!Number.isFinite(logicalWidth) || logicalWidth <= 0 || !Number.isFinite(frame.width) || frame.width <= 0) return null;
  const scale = frame.width / logicalWidth;
  return { x: frame.left - viewport.left + point.x * scale, y: frame.top - viewport.top + point.y * scale };
}

/**
 * 一组标注里用过的最大序号（`annotation-7` → 7）。
 *
 * 标注要从**配对会话**里恢复回来（切 tab / 切配对不该把画好的标注丢掉），而画标注时
 * 序号是靠一个组件内计数器递增的 —— 那个计数器随组件重建归零，恢复回来的
 * `annotation-1..n` 与新建的就会**撞 id**（React key 重复 → 列表错位）。
 * 所以计数器不能从 0 起，要从「已经用过的最大号」起。
 *
 * 认不出的 id（非 `annotation-N` 形状）当 0 处理：它只是计数器的参照，不影响标注本身。
 */
export function annotationSeq(list: readonly RasterAnnotation[]): number {
  let max = 0;
  for (const item of list) {
    const digits = /(\d+)\s*$/.exec(item.id);
    if (!digits) continue;
    const value = Number(digits[1]);
    if (Number.isFinite(value) && value > max) max = value;
  }
  return max;
}
