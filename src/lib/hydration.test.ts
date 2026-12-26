import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Módulo novo em cada teste: o estado da hidratação é da página. */
const load = (serverSkeleton: boolean) => {
  vi.stubGlobal("document", { getElementById: () => (serverSkeleton ? {} : null) });
  vi.stubGlobal("window", { setTimeout: globalThis.setTimeout });
  return import("@/lib/hydration");
};

describe("whenHydrated", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("espera pelo esqueleto do servidor e não volta a esperar", async () => {
    const { markHydrated, whenHydrated } = await load(true);
    const done = vi.fn();
    void whenHydrated().then(done);
    await vi.advanceTimersByTimeAsync(100);
    expect(done).not.toHaveBeenCalled();
    markHydrated();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledOnce();
    await expect(whenHydrated()).resolves.toBeUndefined();
  });

  it("sem esqueleto do servidor segue logo", async () => {
    const { whenHydrated } = await load(false);
    await expect(whenHydrated()).resolves.toBeUndefined();
  });

  it("não bloqueia o login se a hidratação falhar", async () => {
    const { whenHydrated } = await load(true);
    const done = vi.fn();
    void whenHydrated().then(done);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(done).toHaveBeenCalledOnce();
  });
});
