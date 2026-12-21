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

import { useEffect, useRef } from 'react';
import { resolveScrollRoot } from './scrollParent';

function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));


/**
 * Translates an element on the Y axis as it moves through the viewport.
 * `strength` is the maximum offset in pixels. Supports a Lenis-style
 * `getScrollTop()` so the effect stays in sync with smooth scroll.
 */
export function useParallax(ref, options = {}) {
  const targetRef = useRef(null);
  const node = ref || targetRef;

  useEffect(() => {
    const el = node.current;
    if (!el || prefersReducedMotion()) return undefined;

    const {
      strength = 28,
      scrollRoot,
      getScrollTop,
      rootMargin = 0,
      enabled = true,
    } = options;

    if (!enabled) return undefined;

    const scroller = resolveScrollRoot(scrollRoot, el);
    const getTop = typeof getScrollTop === 'function'
      ? getScrollTop
      : () => (scroller ? scroller.scrollTop : window.scrollY);

    let frame = 0;
    let lastTop = -1;

    const update = () => {
      frame = 0;
      const top = getTop();
      if (top === lastTop) return;
      lastTop = top;

      const rect = el.getBoundingClientRect();
      const viewport = window.innerHeight;
      if (rect.bottom + rootMargin < 0 || rect.top - rootMargin > viewport) return;

      const progress = clamp((viewport / 2 - (rect.top + rect.height / 2)) / viewport, -1.2, 1.2);
      el.style.transform = `translate3d(0, ${(progress * strength).toFixed(2)}px, 0)`;
    };

    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(update);
    };

    const listenTarget = scroller || window;
    listenTarget.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    schedule();

    return () => {
      if (frame) cancelAnimationFrame(frame);
      listenTarget.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      el.style.transform = '';
    };
  }, [node, options.strength, options.scrollRoot, options.getScrollTop, options.rootMargin, options.enabled]);

  return node;
}

export default useParallax;
