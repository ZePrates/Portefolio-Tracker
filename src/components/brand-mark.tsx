import { cn } from "@/lib/utils";

/**
 * Símbolo da app: um azulejo de quatro quartos de círculo, cada um uma parte
 * da carteira. Os ícones em `public/` usam o mesmo desenho.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 64 64" className={cn("shrink-0", className)}>
      <rect width="64" height="64" rx="15" fill="var(--color-brand)" />
      <path d="M31 31V12A19 19 0 0 0 12 31Z" fill="#fff" />
      <path d="M33 31H52V12A19 19 0 0 0 33 31Z" fill="#8fb4ff" />
      <path d="M31 33H12V52A19 19 0 0 0 31 33Z" fill="#8fb4ff" />
      <path d="M33 33V52A19 19 0 0 0 52 33Z" fill="#f0bd3a" />
    </svg>
  );
}
