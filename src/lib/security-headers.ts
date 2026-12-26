/**
 * Cabeçalhos de segurança das respostas do servidor (páginas, server functions e
 * /api). Os ficheiros estáticos são servidos pela Vercel e não passam por aqui.
 */

export interface SecurityHeaderOptions {
  /** Origem do Supabase, o único serviço externo que o browser contacta. */
  supabaseUrl: string;
  /** Nas previews, a barra de comentários da Vercel é carregada de vercel.live. */
  preview?: boolean;
}

export function contentSecurityPolicy({ supabaseUrl, preview }: SecurityHeaderOptions): string {
  const origin = new URL(supabaseUrl).origin;
  const live = preview ? " https://vercel.live" : "";
  return [
    "default-src 'self'",
    // 'unsafe-inline': o tema e a hidratação do TanStack vêm em <script> no HTML.
    // Mesmo assim, nenhum script de fora carrega e connect-src trava o envio de dados.
    `script-src 'self' 'unsafe-inline'${live}`,
    `style-src 'self' 'unsafe-inline'${live}`,
    `img-src 'self' data: blob:${live}`,
    `font-src 'self' data:${live}`,
    `connect-src 'self' ${origin} ${origin.replace(/^http/, "ws")}${live}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    `frame-src ${live.trim() || "'none'"}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** Só o HTML leva CSP; tudo o que não é HTML pode ter dados da carteira e não fica em cache. */
export function withSecurityHeaders(response: Response, options: SecurityHeaderOptions): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  if ((headers.get("content-type") ?? "").includes("text/html")) {
    headers.set("Content-Security-Policy", contentSecurityPolicy(options));
  } else {
    headers.set("Cache-Control", "private, no-store");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
