import { useEffect, useRef, type ReactNode } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SlidingThumb } from "@/components/ui/sliding-thumb";
import { cn } from "@/lib/utils";

export interface PageTab<T extends string> {
  id: T;
  label: string;
  content: ReactNode;
}

/**
 * Separadores de uma página (Radix: setas, Home/End, `role="tablist"`).
 * Só o separador ativo é montado, por isso as queries dos outros não correm.
 * O separador ativo vive no URL (`?tab=`), para os links e o "voltar" funcionarem.
 */
export function PageTabs<T extends string>({
  value,
  onChange,
  tabs,
  label,
  className,
}: {
  value: T;
  onChange: (tab: T) => void;
  tabs: PageTab<T>[];
  /** Nome do grupo de separadores para leitores de ecrã. */
  label: string;
  className?: string;
}) {
  // Com um separador vindo do URL (?tab=), a faixa podia abrir com ele fora do ecrã.
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const active = strip?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
    if (!strip || !active) return;
    const a = active.getBoundingClientRect();
    const s = strip.getBoundingClientRect();
    if (a.left < s.left || a.right > s.right) {
      strip.scrollLeft += a.left - s.left - (s.width - a.width) / 2;
    }
  }, [value]);

  return (
    <Tabs
      value={value}
      onValueChange={(v) => onChange(v as T)}
      className={cn("space-y-5", className)}
    >
      <div ref={stripRef} className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
        <TabsList aria-label={label} className="relative h-auto gap-1 rounded-xl bg-secondary p-1">
          <SlidingThumb className="rounded-lg bg-card shadow-sm" />
          {tabs.map((t) => (
            <TabsTrigger
              key={t.id}
              value={t.id}
              className="relative z-10 min-h-11 rounded-lg px-3.5 data-[state=active]:bg-transparent data-[state=active]:shadow-none lg:min-h-9"
            >
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {tabs.map((t) => (
        <TabsContent key={t.id} value={t.id} className="mt-0 space-y-6">
          {t.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
