import { useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteTransaction, updateTransaction } from "@/lib/portfolio.functions";
import { formatDatePt, parseNumberOr } from "@/lib/format";
import { Button, Field, IconButton, TextInput, useConfirm } from "@/components/ui-bits";
import { useUnsavedChanges } from "@/components/ui/close-request";
import { editValues } from "@/lib/movement-edit";
import { validateTradeForm, type TradeFormValues } from "@/lib/trade-form";
import { cn, pnlTone as tone } from "@/lib/utils";
import { todayLisbon } from "@/lib/dates";
import { privateEUR } from "@/components/private-value";
import { privateQuantity } from "@/components/private-quantity";

export interface PositionTx {
  id: string;
  type: string;
  quantity: number;
  price: number;
  total: number;
  /** Comissão em EUR. */
  fee: number;
  /** Comissão na moeda do ativo, que é a que se edita e se envia ao servidor. */
  fee_native?: number | null;
  fx_rate?: number | null;
  traded_at: string;
  realized_pl: number | null;
  price_native: number | null;
  native_currency: string;
}

const num = (s: string) => parseNumberOr(s, 0);
const typeLabel = (t: PositionTx) => (t.type === "buy" ? "Compra" : "Venda");

/** Movimentos à vista no telemóvel antes de "Ver todos". */
const MOBILE_ROWS = 5;

