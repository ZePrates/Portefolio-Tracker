import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // Dados da carteira só mudam por ação do utilizador (que invalida as
        // queries) ou por sincronização explícita: evita refetch em cada foco/montagem.
        staleTime: 60_000,
        refetchOnWindowFocus: false,
        retry: 1,
      },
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
  });

  return router;
};
