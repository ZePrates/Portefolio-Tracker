/**
 * Corre o corpo real de uma server function num teste, sem HTTP nem sessão:
 *
 *   vi.mock("@tanstack/react-start", async () => (await import("./test-support/server-fn")).reactStartMock);
 *   await callFn(buyAsset, { assetId, … }, db);
 *
 * O `validator` (zod) da função corre como em produção.
 */
import type { FakeSupabase } from "./fake-supabase";

export const TEST_USER = "00000000-0000-4000-8000-000000000001";

type Handler = (input: { data: unknown; context: unknown }) => unknown;

function createServerFn() {
  let parse = (input: unknown) => input;
  const builder = {
    middleware: () => builder,
    validator: (fn: (input: unknown) => unknown) => {
      parse = fn;
      return builder;
    },
    handler:
      (fn: Handler) =>
      async ({ data, context }: { data: unknown; context: unknown }) =>
        fn({ data: parse(data), context }),
  };
  return builder;
}

export const reactStartMock = {
  createServerFn,
  createMiddleware: () => ({ server: () => ({}), client: () => ({}) }),
};

export async function callFn<F extends (...args: never[]) => Promise<unknown>>(
  fn: F,
  data: unknown,
  db: FakeSupabase,
): Promise<Awaited<ReturnType<F>>> {
  const run = fn as unknown as (input: unknown) => Promise<Awaited<ReturnType<F>>>;
  return run({ data, context: { supabase: db, userId: TEST_USER } });
}
