import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import OpacitySlider from './OpacitySlider';
import CollapseChevron from './CollapseChevron';
import { DEFAULT_OVERLAY_OFFSET, DEFAULT_OVERLAY_OPACITY, DEFAULT_WIPE_RATIO, MIN_OVERLAY_OPACITY, OVERLAY_COMPARE_LABEL, clampOverlayOpacity, clampWipeRatio, overlayOffsetFromDrag, wipeRatioFromX, type OverlayCompare, type OverlayOffset } from '../lib/compare';
import { DEFAULT_NODE_OVERLAY_CAMERA, nodeOverlayLayout, nodeOverlayView, pointInNodeOverlayScreenshot, zoomNodeOverlay,
  type NodeOverlayCamera, type NodeOverlaySource } from '../lib/nodeOverlay';

type Layout = NonNullable<ReturnType<typeof nodeOverlayLayout>>;
const PreviewSizeIcon: React.FC<{ expanded?: boolean }> = ({ expanded = false }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d={expanded ? 'M21 10h-7V3M3 14h7v7M14 10l7-7M10 14l-7 7' : 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7'} />
  </svg>
);
const ToolIcon: React.FC<{ name: 'minus' | 'plus' | 'fit' | 'align' }> = ({ name }) => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {name === 'minus' && <path d="M3.5 8h9" />}
    {name === 'plus' && <path d="M3.5 8h9M8 3.5v9" />}
    {name === 'fit' && <><path d="M2.5 5V2.5H5M11 2.5h2.5V5M13.5 11v2.5H11M5 13.5H2.5V11" /><rect x="5.5" y="5.5" width="5" height="5" rx=".75" /></>}
    {name === 'align' && <><path d="M3 5V2.75h2.25M3 2.75l2.1 2.1" /><path d="M3.3 8a4.7 4.7 0 1 0 1.35-3.3" /></>}
  </svg>
);
const PreviewLegend: React.FC = () => (
  <div className="node-preview-legend" aria-label="设计稿：蓝色实线；截图：橙色虚线">
    <span>设计稿<i className="node-preview-legend-line design" aria-hidden="true" /></span>
    <span>截图<i className="node-preview-legend-line app" aria-hidden="true" /></span>
  </div>
);

interface CanvasProps {
  detailed: boolean;
  design: NodeOverlaySource;
  app: NodeOverlaySource;
  layout: Layout;
  camera: NodeOverlayCamera;
  setCamera: React.Dispatch<React.SetStateAction<NodeOverlayCamera>>;
  offset: OverlayOffset;
  setOffset: React.Dispatch<React.SetStateAction<OverlayOffset>>;
  compare: OverlayCompare;
  setCompare: (value: OverlayCompare) => void;
  wipeRatio: number;
  setWipeRatio: (value: number) => void;
  opacity: number;
  setOpacity: (value: number) => void;
  onError: () => void;
}

