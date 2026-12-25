import { afterEach, describe, expect, it, vi } from "vitest";
import { takeSnapshot, type SB } from "@/lib/snapshots.functions";
import { todayLisbon } from "@/lib/dates";

/** Cliente mínimo: `assets` devolve uma posição e o upsert o erro pedido. */
function fakeDb(opts: { readError?: string; writeError?: string }) {
  const written: Array<Record<string, unknown>> = [];
  const err = (m?: string) => (m ? { message: m } : null);
  const read = {
    select: () => read,
    eq: () => read,
    neq: async () => ({
      data: opts.readError
        ? null
        : [
            {
              class: "etf",
              quantity: 2,
              invested_amount: "150",
              current_value: 200,
              status: "open",
            },
            { class: "p2p", quantity: 0, invested_amount: 50, current_value: 55, status: "open" },
          ],
      error: err(opts.readError),
    }),
  };
  const from = (table: string) =>
    table === "assets"
      ? read
      : {
          upsert: async (rows: Array<Record<string, unknown>>) => {
            if (!opts.writeError) written.push(...rows);
            return { error: err(opts.writeError) };
          },
        };
  return { db: { from } as unknown as SB, written };
}

describe("takeSnapshot", () => {
  afterEach(() => vi.restoreAllMocks());

  it("grava o total e cada classe", async () => {
    const { db, written } = fakeDb({});
    await takeSnapshot(db, "u", todayLisbon());
    expect(written.map((r) => [r["scope"], r["invested_amount"], r["market_value"]])).toEqual([
      ["total", 200, 255],
      ["class:etf", 150, 200],
      ["class:p2p", 50, 55],
    ]);
  });

  it("na tarefa diária uma falha a ler ou a gravar é um erro, não um sucesso", async () => {
    const today = todayLisbon();
    await expect(takeSnapshot(fakeDb({ writeError: "rls" }).db, "u", today)).rejects.toThrow("rls");
    await expect(takeSnapshot(fakeDb({ readError: "jwt" }).db, "u", today)).rejects.toThrow("jwt");
  });

  it("ao atualizar cotações na app, a falha fica no registo e não trava nada", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(takeSnapshot(fakeDb({ writeError: "rls" }).db, "u")).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledOnce();
  });
});
