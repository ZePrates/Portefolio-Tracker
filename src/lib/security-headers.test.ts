import { describe, expect, it } from "vitest";
import { withSecurityHeaders } from "./security-headers";

const opts = { supabaseUrl: "https://abc.supabase.co" };
const res = (type: string, status = 200) =>
  new Response("x", { status, headers: { "content-type": type } });

describe("withSecurityHeaders", () => {
  it("HTML: não pode ser posto numa moldura e só fala com a app e o Supabase", () => {
    const h = withSecurityHeaders(res("text/html; charset=utf-8", 500), opts);
    expect(h.status).toBe(500);
    const csp = h.headers.get("content-security-policy")!;
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("connect-src 'self' https://abc.supabase.co wss://abc.supabase.co;");
    expect(csp).not.toContain("vercel.live");
    expect(h.headers.get("x-content-type-options")).toBe("nosniff");
  });
  it("dados: nunca ficam em cache", () => {
    const h = withSecurityHeaders(res("application/json"), opts).headers;
    expect(h.get("cache-control")).toBe("private, no-store");
    expect(h.get("content-security-policy")).toBeNull();
  });
  it("a barra da Vercel só é permitida nas previews", () => {
    const h = withSecurityHeaders(res("text/html"), { ...opts, preview: true }).headers;
    expect(h.get("content-security-policy")).toContain("https://vercel.live");
  });
});
