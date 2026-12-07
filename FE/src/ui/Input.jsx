import React from 'react';
import { cn } from '../lib/utils';

export default function Input({
  label,
  type = 'text',
  value,
  onChange,
  placeholder,
  disabled = false,
  required = false,
  error = '',
  helperText = '',
  className = '',
  maxLength,
  showCount = false,
  ...rest
}) {
  const inputClasses = cn(
    'w-full rounded-sm border bg-ceramic-cream px-4 py-3 text-ceramic-charcoal transition-colors duration-200 placeholder-ceramic-slate',
    'focus:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta/40',
    'disabled:cursor-not-allowed disabled:bg-ceramic-cream/50',
    error ? 'border-state-error' : 'border-ceramic-border focus:border-ceramic-terracotta'
  );

  return (
    <div className={cn('space-y-1', className)}>
      {label && (
        <label className="flex items-center justify-between text-xs font-semibold text-ceramic-slate">
          <span>
            {label}
            {required && <span className="ml-1 text-state-error">*</span>}
          </span>
        </label>
      )}
      <div className="relative">
        <input
          type={type}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          disabled={disabled}
          maxLength={maxLength}
          className={inputClasses}
          {...rest}
        />
        {showCount && maxLength && label && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-ceramic-slate">
            {(value || '').length}/{maxLength}
          </span>
        )}
      </div>
      {error && <p className="text-[10px] text-state-error">{error}</p>}
      {!error && helperText && <p className="text-[10px] text-ceramic-slate">{helperText}</p>}
    </div>
  );
}
