import { useEffect } from "react";
import { createFileRoute, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { AppSidebar } from "@/components/app-sidebar";
import { PrivateModeProvider } from "@/components/private-mode";
import { ConfirmProvider } from "@/components/ui-bits";
import { AppLoading, OfflineNotice } from "@/components/app-loading";
import { AppShellProvider } from "@/components/app-shell";
import { AssistantPanel } from "@/components/assistant-panel";
import { ALL_NAV } from "@/components/nav-config";
import { isConnectionError } from "@/lib/connection";
import { todayLisbon } from "@/lib/dates";
import { whenHydrated } from "@/lib/hydration";
import { listAssets } from "@/lib/portfolio.functions";
import { ensureDailySnapshot } from "@/lib/snapshots.functions";
import { syncPriceHistoryFn } from "@/lib/price-history.functions";
import { invalidatePortfolio } from "@/lib/portfolio-queries";

/** Dia (Lisboa) da última tentativa de fotografia: uma por dia, mesmo com a app sempre aberta. */
let dailySnapshotDay: string | null = null;

/** Espera depois de abrir, para não competir com os dados da primeira página. */
const PRELOAD_DELAY_MS = 5_000;

/**
 * Carrega o código das outras páginas com a app já aberta: no telemóvel não há
 * «passar o rato», e sem isto mudar de página sem rede fechava a app com o erro
 * do browser. Respeita a poupança de dados e as ligações lentas.
 */
function usePagePreload() {
  const router = useRouter();
  const queryClient = useQueryClient();
  useEffect(() => {
    const { connection } = navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    };
    if (connection?.saveData || (connection?.effectiveType ?? "4g") !== "4g") return;
    let cancelled = false;
    let timer = 0;
    const preload = async () => {
      // Os dados da página aberta primeiro.
      if (queryClient.isFetching() > 0) {
        timer = window.setTimeout(() => void preload(), 1_000);
        return;
      }
      for (const { to } of ALL_NAV) {
        if (cancelled || !navigator.onLine) return;
        await router.preloadRoute({ to }).catch(() => undefined);
      }
    };
    timer = window.setTimeout(() => void preload(), PRELOAD_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [router, queryClient]);
}

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  pendingComponent: AppLoading,
  beforeLoad: async ({ context }) => {
    // Sessão local (sem ida ao servidor em cada navegação); o token é validado
    // no servidor por cada server function (requireSupabaseAuth).
    const { data, error } = await supabase.auth.getSession();
    // Falha de rede ao renovar a sessão: não é preciso voltar a entrar, só tentar de novo.
    if (error && isConnectionError(error)) throw error;
    const user = data.session?.user;
    if (error || !user) {
      await whenHydrated();
      throw redirect({ to: "/auth" });
    }
    // Usados em quase todas as páginas: pedem-se já, enquanto o código da página carrega.
    if (!context.queryClient.getQueryState(["assets"])) {
      void context.queryClient.prefetchQuery({
        queryKey: ["assets"],
        queryFn: () => listAssets(),
      });
    }
    return { user };
  },
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  usePagePreload();
  const snapshotFn = useServerFn(ensureDailySnapshot);
  const priceHistoryFn = useServerFn(syncPriceHistoryFn);
  const queryClient = useQueryClient();
  useEffect(() => {
    const run = () => {
      const today = todayLisbon();
      if (document.visibilityState === "hidden" || dailySnapshotDay === today) return;
      dailySnapshotDay = today;
      snapshotFn()
        .then((r) => {
          // Cotações novas mudam valores em toda a app; só a fotografia, só os gráficos.
          if (r.pricesUpdated > 0) void invalidatePortfolio(queryClient);
          else if (r.created)
            void queryClient.invalidateQueries({ queryKey: ["portfolio-snapshots"] });
        })
        .catch(() => {
          // Best-effort: a fotografia diária nunca bloqueia a app.
        })
        // Depois da fotografia: completa os fechos diários (tendências e mapa de calor).
        .then(() => priceHistoryFn())
        .then((r) => {
          if (r && r.rows > 0) void queryClient.invalidateQueries({ queryKey: ["price-trends"] });
        })
        .catch(() => {
          // Best-effort: sem fechos novos, as tendências usam os já guardados.
        });
    };
    run();
    // App instalada no telemóvel: fica aberta de um dia para o outro sem recarregar.
    document.addEventListener("visibilitychange", run);
    return () => document.removeEventListener("visibilitychange", run);
  }, [snapshotFn, priceHistoryFn, queryClient]);

  return (
    <PrivateModeProvider>
      <ConfirmProvider>
        <AppShellProvider>
          <a
            href="#conteudo"
            className="sr-only z-[70] rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
          >
            Saltar para o conteúdo
          </a>
          <div className="min-h-screen bg-background">
            <AppSidebar />
            <main id="conteudo" tabIndex={-1} className="outline-none lg:pl-60">
              <div className="mx-auto max-w-[84rem] px-4 pb-28 pt-5 md:px-8 md:py-8 lg:pb-8">
                <OfflineNotice />
                <Outlet />
              </div>
            </main>
          </div>
          <AssistantPanel />
        </AppShellProvider>
      </ConfirmProvider>
    </PrivateModeProvider>
  );
}
