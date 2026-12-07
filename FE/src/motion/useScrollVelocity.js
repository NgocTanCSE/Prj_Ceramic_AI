import { useEffect, useRef, useState } from 'react';
import { resolveScrollRoot } from './scrollParent';

function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));


/**
 * Smoothed scroll velocity in px per frame, clamped to [-max, max].
 * Useful for very small skew/scale accents driven by scroll speed.
 */
export function useScrollVelocity(options = {}) {
  const {
    max = 26,
    smoothing = 0.12,
    scrollRoot,
    getScrollTop,
    enabled = true,
  } = options;

  const [velocity, setVelocity] = useState(0);
  const velocityRef = useRef(0);

  useEffect(() => {
    if (!enabled || prefersReducedMotion()) return undefined;

    const scroller = resolveScrollRoot(scrollRoot);
    const getTop = typeof getScrollTop === 'function'
      ? getScrollTop
      : () => (scroller ? scroller.scrollTop : window.scrollY);

    let frame = 0;
    let lastTop = getTop();
    let smoothed = 0;
    let idle = 0;

    const tick = () => {
      const top = getTop();
      const raw = clamp(top - lastTop, -max, max);
      lastTop = top;
      smoothed += (raw - smoothed) * smoothing;
      if (Math.abs(smoothed) < 0.05) smoothed = 0;

      if (Math.abs(smoothed - velocityRef.current) > 0.05) {
        velocityRef.current = smoothed;
        setVelocity(Number(smoothed.toFixed(2)));
      }

      idle = raw === 0 && smoothed === 0 ? idle + 1 : 0;
      if (idle > 24) {
        frame = 0;
        return;
      }
      frame = requestAnimationFrame(tick);
    };

    const wake = () => {
      idle = 0;
      if (!frame) frame = requestAnimationFrame(tick);
    };

    const listenTarget = scroller || window;
    listenTarget.addEventListener('scroll', wake, { passive: true });

    return () => {
      if (frame) cancelAnimationFrame(frame);
      listenTarget.removeEventListener('scroll', wake);
      velocityRef.current = 0;
      setVelocity(0);
    };
  }, [max, smoothing, scrollRoot, getScrollTop, enabled]);

  return velocity;
}

export default useScrollVelocity;
