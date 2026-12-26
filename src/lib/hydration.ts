/** Marca o esqueleto que vem no HTML do servidor (`AppLoading`). */
export const SERVER_SKELETON_ID = "a-carregar";

/** Limite da espera: se a hidratação falhar, segue-se na mesma. */
const MAX_WAIT_MS = 2_000;

let hydrated = false;
let waiting: Array<() => void> = [];

/** Chamado pelo esqueleto quando o React já tomou conta dele. */
export function markHydrated(): void {
  hydrated = true;
  for (const resume of waiting) resume();
  waiting = [];
}

/**
 * Espera que o React hidrate o esqueleto do servidor. Um redirecionamento antes
 * disso troca a rota a meio da hidratação e o router falha (React #520: lê
 * `routeId` de uma rota que já não existe). Fora da primeira carga não espera.
 */
export function whenHydrated(): Promise<void> {
  if (hydrated || !document.getElementById(SERVER_SKELETON_ID)) return Promise.resolve();
  return new Promise((resolve) => {
    waiting.push(resolve);
    window.setTimeout(resolve, MAX_WAIT_MS);
  });
}
