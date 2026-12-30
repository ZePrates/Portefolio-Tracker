import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { CircleCheck, FileUp, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Badge, Button, Card, ErrorState, useConfirm } from "@/components/ui-bits";
import { usePrivateMode } from "@/components/private-mode";
import { privateEUR, privateText } from "@/components/private-value";
import { commitElementumImport, previewElementumImport } from "@/lib/elementum.functions";
import type { ElementumAction, ElementumPlan, ElementumPlannedRow } from "@/lib/elementum";
import { formatDatePt, formatNumber } from "@/lib/format";
import { readPdfText } from "@/lib/pdf-text";
import { invalidatePortfolio } from "@/lib/portfolio-queries";
import { cn } from "@/lib/utils";

const MAX_BYTES = 10_000_000;
/** Espaço inquebrável entre número e unidade. */
const NBSP = String.fromCharCode(0xa0);

interface PdfFile {
  name: string;
  text: string;
}

const ACTION: Record<ElementumAction, { label: string; tone: "info" | "neutral" | "warn" }> = {
  insert: { label: "Novo", tone: "info" },
  duplicate: { label: "Já registado", tone: "neutral" },
  review: { label: "A rever", tone: "warn" },
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const grams = (v: number, hidden: boolean) =>
  privateText(`${formatNumber(v, 2)}${NBSP}g`, hidden, `000,00${NBSP}g`);

async function readPdf(file: File): Promise<PdfFile> {
  if (file.size > MAX_BYTES) throw new Error(`${file.name}: demasiado grande (máximo 10 MB).`);
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf")
    throw new Error(`${file.name}: escolhe o PDF da página do depósito.`);
  try {
    return { name: file.name, text: await readPdfText(new Uint8Array(await file.arrayBuffer())) };
  } catch (e) {
    console.error("[pdf] leitura falhou:", e);
    throw new Error(`${file.name}: não foi possível ler este PDF.`);
  }
}

/** Importa compras e taxas de armazenamento a partir do PDF da Elementum. */
export function ElementumImportCard() {
  const { hidden } = usePrivateMode();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const previewFn = useServerFn(previewElementumImport);
  const commitFn = useServerFn(commitElementumImport);
  const inputId = useId();
  const [dragging, setDragging] = useState(false);
  const [reading, setReading] = useState(false);
  const [files, setFiles] = useState<PdfFile[]>([]);
  const [fileErrors, setFileErrors] = useState<string[]>([]);

  const preview = useMutation({
    mutationFn: (list: PdfFile[]) => previewFn({ data: { files: list } }),
  });
  const commit = useMutation({
    mutationFn: (list: PdfFile[]) => commitFn({ data: { files: list } }),
    onSuccess: async (res) => {
      await invalidatePortfolio(queryClient);
      if (res.warning) toast.warning(res.warning, { duration: 12_000 });
      else toast.success("Movimentos da Elementum importados.");
      // Volta a comparar: tudo passa a "Já registado" e o saldo fica conferido.
      preview.mutate(files);
    },
    onError: (e: Error) => {
      void invalidatePortfolio(queryClient);
      toast.error(e.message);
    },
  });

  const readFiles = async (list: File[]) => {
    if (list.length === 0 || reading || commit.isPending) return;
    setReading(true);
    const results = await Promise.allSettled(list.map(readPdf));
    setReading(false);
    setFileErrors(
      results.flatMap((r) =>
        r.status === "rejected"
          ? [r.reason instanceof Error ? r.reason.message : "Não foi possível ler o ficheiro."]
          : [],
      ),
    );
    const read = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    setFiles(read);
    commit.reset();
    preview.reset();
    if (read.length > 0) preview.mutate(read);
  };

  const plans = preview.data?.plans ?? [];
  const errors = [...fileErrors, ...(preview.data?.errors ?? [])];
  const buys = plans.reduce((s, p) => s + p.summary.buys, 0);
  const fees = plans.reduce((s, p) => s + p.summary.fees, 0);
  const toWrite = buys + fees;

  const runCommit = async () => {
    const parts = [
      buys > 0 ? plural(buys, "compra", "compras") : null,
      fees > 0 ? plural(fees, "taxa de armazenamento", "taxas de armazenamento") : null,
    ].filter(Boolean);
    const ok = await confirm({
      title: "Importar estes movimentos?",
      description: `Vão ser gravadas ${parts.join(" e ")}. O que já está registado não se repete.`,
      confirmLabel: "Importar",
    });
    if (ok) commit.mutate(files);
  };

  return (
    <Card title="Importar da Elementum">
      <ol className="mb-3 list-inside list-decimal space-y-1 text-sm text-muted-foreground">
        <li>No telemóvel, abre o depósito na área de cliente da Elementum.</li>
        <li>
          Na <em>Sequência histórica</em>, toca nas datas que ainda não registaste para as abrir: as
          linhas fechadas não trazem valores.
        </li>
        <li>
          No menu do browser, escolhe <em>Partilhar → Imprimir → Guardar como PDF</em> e traz o
          ficheiro para aqui.
        </li>
      </ol>
      <label
        htmlFor={inputId}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void readFiles([...e.dataTransfer.files]);
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring",
          dragging ? "border-primary bg-primary/5" : "border-border hover:bg-accent/40",
        )}
      >
        <FileUp aria-hidden className="h-6 w-6 text-muted-foreground" />
        <span className="text-sm font-medium [overflow-wrap:anywhere]">
          {reading
            ? "A ler…"
            : files.length > 0
              ? files.map((f) => f.name).join(", ")
              : "Escolhe o PDF da Elementum"}
        </span>
        <span className="text-xs text-muted-foreground">
          Podes escolher vários. São lidos no teu browser e nada é gravado antes de confirmares.
        </span>
        <input
          id={inputId}
          type="file"
          multiple
          accept="application/pdf,.pdf"
          className="sr-only"
          onChange={(e) => {
            void readFiles([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      </label>

      {errors.length > 0 && (
        <ul role="alert" className="mt-3 space-y-1 text-sm text-destructive">
          {errors.map((m) => (
            <li key={m} className="[overflow-wrap:anywhere]">
              {m}
            </li>
          ))}
        </ul>
      )}
      {preview.isPending && (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          A comparar com os movimentos registados…
        </p>
      )}
      {preview.isError && (
        <div className="mt-3">
          <ErrorState
            title="Não foi possível analisar o PDF"
            description={`${preview.error.message} Nada foi gravado.`}
            onRetry={() => preview.mutate(files)}
          />
        </div>
      )}

      {plans.map((p) => (
        <PlanView key={p.depositRef} plan={p} hidden={hidden} />
      ))}

      {plans.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button onClick={runCommit} loading={commit.isPending} disabled={toWrite === 0}>
            Importar {toWrite > 0 ? `(${toWrite})` : ""}
          </Button>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {commit.isPending
              ? "A gravar e a recalcular a posição. Não feches a página."
              : toWrite === 0
                ? "Não há nada novo para importar."
                : "Nada é gravado antes de confirmares."}
          </p>
        </div>
      )}
    </Card>
  );
}

function PlanView({ plan, hidden }: { plan: ElementumPlan; hidden: boolean }) {
  const shown = plan.rows.filter((r) => r.action !== "duplicate");
  const b = plan.balance;
  const willWrite = plan.summary.buys + plan.summary.fees > 0;
  return (
    <section className="mt-5 space-y-3" aria-label={`Pré-visualização de ${plan.assetName}`}>
      <div>
        <h3 className="text-sm font-semibold">{plan.assetName}</h3>
        <p className="text-xs text-muted-foreground">
          Depósito {plan.depositRef}
          {plan.summary.duplicate > 0 &&
            ` · ${plural(plan.summary.duplicate, "movimento já registado", "movimentos já registados")}`}
          {plan.ignored > 0 &&
            ` · ${plural(plan.ignored, "pagamento ou fatura ignorado", "pagamentos ou faturas ignorados")}`}
        </p>
      </div>

      {shown.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {shown.map((r, i) => (
            <PlannedRow key={i} planned={r} hidden={hidden} />
          ))}
        </ul>
      )}

      {b && (
        <p
          role={b.ok ? "status" : "alert"}
          className={cn(
            "flex items-start gap-2 rounded-lg border p-3 text-sm",
            b.ok ? "border-success/40 bg-success/10" : "border-warning/40 bg-warning/10",
          )}
        >
          {b.ok ? (
            <CircleCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />
          ) : (
            <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          )}
          <span>
            {b.ok ? (
              <>
                O saldo bate certo: {grams(b.portal, hidden)} na Elementum e {grams(b.app, hidden)}{" "}
                na app{willWrite && " depois de importar"}.
              </>
            ) : (
              <>
                O saldo não bate certo: {grams(b.portal, hidden)} na Elementum e{" "}
                {grams(b.app, hidden)} na app{willWrite && " depois de importar"}. Falta algum
                movimento
                {plan.collapsed.length > 0 && (
                  <>
                    , talvez numa das linhas fechadas no PDF (
                    {plan.collapsed.map((d) => formatDatePt(d)).join(", ")}). Abre-as no portal e
                    guarda o PDF outra vez
                  </>
                )}
                .
              </>
            )}
          </span>
        </p>
      )}
      {!b && plan.collapsed.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Linhas fechadas no PDF, que não se leram:{" "}
          {plan.collapsed.map((d) => formatDatePt(d)).join(", ")}.
        </p>
      )}
    </section>
  );
}

function PlannedRow({ planned, hidden }: { planned: ElementumPlannedRow; hidden: boolean }) {
  const { row, action, reason } = planned;
  const title =
    row.kind === "buy"
      ? "Compra"
      : row.kind === "storage"
        ? "Taxa de armazenamento"
        : row.description || "Movimento";
  return (
    <li className="space-y-1.5 px-3 py-2.5 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">
            {formatDatePt(row.date)}
            {row.grams != null && <> · {grams(row.grams, hidden)}</>}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {row.amount != null && (
            <p className="num font-semibold">{privateEUR(row.amount, hidden)}</p>
          )}
          <Badge tone={ACTION[action].tone}>{ACTION[action].label}</Badge>
        </div>
      </div>
      {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
    </li>
  );
}
