import assert from 'node:assert/strict';
import { planCaptureLabels, addCaptureLabels, visibleCaptureSources } from '../src/renderer/src/lib/issueCaptureLabels';

const bounds = { x: 10, y: 20, width: 200, height: 100 };
assert.deepEqual(planCaptureLabels(bounds, []), []);
assert.deepEqual(planCaptureLabels(bounds, [{ x: -10, y: 40, width: 80, height: 10, source: 'design' }]), [{ x: 0, width: 60, sources: ['design'] }]);
assert.deepEqual(planCaptureLabels(bounds, [
  { x: 10, y: 20, width: 100, height: 100, source: 'design' },
  { x: 60, y: 20, width: 100, height: 100, source: 'app' },
]), [
  { x: 0, width: 50, sources: ['design'] },
  { x: 50, width: 50, sources: ['design', 'app'] },
  { x: 100, width: 50, sources: ['app'] },
]);
assert.deepEqual(planCaptureLabels(bounds, [{ x: 10, y: 120, width: 20, height: 10, source: 'app' }]), []);

const capture = { dataUrl: 'data:image/png;base64,test', width: 400, height: 200 };
assert.equal(await addCaptureLabels(capture, bounds, []), capture);
const calls: string[] = [];
const drawCalls: number[][] = [];
const context = { fillStyle: '', textAlign: '', textBaseline: '', font: '',
  measureText(text: string) { return { width: text.length * 18 }; },
  fillRect() {}, drawImage(_image: unknown, ...args: number[]) { calls.push('image'); drawCalls.push(args); }, fillText(text: string, _x: number, _y: number, maxWidth?: number) { assert.equal(maxWidth, undefined); calls.push(text); } };
const canvas = { width: 0, height: 0, getContext: () => context, toDataURL: () => 'data:image/png;base64,labeled' };
(globalThis as any).Image = class { src = ''; async decode() {} };
(globalThis as any).document = { createElement: () => canvas };
const labeled = await addCaptureLabels(capture, bounds, [{ x: 10, y: 20, width: 100, height: 100, source: 'design' }]);
assert.deepEqual(labeled, { dataUrl: 'data:image/png;base64,labeled', width: 400, height: 256 });
assert.deepEqual(calls, ['image', '设计稿']);
const narrowBounds = { x: 0, y: 0, width: 12, height: 100 };
const narrow = { dataUrl: capture.dataUrl, width: 24, height: 200 };
calls.length = 0; drawCalls.length = 0;
const narrowResult = await addCaptureLabels(narrow, narrowBounds, [{ ...narrowBounds, source: 'design' }]);
assert.ok(narrowResult.width >= 320);
assert.ok(narrowResult.height > narrow.height);
assert.deepEqual(calls, ['image', '设计稿']);
assert.deepEqual(drawCalls[0].slice(2), [narrow.width, narrow.height]);
assert.equal(drawCalls[0][0], Math.floor((narrowResult.width - narrow.width) / 2));
const overlapBounds = { x: 0, y: 0, width: 20, height: 50 };
calls.length = 0;
await addCaptureLabels({ ...capture, width: 40, height: 100 }, overlapBounds, [
  { x: 0, y: 0, width: 15, height: 50, source: 'design' },
  { x: 5, y: 0, width: 15, height: 50, source: 'app' },
]);
assert.deepEqual(calls.slice(1), ['设计稿', '设计稿 / App 截图', 'App 截图']);


const rect = (x: number, y: number, width: number, height: number) => ({ left: x, top: y, width, height });
const canvasHit = {};
const floatingHit = {};
const scroll: any = { matches: () => false, getBoundingClientRect: () => rect(0, 0, 100, 100), contains: (item: unknown) => item === canvasHit,
  querySelector: (selector: string) => selector === '.canvas.overlay' ? {} : selector.includes('raster-image') ? app : null };
