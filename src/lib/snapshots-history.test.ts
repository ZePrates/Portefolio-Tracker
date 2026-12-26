import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSupabase, type FakeRow } from "./test-support/fake-supabase";
import { callFn, TEST_USER } from "./test-support/server-fn";

vi.mock(
  "@tanstack/react-start",
  async () => (await import("./test-support/server-fn")).reactStartMock,
);
vi.mock("@/integrations/supabase/auth-middleware-external", () => ({ requireSupabaseAuth: {} }));

import { todayLisbon } from "./dates";
import {
  importSnapshotHistory,
  listPortfolioSnapshots,
  takeSnapshot,
  type SB,
} from "./snapshots.functions";

const asset = (cls: string, invested: number, value: number, over: FakeRow = {}): FakeRow => ({
  id: `${cls}-${value}`,
  user_id: TEST_USER,
  class: cls,
  quantity: 1,
  invested_amount: invested,
  current_value: value,
  status: "open",
  ...over,
});

const snap = (date: string, scope: string, source: string, value = 1): FakeRow => ({
  id: `${date}|${scope}`,
  user_id: TEST_USER,
  snapshot_date: date,
  scope,
  invested_amount: 1,
  market_value: value,
  source,
});

const today = todayLisbon();
const take = (db: FakeSupabase) => takeSnapshot(db as unknown as SB, TEST_USER, today);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("fotografia da carteira", () => {
  it("o total é a soma das classes e as posições fechadas ou de outros ficam de fora", async () => {
    const db = new FakeSupabase({
      assets: [
        asset("etf", 100, 150),
        asset("etf", 50, 40),
        asset("p2p", 200, 210),
        asset("reit", 999, 999, { status: "closed" }),
        asset("metal", 999, 998, { user_id: "outro" }),
      ],
    });
    await take(db);
    const rows = db.rows("portfolio_snapshots");
    const by = Object.fromEntries(
      rows.map((r) => [r["scope"], [r["invested_amount"], r["market_value"]]]),
    );
    expect(by).toEqual({ total: [350, 400], "class:etf": [150, 190], "class:p2p": [200, 210] });
  });

  it("repetir no mesmo dia atualiza as linhas, não as duplica", async () => {
    const db = new FakeSupabase({ assets: [asset("etf", 100, 150)] });
    await take(db);
    db.rows("assets")[0]!["current_value"] = 160;
    await take(db);
    expect(
      db
        .rows("portfolio_snapshots")
        .map((r) => [r["snapshot_date"], r["scope"], r["market_value"]]),
    ).toEqual([
      [today, "total", 160],
      [today, "class:etf", 160],
    ]);
  });
});

describe("histórico", () => {
  it("lê todas as páginas: mais de 1000 linhas não cortam os dias recentes", async () => {
    const rows = Array.from({ length: 2300 }, (_, i) =>
      snap(new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), "total", "rebuild", i),
    );
    const db = new FakeSupabase({ portfolio_snapshots: rows });
    const out = await callFn(listPortfolioSnapshots, undefined, db);
    expect(out).toHaveLength(2300);
    expect(out.at(-1)!.marketValue).toBe(2299);
  });

  it("a importação nunca substitui fotografias da app ou reconstruídas", async () => {
    const db = new FakeSupabase({
      portfolio_snapshots: [
        snap("2025-01-31", "class:etf", "app", 111),
        snap("2025-02-28", "class:etf", "rebuild", 222),
        snap("2025-03-31", "class:etf", "import", 333),
      ],
    });
    const rows = ["2025-01-31", "2025-02-28", "2025-03-31", "2025-04-30"].map((date) => ({
      date,
      invested: 5,
      value: 9,
    }));
    const r = await callFn(importSnapshotHistory, { scope: "class:etf", rows }, db);
    expect(r).toEqual({ imported: 2, skipped: 2 });
    expect(db.rows("portfolio_snapshots").map((s) => s["market_value"])).toEqual([111, 222, 9, 9]);
  });
});
