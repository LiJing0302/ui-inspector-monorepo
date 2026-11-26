import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CanvasCapture } from '@shared/ipc';
import CanvasViewport from './CanvasViewport';
import { AnnotationToolbar } from './VerifyToolbar';
import {
  DEFAULT_ANNOTATION_COLOR,
  type AnnotationPoint,
  type AnnotationSource,
  type AnnotationTool,
  type ColorSample,
  type PinnedColorSample,
  type RasterAnnotation,
} from '../lib/annotation';

type EditorItem = { type: 'annotation'; value: RasterAnnotation } | { type: 'pin'; value: PinnedColorSample };

/** Render the shared viewport annotations into the original-resolution screenshot. */
function exportImage(image: HTMLImageElement, capture: CanvasCapture, items: EditorItem[], fit: number, zoom: number): CanvasCapture {
  const canvas = document.createElement('canvas');
  canvas.width = capture.width;
  canvas.height = capture.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法生成图片');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  // The viewport draws borders and text in screen pixels; convert those to source pixels.
  const unit = 1 / (fit * zoom);
  const coord = (point: AnnotationPoint) => ({ x: point.x / fit, y: point.y / fit });
  for (const item of items.filter(item => item.type === 'annotation')) {
    const mark = item.value;
    const start = coord(mark.start), end = coord(mark.end);
    ctx.save();
    ctx.strokeStyle = mark.color ?? DEFAULT_ANNOTATION_COLOR;
    ctx.fillStyle = mark.color ?? DEFAULT_ANNOTATION_COLOR;
    ctx.lineWidth = 2 * unit;
    if (mark.kind === 'rect') {
      const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
      const width = Math.abs(end.x - start.x), height = Math.abs(end.y - start.y);
      ctx.globalAlpha = 0.08;
      ctx.fillRect(x, y, width, height);
      ctx.globalAlpha = 1;
      ctx.strokeRect(x, y, width, height);
    } else if (mark.kind === 'arrow') {
      const angle = Math.atan2(end.y - start.y, end.x - start.x);
      ctx.beginPath(); ctx.moveTo(start.x, start.y); ctx.lineTo(end.x, end.y); ctx.stroke();
      ctx.save(); ctx.translate(end.x, end.y); ctx.rotate(angle);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-8 * unit, -5 * unit); ctx.lineTo(-8 * unit, 5 * unit); ctx.closePath(); ctx.fill();
      ctx.restore();
    } else if (mark.kind === 'text' && mark.text) {
      ctx.font = `600 ${14 * unit}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textBaseline = 'top'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * unit;
      mark.text.split('\n').forEach((line, index) => {
        ctx.strokeText(line, start.x, start.y + index * 19.6 * unit, 260 * unit);
        ctx.fillText(line, start.x, start.y + index * 19.6 * unit, 260 * unit);
      });
    }
    ctx.restore();
  }
  // Pins are drawn above annotations in the shared viewport.
  for (const item of items.filter(item => item.type === 'pin')) {
    const pin = item.value;
    const point = coord(pin.point);
    const x = point.x + 14 * unit, y = point.y + 14 * unit;
    const width = 120 * unit, height = 38 * unit;
    ctx.save();
    ctx.fillStyle = '#334155'; ctx.strokeStyle = '#fff'; ctx.lineWidth = unit;
    ctx.beginPath(); ctx.arc(point.x, point.y, 3.5 * unit, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.96)'; ctx.strokeStyle = 'rgba(15,23,42,.12)';
    ctx.beginPath(); ctx.roundRect(x, y, width, height, 9 * unit); ctx.fill(); ctx.stroke();
    ctx.fillStyle = pin.color; ctx.beginPath(); ctx.roundRect(x + 8 * unit, y + 7 * unit, 24 * unit, 24 * unit, 6 * unit); ctx.fill();
    ctx.fillStyle = '#0f172a'; ctx.textBaseline = 'top'; ctx.font = `700 ${11 * unit}px ui-monospace, monospace`;
    ctx.fillText(pin.color, x + 40 * unit, y + 7 * unit);
    ctx.fillStyle = '#64748b'; ctx.font = `${10 * unit}px -apple-system, sans-serif`;
    ctx.fillText('截图', x + 40 * unit, y + 21 * unit);
    ctx.restore();
  }
  return { dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height };
}

interface Props {
  capture: CanvasCapture;
  onConfirm: (capture: CanvasCapture) => void;
  onCancel: () => void;
}

const IssueImageEditor: React.FC<Props> = ({ capture, onConfirm, onCancel }) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const idRef = useRef(0);
  const [fit, setFit] = useState<number | null>(null);
  const zoom = 1;
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tool, setTool] = useState('full');
  const [color, setColor] = useState(DEFAULT_ANNOTATION_COLOR);
  const [items, setItems] = useState<EditorItem[]>([]);
  const annotations = useMemo(() => items.flatMap(item => item.type === 'annotation' ? [item.value] : []), [items]);
  const pins = useMemo(() => items.flatMap(item => item.type === 'pin' ? [item.value] : []), [items]);
  const frames = useMemo(() => [{ source: 'app' as const, imageUrl: capture.dataUrl, imageLabel: '问题截图', logicalWidth: capture.width * (fit ?? 1) }], [capture, fit]);

  useEffect(() => {
    const image = new Image();
    image.onload = () => { imageRef.current = image; setReady(true); };
    image.onerror = () => setError('无法加载截图，请重新截取。');
    image.src = capture.dataUrl;
    return () => { image.onload = null; image.onerror = null; };
  }, [capture]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) setFit(Math.min(1, Math.max(0.001, Math.min((rect.width - 48) / capture.width, (rect.height - 48) / capture.height))));
  }, [capture]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopImmediatePropagation();
        if (tool !== 'full') setTool('full'); else onCancel();
      } else if ((event.key === 'Backspace' || event.key === 'Delete') && tool !== 'full' && items.length) {
        event.preventDefault(); event.stopImmediatePropagation();
        setItems(current => current.slice(0, -1));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [tool, onCancel, items.length]);

  const addAnnotation = (kind: Exclude<AnnotationTool, 'picker'>, source: AnnotationSource,
    start: AnnotationPoint, end: AnnotationPoint, markColor: string, text?: string) => {
    const value: RasterAnnotation = { id: `edit-${++idRef.current}`, kind, source, start, end, color: markColor, text };
    setItems(current => [...current, { type: 'annotation', value }]);
  };
  const addPin = (sample: ColorSample) => {
    setItems(current => [...current, { type: 'pin', value: { ...sample, id: `pin-${++idRef.current}` } }]);
  };

  return createPortal(<div className="issue-image-editor-backdrop">
    <section className="issue-image-editor" role="dialog" aria-modal="true" aria-label="编辑问题截图">
      <header className="issue-image-editor-header">
        <div><h2>编辑问题截图</h2><p>可添加取色、画框、箭头和文字</p></div>
        <button type="button" className="issue-dialog-close" aria-label="关闭" onClick={onCancel}>×</button>
      </header>
      <div className="issue-image-editor-stage" ref={stageRef}>
        {ready && fit !== null && <div className={`canvas-stack issue-image-editor-viewport${tool !== 'full' ? ' annotation-mode' : ''}`}>
          <CanvasViewport zoom={zoom} onZoomChange={() => {}} wheelZoomEnabled={false} frames={frames}
            annotationTool={tool === 'full' ? null : tool as AnnotationTool} annotationColor={color}
            annotations={annotations} onCreateAnnotation={addAnnotation} onPickColor={addPin} pinnedColors={pins}
            onClearPinnedColor={id => setItems(current => current.filter(item => item.type !== 'pin' || item.value.id !== id))}>
            <div className="frame" data-role="app">
              <div className="frame-stage" style={{ width: capture.width * fit, height: capture.height * fit }}>
                <div className="frame-content" data-frame="app" style={{ width: capture.width * fit, height: capture.height * fit }} />
              </div>
            </div>
          </CanvasViewport>
        </div>}
        {error && <div className="issue-form-error" role="alert">{error}</div>}
      </div>
      <footer className="issue-image-editor-footer">
        <AnnotationToolbar activeTool={tool} onActiveToolChange={setTool} color={color} onColorChange={setColor}
          canUndo={items.length > 0} onUndo={() => setItems(current => current.slice(0, -1))} onClear={() => setItems([])} />
        <div className="issue-image-editor-actions">
          <button type="button" className="btn" onClick={onCancel}>取消</button>
          <button type="button" className="btn primary" disabled={!ready || fit === null} onClick={() => {
            if (!imageRef.current || fit === null) return;
            try { onConfirm(exportImage(imageRef.current, capture, items, fit, zoom)); }
            catch { setError('图片保存失败，请重试。'); }
          }}>使用图片</button>
        </div>
      </footer>
    </section>
  </div>, document.body);
};

export default IssueImageEditor;
