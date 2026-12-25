import { describe, expect, it } from "vitest";
import { eveningSnapshotDone } from "./cron-snapshot";

const late = { snapshotDate: "2026-12-07", today: "2026-12-08", exists: true };

describe("eveningSnapshotDone", () => {
  it("a reserva atrasada não troca o fecho pelos preços da manhã seguinte", () => {
    expect(eveningSnapshotDone({ ...late, latestPriceAt: "2026-12-07T21:34:00Z" })).toBe(true);
  });
  it("corrige a fotografia tirada ao abrir a app de manhã", () => {
    expect(eveningSnapshotDone({ ...late, latestPriceAt: "2026-12-07T10:46:00Z" })).toBe(false);
  });
  it("sem fotografia desse dia, grava sempre", () => {
    expect(
      eveningSnapshotDone({ ...late, exists: false, latestPriceAt: "2026-12-08T07:00:00Z" }),
    ).toBe(false);
  });
  it("à hora marcada grava sempre, mesmo que já haja fotografia", () => {
    expect(
      eveningSnapshotDone({
        ...late,
        today: "2026-12-07",
        latestPriceAt: "2026-12-07T21:10:00Z",
      }),
    ).toBe(false);
  });
});
