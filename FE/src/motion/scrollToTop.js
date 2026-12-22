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

/**
 * Scroll helpers that work with the Lenis wrapper owned by AppShell.
 * Screens use these so programmatic scrolls stay in sync with smooth scroll.
 */
let lenisInstance = null;

function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function registerLenis(instance) {
  lenisInstance = instance || null;
}

export function scrollToTop({ immediate = true } = {}) {
  if (typeof window === 'undefined') return;
  const main = document.querySelector('main');

  if (lenisInstance) {
    lenisInstance.scrollTo(0, { immediate: immediate || prefersReducedMotion() });
    return;
  }

  const behavior = immediate || prefersReducedMotion() ? 'auto' : 'smooth';
  if (main) {
    if (typeof main.scrollTo === 'function') main.scrollTo({ top: 0, behavior });
    else main.scrollTop = 0;
  } else {
    window.scrollTo({ top: 0, behavior });
  }
}

export default scrollToTop;
