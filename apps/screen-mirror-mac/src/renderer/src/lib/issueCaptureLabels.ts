import type { CanvasCapture, CanvasCaptureBounds } from '@shared/ipc';

type Source = 'design' | 'app';
interface Rect { x: number; y: number; width: number; height: number }
export interface CaptureSourceRect extends Rect { source: Source }
export interface CaptureLabel { x: number; width: number; sources: Source[] }

function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width), bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

/** Project visible image regions onto the capture's horizontal axis, retaining overlap. */
export function planCaptureLabels(bounds: Rect, regions: CaptureSourceRect[]): CaptureLabel[] {
  const intervals = regions.flatMap(region => {
    const clipped = intersect(bounds, region);
    return clipped ? [{ left: clipped.x - bounds.x, right: clipped.x + clipped.width - bounds.x, source: region.source }] : [];
  });
  const edges = [...new Set(intervals.flatMap(item => [item.left, item.right]))].sort((a, b) => a - b);
  const result: CaptureLabel[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const x = edges[i], right = edges[i + 1];
    const sources: Source[] = (['design', 'app'] as const).filter(source => intervals.some(item => item.source === source && item.left < right && item.right > x));
    if (!sources.length) continue;
    const last = result[result.length - 1];
    if (last && Math.abs(last.x + last.width - x) < 0.001 && last.sources.join() === sources.join()) last.width += right - x;
    else result.push({ x, width: right - x, sources });
  }
  return result;
}

function elementRect(element: Element): Rect {
  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

/** The wipe comparison uses inset(... %); the raster's layout box does not include that clip. */
function clippedRasterRect(image: Element, rect: Rect): Rect | null {
  const style = getComputedStyle(image);
  if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) <= 0) return null;
  const match = style.clipPath.match(/^inset\(([^)]*)\)$/);
  if (!match) return rect;
  const parts = match[1].split(/\s+round\s+/)[0].trim().split(/\s+/);
  const values = parts.length === 1 ? [parts[0], parts[0], parts[0], parts[0]]
    : parts.length === 2 ? [parts[0], parts[1], parts[0], parts[1]]
      : parts.length === 3 ? [parts[0], parts[1], parts[2], parts[1]] : parts;
  if (values.length !== 4) return rect;
  const inset = (value: string, length: number): number => {
    const amount = Number.parseFloat(value);
    return Number.isFinite(amount) ? Math.max(0, value.endsWith('%') ? amount * length / 100 : amount) : 0;
  };
  const top = inset(values[0], rect.height), right = inset(values[1], rect.width);
  const bottom = inset(values[2], rect.height), left = inset(values[3], rect.width);
  return { x: rect.x + left, y: rect.y + top, width: Math.max(0, rect.width - left - right), height: Math.max(0, rect.height - top - bottom) };
}

function containsRect(outer: Rect, inner: Rect): boolean {
  return inner.width > 0 && inner.height > 0 && inner.x >= outer.x && inner.y >= outer.y
    && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

/** Only the label belonging to this canvas frame can replace its generated marker. */
function hasVisibleFrameLabel(viewport: Element, source: Source, bounds: Rect): boolean {
  const label = viewport.querySelector(`[data-capture-source-label="${source}"]`);
  if (!label) return false;
  const style = getComputedStyle(label);
  if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) <= 0) return false;
  const rect = elementRect(label);
  if (!containsRect(bounds, rect) || !containsRect(elementRect(viewport), rect)) return false;
  // In overlay mode frame labels have pointer-events:none; their viewport is then the hit target.
  // Check multiple points so an overlying floating panel cannot hide part of the word.
  for (const x of [0.1, 0.5, 0.9]) for (const y of [0.2, 0.5, 0.8]) {
    const hit = document.elementFromPoint(rect.x + rect.width * x, rect.y + rect.height * y);
    if (!hit) return false;
    if (hit === label || label.contains(hit)) continue;
    if (style.pointerEvents === 'none' && (hit === viewport || viewport.contains(hit))) continue;
    return false;
  }
  return true;
}

/** Measure raster pixels visible within the canvas, excluding regions fully covered by other panels. */
export function visibleCaptureSources(bounds: Rect, root: ParentNode = document): CaptureSourceRect[] {
  const regions: CaptureSourceRect[] = [];
  for (const image of Array.from(root.querySelectorAll<Element>('.canvas-scroll .raster-image[data-raster-source], .node-preview-canvas image[data-preview-source]'))) {
    const source = image.getAttribute('data-raster-source') ?? image.getAttribute('data-preview-source');
    if (source !== 'design' && source !== 'app') continue;
    const scroll = image.closest('.canvas-scroll, .node-preview-canvas');
    if (!scroll) continue;
    if (scroll.matches('.canvas-scroll') && hasVisibleFrameLabel(scroll, source, bounds)) continue;
    const raster = clippedRasterRect(image, elementRect(image));
    const viewport = intersect(bounds, elementRect(scroll));
    const visible = raster && viewport && intersect(raster, viewport);
    if (!visible) continue;
    // In opacity/wipe comparison an opaque App raster hides the design underneath it.
    const appImage = source === 'design'
      ? scroll.matches('.node-preview-canvas') ? scroll.querySelector('[data-preview-source="app"]')
        : scroll.querySelector('.canvas.overlay') ? scroll.querySelector('.raster-image[data-raster-source="app"]') : null
      : null;
    const appStyle = appImage ? getComputedStyle(appImage) : null;
    const opaqueApp = appImage && appStyle && Number(appStyle.opacity) >= 1 && appStyle.mixBlendMode === 'normal'
      ? clippedRasterRect(appImage, elementRect(appImage)) : null;
    // Sampling accounts for floating panels painted over the canvas. Subdivide columns so a
    // panel covering only part of a frame does not mark its covered pixels as image content.
    const columns = Math.min(48, Math.max(1, Math.ceil(visible.width / 12)));
    const rows = Math.min(32, Math.max(1, Math.ceil(visible.height / 12)));
    for (let column = 0; column < columns; column++) {
      const x = visible.x + visible.width * column / columns;
      const width = visible.width / columns;
      let exposed = false;
      for (let row = 0; row < rows; row++) {
        const pointX = x + width / 2, pointY = visible.y + visible.height * (row + 0.5) / rows;
        if (opaqueApp && pointX >= opaqueApp.x && pointX < opaqueApp.x + opaqueApp.width && pointY >= opaqueApp.y && pointY < opaqueApp.y + opaqueApp.height) continue;
        const hit = document.elementFromPoint(pointX, pointY);
        if (hit && scroll.contains(hit)) { exposed = true; break; }
      }
      if (exposed) regions.push({ x, y: visible.y, width, height: visible.height, source });
    }
  }
  return regions;
}

