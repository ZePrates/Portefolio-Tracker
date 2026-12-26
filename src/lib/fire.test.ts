import { describe, expect, it } from "vitest";
import {
  averageMonthlyContribution,
  fireDetails,
  fireProgress,
  realisticFire,
  realReturnPct,
  type FireSettings,
} from "./fire";

const settings: FireSettings = {
  annualExpenses: 24000,
  safeWithdrawalRate: 4,
  monthlyContribution: 1000,
  expectedReturnPct: 7,
  inflationPct: 2,
};

describe("fireProgress", () => {
  it("número FIRE = despesas ÷ taxa de levantamento (regra dos 25×)", () => {
    const p = fireProgress(settings, 150000, 3000, "2026-10-07");
    expect(p.fireNumber).toBe(600000);
    expect(p.progressPct).toBeCloseTo(25);
    expect(p.remaining).toBe(450000);
    expect(p.passiveCoveragePct).toBeCloseTo(12.5);
  });

  it("usa o retorno real (nominal descontado da inflação)", () => {
    const p = fireProgress(settings, 150000, 0, "2026-10-07");
    expect(p.realReturnPct).toBeCloseTo((1.07 / 1.02 - 1) * 100, 6);
  });

  it("estima anos e mês até ao FIRE", () => {
    const p = fireProgress(settings, 150000, 0, "2026-10-07");
    // Controlo anual: 150k × 1,049^16 + 12k × (1,049^16 − 1)/0,049 ≈ 604k → ~16 anos
    expect(p.yearsToFire).toBeGreaterThan(15);
    expect(p.yearsToFire).toBeLessThan(17);
    expect(p.fireMonth).toMatch(/^204[1-3]-\d{2}$/);
  });

  it("já atingido → 0 anos; inatingível → null", () => {
    expect(fireProgress(settings, 700000, 0, "2026-10-07").yearsToFire).toBe(0);
    expect(
      fireProgress(
        { ...settings, monthlyContribution: 0, expectedReturnPct: 0, inflationPct: 2 },
        1000,
        0,
        "2026-10-07",
      ).yearsToFire,
    ).toBeNull();
  });
});

