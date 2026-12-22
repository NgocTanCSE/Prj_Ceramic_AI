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
import { findScrollParent } from './scrollParent';

const REVEAL_SELECTOR = '.reveal, .mask-reveal';
const TRIGGER_RATIO = 0.92;

function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// One IntersectionObserver + one scroll sweep per scroll root, shared by every screen.
const controllers = new Map();

function revealNow(node) {
  node.classList.add('reveal-in');
}

function applyDelay(node, index, stagger, baseDelay) {
  const step = node.dataset.revealStep;
  if (step !== undefined && step !== '') {
    node.style.setProperty('--reveal-delay', `${baseDelay + Number(step) * stagger}ms`);
  } else if (stagger > 0) {
    node.style.setProperty('--reveal-delay', `${baseDelay + Math.min(index, 8) * stagger}ms`);
  }
}

function makeController(root, scroller) {
  const callbacks = new Map();
  const pending = new Set();
  let frame = 0;

  const settle = (node) => {
    const callback = callbacks.get(node);
    callbacks.delete(node);
    pending.delete(node);
    observer.unobserve(node);
    if (callback) callback();
  };

  const sweep = () => {
    frame = 0;
    if (pending.size === 0) return;
    const viewport = window.innerHeight || 0;
    for (const node of [...pending]) {
      const rect = node.getBoundingClientRect();
      if (rect.top < viewport * TRIGGER_RATIO) settle(node);
    }
  };

  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(sweep);
  };

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) settle(entry.target);
      }
    },
    { root, rootMargin: '0px 0px -8% 0px', threshold: 0.08 }
  );

  const listenTarget = scroller || window;
  listenTarget.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });

  return {
    callbacks,
    pending,
    track(node, index, stagger, baseDelay) {
      applyDelay(node, index, stagger, baseDelay);
      callbacks.set(node, () => revealNow(node));
      pending.add(node);
      observer.observe(node);
    },
    untrack(node) {
      callbacks.delete(node);
      pending.delete(node);
      observer.unobserve(node);
    },
    destroy() {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      callbacks.clear();
      pending.clear();
      listenTarget.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    },
  };
}

function getController(root, scroller) {
  const cached = controllers.get(scroller);
  if (cached) return cached;
  const controller = makeController(root, scroller);
  controllers.set(scroller, controller);
  return controller;
}

/**
 * Reveals `.reveal` / `.mask-reveal` nodes as they scroll into view.
 * `stagger` writes --reveal-delay per node so CSS owns the transition timing.
 */
export function useReveal(options = {}, deps = []) {
  const ref = useRef(null);
  const { root = null, selector = REVEAL_SELECTOR, stagger = 0, baseDelay = 0 } = options;

  useEffect(() => {
    const container = ref.current;
    if (!container) return undefined;

    const nodes = [
      ...(container.matches(selector) ? [container] : []),
      ...container.querySelectorAll(selector),
    ].filter((node) => !node.classList.contains('reveal-in'));

    if (nodes.length === 0) return undefined;

    if (prefersReducedMotion()) {
      nodes.forEach(revealNow);
      return undefined;
    }

    const scroller = findScrollParent(container);
    const controller = getController(root, scroller);
    const viewport = window.innerHeight || 0;

    nodes.forEach((node, index) => {
      // Already in view at mount: reveal immediately, still honouring the
      // per-node stagger so first-fold content cascades instead of popping.
      if (node.getBoundingClientRect().top < viewport * TRIGGER_RATIO) {
        applyDelay(node, index, stagger, baseDelay);
        revealNow(node);
        return;
      }
      controller.track(node, index, stagger, baseDelay);
    });

    return () => {
      nodes.forEach((node) => controller.untrack(node));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, selector, stagger, baseDelay, ...deps]);

  return ref;
}

export default useReveal;
