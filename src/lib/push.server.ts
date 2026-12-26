/**
 * Envio Web Push (VAPID) — só servidor. A chave privada nunca chega ao browser.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/external-types";

type Db = SupabaseClient<Database>;

export interface PushPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export function vapidConfig(): VapidConfig | null {
  const env = typeof process !== "undefined" ? process.env : {};
  const publicKey = env["VAPID_PUBLIC_KEY"]?.trim();
  const privateKey = env["VAPID_PRIVATE_KEY"]?.trim();
  const subject = env["VAPID_SUBJECT"]?.trim() || "https://portefolio-tracker.vercel.app";
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject };
}

export function vapidPublicKey(): string | null {
  const key = typeof process !== "undefined" ? process.env["VAPID_PUBLIC_KEY"]?.trim() : "";
  return key ? key : null;
}

/**
 * Serviços de push dos browsers (Chrome/Edge/Android, Firefox, Safari, Windows).
 * O endereço vem do browser e é o servidor que lhe faz o pedido: sem esta lista,
 * uma subscrição forjada punha o servidor a contactar um endereço qualquer.
 */
const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  ".push.apple.com",
  ".notify.windows.com",
];

export function isPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return false;
  return PUSH_HOSTS.some((h) =>
    h.startsWith(".") ? url.hostname.endsWith(h) : url.hostname === h,
  );
}

const PUSH_TIMEOUT_MS = 10_000;

export interface SendResult {
  sent: number;
  removed: number;
  failed: number;
}

/** Envia a todas as subscrições de um utilizador; remove as que o serviço de push deu como expiradas. */
export async function sendPushToUser(
  db: Db,
  userId: string,
  payload: PushPayload,
  config: VapidConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  const { data: subs, error } = await db
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  const webpush = (await import("web-push")).default;
  const result: SendResult = { sent: 0, removed: 0, failed: 0 };
  const body = JSON.stringify(payload);

  for (const s of subs ?? []) {
    try {
      if (!isPushEndpoint(s.endpoint)) throw new Error("endereço de push desconhecido");
      // A web-push só cifra e assina; o envio é por fetch, com tempo limite. O
      // `sendNotification` dela não tem limite por omissão e usa `url.parse()`,
      // a origem do aviso DEP0169 nos registos da Vercel.
      const request = webpush.generateRequestDetails(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        body,
        {
          TTL: 6 * 60 * 60,
          urgency: "normal",
          ...(payload.tag
            ? { topic: payload.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) }
            : {}),
        },
      );
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) headers.set(name, String(value));
      // O fetch calcula o tamanho a partir do corpo.
      headers.delete("content-length");
      headers.set(
        "Authorization",
        webpush.getVapidHeaders(
          new URL(s.endpoint).origin,
          config.subject,
          config.publicKey,
          config.privateKey,
          "aes128gcm",
        ).Authorization,
      );
      const res = await fetchImpl(s.endpoint, {
        method: "POST",
        headers,
        body: new Uint8Array(request.body),
        redirect: "error",
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      });
      await res.body?.cancel();
      if (res.status === 404 || res.status === 410) {
        await db.from("push_subscriptions").delete().eq("id", s.id).eq("user_id", userId);
        result.removed++;
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      console.error(`[push] envio falhou (${e instanceof Error ? e.message : "sem detalhe"})`);
      result.failed++;
      continue;
    }
    result.sent++;
    await db
      .from("push_subscriptions")
      .update({ last_success_at: new Date().toISOString() })
      .eq("id", s.id)
      .eq("user_id", userId);
  }
  return result;
}