const OverlayCanvas: React.FC<CanvasProps> = ({ detailed, design, app, layout, camera, setCamera, offset, setOffset, compare, setCompare, wipeRatio, setWipeRatio, opacity, setOpacity, onError }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const clipId = `node-wipe-${useId().replace(/:/g, '')}`;
  const wipeDrag = useRef<number | null>(null);
  const [size, setSize] = useState({ width: 320, height: 180 });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ id: number; x: number; y: number; camera: NodeOverlayCamera; offset: OverlayOffset;
    target: 'app' | 'canvas'; scale: number; moved: boolean } | null>(null);
  const view = nodeOverlayView(layout.view, size, camera);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  const zoomAt = useCallback((factor: number, point = { x: 0, y: 0 }) => {
    setCamera(current => zoomNodeOverlay(current, factor, point, nodeOverlayView(layout.view, size, current).scale));
  }, [layout, size, setCamera]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (dragRef.current) return;
      const rect = svg.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size.height : 1);
      zoomAt(Math.exp(-Math.max(-200, Math.min(200, delta)) * 0.002), {
        x: event.clientX - rect.left - rect.width / 2,
        y: event.clientY - rect.top - rect.height / 2,
      });
    };
    svg.addEventListener('wheel', wheel, { passive: false });
    return () => svg.removeEventListener('wheel', wheel);
  }, [zoomAt, size.height]);

  const endDrag = () => { dragRef.current = null; setDragging(false); };
  const wipeX = layout.view.x + layout.view.width * wipeRatio;
  const moveWipe = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) return;
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const local = point.matrixTransform(matrix.inverse());
    const ratio = wipeRatioFromX({ localX: local.x, frameWorldX: layout.view.x, frameWorldWidth: layout.view.width, zoom: 1 });
    if (ratio !== null) setWipeRatio(ratio);
  };
  return <>
    {detailed && <div className="node-preview-tools" role="group" aria-label="节点叠图工具">
      <div className="node-preview-zoom" role="group" aria-label="缩放">
        <button type="button" className="node-preview-zoom-button" aria-label="缩小节点叠图" title="缩小" disabled={camera.zoom <= 0.25} onClick={() => zoomAt(1 / 1.25)}><ToolIcon name="minus" /></button>
        <output aria-label="缩放比例" title="相对适应视图的缩放比例">{Math.round(camera.zoom * 100)}%</output>
        <button type="button" className="node-preview-zoom-button" aria-label="放大节点叠图" title="放大" disabled={camera.zoom >= 16} onClick={() => zoomAt(1.25)}><ToolIcon name="plus" /></button>
      </div>
      <div className="node-preview-actions">
        <button type="button" className="node-preview-action" title="适应视图" onClick={() => setCamera(DEFAULT_NODE_OVERLAY_CAMERA)}><ToolIcon name="fit" /><span>适应</span></button>
        <button type="button" className="node-preview-action" title="恢复左上角对齐" onClick={() => setOffset(DEFAULT_OVERLAY_OFFSET)}><ToolIcon name="align" /><span>恢复对齐</span></button>
      </div>
      <div className="node-preview-compare" role="group" aria-label="比对方式">
        <span className="subrow-title">比对方式</span>
        <div className="cmp-seg">
          {(['opacity', 'difference', 'wipe'] as const).map(mode => <button key={mode} type="button"
            className={`cmp-btn${compare === mode ? ' active' : ''}`} aria-pressed={compare === mode}
            onClick={() => setCompare(mode)}>{OVERLAY_COMPARE_LABEL[mode]}</button>)}
        </div>
      </div>
      {compare === 'opacity' && <label className="cmp-slider node-preview-compare-slider">
        <span className="subrow-title">截图透明度</span>
        <OpacitySlider label="节点叠图截图透明度" min={Math.round(MIN_OVERLAY_OPACITY * 100)} value={Math.round(opacity * 100)}
          onChange={value => setOpacity(clampOverlayOpacity(value / 100))} />
        <span className="cmp-value">{Math.round(opacity * 100)}%</span>
      </label>}
      {compare === 'wipe' && <label className="cmp-slider node-preview-compare-slider">
        <span className="subrow-title">分割位置</span>
        <input type="range" aria-label="节点叠图分割位置" min={2} max={98} step={1} value={Math.round(wipeRatio * 100)}
          onChange={event => setWipeRatio(clampWipeRatio(Number(event.target.value) / 100))} />
        <span className="cmp-value">{Math.round(wipeRatio * 100)}%</span>
      </label>}
      <span className="node-preview-offset" aria-label={`截图偏移 X ${offset.x}，Y ${offset.y} 像素`}>偏移 X {offset.x} · Y {offset.y} px</span>
    </div>}
    <svg ref={svgRef} className={`node-preview-canvas${dragging ? ' dragging' : ''}`} role="img" tabIndex={0}
      aria-label="设计稿与 App 选中节点叠图，滚轮缩放，截图内拖动截图，截图外平移画布"
      viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
      onDoubleClick={() => setCamera(DEFAULT_NODE_OVERLAY_CAMERA)}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomAt(1.25); }
        else if (event.key === '-') { event.preventDefault(); zoomAt(1 / 1.25); }
        else if (event.key === '0') { event.preventDefault(); setCamera(DEFAULT_NODE_OVERLAY_CAMERA); }
        else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
          event.preventDefault();
          const step = event.shiftKey ? 10 : 1;
          setOffset(current => ({
            x: current.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0),
            y: current.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0) }));
        }
      }}
      onPointerDown={event => {
        if (event.button !== 0 || dragRef.current) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        // Use the full shifted screenshot, matching the main overlay's hit area.
        const matrix = event.currentTarget.getScreenCTM();
        const point = event.currentTarget.createSVGPoint();
        point.x = event.clientX;
        point.y = event.clientY;
        const local = matrix ? point.matrixTransform(matrix.inverse()) : null;
        const overApp = local && pointInNodeOverlayScreenshot(local, layout.appImage, offset);
        dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, camera, offset,
          target: overApp ? 'app' : 'canvas', scale: view.scale, moved: false };
        setDragging(true);
      }}
      onPointerMove={event => {
        const drag = dragRef.current;
        if (!drag || drag.id !== event.pointerId) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) <= 4) return;
        drag.moved = true;
        if (drag.target === 'app') {
          setOffset(overlayOffsetFromDrag({ start: drag.offset, screenDeltaX: dx, screenDeltaY: dy, zoom: drag.scale }));
        } else {
          setCamera({ ...drag.camera, x: drag.camera.x - dx / drag.scale, y: drag.camera.y - dy / drag.scale });
        }
      }}
      onPointerUp={event => {
        if (dragRef.current?.id !== event.pointerId) return;
        event.currentTarget.releasePointerCapture(event.pointerId);
        endDrag();
      }}
      onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
      {compare === 'wipe' && <defs><clipPath id={clipId} clipPathUnits="userSpaceOnUse">
        <rect x={wipeX} y={view.y} width={Math.max(0, view.x + view.width - wipeX)} height={view.height} />
      </clipPath></defs>}
      <image data-preview-source="design" href={design.imageUrl} {...layout.designImage}
        preserveAspectRatio="none" onError={onError} />
      <image data-preview-source="app" href={app.imageUrl} {...layout.appImage}
        opacity={compare === 'opacity' ? opacity : 1}
        style={compare === 'difference' ? { mixBlendMode: 'difference' } : undefined}
        clipPath={compare === 'wipe' ? `url(#${clipId})` : undefined}
        x={layout.appImage.x + offset.x} y={layout.appImage.y + offset.y}
        preserveAspectRatio="none" onError={onError} />
      <rect {...layout.designBounds} className="node-preview-bounds design" vectorEffect="non-scaling-stroke" />
      <rect {...layout.appBounds} x={offset.x} y={offset.y}
        className="node-preview-bounds app" vectorEffect="non-scaling-stroke" />
      {compare === 'wipe' && <g className="node-preview-wipe" onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault(); event.stopPropagation();
        wipeDrag.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        moveWipe(event.clientX, event.clientY);
      }} onPointerMove={event => {
        if (wipeDrag.current !== event.pointerId) return;
        event.stopPropagation(); moveWipe(event.clientX, event.clientY);
      }} onPointerUp={event => {
        if (wipeDrag.current !== event.pointerId) return;
        event.stopPropagation(); wipeDrag.current = null;
        event.currentTarget.releasePointerCapture(event.pointerId);
      }} onPointerCancel={() => { wipeDrag.current = null; }} onLostPointerCapture={() => { wipeDrag.current = null; }}>
        <line x1={wipeX} x2={wipeX} y1={view.y} y2={view.y + view.height} className="node-preview-wipe-hit" vectorEffect="non-scaling-stroke" />
        <line x1={wipeX} x2={wipeX} y1={view.y} y2={view.y + view.height} className="node-preview-wipe-line" vectorEffect="non-scaling-stroke" />
        <circle cx={wipeX} cy={view.y + view.height / 2} r={9 / view.scale} className="node-preview-wipe-grip" vectorEffect="non-scaling-stroke" />
      </g>}
    </svg>

  </>;
};

