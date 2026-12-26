import { onlineManager, QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { RouteError } from "@/components/route-error";
import { shouldRefreshOnReturn } from "@/lib/connection";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // Dados da carteira só mudam por ação do utilizador (que invalida as
        // queries) ou por sincronização explícita: evita refetch em cada foco/montagem.
        staleTime: 60_000,
        // Ao voltar à app só se relê o que tem mais de 5 minutos.
        refetchOnWindowFocus: (query) => shouldRefreshOnReturn(query.state.dataUpdatedAt),
        // Sem rede, o modo por omissão deixa a query em pausa, sem erro nem dados, e as
        // páginas mostravam "portefólio vazio". Assim falha e aparece o erro com "Tentar de novo".
        networkMode: "always",
        refetchOnReconnect: true,
        // Sem rede mantém os últimos valores (com o aviso "Sem ligação") em vez de os trocar por um erro.
        refetchOnMount: () => onlineManager.isOnline(),
        retry: 1,
      },
      // Uma gravação sem rede falha logo: em pausa, seria enviada mais tarde sem aviso.
      mutations: { networkMode: "always" },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Carrega o código da página ao passar o rato/tocar no link (as rotas não têm
    // loaders: os dados continuam a vir do React Query, com o seu staleTime).
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    // Um erro numa página fica dentro dela: a navegação continua disponível.
    defaultErrorComponent: RouteError,
  });

  return router;
};
