import React from 'react';
import { cn } from '../lib/utils';

/**
 * Re-mounts its children when `transitionKey` (or `id`) changes so the
 * CSS page-enter animation replays on every screen switch.
 */
export default function PageTransition({
  children,
  transitionKey,
  id,
  className = '',
  as: Tag = 'div',
}) {
  const key = transitionKey ?? id ?? 'default';

  return (
    <Tag key={key} className={cn('page-enter', className)}>
      {children}
    </Tag>
  );
}
