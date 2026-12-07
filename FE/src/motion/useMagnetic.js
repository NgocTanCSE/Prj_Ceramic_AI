import { useCallback, useEffect, useRef } from 'react';

function motionAllowed() {
  if (typeof window === 'undefined') return false;
  if (!window.matchMedia) return true;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if (window.matchMedia('(hover: none)').matches) return false;
  return true;
}

/**
 * Pulls an element toward the pointer within `max` pixels, then springs back.
 * Pointer-only: disabled for touch devices and reduced-motion users.
 */
export function useMagnetic(options = {}) {
  const ref = useRef(null);
  const { strength = 0.22, max = 8, scale = 1.01 } = options;

  const reset = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.transform = '';
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el || !motionAllowed()) return undefined;

    let frame = 0;
    let tx = 0;
    let ty = 0;

    const apply = () => {
      frame = 0;
      el.style.transform = tx === 0 && ty === 0
        ? ''
        : `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${scale})`;
    };

    const onMove = (event) => {
      const rect = el.getBoundingClientRect();
      const offsetX = event.clientX - (rect.left + rect.width / 2);
      const offsetY = event.clientY - (rect.top + rect.height / 2);
      tx = Math.max(-max, Math.min(max, offsetX * strength));
      ty = Math.max(-max, Math.min(max, offsetY * strength));
      if (!frame) frame = requestAnimationFrame(apply);
    };

    const onLeave = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      tx = 0;
      ty = 0;
      reset();
    };

    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('blur', onLeave);

    return () => {
      if (frame) cancelAnimationFrame(frame);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('blur', onLeave);
      el.style.transform = '';
    };
  }, [strength, max, scale, reset]);

  return ref;
}

export default useMagnetic;
