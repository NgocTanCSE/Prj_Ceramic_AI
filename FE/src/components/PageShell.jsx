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

const WIDTHS = {
  default: 'max-w-[1440px]',
  wide: 'max-w-[1720px]',
  narrow: 'max-w-3xl',
  prose: 'max-w-2xl',
  full: 'max-w-none',
};

/**
 * Screen-level container. Owns the horizontal rhythm so every screen
 * lines up on the same 1440px editorial grid.
 */
export default function PageShell({
  children,
  className,
  width = 'default',
  as: Tag = 'div',
  ...rest
}) {
  return (
    <Tag
      className={cn(
        'w-full mx-auto px-5 sm:px-8 lg:px-12',
        WIDTHS[width] ?? WIDTHS.default,
        className
      )}
      {...rest}
    >
      {children}
    </Tag>
  );
}

/**
 * Shared screen header: mono eyebrow, serif title, optional dek + actions.
 */
export function PageHeader({
  eyebrow,
  title,
  dek,
  actions,
  level = 2,
  align = 'left',
  className,
  children,
}) {
  const Heading = `h${Math.min(6, Math.max(1, level))}`;
  const centered = align === 'center';

  return (
    <header
      className={cn(
        'flex flex-col gap-4 border-b border-ceramic-border/80 pb-6',
        centered ? 'items-center text-center' : 'md:flex-row md:items-end md:justify-between',
        className
      )}
    >
      <div className={cn('space-y-2', centered ? 'max-w-2xl' : 'max-w-3xl')}>
        {eyebrow && (
          <div className="font-mono text-[11px] uppercase tracking-wider text-ceramic-terracotta">
            {eyebrow}
          </div>
        )}
        {title && (
          <Heading className="font-editorial text-3xl sm:text-4xl font-bold tracking-tight text-ceramic-charcoal">
            {title}
          </Heading>
        )}
        {dek && (
          <p className="text-xs sm:text-sm text-ceramic-slate leading-relaxed">{dek}</p>
        )}
        {children}
      </div>
      {actions && (
        <div className={cn('flex flex-wrap items-center gap-3', centered ? 'justify-center' : 'shrink-0')}>
          {actions}
        </div>
      )}
    </header>
  );
}
