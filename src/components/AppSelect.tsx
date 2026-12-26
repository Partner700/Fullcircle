import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '../lib/utils';

export type AppSelectOption = {
  value: string;
  label: string;
  description?: string;
};

export function AppSelect({
  value,
  options,
  onChange,
  placeholder = 'Select',
  ariaLabel,
  className,
  buttonClassName,
  disabled = false,
  searchable = false,
  searchPlaceholder = 'Search players',
  emptyText = 'No players found.',
}: {
  value: string;
  options: AppSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  buttonClassName?: string;
  disabled?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [menuRect, setMenuRect] = useState<{ left: number; top: number; width: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const selected = useMemo(() => options.find((option) => option.value === value), [options, value]);
  const matches=useMemo(()=>options.filter(option=>!searchable||option.label.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().includes(search.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase())),[options,searchable,search]);

  const updateMenuRect = () => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    setMenuRect({
      left: Math.max(12, Math.min(rect.left, window.innerWidth - rect.width - 12)),
      top: Math.max(12, Math.min(rect.bottom + 7, window.innerHeight - 300)),
      width: rect.width,
    });
  };

  useEffect(() => {
    if (!open) return;
    updateMenuRect();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (rootRef.current?.closest('dialog[open]')) event.preventDefault();
      setOpen(false);
    };
    const onReposition = () => updateMenuRect();
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open]);

  const menu = open && menuRect ? (
    <div
      ref={menuRef}
      style={{ left: menuRect.left, top: menuRect.top, width: menuRect.width }}
      className="fixed z-[2147483646] max-h-72 overflow-y-auto rounded-2xl border border-border-bright bg-surface/95 p-1.5 shadow-2xl backdrop-blur-xl animate-scale-in"
    >
      {searchable && <input autoFocus className="input-field mb-1 text-sm" aria-label={`Search ${ariaLabel || 'options'}`} placeholder={searchPlaceholder} value={search} onChange={(event) => setSearch(event.target.value)} />}
      <div role="listbox" aria-label={ariaLabel}>
      {(searchable?matches.slice(0,200):matches).map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="option"
            aria-selected={active}
            title={option.label}
            onClick={() => {
              onChange(option.value);
              setOpen(false);
            }}
            className={cn(
              'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
              active ? 'bg-peri-soft text-ink' : 'text-stone hover:bg-surface-2 hover:text-ink',
            )}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold">{option.label}</span>
              {option.description && <span className="mt-0.5 block text-xs text-stone">{option.description}</span>}
            </span>
            <span className={cn('flex h-5 w-5 items-center justify-center rounded-full border', active ? 'border-peri bg-peri text-navy' : 'border-border-bright')}>
              {active && <Check size={12} />}
            </span>
          </button>
        );
      })}
      {searchable && matches.length>200 && <p className="px-3 py-2 text-xs text-stone">Search to narrow {matches.length.toLocaleString()} results.</p>}
      {searchable && !matches.length && <p className="px-3 py-2 text-sm text-stone">{emptyText}</p>}
      </div>
    </div>
  ) : null;

  return (
    <>
    <div ref={rootRef} className={cn('relative', className)}>
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        title={selected?.label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          setSearch('');
          updateMenuRect();
          setOpen((value) => !value);
        }}
        className={cn(
          'input-field flex min-h-[2.9rem] w-full items-center justify-between gap-3 text-left',
          'shadow-[inset_0_1px_0_color-mix(in_srgb,var(--color-peri)_18%,transparent),0_7px_18px_rgba(7,15,29,0.12)]',
          disabled && 'cursor-not-allowed opacity-55',
          buttonClassName,
        )}
      >
        <span className={cn('min-w-0 flex-1 truncate', !selected && 'text-stone-dim')}>
          {selected?.label || placeholder}
        </span>
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl bg-peri-soft text-peri">
          <ChevronDown size={16} className={cn('transition-transform', open && 'rotate-180')} />
        </span>
      </button>
    </div>
    {typeof document === 'undefined' ? menu : menu && createPortal(
      menu,
      rootRef.current?.closest('dialog[open]') ?? document.body,
    )}
    </>
  );
}

