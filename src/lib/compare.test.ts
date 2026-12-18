import { describe, expect, it } from "vitest";
import { rebaseToHundred } from "@/lib/compare";

describe("rebaseToHundred", () => {
  it("põe cada série a 100 no primeiro fecho do período e junta as datas", () => {
    const { rows, summary } = rebaseToHundred(
      [
        {
          id: "a",
          points: [
            { date: "2026-01-01", value: 1 },
            { date: "2026-01-02", value: 50 },
            { date: "2026-01-03", value: 55 },
            { date: "2026-01-05", value: 45 },
          ],
        },
        {
          id: "b",
          points: [
            { date: "2026-01-03", value: 200 },
            { date: "2026-01-06", value: 220 },
          ],
        },
      ],
      "2026-01-02",
    );
    expect(rows.map((r) => r.date)).toEqual([
      "2026-01-02",
      "2026-01-03",
      "2026-01-05",
      "2026-01-06",
    ]);
    expect(rows[0]).toEqual({ date: "2026-01-02", a: 100 });
    expect(rows[1]?.["a"]).toBeCloseTo(110);
    expect(rows[1]?.["b"]).toBe(100);
    expect(summary[0]?.min).toBeCloseTo(90);
    expect(summary[0]?.max).toBeCloseTo(110);
    expect(summary[0]?.change).toBeCloseTo(-10);
    expect(summary[1]?.change).toBeCloseTo(10);
  });

  it("série com menos de dois fechos não entra no gráfico", () => {
    const { rows, summary } = rebaseToHundred(
      [{ id: "x", points: [{ date: "2026-01-02", value: 5 }] }],
      "2026-01-01",
    );
    expect(rows).toEqual([]);
    expect(summary[0]?.change).toBeNull();
  });
});