describe("fireDetails", () => {
  it("patamares são múltiplos do número FIRE, com progresso e datas", () => {
    const d = fireDetails(settings, 350000, 350000, "2026-10-07");
    expect(d.levels.map((l) => l.key)).toEqual(["half", "lean", "fire", "fat"]);
    const [half, lean, fire, fat] = d.levels;
    expect(half!.target).toBe(300000);
    expect(half!.reached).toBe(true);
    expect(half!.years).toBe(0);
    expect(lean!.target).toBeCloseTo(420000);
    expect(lean!.progressPct).toBeCloseTo((350000 / 420000) * 100);
    expect(fire!.years).toBe(fireProgress(settings, 350000, 0, "2026-10-07").yearsToFire);
    expect(fat!.target).toBe(900000);
    expect(fat!.years!).toBeGreaterThan(fire!.years!);
  });

  it("meses exatos batem com os anos e a data", () => {
    const d = fireDetails(settings, 150000, 150000, "2026-10-07");
    for (const l of d.levels) {
      expect(l.years).toBe(Math.round((l.monthsAway! / 12) * 10) / 10);
    }
    const fire = d.levels[2]!;
    const [y, m] = fire.month!.split("-").map(Number);
    expect((y! - 2026) * 12 + (m! - 10)).toBe(fire.monthsAway);
    expect(d.coast.monthsAway).toBeGreaterThan(fire.monthsAway!);
    expect(d.flamingo.monthsToHalf).toBe(d.levels[0]!.monthsAway);
    expect(d.flamingo.monthsToFire).toBeGreaterThan(fire.monthsAway!);
    expect(fireDetails(settings, 350000, 350000, "2026-10-07").levels[0]!.monthsAway).toBe(0);
  });

  it("Coast FIRE: data sem mais aportes é mais tarde que com aportes", () => {
    const d = fireDetails(settings, 150000, 150000, "2026-10-07");
    const withContrib = fireProgress(settings, 150000, 0, "2026-10-07").yearsToFire!;
    // 150k × 1,049^n = 600k → n ≈ 29 anos
    expect(d.coast.years!).toBeGreaterThan(withContrib);
    expect(d.coast.years!).toBeGreaterThan(28);
    expect(d.coast.years!).toBeLessThan(30);
    const flat = fireDetails(
      { ...settings, expectedReturnPct: 2, inflationPct: 2 },
      150000,
      150000,
      "2026-10-07",
    );
    expect(flat.coast.years).toBeNull();
  });

  it("sem mais-valias o imposto não muda nada", () => {
    const d = fireDetails(settings, 700000, 700000, "2026-10-07", 0.28);
    expect(d.tax!.gainSharePct).toBe(0);
    expect(d.tax!.fireNumber).toBeCloseTo(600000);
    expect(d.tax!.yearsToFire).toBe(0);
  });

  it("com mais-valias é preciso mais capital bruto e mais tempo", () => {
    // 650k de valor, 325k de custo → 50 % é mais-valia → imposto efetivo 14 %.
    const d = fireDetails(settings, 650000, 325000, "2026-10-07", 0.28);
    expect(d.tax!.gainSharePct).toBeCloseTo(50);
    expect(d.tax!.effectiveRatePct).toBeCloseTo(14);
    // Hoje: 650k × 4 % × 0,86 = 22 360 < 24 000 → ainda não.
    expect(d.tax!.yearsToFire!).toBeGreaterThan(0);
    expect(d.tax!.fireNumber).toBeGreaterThan(600000);
    expect(d.tax!.fireNumber).toBeLessThan(600000 / (1 - 0.28));
  });

  it("taxa inválida → sem cálculo de impostos", () => {
    expect(fireDetails(settings, 1000, 1000, "2026-10-07", 0).tax).toBeNull();
  });

  it("cenários: mais retorno chega mais cedo; o teu coincide com a previsão", () => {
    const d = fireDetails(settings, 150000, 150000, "2026-10-07");
    expect(d.scenarios.map((s) => s.key)).toEqual(["prudent", "historical", "optimistic", "yours"]);
    const [prudent, historical, optimistic, yours] = d.scenarios;
    expect(prudent!.years!).toBeGreaterThan(historical!.years!);
    expect(historical!.years!).toBeGreaterThan(optimistic!.years!);
    expect(historical!.nominalReturnPct).toBeCloseTo(7.1);
    expect(yours!.years).toBe(fireProgress(settings, 150000, 0, "2026-10-07").yearsToFire);
    expect(d.optimistic).toBe(false);
  });

  it("assinala um retorno acima do cenário otimista", () => {
    const d = fireDetails(
      { ...settings, expectedReturnPct: 15, inflationPct: 3 },
      150000,
      150000,
      "2026-10-07",
    );
    expect(d.optimistic).toBe(true);
    expect(d.scenarios.at(-1)!.realReturnPct).toBeCloseTo(11.65, 1);
  });
});

describe("Flamingo FIRE", () => {
  it("investe até metade do número FIRE e depois cresce sem aportes", () => {
    const d = fireDetails(settings, 150000, 150000, "2026-10-07");
    const f = d.flamingo;
    expect(f.target).toBe(300000);
    expect(f.halfReached).toBe(false);
    expect(f.progressPct).toBeCloseTo(50);
    // A fase de investir é a mesma do patamar Half / Barista.
    expect(f.halfYears).toBe(d.levels[0]!.years);
    // ~300k × 1,049^n = 600k → n ≈ 14,5 anos sem aportes.
    expect(f.coastYears!).toBeGreaterThan(14);
    expect(f.coastYears!).toBeLessThan(15.2);
    expect(f.fireYears!).toBeCloseTo(f.halfYears! + f.coastYears!, 0);
    // Mais tarde que continuar a investir, mais cedo que parar já hoje.
    expect(f.fireYears!).toBeGreaterThan(d.levels[2]!.years!);
    expect(f.fireYears!).toBeLessThan(d.coast.years!);
    expect(f.fireMonth).toMatch(/^\d{4}-\d{2}$/);
  });

  it("com metade já atingida coincide com o Coast FIRE", () => {
    const f = fireDetails(settings, 350000, 350000, "2026-10-07").flamingo;
    const coast = fireDetails(settings, 350000, 350000, "2026-10-07").coast;
    expect(f.halfReached).toBe(true);
    expect(f.halfYears).toBe(0);
    expect(f.fireYears).toBe(coast.years);
    expect(f.fireMonth).toBe(coast.month);
  });

  it("sem retorno real nunca chega ao FIRE completo", () => {
    const f = fireDetails(
      { ...settings, expectedReturnPct: 2, inflationPct: 2 },
      150000,
      150000,
      "2026-10-07",
    ).flamingo;
    expect(f.halfYears).not.toBeNull();
    expect(f.coastYears).toBeNull();
    expect(f.fireYears).toBeNull();
    expect(f.fireMonth).toBeNull();
  });
});

