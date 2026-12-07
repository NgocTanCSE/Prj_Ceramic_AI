import { useEffect, useRef, useState } from 'react';

function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const easeOut = (t) => 1 - Math.pow(1 - t, 3);

/**
 * Animates a number from its previous value to `target` with rAF.
 * Returns the target instantly when the user prefers reduced motion.
 */
export function useCountUp(target, { duration = 900, enabled = true } = {}) {
  const value = Number.isFinite(target) ? target : 0;
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);
  const frameRef = useRef(0);

  useEffect(() => {
    if (!enabled || prefersReducedMotion() || duration <= 0) {
      fromRef.current = value;
      setDisplay(value);
      return undefined;
    }

    const from = fromRef.current;
    if (from === value) return undefined;

    const start = performance.now();
    const step = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const next = from + (value - from) * easeOut(progress);
      setDisplay(progress === 1 ? value : Math.round(next));
      if (progress < 1) {
        frameRef.current = requestAnimationFrame(step);
      } else {
        fromRef.current = value;
      }
    };

    frameRef.current = requestAnimationFrame(step);

    return () => {
      cancelAnimationFrame(frameRef.current);
      fromRef.current = value;
    };
  }, [value, duration, enabled]);

  return display;
}

export default useCountUp;
