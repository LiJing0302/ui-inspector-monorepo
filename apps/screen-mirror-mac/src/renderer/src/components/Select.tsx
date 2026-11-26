import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import './Select.css';

export interface SelectOption { value: string; label: string; disabled?: boolean }
interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  title?: string;
}

/** Shared custom select. The top-layer menu avoids clipping in dialogs and scroll panels. */
export default function Select({ value, options, onChange, label, disabled, placeholder, className = '', title }: SelectProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const listId = useId();
  const enabled = options.map((option, index) => option.disabled ? -1 : index).filter(index => index >= 0);
  const selected = options.find(option => option.value === value);
  const show = () => {
    const current = options.findIndex(option => option.value === value && !option.disabled);
    setActive(current >= 0 ? current : enabled[0] ?? -1);
    setOpen(true);
  };
  const choose = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    setOpen(false);
    onChange(option.value);
  };
  useLayoutEffect(() => {
    const element = menu.current;
    const anchor = trigger.current;
    if (!open || !element || !anchor) return;
    element.setAttribute('popover', 'manual');
    element.showPopover();
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const desired = Math.min(180, element.scrollHeight);
      const below = window.innerHeight - rect.bottom - 8;
      const above = rect.top - 8;
      const down = below >= desired + 5 || below >= above;
      const available = Math.max(0, (down ? below : above) - 5);
      element.style.width = `${Math.min(Math.max(rect.width, 120), window.innerWidth - 16)}px`;
      element.style.maxHeight = `${Math.min(180, available)}px`;
      element.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - element.offsetWidth - 8))}px`;
      element.style.top = `${down ? rect.bottom + 5 : Math.max(8, rect.top - element.offsetHeight - 5)}px`;
    };
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      if (element.matches(':popover-open')) element.hidePopover();
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!trigger.current?.contains(target) && !menu.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [open]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  useEffect(() => { if (open && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, listId, open]);
  return <div className={`platform-select ${className}`}>
    <button ref={trigger} type="button" className="platform-select-trigger" role="combobox" aria-label={label} title={title}
      aria-expanded={open} aria-controls={open ? listId : undefined} aria-haspopup="listbox"
      aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined} disabled={disabled}
      onClick={() => open ? setOpen(false) : show()}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
        else if (event.key === 'Tab') setOpen(false);
        else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          if (!open) show();
          else if (enabled.length) setActive(enabled[(enabled.indexOf(active) + (event.key === 'ArrowDown' ? 1 : enabled.length - 1)) % enabled.length]);
        } else if (open && (event.key === 'Home' || event.key === 'End')) {
          event.preventDefault(); setActive(event.key === 'Home' ? enabled[0] ?? -1 : enabled[enabled.length - 1] ?? -1);
        } else if (open && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); choose(active); }
      }}>
      <span className="platform-select-value">{selected?.label ?? placeholder ?? ''}</span>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
    </button>
    {open && <div ref={menu} id={listId} className="platform-select-menu" role="listbox" aria-label={label}>
      {options.map((option, index) => <div key={option.value} id={`${listId}-${index}`} role="option" aria-selected={option.value === value} aria-disabled={option.disabled || undefined}
        className={`platform-select-option${index === active ? ' active' : ''}${option.value === value ? ' selected' : ''}${option.disabled ? ' disabled' : ''}`}
        onMouseMove={() => { if (!option.disabled) setActive(index); }} onPointerDown={event => event.preventDefault()} onClick={() => choose(index)}>
        <span>{option.label}</span>{option.value === value && <span aria-hidden="true">✓</span>}
      </div>)}
    </div>}
  </div>;
}
