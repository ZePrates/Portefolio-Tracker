import { ChartColumn } from "lucide-react";
import { cn } from "@/lib/utils";

/** Símbolo da app: gráfico de barras sobre dourado, igual aos ícones em `public/`. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("grid shrink-0 place-items-center rounded-lg bg-mark", className)}
    >
      <ChartColumn className="h-[55%] w-[55%] text-mark-foreground" />
    </span>
  );
}
