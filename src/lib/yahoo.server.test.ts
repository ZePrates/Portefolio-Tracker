import { expect, it, vi } from "vitest";

const { fetchWithTimeout } = vi.hoisted(() => ({ fetchWithTimeout: vi.fn() }));
vi.mock("@/lib/http", () => ({ fetchWithTimeout }));

import { getRateOnDate } from "./yahoo.server";

const respond = (bars: Array<[string, number | null]>) =>
  fetchWithTimeout.mockResolvedValue({
    ok: true,
    json: async () => ({
      chart: {
        result: [
          {
            timestamp: bars.map(([t]) => Date.parse(t) / 1000),
            indicators: { quote: [{ close: bars.map(([, c]) => c) }] },
          },
        ],
      },
    }),
  });

it("câmbio na data: a última barra (a do dia seguinte traz o fecho do próprio dia)", async () => {
  respond([
    ["2026-07-14T23:00:00Z", 0.92], // barra de 15/07: fecho de 14/07
    ["2026-07-15T23:00:00Z", 0.93], // barra de 16/07: fecho de 15/07
  ]);
  expect(await getRateOnDate("USD", "2026-07-15", new Map())).toBe(0.93);
});

it("ignora barras vazias e, sem dados, devolve null em vez de inventar", async () => {
  respond([
    ["2026-07-14T23:00:00Z", 0.92],
    ["2026-07-15T23:00:00Z", null],
  ]);
  expect(await getRateOnDate("USD", "2026-07-15", new Map())).toBe(0.92);
  fetchWithTimeout.mockResolvedValue({ ok: false });
  expect(await getRateOnDate("USD", "2026-07-15", new Map())).toBeNull();
});
