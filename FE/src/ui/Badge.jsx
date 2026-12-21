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
 * Status / count / tag badge.
 * Variants: primary | secondary | outline | soft | success
 * Sizes: xs | sm | md  ·  Shapes: rounded | pill | square
 */
export default function Badge({
  children,
  variant = 'primary',
  size = 'md',
  shape = 'rounded',
  className = '',
}) {
  const variantClasses = {
    primary: 'bg-ceramic-terracotta text-ceramic-paper',
    secondary: 'bg-ceramic-terracotta text-ceramic-paper',
    outline: 'border border-ceramic-border bg-transparent text-ceramic-slate',
    soft: 'bg-ceramic-cream text-ceramic-slate',
    success: 'bg-ceramic-terracotta text-ceramic-paper',
  };

  const sizeClasses = {
    xs: 'px-2 py-0.5 text-[9px] font-bold',
    sm: 'px-2.5 py-0.5 text-[10px] font-bold',
    md: 'px-3 py-1 text-xs font-bold',
  };

  const shapeClasses = {
    rounded: 'rounded-md',
    pill: 'rounded-full',
    square: 'rounded-sm',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 font-semibold',
        variantClasses[variant],
        sizeClasses[size],
        shapeClasses[shape],
        className
      )}
    >
      {children}
    </span>
  );
}
