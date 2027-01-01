import { useEffect, useRef, useState } from "react";

const DURATION_MS = 700;

/**
 * Número que corre de `from` até `value` ao montar e, depois, do valor anterior
 * até ao novo. Com "reduzir movimento" mostra logo o valor final.
 */
export function useCountUp(value: number, from: number): number {
  const [shown, setShown] = useState(from);
  const current = useRef(from);

  useEffect(() => {
    const start = current.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || start === value) {
      current.current = value;
      setShown(value);
      return;
    }
    let frame = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - t0) / DURATION_MS));
      const eased = 1 - (1 - t) ** 3;
      current.current = t === 1 ? value : start + (value - start) * eased;
      setShown(current.current);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return shown;
}
