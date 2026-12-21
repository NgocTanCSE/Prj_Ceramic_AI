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
 * Scroll helpers. The app scrolls inside <main> (Lenis wrapper), not the
 * document, so scroll-linked effects must listen to that element.
 */
export function findScrollParent(el) {
  if (typeof window === 'undefined' || !el) return null;
  let node = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    const scrollable = overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
    if (scrollable && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return null;
}

export function resolveScrollRoot(scrollRoot, anchor) {
  if (scrollRoot && scrollRoot.current) return scrollRoot.current;
  if (scrollRoot && typeof scrollRoot.addEventListener === 'function') return scrollRoot;

  const fromAnchor = findScrollParent(anchor);
  if (fromAnchor) return fromAnchor;

  const main = document.querySelector('main');
  if (main && main.scrollHeight > main.clientHeight) return main;
  return null;
}
