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
 * Re-mounts its children when `transitionKey` (or `id`) changes so the
 * CSS page-enter animation replays on every screen switch.
 */
export default function PageTransition({
  children,
  transitionKey,
  id,
  className = '',
  variant = 'rise',
  as: Tag = 'div',
}) {
  const key = transitionKey ?? id ?? 'default';
  const enterClass = variant === 'fade' ? 'page-fade-enter' : 'page-enter';

  return (
    <Tag key={key} className={cn(enterClass, className)}>
      {children}
    </Tag>
  );
}
