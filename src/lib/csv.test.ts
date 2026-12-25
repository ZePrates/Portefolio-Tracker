import { describe, expect, it } from "vitest";
import { formatCsvCell, toCsvPt } from "./csv";

const BOM = String.fromCharCode(0xfeff);

describe("formatCsvCell", () => {
  it("usa vírgula decimal sem separador de milhares", () => {
    expect(formatCsvCell(1234.5, "money")).toBe("1234,50");
    expect(formatCsvCell(0.123456789, "number")).toBe("0,123457");
    expect(formatCsvCell(10, "number")).toBe("10");
  });

  it("datas em dd/mm/aaaa e vazios para null/NaN", () => {
    expect(formatCsvCell("2026-10-07", "date")).toBe("07/10/2026");
    expect(formatCsvCell(null, "money")).toBe("");
    expect(formatCsvCell(Number.NaN, "money")).toBe("");
  });
});

describe("toCsvPt", () => {
  it("texto que o Excel leria como fórmula fica neutralizado; números negativos não mudam", () => {
    expect(formatCsvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(formatCsvCell("@SUM(1)")).toBe("'@SUM(1)");
    expect(formatCsvCell("—")).toBe("—");
    expect(formatCsvCell(-1.5, "money")).toBe("-1,50");
  });

  it("separador ';', CRLF, BOM e aspas quando necessário", () => {
    const csv = toCsvPt(
      [{ a: 'Texto; com "aspas"', b: 1.5 }],
      [
        { header: "A", value: (r) => r.a },
        { header: "B", value: (r) => r.b, type: "money" },
      ],
    );
    expect(csv).toBe(`${BOM}A;B\r\n"Texto; com ""aspas""";1,50\r\n`);
  });
});
