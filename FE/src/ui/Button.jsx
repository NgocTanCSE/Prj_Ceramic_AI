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

import React from 'react';
import { cn } from '../lib/utils';

/**
 * Shared Button primitive.
 * Variants: primary | secondary | accent | ghost | destructive
 * Sizes: sm | md | lg
 */
export default function Button({
  children,
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  className,
  disabled = false,
  ariaLabel,
  onClick,
  type = 'button',
  ...rest
}) {
  const baseClasses =
    'inline-flex items-center justify-center font-medium rounded-none md:rounded-sm transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 disabled:opacity-40 disabled:cursor-not-allowed text-xs tracking-wide select-none active:scale-[0.97] disabled:active:scale-100';

  const variantClasses = {
    primary: 'bg-ceramic-terracotta text-ceramic-paper hover:bg-ceramic-terracotta/90 border border-ceramic-terracotta',
    secondary: 'bg-ceramic-paper text-ceramic-charcoal border border-ceramic-border hover:border-ceramic-terracotta hover:bg-ceramic-cream',
    accent: 'bg-ceramic-terracotta text-ceramic-paper hover:bg-ceramic-terracotta/90 border border-ceramic-terracotta',
    ghost: 'text-ceramic-slate hover:text-ceramic-charcoal hover:bg-ceramic-cream',
    destructive: 'bg-state-error text-ceramic-paper hover:bg-state-error/90 border border-state-error',
  };

  const sizeClasses = {
    sm: 'px-3.5 py-2 text-xs',
    md: 'px-5 py-3 text-sm',
    lg: 'px-7 py-3.5 text-sm',
  };

  return (
    <button
      type={type}
      className={cn(
        baseClasses,
        variantClasses[variant],
        sizeClasses[size],
        fullWidth && 'w-full',
        className
      )}
      disabled={disabled}
      aria-label={ariaLabel}
      onClick={onClick}
      {...rest}
    >
      {children}
    </button>
  );
}
