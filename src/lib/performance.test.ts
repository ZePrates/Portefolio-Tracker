import { describe, expect, it } from "vitest";
import {
  buildLedgerSeries,
  buildSnapshotSeries,
  classStackSeries,
  capitalEvolution,
  cashFlowsFromLedger,
  contributionByAsset,
  drawdown,
  offLedgerFlows,
  performanceByClass,
  periodPerformance,
  returnIndex,
  returnsByClass,
  twr,
  xirr,
  xirrFlows,
  type PerfTransaction,
  twrFlows,
  valuationsFromSnapshots,
} from "@/lib/performance";
import type { Asset } from "@/lib/portfolio-types";
import type { DividendRecord } from "@/lib/dividends";
import { periodRange } from "@/lib/dashboard";
import { periodChange } from "@/lib/dashboard-period";

const TODAY = "2026-09-10";
const ALL = periodRange("all", TODAY);

const asset = (p: Partial<Asset> & { id: string }): Asset =>
  ({
    user_id: "u",
    class: "etf",
    ticker: null,
    name: p.id,
    quantity: 0,
    average_price: 0,
    current_price: 0,
    invested_amount: 0,
    current_value: 0,
    currency: "EUR",
    metal_type: null,
    p2p_group: null,
    annual_yield: null,
    notes: null,
    native_currency: "EUR",
    purchase_price_native: null,
    current_price_native: null,
    dividend_frequency: null,
    last_dividend_import: null,
    status: "open",
    realized_pl: 0,
    total_fees: 0,
    closed_at: null,
    created_at: "2024-01-01",
    updated_at: "2024-01-01",
    ...p,
  }) as Asset;

const buy = (
  traded_at: string,
  quantity: number,
  price: number,
  asset_id = "a",
  fee = 0,
): PerfTransaction => ({
  asset_id,
  type: "buy",
  traded_at,
  quantity,
  price,
  fee,
});
const sell = (
  traded_at: string,
  quantity: number,
  price: number,
  realized_pl: number,
  asset_id = "a",
): PerfTransaction => ({ asset_id, type: "sell", traded_at, quantity, price, fee: 0, realized_pl });

const div = (paid: string, amount: number, asset_id: string | null = "a"): DividendRecord => ({
  asset_id,
  asset_name: "A",
  amount,
  net_amount: amount,
  gross_amount: amount,
  payment_date: paid,
  paid_at: paid,
  status: "received",
});

describe("TWR", () => {
  it("carteira simples sem fluxos: retorno igual à valorização", () => {
    const r = twr([
      { date: "2026-01-01", value: 1000 },
      { date: "2026-06-30", value: 1200 },
    ]);
    expect(r.totalPct).toBeCloseTo(20, 10);
    expect(r.unavailable).toBeNull();
  });

  it("aportes em datas diferentes não distorcem o TWR", () => {
    // 1000 → 1100 (+10%), aporte de 1000 → 2100 → 2310 (+10%)
    const r = twr(
      [
        { date: "2026-01-01", value: 1000 },
        { date: "2026-06-30", value: 2100 },
        { date: "2026-12-31", value: 2310 },
      ],
      [{ date: "2026-06-30", amount: 1000 }],
    );
    expect(r.totalPct).toBeCloseTo(21, 8); // 1.1 × 1.1 − 1
  });

  it("levantamento é tratado como fluxo negativo", () => {
    const r = twr(
      [
        { date: "2026-01-01", value: 1000 },
        { date: "2026-06-30", value: 600 },
      ],
      [{ date: "2026-06-30", amount: -500 }],
    );
    expect(r.totalPct).toBeCloseTo(10, 8);
  });

  it("histórico insuficiente devolve indisponível", () => {
    expect(twr([{ date: "2026-01-01", value: 1000 }]).totalPct).toBeNull();
    expect(twr([]).unavailable).toBeTruthy();
  });
});

