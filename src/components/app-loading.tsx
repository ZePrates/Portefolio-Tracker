import { useEffect, useSyncExternalStore } from "react";
import { onlineManager } from "@tanstack/react-query";
import { WifiOff } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { Skeleton } from "@/components/ui/skeleton";
import { markHydrated, SERVER_SKELETON_ID } from "@/lib/hydration";

/**
 * Esqueleto da app, já no HTML do servidor: aparece enquanto o código e a
 * sessão carregam, em vez de um ecrã vazio. Ocupa o lugar da barra lateral
 * (desktop), da barra de topo (telemóvel) e do primeiro cartão.
 */
export function AppLoading() {
  useEffect(markHydrated, []);
  return (
    <div id={SERVER_SKELETON_ID} className="min-h-screen bg-background" aria-busy="true">
      <p role="status" className="sr-only">
        A carregar…
      </p>
      <div
        aria-hidden
        className="fixed inset-y-0 left-0 hidden w-60 space-y-3 border-r border-sidebar-border bg-sidebar px-5 py-6 lg:block"
      >
        <div className="flex items-center gap-3 pb-3">
          <BrandMark className="h-9 w-9" />
          <p className="text-sm font-semibold">Portefólio Tracker</p>
        </div>
        <Skeleton className="h-10 w-full" />
        {["w-28", "w-36", "w-32", "w-40", "w-28", "w-36"].map((w, i) => (
          <Skeleton key={i} className={`h-5 ${w}`} />
        ))}
      </div>
      <div
        aria-hidden
        className="flex h-[57px] items-center gap-2 border-b border-border bg-sidebar px-4 lg:hidden"
      >
        <BrandMark className="h-7 w-7" />
        <p className="text-sm font-semibold">Portefólio Tracker</p>
      </div>
      <div aria-hidden className="lg:pl-60">
        <div className="mx-auto max-w-[84rem] space-y-5 px-4 pt-6 md:px-8 md:py-8">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-64 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

const subscribe = (onChange: () => void) => onlineManager.subscribe(onChange);

/** Aviso de que os valores no ecrã são os últimos carregados. */
export function OfflineNotice() {
  const online = useSyncExternalStore(
    subscribe,
    () => onlineManager.isOnline(),
    () => true,
  );
  if (online) return null;
  return (
    <p
      role="status"
      className="mb-4 flex items-center gap-2 rounded-lg border border-warning/20 bg-warning/[0.08] px-3.5 py-2.5 text-sm"
    >
      <WifiOff aria-hidden className="h-4 w-4 shrink-0 text-warning" />
      Sem ligação. Os valores mostrados são os últimos carregados e podem estar desatualizados.
    </p>
  );
}