describe("FIRE realista", () => {
  const monthly = (months: string[], amount: number) =>
    months.map((m) => ({ date: `${m}-10`, amount }));
  const year = Array.from({ length: 12 }, (_, i) =>
    new Date(Date.UTC(2025, 11 + i, 1)).toISOString().slice(0, 7),
  );

  it("média dos 12 meses completos, sem o mês em curso nem o que é mais antigo", () => {
    const flows = [
      ...monthly(year, 800),
      { date: "2026-11-30", amount: -240 }, // venda
      { date: "2026-12-01", amount: 5000 },
      { date: "2025-11-30", amount: 5000 },
    ];
    expect(averageMonthlyContribution(flows, "2026-12-19")).toEqual({ monthly: 780, months: 12 });
  });

  it("meses sem compras contam como zero; histórico curto devolve null", () => {
    expect(
      averageMonthlyContribution(
        [
          { date: "2026-06-05", amount: 600 },
          { date: "2026-11-05", amount: 600 },
        ],
        "2026-12-19",
      ),
    ).toEqual({ monthly: 200, months: 6 });
    expect(
      averageMonthlyContribution(monthly(["2026-10", "2026-11"], 500), "2026-12-19"),
    ).toBeNull();
    expect(averageMonthlyContribution([], "2026-12-19")).toBeNull();
  });

  it("troca um retorno otimista pelo histórico, mas mantém o escolhido nos cenários", () => {
    const saved = { ...settings, monthlyContribution: 250, expectedReturnPct: 15 };
    const b = realisticFire(saved, { monthly: 770, months: 12 });
    expect(b).toMatchObject({ returnAdjusted: true, contributionSource: "real" });
    expect(b.settings.monthlyContribution).toBe(770);
    expect(realReturnPct(b.settings)).toBeCloseTo(5, 9);
    const d = fireDetails(b.settings, 23000, 20000, "2026-12-19", 0.28, saved.expectedReturnPct);
    const by = (k: string) => d.scenarios.find((s) => s.key === k)!;
    expect(d.levels.find((l) => l.key === "fire")!.month).toBe(by("historical").month);
    expect(by("yours").nominalReturnPct).toBeCloseTo(15, 9);
    expect(d.optimistic).toBe(true);
  });

  it("um retorno plausível e o aporte previsto ficam como estão sem histórico", () => {
    const b = realisticFire(settings, null);
    expect(b).toMatchObject({ settings, returnAdjusted: false, contributionSource: "planned" });
  });
});

describe("aporte médio com um início de janela sem compras", () => {
  it("quem já investia antes conta os meses parados como zero", () => {
    // Investe desde 2024, parou de dez/2025 a maio/2026 e pôs 600 €/mês de junho a novembro.
    const flows = [
      { date: "2024-05-10", amount: 1000 },
      ...["06", "07", "08", "09", "10", "11"].map((m) => ({ date: `2026-${m}-05`, amount: 600 })),
    ];
    // 3600 € em 12 meses = 300 €/mês (antes dava 600 €/mês sobre 6 meses).
    expect(averageMonthlyContribution(flows, "2026-12-19")).toEqual({ monthly: 300, months: 12 });
    expect(averageMonthlyContribution(flows.slice(1), "2026-12-19")).toEqual({
      monthly: 600,
      months: 6,
    });
  });
});
