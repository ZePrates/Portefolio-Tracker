import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui-bits";
import { privateEUR } from "@/components/private-value";
import { plainAmount } from "@/lib/irs-summary";
import { cn } from "@/lib/utils";

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error("O browser não deixou copiar. Seleciona o valor e copia à mão.");
  }
}

/**
 * Montante que se copia ao tocar, no formato dos formulários ("1234,56").
 * No modo privado fica desfocado e não se copia.
 */
export function CopyAmount({
  value,
  label,
  hidden,
  className,
}: {
  value: number;
  /** O que é o valor, para o aviso e para leitores de ecrã (ex.: "Valor de realização"). */
  label: string;
  hidden: boolean;
  className?: string;
}) {
  if (hidden) return <span className={cn("num", className)}>{privateEUR(value, true)}</span>;
  const text = plainAmount(value);
  return (
    <button
      type="button"
      title={`Copiar ${text}`}
      aria-label={`${label}: ${text} euros. Copiar`}
      onClick={() => void copyText(text, `${label}: ${text} copiado.`)}
      className={cn(
        "num -mx-1 inline-flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-1 underline decoration-border-strong decoration-dotted underline-offset-4 transition-colors hover:bg-accent sm:min-h-6",
        className,
      )}
    >
      {privateEUR(value, false)}
      <Copy aria-hidden className="h-3 w-3 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** Copia uma tabela inteira, para colar numa folha de cálculo. */
export function CopyTableButton({
  text,
  what,
  disabled,
}: {
  text: () => string;
  /** O que se copia, para o aviso (ex.: "Mais-valias de 2026"). */
  what: string;
  disabled?: boolean;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={disabled}
      title="Copia as linhas para colar no Excel"
      onClick={() => void copyText(text(), `${what}: copiado. Cola numa folha de cálculo.`)}
    >
      <Copy aria-hidden className="h-3.5 w-3.5" />
      Copiar tabela
    </Button>
  );
}
