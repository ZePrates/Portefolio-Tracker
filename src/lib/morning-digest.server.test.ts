import { describe, expect, it, vi } from "vitest";
import type { MorningDigest } from "./morning-digest";
import { deliverMorningDigest } from "./morning-digest.server";

type Row = { user_id: string; kind: string; sent_on: string; summary: unknown; created_at: string };

/** Só o que `deliverMorningDigest` usa de `notification_log`, com a chave única real. */
function fakeDb(rows: Row[], insertError?: { code: string }) {
  const query = (op: "update" | "delete", patch?: Partial<Row>) => {
    const filters: ((r: Row) => boolean)[] = [];
    const run = () => {
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (op === "delete") for (const r of hit) rows.splice(rows.indexOf(r), 1);
      else for (const r of hit) Object.assign(r, patch);
      return { data: hit, error: null };
    };
    const q = {
      eq: (c: keyof Row, v: unknown) => (filters.push((r) => r[c] === v), q),
      is: (c: keyof Row, v: unknown) => (filters.push((r) => r[c] === v), q),
      lt: (c: keyof Row, v: string) => (filters.push((r) => String(r[c]) < v), q),
      select: () => q,
      then: (ok: (v: ReturnType<typeof run>) => unknown) => Promise.resolve(run()).then(ok),
    };
    return q;
  };
  return {
    from: () => ({
      insert: async (r: Pick<Row, "user_id" | "kind" | "sent_on">) => {
        if (insertError) return { error: insertError };
        if (rows.some((x) => x.user_id === r.user_id && x.sent_on === r.sent_on))
          return { error: { code: "23505" } };
        rows.push({ ...r, summary: null, created_at: "2026-12-28T09:21:00.000Z" });
        return { error: null };
      },
      update: (patch: Partial<Row>) => query("update", patch),
      delete: () => query("delete"),
    }),
  } as unknown as Parameters<typeof deliverMorningDigest>[0];
}

const digest = { today: "2026-12-28", pricedPositions: 3, drops: [] } as unknown as MorningDigest;
const ok = { sent: 1, removed: 0, failed: 0 };
const deps = (send = vi.fn(async () => ok), now = "2026-12-28T09:21:00.000Z") => ({
  load: async () => digest,
  send,
  now: new Date(now),
});
const deliver = (db: ReturnType<typeof fakeDb>, d: ReturnType<typeof deps>) =>
  deliverMorningDigest(db, "u1", "2026-12-28", d);

describe("deliverMorningDigest", () => {
  it("envia uma vez por dia", async () => {
    const db = fakeDb([]);
    const d = deps();
    expect(await deliver(db, d)).toBe("sent");
    expect(await deliver(db, d)).toBe("already");
    expect(d.send).toHaveBeenCalledTimes(1);
  });

  it("se nada foi entregue, o agendamento seguinte volta a tentar", async () => {
    const db = fakeDb([]);
    const send = vi
      .fn(async () => ok)
      .mockResolvedValueOnce({ sent: 0, removed: 0, failed: 2 })
      .mockRejectedValueOnce(new Error("rede"));
    expect(await deliver(db, deps(send))).toBe("failed");
    await expect(deliver(db, deps(send))).rejects.toThrow("rede");
    expect(await deliver(db, deps(send))).toBe("sent");
  });

  it("retoma uma execução que morreu a meio, mas não uma que ainda corre", async () => {
    const rows: Row[] = [
      {
        user_id: "u1",
        kind: "morning_digest",
        sent_on: "2026-12-28",
        summary: null,
        created_at: "2026-12-28T09:00:00.000Z",
      },
    ];
    const db = fakeDb(rows);
    expect(await deliver(db, deps(undefined, "2026-12-28T09:05:00.000Z"))).toBe("already");
    expect(await deliver(db, deps(undefined, "2026-12-28T09:40:00.000Z"))).toBe("sent");
  });

  it("um erro da base de dados não passa por já enviado", async () => {
    await expect(deliver(fakeDb([], { code: "42501" }), deps())).rejects.toThrow();
  });
});
