import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

/** A top-layer popover stays visible above the scrollable, modal requirement dialog. */
interface GuideProps {
  title?: string;
  videoSrc?: string;
  description?: string;
}

export default function FeishuAppGuide({
  title = '如何添加飞书助手',
  videoSrc = './guides/feishu-add-assistant.mp4',
  description = '打开多维表格，在菜单中选择「文档应用」，搜索并添加 APP UI 验收助手。',
}: GuideProps) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressFocusOpen = useRef(false);
  const id = useId();
  const cancelClose = () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = null;
  };
  const closeLater = () => {
    cancelClose();
    timerRef.current = setTimeout(() => {
      if (!pinned && !popoverRef.current?.contains(document.activeElement) && document.activeElement !== triggerRef.current) setOpen(false);
    }, 220);
  };
  const close = () => { cancelClose(); setOpen(false); setPinned(false); };

  useLayoutEffect(() => {
    const popover = popoverRef.current;
    const trigger = triggerRef.current;
    if (!popover || !trigger || !open) return;
    popover.setAttribute('popover', 'manual');
    popover.showPopover();
    const position = () => {
      const anchor = trigger.getBoundingClientRect();
      const bounds = popover.getBoundingClientRect();
      const gap = 8;
      const left = Math.max(8, Math.min(window.innerWidth - bounds.width - 8, anchor.right - bounds.width));
      const above = anchor.top - bounds.height - gap;
      const top = above >= 8 ? above : Math.min(window.innerHeight - bounds.height - 8, anchor.bottom + gap);
      popover.style.left = `${left}px`;
      popover.style.top = `${Math.max(8, top)}px`;
    };
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      if (popover.matches(':popover-open')) popover.hidePopover();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
      suppressFocusOpen.current = true;
      triggerRef.current?.focus();
      suppressFocusOpen.current = false;
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!popoverRef.current?.contains(target) && !triggerRef.current?.contains(target)) close();
    };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open]);
  useEffect(() => () => cancelClose(), []);

  return <>
    <button ref={triggerRef} type="button" className="feishu-guide-trigger" aria-label={`查看${title}视频`}
      aria-expanded={open} aria-controls={id} aria-haspopup="dialog"
      onMouseEnter={() => { cancelClose(); setOpen(true); }} onMouseLeave={closeLater}
      onFocus={() => { if (!suppressFocusOpen.current) { cancelClose(); setOpen(true); } }} onBlur={closeLater}
      onClick={() => { cancelClose(); if (pinned) close(); else { setPinned(true); setOpen(true); } }}>
      <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.25" /><path d="M6.55 6.1a1.55 1.55 0 1 1 2.26 1.38c-.56.29-.81.62-.81 1.25M8 11.35h.01" /></svg>
    </button>
    {open && <div ref={popoverRef} id={id} className="feishu-guide-popover" role="dialog" aria-label={`${title}操作演示`}
      onMouseEnter={cancelClose} onMouseLeave={closeLater} onFocus={cancelClose} onBlur={closeLater}>
      <div className="feishu-guide-heading"><strong>{title}</strong><button type="button" aria-label="关闭操作演示" onClick={close}>×</button></div>
      <video src={videoSrc} autoPlay muted loop playsInline controls preload="metadata"
        aria-label={`${title}的视频演示`}>当前环境无法播放操作视频，请参考下方文字说明。</video>
      <p>{description}</p>
    </div>}
  </>;
}