/** Histórico de movimentos, com edição e apagar em linha. */
export function TransactionHistory({
  transactions,
  isMetal,
  hidden,
  onChanged,
}: {
  transactions: PositionTx[];
  isMetal: boolean;
  hidden: boolean;
  /** Depois de editar ou apagar (recalcular a carteira). */
  onChanged: () => Promise<void>;
}) {
  const askConfirm = useConfirm();
  const deleteTxFn = useServerFn(deleteTransaction);
  const [editingTx, setEditingTx] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const feeLabel = isMetal ? "Ágio" : "Comissão";

  const removeTx = async (t: PositionTx) => {
    if (deleting) return;
    const ok = await askConfirm({
      title: `Apagar o movimento de ${formatDatePt(t.traded_at)}?`,
      description: "A posição e o custo FIFO são recalculados sem este movimento.",
      confirmLabel: "Apagar",
      destructive: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await deleteTxFn({ data: { id: t.id } });
      toast.success("Movimento apagado.");
      await onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível apagar o movimento.");
    } finally {
      setDeleting(false);
    }
  };

  const actions = (t: PositionTx) => {
    const which = `${typeLabel(t).toLowerCase()} de ${formatDatePt(t.traded_at)}`;
    return (
      <div className="flex shrink-0 justify-end">
        <IconButton label={`Editar ${which}`} onClick={() => setEditingTx(t.id)}>
          <Pencil aria-hidden className="h-4 w-4" />
        </IconButton>
        <IconButton
          label={`Apagar ${which}`}
          disabled={deleting}
          className="hover:bg-destructive/15 hover:text-destructive"
          onClick={() => void removeTx(t)}
        >
          <Trash2 aria-hidden className="h-4 w-4" />
        </IconButton>
      </div>
    );
  };

  const editForm = (t: PositionTx) => (
    <EditMovement
      key={t.id}
      tx={t}
      isMetal={isMetal}
      onClose={() => setEditingTx(null)}
      onSaved={onChanged}
    />
  );
  const editing = transactions.find((t) => t.id === editingTx);
  const mobileRows = showAll ? transactions : transactions.slice(0, MOBILE_ROWS);

  return (
    <section>
      <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        Histórico de movimentos
      </h3>
      {editing && <div className="mb-3">{editForm(editing)}</div>}
      {transactions.length === 0 ? (
        <p className="text-sm text-muted-foreground">Sem movimentos registados.</p>
      ) : (
        <>
          {/* Telemóvel: uma linha por movimento, sem scroll horizontal */}
          <ul className="divide-y divide-border/60 rounded-lg border border-border sm:hidden">
            {mobileRows.map((t) => (
              <li
                key={t.id}
                className={cn(
                  "flex items-center gap-1 py-1.5 pl-3 pr-1 text-sm",
                  t.id === editingTx && "bg-accent/40",
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {typeLabel(t)}{" "}
                    <span className="font-normal text-muted-foreground">
                      {formatDatePt(t.traded_at)}
                    </span>
                  </p>
                  <p className="num text-xs text-muted-foreground">
                    {privateQuantity(Number(t.quantity), hidden)}
                    {isMetal ? " g" : ""} × {privateEUR(Number(t.price), hidden)}
                    {Number(t.fee ?? 0) > 0 && (
                      <>
                        {" "}
                        · {feeLabel.toLowerCase()} {privateEUR(Number(t.fee), hidden)}
                      </>
                    )}
                  </p>
                  {t.realized_pl != null && (
                    <p className="num text-xs text-muted-foreground">
                      Realizado{" "}
                      <span className={tone(Number(t.realized_pl))}>
                        {privateEUR(Number(t.realized_pl), hidden)}
                      </span>
                    </p>
                  )}
                </div>
                {actions(t)}
              </li>
            ))}
          </ul>
          {!showAll && transactions.length > MOBILE_ROWS && (
            <Button
              variant="ghost"
              className="mt-1 w-full sm:hidden"
              onClick={() => setShowAll(true)}
            >
              Ver os {transactions.length} movimentos
            </Button>
          )}

          <div className="hidden max-h-64 overflow-auto rounded-lg border border-border sm:block">
            <table className="w-full text-sm">
              <caption className="sr-only">Histórico de movimentos</caption>
              <thead className="sticky top-0 z-10 bg-popover text-xs uppercase text-muted-foreground">
                <tr className="border-b border-border text-left">
                  <th scope="col" className="px-3 py-2 font-medium">
                    Data
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Tipo
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {isMetal ? "Gramas" : "Qtd."}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {isMetal ? "Spot/g" : "Preço"}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {feeLabel}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Realizado
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Ações
                  </th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((t) => (
                  <tr
                    key={t.id}
                    className={cn(
                      "border-b border-border/60 last:border-0",
                      t.id === editingTx && "bg-accent/40",
                    )}
                  >
                    <td className="px-3 py-1.5">{formatDatePt(t.traded_at)}</td>
                    <td className="px-3 py-1.5">{typeLabel(t)}</td>
                    <td className="px-3 py-1.5 text-right">
                      {privateQuantity(Number(t.quantity), hidden)}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {privateEUR(Number(t.price), hidden)}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {privateEUR(Number(t.fee ?? 0), hidden)}
                    </td>
                    <td
                      className={cn(
                        "px-3 py-1.5 text-right",
                        t.realized_pl != null && tone(Number(t.realized_pl)),
                      )}
                    >
                      {t.realized_pl != null ? privateEUR(Number(t.realized_pl), hidden) : "—"}
                    </td>
                    <td className="px-3 py-1.5">{actions(t)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

/** Editar um movimento: os mesmos campos da compra/venda, com o erro junto a cada um. */
function EditMovement({
  tx,
  isMetal,
  onClose,
  onSaved,
}: {
  tx: PositionTx;
  isMetal: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const updateTxFn = useServerFn(updateTransaction);
  const initial = useMemo(() => editValues(tx), [tx]);
  const [form, setForm] = useState<TradeFormValues>(initial);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [submitted, setSubmitted] = useState(false);
  const changed = (Object.keys(initial) as (keyof TradeFormValues)[]).filter(
    (k) => form[k] !== initial[k],
  );
  useUnsavedChanges(changed.length > 0);

  const errors = validateTradeForm(form, todayLisbon());
  const err = (k: keyof TradeFormValues) =>
    submitted || changed.includes(k) ? errors[k] : undefined;
  const set = (k: keyof TradeFormValues) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const currency = tx.native_currency || "EUR";

  const save = async () => {
    setSubmitted(true);
    if (busy.current || Object.keys(errors).length > 0) return;
    if (changed.length === 0) {
      onClose();
      return;
    }
    busy.current = true;
    setSaving(true);
    try {
      await updateTxFn({
        data: {
          id: tx.id,
          quantity: num(form.quantity),
          price_native: num(form.price),
          fee_native: num(form.fee),
          traded_at: form.date,
        },
      });
      toast.success("Movimento atualizado.");
      onClose();
      await onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível atualizar o movimento.");
      busy.current = false;
      setSaving(false);
    }
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="space-y-3 rounded-xl border border-border bg-background/50 p-4"
    >
      <p className="text-sm font-medium">
        Editar {typeLabel(tx).toLowerCase()} de {formatDatePt(tx.traded_at)}
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label={isMetal ? "Gramas" : "Quantidade"} error={err("quantity")}>
          <TextInput
            autoFocus
            inputMode="decimal"
            autoComplete="off"
            value={form.quantity}
            onChange={set("quantity")}
          />
        </Field>
        <Field label={`${isMetal ? "Spot/g" : "Preço"} (${currency})`} error={err("price")}>
          <TextInput
            inputMode="decimal"
            autoComplete="off"
            value={form.price}
            onChange={set("price")}
          />
        </Field>
        <Field label={`${isMetal ? "Ágio" : "Comissão"} (${currency})`} error={err("fee")}>
          <TextInput
            inputMode="decimal"
            autoComplete="off"
            value={form.fee}
            onChange={set("fee")}
          />
        </Field>
        <Field label="Data" error={err("date")}>
          <TextInput
            type="date"
            max={todayLisbon()}
            value={form.date}
            onChange={set("date")}
            className="max-sm:px-2.5 max-sm:text-sm"
          />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
          Cancelar
        </Button>
        <Button type="submit" loading={saving}>
          Guardar
        </Button>
      </div>
    </form>
  );
}
