import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Peças comuns da ficha de uma posição. */
export function Stat({
  label,
  value,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-background/50 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("num mt-1 break-words text-sm font-medium", className)}>{value}</p>
    </div>
  );
}

export function Row({
  label,
  value,
  className,
}: {
  label: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("num shrink-0 text-right font-medium", className)}>{value}</span>
    </div>
  );
}
