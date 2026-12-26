import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchWithTimeout } = vi.hoisted(() => ({ fetchWithTimeout: vi.fn() }));
vi.mock("@/lib/http", () => ({ fetchWithTimeout }));

import { getRateOnDate } from "./yahoo.server";

const sec = (iso: string) => Date.parse(iso) / 1000;

function respond(bars: Array<[string, number]>) {
  fetchWithTimeout.mockResolvedValue({
    ok: true,
    json: async () => ({
      chart: {
        result: [
          {
            meta: { currency: "EUR", exchangeTimezoneName: "Europe/London" },
            timestamp: bars.map(([t]) => sec(t)),
            indicators: { quote: [{ close: bars.map(([, c]) => c) }] },
          },
        ],
      },
    }),
  });
}

describe("getRateOnDate", () => {
  beforeEach(() => fetchWithTimeout.mockReset());

  it("no verão usa o câmbio do próprio dia, não o do dia seguinte", async () => {
    // Hora de verão: a barra de 15/07 começa às 23:00 UTC de 14/07.
    respond([
      ["2026-07-13T23:00:00Z", 0.91],
      ["2026-07-14T23:00:00Z", 0.92],
      ["2026-07-15T23:00:00Z", 0.93],
    ]);
    expect(await getRateOnDate("USD", "2026-07-15", new Map())).toBe(0.92);
  });

  it("no inverno e ao fim de semana usa o último fecho até à data", async () => {
    respond([
      ["2026-01-15T00:00:00Z", 0.94],
      ["2026-01-16T00:00:00Z", 0.95],
      ["2026-01-19T00:00:00Z", 0.96],
    ]);
    expect(await getRateOnDate("USD", "2026-01-15", new Map())).toBe(0.94);
    expect(await getRateOnDate("USD", "2026-01-18", new Map())).toBe(0.95);
  });

  it("sem dados devolve null, sem inventar", async () => {
    fetchWithTimeout.mockResolvedValue({ ok: false });
    expect(await getRateOnDate("USD", "2026-01-15", new Map())).toBeNull();
  });
});
