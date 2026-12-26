import { useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { isConnectionError } from "@/lib/connection";

/** Erro de uma página: distingue falta de ligação de um erro da app. */
export function RouteError({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  const offline = isConnectionError(error);
  return (
    <div className="flex min-h-[70dvh] items-center justify-center bg-background px-4">
      <div role="alert" className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          {offline ? "Sem ligação" : "Não foi possível carregar esta página"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {offline
            ? "Não foi possível confirmar a sessão. Continuas com sessão iniciada: verifica a internet e tenta de novo."
            : "Ocorreu um erro do nosso lado. Tenta recarregar ou volta ao início."}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              // O Supabase guarda a falha da renovação durante 1 minuto: com a rede de
              // volta, só recarregar é que repete o pedido.
              if (offline && navigator.onLine) {
                window.location.reload();
                return;
              }
              void router.invalidate();
              reset();
            }}
            className="inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Tentar de novo
          </button>
          {!offline && (
            <a
              href="/"
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
            >
              Ir para o início
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
