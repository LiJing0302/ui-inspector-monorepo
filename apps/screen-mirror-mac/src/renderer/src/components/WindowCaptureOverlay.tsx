import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CanvasCapture } from '@shared/ipc';
import { addCaptureLabels, visibleCaptureSources } from '../lib/issueCaptureLabels';

interface Selection { x: number; y: number; width: number; height: number }
interface Props {
  onComplete: (capture: CanvasCapture) => void;
  onCancel: (error: Error) => void;
}

/** Select in window coordinates so floating panels and the canvas share one capture surface. */
const WindowCaptureOverlay: React.FC<Props> = ({ onComplete, onCancel }) => {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [capturing, setCapturing] = useState(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const pendingFrame = useRef<number | null>(null);
  const callbacks = useRef({ onComplete, onCancel });
  callbacks.current = { onComplete, onCancel };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      callbacks.current.onCancel(new Error('已取消截图'));
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (pendingFrame.current !== null) cancelAnimationFrame(pendingFrame.current);
    };
  }, []);

  const updateSelection = (clientX: number, clientY: number): Selection | null => {
    if (!start.current) return null;
    const x = Math.max(0, Math.min(window.innerWidth, clientX));
    const y = Math.max(0, Math.min(window.innerHeight, clientY));
    const next = { x: Math.min(start.current.x, x), y: Math.min(start.current.y, y),
      width: Math.abs(x - start.current.x), height: Math.abs(y - start.current.y) };
    setSelection(next);
    return next;
  };

  return createPortal(<div className="window-capture-overlay" style={capturing ? { visibility: 'hidden' } : undefined}
    onPointerDown={event => {
      if (event.button !== 0 || capturing) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = { x: event.clientX, y: event.clientY };
      updateSelection(event.clientX, event.clientY);
    }}
    onPointerMove={event => { if (start.current) updateSelection(event.clientX, event.clientY); }}
    onPointerUp={event => {
      if (!start.current || capturing) return;
      const bounds = updateSelection(event.clientX, event.clientY);
      start.current = null;
      if (!bounds || bounds.width < 4 || bounds.height < 4) {
        setSelection(null);
        return;
      }
      setCapturing(true);
      // Wait for the selection UI to disappear from the compositor before capturePage.
      pendingFrame.current = requestAnimationFrame(() => {
        pendingFrame.current = requestAnimationFrame(() => {
          pendingFrame.current = null;
          const normalizedBounds = { x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.width), height: Math.round(bounds.height) };
          const regions = visibleCaptureSources(normalizedBounds);
          void window.api.verify.captureCanvas(normalizedBounds)
            .then(capture => addCaptureLabels(capture, normalizedBounds, regions)).then(
            capture => callbacks.current.onComplete(capture),
            cause => callbacks.current.onCancel(cause instanceof Error ? cause : new Error('截图失败')),
          );
        });
      });
    }}
    onPointerCancel={() => { start.current = null; setSelection(null); }}
  >
    {selection ? <div className="window-capture-selection" style={{ left: selection.x, top: selection.y,
      width: selection.width, height: selection.height }}><span>释放鼠标完成截取</span></div>
      : <div className="window-capture-hint">拖拽选择窗口内的区域 · 按 Esc 取消</div>}
  </div>, document.body);
};

export default WindowCaptureOverlay;
