// Copyright (c) 2026 Lê Ngọc Tân (https://github.com/NgocTanCSE)
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import React, { useId } from 'react';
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
    'w-full rounded-sm border bg-ceramic-cream px-4 py-3 text-ceramic-charcoal transition-all duration-200 placeholder-ceramic-slate',
    'focus:outline-none focus:border-ceramic-terracotta focus-visible:ring-2 focus-visible:ring-ceramic-terracotta/40',
    'disabled:cursor-not-allowed disabled:bg-ceramic-cream/50',
    error ? 'border-state-error' : 'border-ceramic-border focus:border-ceramic-terracotta'
  );

  const autoId = useId();
  const inputId = rest.id || autoId;
  const describedBy = error || helperText ? `${inputId}-hint` : undefined;

  return (
    <div className={cn('space-y-1', className)}>
      {label && (
        <label
          htmlFor={inputId}
          className="flex items-center justify-between text-xs font-semibold text-ceramic-slate"
        >
          <span>
            {label}
            {required && <span className="ml-1 text-state-error">*</span>}
          </span>
        </label>
      )}
      <div className="relative">
        <input
          id={inputId}
          type={type}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          disabled={disabled}
          maxLength={maxLength}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          className={inputClasses}
          {...rest}
        />
        {showCount && maxLength && label && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-ceramic-slate">
            {(value || '').length}/{maxLength}
          </span>
        )}
      </div>
      {error && <p id={`${inputId}-hint`} className="animate-slide-down text-[10px] text-state-error" role="alert">{error}</p>}
      {!error && helperText && <p id={`${inputId}-hint`} className="text-[10px] text-ceramic-slate">{helperText}</p>}
    </div>
  );
}