describe("MWR / XIRR", () => {
  it("aporte único duplicado em ~1 ano ≈ 100%", () => {
    const r = xirr([
      { date: "2025-09-10", amount: -1000 },
      { date: "2026-09-10", amount: 2000 },
    ]);
    expect(r.annualizedPct).toBeCloseTo(100, 1);
  });

  it("sem sinais opostos não é calculável", () => {
    expect(
      xirr([
        { date: "2025-01-01", amount: -100 },
        { date: "2026-01-01", amount: -100 },
      ]).annualizedPct,
    ).toBeNull();
  });

  it("fluxos do ledger incluem dividendos e valor atual", () => {
    const flows = xirrFlows([buy("2025-09-10", 10, 100)], [div("2026-03-10", 50)], 1200, TODAY);
    expect(flows[0]).toEqual({ date: "2025-09-10", amount: -1000 });
    expect(flows.at(-1)).toEqual({ date: TODAY, amount: 1200 });
    expect(xirr(flows).annualizedPct).toBeGreaterThan(0);
  });
});

describe("séries do ledger", () => {
  it("compra e venda FIFO: realizado vem do ledger, sem duplicar capital", () => {
    const txs = [buy("2026-01-10", 10, 100), sell("2026-05-10", 4, 130, 120)];
    const s = buildLedgerSeries(txs, [], TODAY);
    expect(s).toHaveLength(2);
    expect(s[0]!.costBasis).toBe(1000);
    expect(s[1]!.realized).toBe(120);
    expect(s[1]!.costBasis).toBeCloseTo(600, 10); // custo das 6 restantes
    expect(s[1]!.netInvested).toBeCloseTo(480, 10);
  });

  it("dividendos entram na série sem alterar o capital investido", () => {
    const s = buildLedgerSeries([buy("2026-01-10", 10, 100)], [div("2026-06-10", 50)], TODAY);
    expect(s.at(-1)!.dividends).toBe(50);
    expect(s.at(-1)!.costBasis).toBe(1000);
  });

  it("histórico vazio devolve série vazia", () => {
    expect(buildLedgerSeries([], [], TODAY)).toEqual([]);
    expect(cashFlowsFromLedger([])).toEqual([]);
  });
});

describe("drawdown", () => {
  it("máximo e atual sobre série real", () => {
    const d = drawdown([
      { date: "2026-01-01", value: 100 },
      { date: "2026-02-01", value: 120 },
      { date: "2026-03-01", value: 90 },
      { date: "2026-04-01", value: 110 },
    ]);
    expect(d.maxPct).toBeCloseTo(-25, 10);
    expect(d.maxFrom).toBe("2026-02-01");
    expect(d.maxTo).toBe("2026-03-01");
    expect(d.currentPct).toBeCloseTo(-8.3333, 3);
  });

  it("série insuficiente não inventa valores", () => {
    expect(drawdown([{ date: "2026-01-01", value: 100 }]).maxPct).toBeNull();
  });
});

describe("contribuição e classes", () => {
  const assets = [
    asset({
      id: "a",
      name: "ETF World",
      class: "etf",
      quantity: 10,
      average_price: 100,
      current_price: 120,
    }),
    asset({
      id: "b",
      name: "Prata",
      class: "metal",
      quantity: 100,
      average_price: 1,
      current_price: 1.2,
    }),
    asset({ id: "c", name: "P2P", class: "p2p", invested_amount: 500, current_value: 550 }),
  ];
  const txs = [buy("2026-01-10", 10, 100, "a"), sell("2026-05-10", 2, 150, 100, "a")];
  const divs = [div("2026-06-10", 40, "a")];

  it("separa valorização, realização e dividendos por ativo", () => {
    const rows = contributionByAsset(assets, txs, divs, ALL, TODAY);
    const etf = rows.find((r) => r.assetId === "a")!;
    expect(etf.appreciation).toBeCloseTo(200, 10);
    expect(etf.realized).toBe(100);
    expect(etf.dividends).toBe(40);
    expect(etf.total).toBeCloseTo(340, 10);
  });

  it("múltiplos ativos e classes", () => {
    const rows = performanceByClass(assets, divs, ALL, TODAY);
    // Mesma ordem de classes que o resto da app (CLASS_ORDER), não por valor.
    expect(rows.map((r) => r.class)).toEqual(["etf", "metal", "p2p"]);
    const metal = rows.find((r) => r.class === "metal")!;
    expect(metal.unrealized).toBeCloseTo(20, 10);
    const p2p = rows.find((r) => r.class === "p2p")!;
    expect(p2p.unrealized).toBeCloseTo(50, 10);
  });

  it("dividendos não são contados duas vezes no resultado do período", () => {
    const p = periodPerformance(assets, txs, divs, ALL, [], TODAY);
    expect(p.dividends).toBe(40);
    expect(p.absolute).toBeCloseTo(p.unrealized + p.realized + p.dividends, 10);
  });

  it("período sem dados: sem retorno e sem TWR", () => {
    const p = periodPerformance([], [], [], periodRange("today", TODAY), [], TODAY);
    expect(p.absolute).toBe(0);
    expect(p.simplePct).toBeNull();
    expect(p.twr.totalPct).toBeNull();
    expect(p.mwr.annualizedPct).toBeNull();
  });

  it("gaps de preço/FX: ativo sem cotação não inventa valorização", () => {
    const semPreco = [asset({ id: "x", quantity: 5, average_price: 50, current_price: 0 })];
    const rows = performanceByClass(semPreco, [], ALL, TODAY);
    expect(rows[0]!.value).toBe(0);
    expect(rows[0]!.unrealized).toBeCloseTo(-250, 10);
  });
});

