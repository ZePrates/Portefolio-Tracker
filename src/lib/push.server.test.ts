import { createECDH, randomBytes } from "node:crypto";
import webpush from "web-push";
import { describe, expect, it, vi } from "vitest";
import { isPushEndpoint, sendPushToUser } from "./push.server";

describe("isPushEndpoint", () => {
  it("aceita os serviços de push dos browsers", () => {
    for (const e of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/abc",
      "https://db5p.notify.windows.com/w/?token=abc",
    ])
      expect(isPushEndpoint(e)).toBe(true);
  });
  it("recusa outros endereços", () => {
    for (const e of [
      "https://169.254.169.254/latest/meta-data",
      "https://exemplo.pt/fcm.googleapis.com",
      "https://fcm.googleapis.com.exemplo.pt/x",
      "https://fcm.googleapis.com:8443/x",
      "http://fcm.googleapis.com/x",
      "https://a@fcm.googleapis.com/x",
      "lixo",
    ])
      expect(isPushEndpoint(e)).toBe(false);
  });
});

describe("sendPushToUser", () => {
  const vapid = { ...webpush.generateVAPIDKeys(), subject: "https://exemplo.pt" };
  const device = (id: string) => {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    return {
      id,
      endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
      p256dh: ecdh.getPublicKey("base64url"),
      auth: randomBytes(16).toString("base64url"),
    };
  };

  function fakeDb(subs: ReturnType<typeof device>[]) {
    const deleted: string[] = [];
    const eqs = (then: (id: string) => void) => {
      const q = {
        eq: (c: string, v: string) => (c === "id" && then(v), q),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok),
      };
      return q;
    };
    const db = {
      from: () => ({
        select: () => ({ eq: async () => ({ data: subs, error: null }) }),
        update: () => eqs(() => undefined),
        delete: () => eqs((id) => deleted.push(id)),
      }),
    } as unknown as Parameters<typeof sendPushToUser>[0];
    return { db, deleted };
  }

  it("cifra, assina, apaga as expiradas e conta as falhas, sem usar url.parse()", async () => {
    const { db, deleted } = fakeDb([device("boa"), device("expirada"), device("falha")]);
    const status: Record<string, number> = { boa: 201, expirada: 410, falha: 503 };
    const seen: RequestInit[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      seen.push(init!);
      return new Response(null, { status: status[String(url).split("/").pop()!]! });
    }) as unknown as typeof fetch;
    const warnings: string[] = [];
    const onWarning = (w: Error & { code?: string }) => warnings.push(w.code ?? "");
    process.on("warning", onWarning);
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const r = await sendPushToUser(
      db,
      "u1",
      { title: "t", body: "b", tag: "a-1" },
      vapid,
      fetchImpl,
    );
    await new Promise((ok) => setImmediate(ok));
    process.off("warning", onWarning);

    expect(r).toEqual({ sent: 1, removed: 1, failed: 1 });
    expect(deleted).toEqual(["expirada"]);
    const h = new Headers(seen[0]!.headers);
    expect(h.get("authorization")).toMatch(/^vapid t=.+, k=/);
    expect(h.get("content-encoding")).toBe("aes128gcm");
    expect(h.get("ttl")).toBe("21600");
    expect(h.get("topic")).toBe("a-1");
    expect((seen[0]!.body as Uint8Array).length).toBeGreaterThan(80);
    expect(warnings).not.toContain("DEP0169");
  });
});
