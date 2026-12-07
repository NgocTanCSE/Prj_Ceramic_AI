import React from 'react';
import { cn } from '../lib/utils';

/**
 * Accessible single-choice group.
 * Options take { value, label, description }.
 */
export default function RadioGroup({
  options = [],
  value,
  onChange,
  name = 'radio-group',
  layout = 'vertical',
  className = '',
}) {
  const isHorizontal = layout === 'horizontal';

  return (
    <div
      role="radiogroup"
      aria-label={name}
      className={cn(
        'grid gap-3',
        isHorizontal ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1',
        className
      )}
    >
      {options.map((opt) => {
        const selected = value === opt.value;

        return (
          <label
            key={opt.value}
            className={cn(
              'relative flex cursor-pointer items-center gap-3 rounded-xl border-2 p-4 text-left transition-all duration-200',
              'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ceramic-terracotta has-[:focus-visible]:ring-offset-2',
              selected
                ? 'border-ceramic-terracotta bg-ceramic-paper shadow-card ring-1 ring-ceramic-terracotta/20'
                : 'border-ceramic-border bg-ceramic-cream hover:border-ceramic-terracotta'
            )}
          >
            <input
              type="radio"
              name={name}
              value={opt.value}
              checked={selected}
              onChange={() => onChange(opt.value)}
              className="sr-only"
              aria-describedby={opt.description ? `${opt.value}-desc` : undefined}
            />
            <div className="flex-1">
              <div className={cn('text-sm font-semibold', selected ? 'text-ceramic-charcoal' : 'text-ceramic-slate')}>
                {opt.label}
              </div>
              {opt.description && (
                <p
                  id={opt.description ? `${opt.value}-desc` : undefined}
                  className="mt-0.5 text-[10px] leading-relaxed text-ceramic-slate"
                >
                  {opt.description}
                </p>
              )}
            </div>
            {selected && (
              <div className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-ceramic-terracotta text-ceramic-paper">
                <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor">
                  <path d="M8 2L3.5 6.5L2 5L1 6L3.5 8.5L9 3.5L8 2Z" />
                </svg>
              </div>
            )}
          </label>
        );
      })}
    </div>
  );
}
