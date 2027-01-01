import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Fundo da opção ativa num seletor: desliza de uma opção para a outra.
 * Põe-se como primeiro filho de uma lista `relative`; encontra sozinho a opção
 * ativa (`aria-pressed` ou `data-state="active"`). As opções têm de ser `relative`.
 */
export function SlidingThumb({ className }: { className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<{ left: number; top: number; w: number; h: number } | null>(null);

  const measure = () => {
    const active = ref.current?.parentElement?.querySelector<HTMLElement>(
      ':scope > [aria-pressed="true"], :scope > [data-state="active"]',
    );
    if (!active) return setBox(null);
    const next = {
      left: active.offsetLeft,
      top: active.offsetTop,
      w: active.offsetWidth,
      h: active.offsetHeight,
    };
    setBox((b) =>
      b && b.left === next.left && b.top === next.top && b.w === next.w && b.h === next.h
        ? b
        : next,
    );
  };

  // Sem dependências: a opção ativa muda com qualquer render do seletor.
  useIsomorphicLayoutEffect(measure);
  useEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  return (
    <span
      ref={ref}
      aria-hidden
      className={cn(
        "pointer-events-none absolute left-0 top-0 rounded-md bg-accent transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
        !box && "opacity-0",
        className,
      )}
      style={
        box
          ? { width: box.w, height: box.h, transform: `translate(${box.left}px, ${box.top}px)` }
          : undefined
      }
    />
  );
}
