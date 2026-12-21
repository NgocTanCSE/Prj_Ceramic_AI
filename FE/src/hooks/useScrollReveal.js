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

import { useEffect } from 'react';

// Shared observers: one per scroll root keeps many revealed nodes cheap.
const observers = new Map();
const handlers = new WeakMap();

function getObserver(root) {
  const cached = observers.get(root);
  if (cached) return cached;

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const handler = handlers.get(entry.target);
        handlers.delete(entry.target);
        observer.unobserve(entry.target);
        if (handler) handler();
      }
    },
    { root, rootMargin: '0px 0px -8% 0px', threshold: 0.08 }
  );

  observers.set(root, observer);
  return observer;
}

/**
 * Adds `is-visible` to every `.scroll-reveal` node inside `containerRef`
 * once it enters the viewport.
 */
export function useScrollReveal(containerRef, deps = []) {
  useEffect(() => {
    const root = containerRef?.current || null;
    const elements = root
      ? root.querySelectorAll('.scroll-reveal')
      : document.querySelectorAll('.scroll-reveal');

    if (!elements || elements.length === 0) return undefined;

    const observer = getObserver(root);
    const pending = [];

    elements.forEach((el) => {
      if (el.classList.contains('is-visible')) return;
      handlers.set(el, () => el.classList.add('is-visible'));
      observer.observe(el);
      pending.push(el);
    });

    return () => {
      pending.forEach((el) => {
        observer.unobserve(el);
        handlers.delete(el);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, ...deps]);
}

export default useScrollReveal;