const design: any = { getAttribute: (name: string) => name === 'data-raster-source' ? 'design' : null, closest: () => scroll, getBoundingClientRect: () => rect(0, 0, 100, 100), style: { display: 'block', visibility: 'visible', opacity: '1', clipPath: 'none', mixBlendMode: 'normal' } };
const app: any = { getAttribute: (name: string) => name === 'data-raster-source' ? 'app' : null, closest: () => scroll, getBoundingClientRect: () => rect(0, 0, 100, 100), style: { display: 'block', visibility: 'visible', opacity: '1', clipPath: 'inset(0px 0px 0px 50%)', mixBlendMode: 'normal' } };
(globalThis as any).getComputedStyle = (element: any) => element.style;
(globalThis as any).document.elementFromPoint = (x: number) => x < 25 ? floatingHit : canvasHit;
const regions = visibleCaptureSources({ x: 0, y: 0, width: 100, height: 100 }, { querySelectorAll: () => [design, app] } as any);
const projected = planCaptureLabels({ x: 0, y: 0, width: 100, height: 100 }, regions);
assert.ok(projected.every(item => item.x >= 20));
assert.ok(projected.some(item => item.sources.join() === 'design'));
assert.ok(projected.some(item => item.sources.join() === 'app'));
assert.ok(projected.every(item => item.sources.length === 1));
// Suppress only the matching source when its own canvas label is fully captured and visible.
const label: any = { getBoundingClientRect: () => rect(30, 5, 30, 10), contains: (item: unknown) => item === label,
  style: { display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto' } };
const labelledScroll: any = { ...scroll, matches: (selector: string) => selector === '.canvas-scroll',
  querySelector: (selector: string) => selector.includes('data-capture-source-label="design"') ? label : scroll.querySelector(selector) };
const labelledDesign: any = { ...design, closest: () => labelledScroll };
const labelledApp: any = { ...app, closest: () => labelledScroll };
(globalThis as any).document.elementFromPoint = (_x: number, y: number) => y < 15 ? label : canvasHit;
const withLabel = visibleCaptureSources({ x: 0, y: 0, width: 100, height: 100 }, { querySelectorAll: () => [labelledDesign, labelledApp] } as any);
assert.ok(withLabel.length > 0 && withLabel.every(region => region.source === 'app'));
const partial = visibleCaptureSources({ x: 40, y: 0, width: 60, height: 100 }, { querySelectorAll: () => [labelledDesign] } as any);
assert.ok(partial.some(region => region.source === 'design'));
(globalThis as any).document.elementFromPoint = (x: number, y: number) => y < 15 ? (x < 40 ? floatingHit : label) : canvasHit;
const obscured = visibleCaptureSources({ x: 0, y: 0, width: 100, height: 100 }, { querySelectorAll: () => [labelledDesign] } as any);
assert.ok(obscured.some(region => region.source === 'design'));
// The floating node overlay uses SVG images rather than the main canvas raster.
const preview: any = { matches: (selector: string) => selector === '.node-preview-canvas', getBoundingClientRect: () => rect(0, 0, 100, 100),
  contains: (item: unknown) => item === canvasHit, querySelector: () => previewApp };
const previewDesign: any = { getAttribute: (name: string) => name === 'data-preview-source' ? 'design' : null,
  closest: () => preview, getBoundingClientRect: () => rect(0, 0, 100, 100),
  style: { display: 'block', visibility: 'visible', opacity: '1', clipPath: 'none', mixBlendMode: 'normal' } };
const previewApp: any = { getAttribute: (name: string) => name === 'data-preview-source' ? 'app' : null,
  closest: () => preview, getBoundingClientRect: () => rect(0, 0, 100, 100),
  style: { display: 'block', visibility: 'visible', opacity: '0.5', clipPath: 'none', mixBlendMode: 'normal' } };
(globalThis as any).document.elementFromPoint = () => canvasHit;
const overlayRegions = visibleCaptureSources({ x: 0, y: 0, width: 100, height: 100 }, { querySelectorAll: () => [previewDesign, previewApp] } as any);
const overlayLabels = planCaptureLabels({ x: 0, y: 0, width: 100, height: 100 }, overlayRegions);
assert.equal(overlayLabels.length, 1);
assert.deepEqual(overlayLabels[0].sources, ['design', 'app']);
previewApp.style.opacity = '0';
const designOnly = planCaptureLabels({ x: 0, y: 0, width: 100, height: 100 },
  visibleCaptureSources({ x: 0, y: 0, width: 100, height: 100 }, { querySelectorAll: () => [previewDesign, previewApp] } as any));
assert.deepEqual(designOnly[0].sources, ['design']);
console.log('Issue capture label tests passed');
