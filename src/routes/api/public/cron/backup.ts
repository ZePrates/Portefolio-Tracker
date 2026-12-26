import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

/**
 * Cópia de segurança semanal (agendada no GitHub Actions): lê as tabelas da app,
 * cifra-as com a BACKUP_PASSPHRASE e guarda o ficheiro num armazenamento privado
 * da Vercel, fora do Supabase. Protegida pelo segredo de cron. A resposta aparece
 * nos registos públicos do GitHub: não leva dados da carteira.
 */
export const Route = createFileRoute("/api/public/cron/backup")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;

        const { BACKUP_BUCKET, passphraseProblem } = await import("@/lib/backup");
        const { serviceKeyProblem } = await import("@/lib/daily-snapshot");
        const passphrase = process.env["BACKUP_PASSPHRASE"];
        const problem =
          passphraseProblem(passphrase) ??
          serviceKeyProblem(process.env["EXTERNAL_SUPABASE_SERVICE_KEY"]);
        if (problem) return Response.json({ error: problem }, { status: 500 });

        const { getExternalAdminClient } =
          await import("@/integrations/supabase/admin-external.server");
        const admin = getExternalAdminClient();
        if (!admin) {
          return Response.json({ error: "Sem acesso à base de dados externa." }, { status: 500 });
        }
        const { runBackup, vercelBackupStore } = await import("@/lib/backup.server");
        const { todayLisbon } = await import("@/lib/dates");
        try {
          const result = await runBackup({
            date: todayLisbon(),
            now: new Date().toISOString(),
            passphrase: passphrase!,
            store: await vercelBackupStore(),
            readPage: async (table, orderBy, from, to) => {
              // Os tipos gerados não conhecem todas as tabelas da base externa.
              let query = admin.from(table as "assets").select("*");
              for (const column of orderBy) query = query.order(column);
              const { data, error } = await query.range(from, to);
              if (error) throw new Error(`Leitura de ${table}: ${error.code}`);
              return (data ?? []) as Record<string, unknown>[];
            },
            readFile: async (path) => {
              const { data, error } = await admin.storage.from(BACKUP_BUCKET).download(path);
              if (error || !data) throw new Error(error?.message ?? "vazio");
              return Buffer.from(await data.arrayBuffer());
            },
          });
          // 207: a cópia ficou guardada, mas sem algum ficheiro; o GitHub avisa por email.
          return Response.json(result, { status: result.filesSkipped > 0 ? 207 : 200 });
        } catch (e) {
          console.error("[backup]", e);
          return Response.json(
            { error: "A cópia falhou. O motivo está nos registos da Vercel." },
            { status: 500 },
          );
        }
      },
    },
  },
});
