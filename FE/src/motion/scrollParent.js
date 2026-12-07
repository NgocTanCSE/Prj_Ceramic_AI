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