describe("ausência de LLM", () => {
  it("o módulo de performance não faz chamadas externas", async () => {
    const src = await import("node:fs").then((fs) =>
      fs.readFileSync("src/lib/performance.ts", "utf8"),
    );
    expect(src).not.toMatch(/fetch\(|openai|gateway|anthropic|gemini|ai\.lovable/i);
  });
});

describe("buildSnapshotSeries", () => {
  const snaps = [
    { snapshotDate: "2024-03-01", scope: "total", investedAmount: 100, marketValue: null },
    { snapshotDate: "2024-01-01", scope: "total", investedAmount: 100, marketValue: 110 },
    { snapshotDate: "2024-02-01", scope: "class:etf", investedAmount: 50, marketValue: 55 },
  ];

  it("filtra por âmbito e ordena por data", () => {
    const r = buildSnapshotSeries(snaps, "total");
    expect(r.map((p) => p.date)).toEqual(["2024-01-01", "2024-03-01"]);
  });

  it("calcula o lucro não realizado quando há valor de mercado", () => {
    const r = buildSnapshotSeries(snaps, "total");
    expect(r[0]?.unrealized).toBe(10);
  });

  it("deixa unrealized null (nunca 0) quando não há valor de mercado registado", () => {
    const r = buildSnapshotSeries(snaps, "total");
    expect(r[1]?.unrealized).toBeNull();
  });

  it("devolve lista vazia para um âmbito sem fotografias", () => {
    expect(buildSnapshotSeries(snaps, "class:reit")).toEqual([]);
  });
});

describe("TWR com dividendos e snapshots (F9)", () => {
  it("dividendos pagos em dinheiro contam como rendimento no TWR", () => {
    // V: 1000 → 1000 entre dois snapshots, mas pagou 30 de dividendos (saíram da carteira).
    const vals = [
      { date: "2026-01-01", value: 1000 },
      { date: "2026-02-01", value: 1000 },
    ];
    const divs: DividendRecord[] = [
      {
        asset_id: "a",
        asset_name: "A",
        amount: 30,
        net_amount: 30,
        paid_at: "2026-01-15",
        payment_date: "2026-01-15",
        status: "received",
      },
    ];
    // Antes (só fluxos do ledger): 0 %. Agora: +3 %.
    expect(twr(vals, cashFlowsFromLedger([])).totalPct).toBeCloseTo(0);
    expect(twr(vals, twrFlows([], divs, "2026-10-07")).totalPct).toBeCloseTo(3);
  });

  it("valuationsFromSnapshots usa o âmbito pedido e ignora valores em falta", () => {
    const v = valuationsFromSnapshots(
      [
        { snapshotDate: "2026-01-02", scope: "total", marketValue: 110 },
        { snapshotDate: "2026-01-01", scope: "total", marketValue: 100 },
        { snapshotDate: "2026-01-03", scope: "total", marketValue: null },
        { snapshotDate: "2026-01-01", scope: "class:etf", marketValue: 50 },
      ],
      "total",
    );
    expect(v).toEqual([
      { date: "2026-01-01", value: 100 },
      { date: "2026-01-02", value: 110 },
    ]);
  });
});

describe("capitalEvolution", () => {
  it("junta ledger, fotografias e o valor de hoje", () => {
    const series = [
      { date: "2026-01-10", netInvested: 1000, costBasis: 1000, realized: 0, dividends: 0 },
      { date: "2026-03-01", netInvested: 1500, costBasis: 1500, realized: 0, dividends: 20 },
    ];
    const vals = [{ date: "2026-02-15", value: 1100 }];
    expect(capitalEvolution(series, vals, 1800, "2026-04-01")).toEqual([
      { date: "2026-01-10", invested: 1000, dividends: 0, value: null },
      { date: "2026-02-15", invested: 1000, dividends: 0, value: 1100 },
      { date: "2026-03-01", invested: 1500, dividends: 20, value: null },
      { date: "2026-04-01", invested: 1500, dividends: 20, value: 1800 },
    ]);
  });

  it("sem dados → vazio", () => {
    expect(capitalEvolution([], [], 0, "2026-04-01")).toEqual([]);
  });
});

describe("TWR / XIRR por classe", () => {
  const assets = [
    asset({ id: "e", class: "etf", quantity: 2, current_value: 2310, invested_amount: 2000 }),
    asset({ id: "r", class: "reit", quantity: 1, current_value: 900, invested_amount: 1000 }),
    asset({ id: "p", class: "p2p", quantity: 0, current_value: 630, invested_amount: 600 }),
  ];
  const tx = [
    buy("2026-01-01", 1, 1000, "e"),
    buy("2026-06-01", 1, 1000, "e"),
    buy("2026-01-01", 1, 1000, "r"),
  ];
  const snaps = [
    { snapshotDate: "2026-01-01", scope: "class:etf", marketValue: 1000 },
    { snapshotDate: "2026-06-01", scope: "class:etf", marketValue: 2100 },
    { snapshotDate: "2026-09-10", scope: "class:etf", marketValue: 2310 },
    { snapshotDate: "2026-01-01", scope: "class:reit", marketValue: 1000 },
    { snapshotDate: "2026-09-10", scope: "class:reit", marketValue: 900 },
    { snapshotDate: "2026-03-14", scope: "class:p2p", marketValue: 100 },
    { snapshotDate: "2026-09-10", scope: "class:p2p", marketValue: 630 },
  ];
  const byClass = (c: string) =>
    returnsByClass(assets, tx, [], snaps, ALL, TODAY).find((r) => r.class === c)!;

  it("TWR da classe neutraliza os aportes da própria classe", () => {
    // +10% antes do 2.º aporte, +10% depois → 1,1 × 1,1 − 1 = 21%
    expect(byClass("etf").twr.totalPct).toBeCloseTo(21, 6);
  });

  it("os fluxos de uma classe não contaminam outra", () => {
    expect(byClass("reit").twr.totalPct).toBeCloseTo(-10, 6);
  });

  it("XIRR da classe usa só as suas transações e o seu valor atual", () => {
    expect(byClass("etf").mwr.annualizedPct).toBeGreaterThan(0);
    expect(byClass("reit").mwr.annualizedPct).toBeLessThan(0);
  });

  it("P2P sem ledger: TWR e XIRR indisponíveis (aportes não contam como rendimento)", () => {
    const p = byClass("p2p");
    expect(p.twr.totalPct).toBeNull();
    expect(p.mwr.annualizedPct).toBeNull();
    expect(p.twr.unavailable).toMatch(/ledger/);
  });

  it("ignora fotografias da classe anteriores à primeira transação (posição fantasma)", () => {
    // Reconstrução com 187 € numa classe antes de qualquer compra no ledger:
    // sem esta regra, a compra de 296 € (valor passa a 296) dava −99,6%.
    const a = [asset({ id: "d", class: "acao_dividendo", quantity: 1, current_value: 330 })];
    const t = [buy("2025-09-15", 1, 296, "d")];
    const s = [
      { snapshotDate: "2025-02-17", scope: "class:acao_dividendo", marketValue: 297 },
      { snapshotDate: "2025-09-14", scope: "class:acao_dividendo", marketValue: 187 },
      { snapshotDate: "2025-09-15", scope: "class:acao_dividendo", marketValue: 296 },
      { snapshotDate: "2026-09-10", scope: "class:acao_dividendo", marketValue: 330 },
    ];
    const r = returnsByClass(a, t, [], s, ALL, TODAY)[0]!;
    expect(r.twr.totalPct).toBeCloseTo((330 / 296 - 1) * 100, 6);
  });

  it("só devolve classes que existem na carteira", () => {
    const classes = returnsByClass(assets, tx, [], snaps, ALL, TODAY).map((r) => r.class);
    expect(classes).not.toContain("metal");
  });
});

describe("classStackSeries", () => {
  const s = (snapshotDate: string, scope: string, marketValue: number | null) => ({
    snapshotDate,
    scope,
    marketValue,
  });

  it("empilha as classes por dia e põe 0 antes da primeira fotografia", () => {
    const r = classStackSeries([
      s("2026-01-01", "class:etf", 100),
      s("2026-01-01", "total", 100),
      s("2026-01-02", "class:etf", 110),
      s("2026-01-02", "class:reit", 50),
    ]);
    expect(r.classes).toEqual(["etf", "reit"]);
    expect(r.points).toEqual([
      { date: "2026-01-01", etf: 100, reit: 0 },
      { date: "2026-01-02", etf: 110, reit: 50 },
    ]);
  });

  it("omite dias em que falta uma classe que já existia e respeita o período", () => {
    const r = classStackSeries(
      [
        s("2026-01-01", "class:etf", 100),
        s("2026-01-01", "class:reit", 40),
        s("2026-01-02", "class:etf", 105),
        s("2026-01-03", "class:etf", 108),
        s("2026-01-03", "class:reit", 41),
        s("2026-01-04", "class:etf", 109),
        s("2026-01-04", "class:reit", 42),
      ],
      { from: "2026-01-02", to: "2026-01-03" },
    );
    expect(r.points.map((p) => p.date)).toEqual(["2026-01-03"]);
  });
});

describe("P2P na carteira total (sem livro de movimentos)", () => {
  const assets = [
    asset({ id: "e", class: "etf", quantity: 10, average_price: 100, current_price: 110 }),
    asset({ id: "p", class: "p2p", invested_amount: 600, current_value: 630 }),
  ];
  const tx = [buy("2025-09-10", 10, 100, "e")];
  const snap = (date: string, scope: string, invested: number, marketValue: number) => ({
    snapshotDate: date,
    scope,
    investedAmount: invested,
    marketValue,
  });
  const snaps = [
    snap("2025-09-10", "total", 1000, 1000),
    snap("2026-05-31", "total", 1000, 1000),
    snap("2026-06-01", "total", 1600, 1600),
    snap("2026-06-01", "class:p2p", 600, 600),
    snap("2026-09-09", "total", 1600, 1700),
    snap("2026-09-09", "class:p2p", 600, 630),
  ];
  const vals = valuationsFromSnapshots(snaps);

  it("o depósito é um fluxo, na data em que o capital entrou", () => {
    expect(offLedgerFlows(vals)).toEqual([{ date: "2026-06-01", amount: 600 }]);
  });

  it("TWR: 600 € depositados não são rendimento", () => {
    // 1000 → 1000 | +600 → 1600 (0 %) | 1600 → 1700 → 1730 hoje: 1730/1600 − 1 = 8,125 %.
    const p = periodPerformance(assets, tx, [], ALL, vals, TODAY);
    expect(p.twr.totalPct).toBeCloseTo(8.125, 8);
  });

  it("XIRR: o depósito sai do bolso do investidor", () => {
    const p = periodPerformance(assets, tx, [], ALL, vals, TODAY);
    const byHand = xirr([
      { date: "2025-09-10", amount: -1000 },
      { date: "2026-06-01", amount: -600 },
      { date: TODAY, amount: 1730 },
    ]);
    expect(p.mwr.annualizedPct).toBeCloseTo(byHand.annualizedPct!, 6);
    // Sem o depósito dava 73 %.
    expect(p.mwr.annualizedPct).toBeLessThan(12);
  });

  it("sem fotografias do P2P, o XIRR deixa-o de fora em vez de o contar como ganho", () => {
    const p = periodPerformance(assets, tx, [], ALL, [], TODAY);
    expect(p.mwr.annualizedPct).toBeCloseTo(10, 6);
  });

  it("evolução do capital inclui os depósitos P2P no investido", () => {
    const points = capitalEvolution(buildLedgerSeries(tx, [], TODAY), vals, 1730, TODAY);
    expect(points.map((p) => [p.date, p.invested])).toEqual([
      ["2025-09-10", 1000],
      ["2026-05-31", 1000],
      ["2026-06-01", 1600],
      ["2026-09-09", 1600],
      [TODAY, 1600],
    ]);
  });
});

describe("resultado do período", () => {
  const assets = [
    asset({ id: "a", quantity: 10, average_price: 100, current_price: 150, realized_pl: 0 }),
  ];
  const tx = [buy("2025-01-10", 10, 100)];
  const vals = [
    { date: "2025-01-10", value: 1000 },
    { date: "2025-12-31", value: 1400 },
    { date: "2026-09-09", value: 1480 },
  ];

  it("hoje e este ano: variação do período, não o lucro latente desde a compra", () => {
    const of = (p: "today" | "ytd") =>
      periodPerformance(assets, tx, [], periodRange(p, TODAY), vals, TODAY);
    expect(of("today").absolute).toBeCloseTo(20, 8);
    expect(of("today").twr.totalPct).toBeCloseTo((1500 / 1480 - 1) * 100, 8);
    // Parte do fecho do ano anterior e acaba no valor de hoje.
    expect(of("ytd").absolute).toBeCloseTo(100, 8);
    expect(of("ytd").twr.totalPct).toBeCloseTo((1500 / 1400 - 1) * 100, 8);
  });

  it("todo o período, ou sem fotografia de partida: latente + realizado + dividendos", () => {
    expect(periodPerformance(assets, tx, [], ALL, vals, TODAY).absolute).toBeCloseTo(500, 8);
    const none = periodPerformance(assets, tx, [], periodRange("ytd", TODAY), [], TODAY);
    expect(none.absolute).toBeCloseTo(500, 8);
  });
});

describe("desempenho por classe com vendas", () => {
  it("a base inclui o custo do que foi vendido e o realizado respeita o período", () => {
    // Vendido por 180 o que custou 150 (+30, em 2025); detido: custou 100, vale 110.
    const assets = [
      asset({ id: "c", class: "reit", status: "closed", realized_pl: 30 }),
      asset({ id: "o", class: "reit", quantity: 1, average_price: 100, current_price: 110 }),
    ];
    const tx = [
      buy("2025-01-01", 1, 150, "c"),
      sell("2025-06-01", 1, 180, 30, "c"),
      buy("2025-07-01", 1, 100, "o"),
    ];
    const all = performanceByClass(assets, [], ALL, TODAY, tx)[0]!;
    expect(all.totalResult).toBeCloseTo(40, 8);
    expect(all.returnPct).toBeCloseTo((40 / 250) * 100, 8);
    const ytd = performanceByClass(assets, [], periodRange("ytd", TODAY), TODAY, tx)[0]!;
    expect(ytd.realized).toBe(0);
  });
});

describe("índice de rentabilidade e queda máxima", () => {
  it("um aporte durante a queda não a esconde", () => {
    // 1000 → 800 (−20 %) no dia em que entram mais 300: a carteira vale 1100.
    const vals = [
      { date: "2026-01-01", value: 1000 },
      { date: "2026-01-02", value: 1100 },
    ];
    expect(drawdown(vals).maxPct).toBe(0);
    const index = returnIndex(vals, [{ date: "2026-01-02", amount: 300 }]);
    expect(drawdown(index).maxPct).toBeCloseTo(-20, 8);
  });

  it("uma venda não parece uma queda", () => {
    const vals = [
      { date: "2026-01-01", value: 1000 },
      { date: "2026-01-02", value: 500 },
    ];
    const index = returnIndex(vals, [{ date: "2026-01-02", amount: -500 }]);
    expect(drawdown(index).maxPct).toBeCloseTo(0, 8);
  });
});

describe("propriedades com carteiras aleatórias", () => {
  /** Gerador determinístico (mulberry32): a falha repete-se sempre igual. */
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const day = (i: number) =>
    new Date(Date.parse("2025-12-01T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10);

  it("Dashboard e Desempenho dão o mesmo ganho e a mesma rentabilidade", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const rand = rng(seed);
      const days = 40 + Math.floor(rand() * 80);
      const today = day(days);
      let price = 10 + rand() * 90;
      let qty = 1 + rand() * 5;
      let cost = qty * price;
      let p2p = 0;
      const tx: PerfTransaction[] = [buy(day(0), qty, price)];
      const snaps: Array<{
        snapshotDate: string;
        scope: string;
        investedAmount: number;
        marketValue: number;
      }> = [];
      const shoot = (i: number) => {
        // Alguns dias ficam sem fotografia (exceto os de fluxos P2P, que se datam por ela).
        const total = { snapshotDate: day(i), scope: "total" };
        snaps.push({ ...total, investedAmount: cost + p2p, marketValue: qty * price + p2p });
        if (p2p > 0)
          snaps.push({ ...total, scope: "class:p2p", investedAmount: p2p, marketValue: p2p });
      };
      shoot(0);
      for (let i = 1; i <= days; i++) {
        price *= 1 + (rand() - 0.48) * 0.04;
        if (rand() < 0.2) {
          const q = rand() * 3;
          tx.push(buy(day(i), q, price));
          qty += q;
          cost += q * price;
        }
        const deposit = rand() < 0.05;
        if (deposit) p2p += 100;
        if (i < days && (deposit || rand() < 0.8)) shoot(i);
      }
      const assets = [
        asset({ id: "a", quantity: qty, average_price: cost / qty, current_price: price }),
        ...(p2p > 0
          ? [asset({ id: "p", class: "p2p", invested_amount: p2p, current_value: p2p })]
          : []),
      ];
      const value = qty * price + p2p;
      const vals = valuationsFromSnapshots(snaps);
      const range = periodRange("month", today);
      const perf = periodPerformance(assets, tx, [], range, vals, today);
      const dash = periodChange({
        isAll: false,
        range,
        today,
        currentValue: value,
        totalResult: 0,
        totalReturnPct: null,
        // A fotografia de hoje já tem o capital P2P do dia.
        snapshots: [
          ...snaps,
          { snapshotDate: today, scope: "total", investedAmount: cost + p2p, marketValue: value },
          ...(p2p > 0
            ? [
                {
                  snapshotDate: today,
                  scope: "class:p2p",
                  investedAmount: p2p,
                  marketValue: p2p,
                },
              ]
            : []),
        ],
        transactions: tx,
        dividends: [],
      })!;
      expect(dash.amount).toBeCloseTo(perf.absolute, 6);
      expect(dash.pct!).toBeCloseTo(perf.twr.totalPct!, 6);
      // Ganho total = só o que o preço fez às unidades compradas.
      const all = periodPerformance(assets, tx, [], periodRange("all", today), vals, today);
      expect(all.absolute).toBeCloseTo(qty * price - cost, 6);
    }
  });

  it("com fotografia diária, o TWR é o do mercado sejam quais forem as compras", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const rand = rng(seed);
      const first = 10 + rand() * 90;
      let price = first;
      let qty = 1;
      const tx = [buy(day(0), qty, price)];
      const vals = [{ date: day(0), value: price }];
      for (let i = 1; i <= 90; i++) {
        price *= 1 + (rand() - 0.48) * 0.04;
        if (rand() < 0.3) {
          const q = rand() * 20;
          tx.push(buy(day(i), q, price));
          qty += q;
        }
        vals.push({ date: day(i), value: qty * price });
      }
      expect(twr(vals, twrFlows(tx, [], day(90))).totalPct).toBeCloseTo(
        (price / first - 1) * 100,
        6,
      );
    }
  });
});

describe("XIRR com taxa conhecida", () => {
  it("recupera a taxa que gerou o valor final, com vários aportes e levantamentos", () => {
    const start = Date.parse("2024-01-01T00:00:00Z");
    const date = (d: number) => new Date(start + d * 86_400_000).toISOString().slice(0, 10);
    for (const rate of [-0.4, -0.05, 0.03, 0.12, 0.8, 3]) {
      const flows = [
        { day: 0, amount: -1000 },
        { day: 120, amount: -500 },
        { day: 120, amount: -250 },
        { day: 400, amount: 300 },
        { day: 610, amount: -800 },
      ];
      const end = 900;
      const value = -flows.reduce(
        (s, f) => s + f.amount * Math.pow(1 + rate, (end - f.day) / 365),
        0,
      );
      if (value <= 0) continue;
      const r = xirr([
        ...flows.map((f) => ({ date: date(f.day), amount: f.amount })),
        { date: date(end), amount: value },
      ]);
      expect(r.annualizedPct).toBeCloseTo(rate * 100, 5);
    }
  });
});
