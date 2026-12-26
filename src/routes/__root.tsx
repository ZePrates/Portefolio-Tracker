import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";

import appCss from "../styles.css?url";
import textFont from "../assets/fonts/figtree-latin-wght-normal.woff2?url";
import { supabase } from "@/integrations/supabase/client";
import { Toaster } from "sonner";
import { RouteError } from "@/components/route-error";
import { THEME_INIT_SCRIPT, ThemeProvider, useTheme } from "@/components/theme";
import { authAction } from "@/lib/connection";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Página não encontrada</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          A página que procuras não existe ou mudou de sítio.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Ir para o início
          </Link>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content:
          "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content",
      },
      { title: "Portefólio Tracker" },
      {
        name: "description",
        content:
          "Gere e analisa o teu portefólio de investimentos: ETFs, REITs, ações, metais preciosos, P2P e dividendos.",
      },
      { property: "og:title", content: "Portefólio Tracker" },
      {
        property: "og:description",
        content:
          "Gere e analisa o teu portefólio de investimentos: ETFs, REITs, ações, metais preciosos, P2P e dividendos.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      // `theme-color` é posto pelo script do tema: segue a escolha feita na app, não a do sistema.
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "Portefólio" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      // Pedida logo com o CSS: sem isto só começa depois de haver texto no ecrã.
      {
        rel: "preload",
        href: textFont,
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      { rel: "icon", href: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/manifest.webmanifest" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: RouteError,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-PT" className="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function ThemedToaster() {
  const { resolved } = useTheme();
  return <Toaster theme={resolved} position="bottom-right" />;
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();

  const lastUserId = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      const userId = session?.user?.id ?? null;
      const action = authAction(event, userId, lastUserId.current);
      lastUserId.current = userId;
      if (action === "none") return;
      if (action === "clear") queryClient.clear();
      else void queryClient.invalidateQueries();
      void router.invalidate();
    });
    return () => sub.subscription.unsubscribe();
  }, [router, queryClient]);

  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
        <Outlet />
        <ThemedToaster />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