const OverlayDialog: React.FC<{ children: React.ReactNode; onClose: () => void; opener: React.RefObject<HTMLButtonElement> }> = ({ children, onClose, opener }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current!;
    const trigger = opener.current;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [opener]);
  return createPortal(<dialog ref={dialogRef} className="node-preview-dialog" aria-label="节点叠图放大预览"
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      if (event.key === 'Tab') {
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), [tabindex="0"]',
        ));
        const next = event.shiftKey ? controls.at(-1) : controls[0];
        const boundary = event.shiftKey ? controls[0] : controls.at(-1);
        if (next && (document.activeElement === boundary || document.activeElement === event.currentTarget)) {
          event.preventDefault();
          next.focus();
        }
      }
    }}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}>
    <div className="node-preview-dialog-head"><div><strong>节点叠图</strong><PreviewLegend /></div>
      <button type="button" className="node-preview-size-toggle" autoFocus aria-label="缩小节点叠图预览" title="缩小" onClick={onClose}>
        <PreviewSizeIcon expanded />
      </button>
    </div>
    {children}
  </dialog>, document.body);
};

export const NodeOverlayPreview: React.FC<{
  design: NodeOverlaySource;
  app: NodeOverlaySource;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
}> = ({ design, app, collapsed, onCollapsedChange }) => {
  const [opacity, setOpacity] = useState(DEFAULT_OVERLAY_OPACITY);
  const [compare, setCompare] = useState<OverlayCompare>('opacity');
  const [wipeRatio, setWipeRatio] = useState(DEFAULT_WIPE_RATIO);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [camera, setCamera] = useState(DEFAULT_NODE_OVERLAY_CAMERA);
  const [offset, setOffset] = useState(DEFAULT_OVERLAY_OFFSET);
  const expandRef = useRef<HTMLButtonElement>(null);
  const layout = nodeOverlayLayout(design, app);
  const error = !design.imageUrl || !app.imageUrl ? '缺少两侧图片，无法预览'
    : !layout ? '节点没有有效尺寸，无法预览' : failed ? '图片加载失败，无法预览' : null;
  const canvas = (detailed: boolean) => error || !layout ? <div className="node-preview-empty">{error}</div>
    : <OverlayCanvas detailed={detailed} design={design} app={app} layout={layout} camera={camera} setCamera={setCamera}
        offset={offset} setOffset={setOffset} compare={compare} setCompare={setCompare} wipeRatio={wipeRatio} setWipeRatio={setWipeRatio}
        opacity={opacity} setOpacity={setOpacity} onError={() => setFailed(true)} />;
  return <section className={`node-overlay-preview${collapsed ? ' collapsed' : ''}`} aria-label="选中节点叠图预览">
    <div className="node-preview-head">
      <button type="button" className="panel-collapse-control" aria-expanded={!collapsed}
        aria-controls="node-overlay-preview-content" onClick={() => onCollapsedChange(!collapsed)}>
        <CollapseChevron collapsed={collapsed} />
        <strong>节点叠图</strong>
      </button>
      <PreviewLegend />
      {!collapsed && <button ref={expandRef} type="button" className="node-preview-size-toggle" aria-label="放大节点叠图预览" title="放大"
          disabled={Boolean(error)} onClick={() => setExpanded(true)}><PreviewSizeIcon /></button>}
    </div>
    <div id="node-overlay-preview-content" hidden={collapsed}>{!collapsed && canvas(false)}</div>
    {expanded && <OverlayDialog opener={expandRef} onClose={() => setExpanded(false)}>{canvas(true)}</OverlayDialog>}
  </section>;
};
