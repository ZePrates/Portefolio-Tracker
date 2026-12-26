import { describe, expect, it } from "vitest";
import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import {
  authAction,
  isConnectionError,
  REFRESH_ON_RETURN_MS,
  shouldRefreshOnReturn,
} from "@/lib/connection";

describe("isConnectionError", () => {
  it("só reconhece a falha de rede, não a sessão recusada", () => {
    expect(isConnectionError(new AuthRetryableFetchError("Failed to fetch", 0))).toBe(true);
    expect(isConnectionError(new AuthApiError("Invalid Refresh Token", 400, "x"))).toBe(false);
    expect(isConnectionError(null)).toBe(false);
  });
});

describe("authAction", () => {
  it("voltar ao separador com o mesmo utilizador não relê nada", () => {
    expect(authAction("SIGNED_IN", "a", "a")).toBe("none");
    expect(authAction("TOKEN_REFRESHED", "a", "a")).toBe("none");
  });
  it("a sessão recuperada ao abrir a app não repete os primeiros pedidos", () => {
    expect(authAction("SIGNED_IN", "a", undefined)).toBe("none");
    expect(authAction("INITIAL_SESSION", "a", undefined)).toBe("none");
  });
  it("entrar ou trocar de conta relê; sair apaga", () => {
    expect(authAction("SIGNED_IN", "a", null)).toBe("reload");
    expect(authAction("SIGNED_IN", "b", "a")).toBe("reload");
    expect(authAction("USER_UPDATED", "a", "a")).toBe("reload");
    expect(authAction("SIGNED_OUT", null, "a")).toBe("clear");
  });
});

describe("shouldRefreshOnReturn", () => {
  it("só relê dados com 5 minutos ou mais", () => {
    expect(shouldRefreshOnReturn(1000, 1000 + REFRESH_ON_RETURN_MS - 1)).toBe(false);
    expect(shouldRefreshOnReturn(1000, 1000 + REFRESH_ON_RETURN_MS)).toBe(true);
  });
});