function labelAppearance(sources: Source[]): { text: string; background: string; foreground: string } {
  if (sources.length === 2) return { text: '设计稿 / App 截图', background: '#dff3ee', foreground: '#116b57' };
  return sources[0] === 'design'
    ? { text: '设计稿', background: '#ede9fe', foreground: '#6038b6' }
    : { text: 'App 截图', background: '#e0edff', foreground: '#1759b8' };
}

/** Add a dedicated header so the user's selected image pixels are not obscured. */
export async function addCaptureLabels(capture: CanvasCapture, bounds: CanvasCaptureBounds, regions: CaptureSourceRect[]): Promise<CanvasCapture> {
  const labels = planCaptureLabels(bounds, regions);
  if (!labels.length) return capture;
  const image = new Image();
  image.src = capture.dataUrl;
  await image.decode();
  const scaleX = capture.width / bounds.width;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法生成截图标识');
  const font = `600 ${Math.max(1, Math.round(12 * scaleX))}px -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.font = font;
  const tooNarrow = labels.some(label => label.width * scaleX < ctx.measureText(labelAppearance(label.sources).text).width + 12 * scaleX);

  if (!tooNarrow) {
    const headerHeight = Math.max(1, Math.round(28 * scaleX));
    canvas.width = capture.width;
    canvas.height = capture.height + headerHeight;
    ctx.fillStyle = '#f4f6fa';
    ctx.fillRect(0, 0, canvas.width, headerHeight);
    ctx.drawImage(image, 0, headerHeight, capture.width, capture.height);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = font;
    for (const label of labels) {
      const x = label.x * scaleX, width = label.width * scaleX;
      const appearance = labelAppearance(label.sources);
      ctx.fillStyle = appearance.background; ctx.fillRect(x, 0, width, headerHeight);
      ctx.fillStyle = appearance.foreground;
      ctx.fillText(appearance.text, x + width / 2, headerHeight / 2);
    }
  } else {
    // Narrow regions cannot fit a label without distorting its text. Expand only the
    // background if necessary, and use a color key plus aligned strips for each region.
    const appearances = [...new Map(labels.map(label => {
      const item = labelAppearance(label.sources);
      return [item.text, item] as const;
    })).values()];
    const padding = Math.max(1, Math.round(8 * scaleX));
    const gap = Math.max(1, Math.round(6 * scaleX));
    const rowHeight = Math.max(1, Math.round(22 * scaleX));
    const stripeHeight = Math.max(1, Math.round(4 * scaleX));
    const widths = appearances.map(item => Math.ceil(ctx.measureText(item.text).width + 2 * padding));
    const outputWidth = Math.max(capture.width, Math.ceil(160 * scaleX), ...widths.map(width => width + 2 * padding));
    const positions: Array<{ x: number; row: number }> = [];
    let x = padding, row = 0;
    for (const width of widths) {
      if (x > padding && x + width > outputWidth - padding) { row++; x = padding; }
      positions.push({ x, row });
      x += width + gap;
    }
    const headerHeight = padding * 2 + (row + 1) * rowHeight + row * gap + stripeHeight;
    canvas.width = outputWidth;
    canvas.height = capture.height + headerHeight;
    const imageX = Math.floor((outputWidth - capture.width) / 2);
    ctx.fillStyle = '#f4f6fa'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, imageX, headerHeight, capture.width, capture.height);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = font;
    for (let i = 0; i < appearances.length; i++) {
      const item = appearances[i], position = positions[i];
      const y = padding + position.row * (rowHeight + gap);
      ctx.fillStyle = item.background; ctx.fillRect(position.x, y, widths[i], rowHeight);
      ctx.fillStyle = item.foreground; ctx.fillText(item.text, position.x + widths[i] / 2, y + rowHeight / 2);
    }
    for (const label of labels) {
      ctx.fillStyle = labelAppearance(label.sources).foreground;
      ctx.fillRect(imageX + label.x * scaleX, headerHeight - stripeHeight, label.width * scaleX, stripeHeight);
    }
  }
  return { dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height };
}
