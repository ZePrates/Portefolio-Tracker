import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authenticateCronRequest } from "./cron-auth";

const request = (authorization?: string) =>
  new Request("https://exemplo.test/api/public/cron/x", {
    method: "POST",
    ...(authorization ? { headers: { authorization } } : {}),
  });
const status = async (authorization?: string) =>
  (await authenticateCronRequest(request(authorization)))?.status ?? "aceite";

describe("segredo das tarefas agendadas", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "segredo-novo");
    vi.stubEnv("CRON_SECRET_PREVIOUS", undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("aceita só o segredo certo", async () => {
    expect(await status("Bearer segredo-novo")).toBe("aceite");
    expect(await status("Bearer outro")).toBe(401);
    expect(await status("Bearer segredo-novo-e-mais")).toBe(401);
    expect(await status("segredo-novo")).toBe(401);
    expect(await status()).toBe(401);
  });

  it("durante a troca do segredo aceita também o anterior", async () => {
    vi.stubEnv("CRON_SECRET_PREVIOUS", "segredo-antigo");
    expect(await status("Bearer segredo-antigo")).toBe("aceite");
    expect(await status("Bearer segredo-novo")).toBe("aceite");
    expect(await status("Bearer outro")).toBe(401);
  });

  it("sem segredo configurado recusa tudo (não fica aberto)", async () => {
    vi.stubEnv("CRON_SECRET", undefined);
    vi.stubEnv("CRON_SECRET_PREVIOUS", "segredo-antigo");
    expect(await status("Bearer segredo-antigo")).toBe(500);
    expect(await status("Bearer undefined")).toBe(500);
  });
});
