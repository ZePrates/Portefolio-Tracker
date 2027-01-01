import { CLASS_COLOR } from "@/components/chart-colors";
import type { AssetClass } from "@/lib/portfolio-types";
import { cn } from "@/lib/utils";

/** Símbolo curto: o ticker sem a bolsa, ou as iniciais do nome. */
export function assetMonogram(name: string, ticker: string | null | undefined): string {
  const base = ticker?.split(/[.\-:]/)[0]?.trim();
  if (base) return base.slice(0, 4).toUpperCase();
  const words = name.split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0]![0]! + words.at(-1)![0]! : name.slice(0, 2)).toUpperCase();
}

/** Quadrado com o símbolo do ativo na cor da sua classe (decorativo: o nome vem ao lado). */
export function AssetAvatar({
  name,
  ticker,
  assetClass,
  className,
}: {
  name: string;
  ticker?: string | null;
  assetClass: AssetClass;
  className?: string;
}) {
  const color = CLASS_COLOR[assetClass];
  return (
    <span
      aria-hidden
      className={cn(
        "grid h-10 w-10 shrink-0 place-items-center rounded-lg text-xs font-semibold tracking-tight [font-stretch:80%]",
        className,
      )}
      style={{ background: `color-mix(in oklab, ${color} 22%, var(--color-card))` }}
    >
      {assetMonogram(name, ticker)}
    </span>
  );
}
