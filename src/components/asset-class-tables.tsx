import type { ReactNode } from "react";
import { ArrowLeftRight, Download, Ellipsis, History, Pencil, Trash2 } from "lucide-react";
import {
  type Asset,
  type AssetClass,
  assetCurrentValue,
  assetInvested,
  assetPL,
  assetRealizedPL,
} from "@/lib/portfolio-types";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { privateQuantity } from "@/components/private-quantity";
import { formatDatePt, formatPct, formatPercent } from "@/lib/format";
import { AssetAvatar } from "@/components/asset-avatar";
import { Delta, IconButton } from "@/components/ui-bits";
import { DataTable, type Column } from "@/components/data-table";
import { cn } from "@/lib/utils";
import {
  assetSortValue as sortValue,
  isQuantityClass as isQuantityAsset,
  paysDividendsClass as paysDividends,
  shortAssetName,
} from "@/lib/asset-class";
import { privateEUR, privateMoney } from "@/components/private-value";
import { ChangePct, Sparkline } from "@/components/sparkline";
import type { PriceTrend } from "@/lib/price-history";

export interface AssetRowActions {
  /** Abre a ficha (movimentos, comprar/vender, composição). */
  onOpen: (a: Asset) => void;
  onEdit: (a: Asset) => void;
  onRemove: (a: Asset) => void;
  onImportDividends: (a: Asset) => void;
  /** Ativo cujos dividendos estão a ser atualizados. */
  importingId: string | null;
  /** Tendência por ativo (fechos guardados), por id. */
  trends?: Record<string, PriceTrend> | undefined;
}

interface TableProps extends AssetRowActions {
  assetClass: AssetClass;
  title: string;
  rows: Asset[];
  hidden: boolean;
}

/** Peças partilhadas pelas duas tabelas (nome, menu, valores com moeda original). */
function rowParts({
  assetClass,
  hidden,
  onOpen,
  onEdit,
  onRemove,
  onImportDividends,
  importingId,
}: Omit<TableProps, "title" | "rows">) {
  const showYield = assetClass === "acao_dividendo" || assetClass === "reit";
  const quantityLabel = assetClass === "metal" ? "Gramas" : assetClass === "p2p" ? "Grupo" : "Qtd.";
  const quantityText = (a: Asset): ReactNode =>
    assetClass === "p2p"
      ? (a.p2p_group ?? "—")
      : a.quantity
        ? privateQuantity(a.quantity, hidden)
        : "—";

  /** Valor em EUR com a moeda original por baixo (ativos em moeda estrangeira). */
  const withNative = (eur: number, native: number | null | undefined, cur: string) => (
    <>
      {privateEUR(eur, hidden)}
      {cur !== "EUR" && native != null && (
        <span className="block whitespace-nowrap text-xs text-muted-foreground">
          {privateMoney(native, cur, hidden)}
        </span>
      )}
    </>
  );
  const rateOf = (a: Asset) =>
    a.current_price_native && a.current_price_native > 0 && a.current_price > 0
      ? a.current_price / a.current_price_native
      : 1;

  /** Nome do ativo: abre a ficha (movimentos, posição e composição). */
  const assetName = (a: Asset) => (
    <button
      type="button"
      onClick={() => onOpen(a)}
      aria-label={`Abrir a ficha de ${a.name}`}
      title={a.name}
      className="flex w-56 min-w-0 items-center gap-3 rounded text-left xl:w-64"
    >
      <AssetAvatar name={a.name} ticker={a.ticker} assetClass={assetClass} />
      <span className="min-w-0">
        <span className="block truncate font-medium leading-snug">{shortAssetName(a.name)}</span>
        {a.ticker && <span className="block text-xs text-muted-foreground">{a.ticker}</span>}
      </span>
    </button>
  );

  /** Menu "⋯" com as ações secundárias de uma linha. */
  const moreMenu = (a: Asset, closed = false) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`Mais ações para ${a.name}`}>
          <Ellipsis aria-hidden className="h-4 w-4" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {closed ? (
          <DropdownMenuItem onSelect={() => onOpen(a)}>
            <History aria-hidden />
            Ver histórico
          </DropdownMenuItem>
        ) : (
          <>
            {paysDividends(assetClass) && a.ticker && (
              <DropdownMenuItem
                disabled={importingId === a.id}
                onSelect={() => onImportDividends(a)}
              >
                <Download aria-hidden />
                Atualizar dividendos
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => onEdit(a)}>
              <Pencil aria-hidden />
              Editar
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => onRemove(a)}
          className="text-destructive focus:bg-destructive/15 focus:text-destructive"
        >
          <Trash2 aria-hidden />
          Eliminar
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const rowActions = (a: Asset) => (
    <div className="flex justify-end gap-1">
      {isQuantityAsset(assetClass) && (
        <IconButton label={`Comprar ou vender ${a.name}`} onClick={() => onOpen(a)}>
          <ArrowLeftRight aria-hidden className="h-4 w-4" />
        </IconButton>
      )}
      {moreMenu(a)}
    </div>
  );
  return {
    showYield,
    quantityLabel,
    quantityText,
    withNative,
    rateOf,
    assetName,
    moreMenu,
    rowActions,
  };
}

const COLUMN_ORDER = [
  "name",
  "value",
  "pl",
  "yield",
  "trend",
  "change1d",
  "change1w",
  "change1m",
  "change1y",
  "currentPrice",
  "buyPrice",
  "quantity",
  "invested",
  "actions",
];

/** Posições abertas de uma classe. */
export function OpenAssetsTable(props: TableProps) {
  const { assetClass, title, rows, hidden } = props;
  const {
    showYield,
    quantityLabel,
    quantityText,
    withNative,
    rateOf,
    assetName,
    moreMenu,
    rowActions,
  } = rowParts(props);
  const trends = props.trends;
  // Não depende de as tendências já terem chegado: as colunas escondidas por omissão
  // decidem-se na primeira vez que a tabela aparece.
  const showTrends = assetClass !== "p2p";
  const trendOf = (a: Asset) => trends?.[a.id];
  const changeColumn = (
    id: string,
    header: string,
    pick: (t: PriceTrend) => number | null,
    defaultHidden = false,
  ): Column<Asset> => ({
    id,
    header: <span title="Variação do preço na moeda da cotação">{header}</span>,
    label: `Variação ${header}`,
    align: "right",
    defaultHidden,
    sortValue: (a) => {
      const t = trendOf(a);
      return t ? pick(t) : null;
    },
    cell: (a) => {
      const t = trendOf(a);
      return <ChangePct value={t ? pick(t) : null} />;
    },
  });
  const trendColumns: Column<Asset>[] = showTrends
    ? [
        {
          id: "trend",
          header: "Último mês",
          label: "Tendência (último mês)",
          cell: (a) => {
            const t = trendOf(a);
            return (
              <Sparkline
                values={t?.spark ?? []}
                label={
                  t
                    ? `Preço de ${a.name} nas últimas ${t.spark.length} sessões`
                    : `Sem histórico de preços de ${a.name}`
                }
              />
            );
          },
        },
        changeColumn("change1d", "1D", (t) => t.change1d),
        changeColumn("change1w", "1S", (t) => t.change1w, true),
        changeColumn("change1m", "1M", (t) => t.change1m),
        changeColumn("change1y", "1A", (t) => t.change1y),
      ]
    : [];
  const openColumns: Column<Asset>[] = [
    {
      id: "name",
      header: "Ativo",
      label: "Ativo",
      required: true,
      sticky: "left",
      sortValue: (a) => sortValue(a, "name"),
      cell: assetName,
    },
    {
      id: "quantity",
      header: quantityLabel,
      align: "right",
      sortValue: (a) => sortValue(a, "quantity"),
      cell: (a) => <span className="text-muted-foreground">{quantityText(a)}</span>,
    },
    ...(isQuantityAsset(assetClass)
      ? ([
          {
            id: "buyPrice",
            header: "Preço compra",
            align: "right",
            sortValue: (a) => sortValue(a, "buyPrice"),
            cell: (a) =>
              withNative(a.average_price ?? 0, a.purchase_price_native, a.native_currency || "EUR"),
          },
          {
            id: "currentPrice",
            header: "Preço atual",
            align: "right",
            sortValue: (a) => sortValue(a, "currentPrice"),
            cell: (a) =>
              withNative(a.current_price ?? 0, a.current_price_native, a.native_currency || "EUR"),
          },
        ] satisfies Column<Asset>[])
      : []),
    ...trendColumns,
    {
      id: "invested",
      header: "Investido",
      align: "right",
      sortValue: (a) => sortValue(a, "invested"),
      cell: (a) =>
        withNative(assetInvested(a), assetInvested(a) / rateOf(a), a.native_currency || "EUR"),
    },
    {
      id: "value",
      header: "Valor atual",
      align: "right",
      sortValue: (a) => sortValue(a, "value"),
      cell: (a) =>
        withNative(
          assetCurrentValue(a),
          assetCurrentValue(a) / rateOf(a),
          a.native_currency || "EUR",
        ),
    },
    {
      id: "pl",
      header: "Ganho",
      align: "right",
      sortValue: (a) => sortValue(a, "pl"),
      cell: (a) => {
        const p = assetPL(a);
        return (
          <span className="flex flex-col items-end">
            <Delta value={p.abs}>{privateEUR(p.abs, hidden)}</Delta>
            <span
              className={cn(
                "text-xs",
                p.abs > 0
                  ? "text-success"
                  : p.abs < 0
                    ? "text-destructive"
                    : "text-muted-foreground",
              )}
            >
              {formatPercent(p.pct)}
            </span>
          </span>
        );
      },
    },
    ...(showYield
      ? ([
          {
            id: "yield",
            header: "Yield",
            align: "right",
            sortValue: (a) => sortValue(a, "yield"),
            cell: (a) => (
              <span className="font-medium text-primary">
                {a.annual_yield == null ? "—" : formatPct(a.annual_yield, 2)}
              </span>
            ),
          },
        ] satisfies Column<Asset>[])
      : []),
    {
      id: "actions",
      header: <span className="sr-only">Ações</span>,
      required: true,
      sticky: "right",
      cell: rowActions,
    },
  ];

  // Da esquerda para a direita, o que mais se consulta; em ecrãs estreitos desliza-se para o resto.
  openColumns.sort((a, b) => COLUMN_ORDER.indexOf(a.id) - COLUMN_ORDER.indexOf(b.id));

  /** Linha do telemóvel: o essencial; quantidade, preços e movimentos ficam na ficha. */
  const openCard = (a: Asset) => {
    const p = assetPL(a);
    const t = showTrends ? trendOf(a) : undefined;
    return (
      <div className="-mr-2 flex items-center gap-1">
        <button
          type="button"
          onClick={() => props.onOpen(a)}
          aria-label={`Abrir a ficha de ${a.name}`}
          className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded text-left"
        >
          <AssetAvatar name={a.name} ticker={a.ticker} assetClass={assetClass} />
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 text-sm font-medium leading-snug">
              {shortAssetName(a.name)}
            </span>
            <span className="num mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
              {t && t.change1d != null ? (
                <>
                  1 dia <ChangePct value={t.change1d} />
                </>
              ) : showYield && a.annual_yield != null ? (
                `Yield ${formatPct(a.annual_yield, 2)}`
              ) : (
                (a.ticker ?? quantityText(a))
              )}
            </span>
          </span>
          {t && (
            <span className="hidden min-[30rem]:block">
              <Sparkline
                values={t.spark}
                width={56}
                height={24}
                label={`Preço de ${a.name} no último mês`}
              />
            </span>
          )}
          <span className="shrink-0 text-right">
            <span className="num block text-sm font-semibold">
              {privateEUR(assetCurrentValue(a), hidden)}
            </span>
            <Delta value={p.abs} className="justify-end text-xs">
              {formatPercent(p.pct)}
            </Delta>
          </span>
        </button>
        {moreMenu(a)}
      </div>
    );
  };

  return (
    <DataTable
      rows={rows}
      columns={openColumns}
      rowKey={(a) => a.id}
      caption={`Posições abertas — ${title}`}
      storageKey={`assets:${assetClass}`}
      defaultSort={{ id: "value", dir: "desc" }}
      onRowClick={props.onOpen}
      searchText={(a) => `${a.name} ${a.ticker ?? ""} ${a.isin ?? ""}`}
      searchPlaceholder="Pesquisar por nome, ticker ou ISIN…"
      renderCard={openCard}
    />
  );
}

/** Posições totalmente vendidas, com o Realizado. */
export function ClosedAssetsTable(props: TableProps) {
  const { title, rows, hidden } = props;
  const { assetName, moreMenu } = rowParts(props);
  const closedColumns: Column<Asset>[] = [
    {
      id: "name",
      header: "Ativo",
      required: true,
      sortValue: (a) => sortValue(a, "name"),
      cell: assetName,
    },
    {
      id: "realized",
      header: "Realizado",
      align: "right",
      sortValue: (a) => assetRealizedPL(a),
      cell: (a) => (
        <Delta value={assetRealizedPL(a)}>{privateEUR(assetRealizedPL(a), hidden)}</Delta>
      ),
    },
    {
      id: "fees",
      header: "Comissões",
      align: "right",
      sortValue: (a) => a.total_fees ?? 0,
      cell: (a) => (
        <span className="text-muted-foreground">{privateEUR(a.total_fees ?? 0, hidden)}</span>
      ),
    },
    {
      id: "closed",
      header: "Fecho",
      align: "right",
      sortValue: (a) => a.closed_at ?? "",
      cell: (a) => <span className="text-muted-foreground">{formatDatePt(a.closed_at)}</span>,
    },
    {
      id: "actions",
      header: <span className="sr-only">Ações</span>,
      required: true,
      cell: (a) => <div className="flex justify-end">{moreMenu(a, true)}</div>,
    },
  ];

  const closedCard = (a: Asset) => (
    <div className="-mr-2 flex items-center gap-1">
      <button
        type="button"
        onClick={() => props.onOpen(a)}
        aria-label={`Abrir a ficha de ${a.name}`}
        className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded text-left"
      >
        <AssetAvatar name={a.name} ticker={a.ticker} assetClass={props.assetClass} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm font-medium leading-snug">
            {shortAssetName(a.name)}
          </span>
          <span className="block text-xs text-muted-foreground">
            Fechada a {formatDatePt(a.closed_at)}
          </span>
        </span>
        <Delta value={assetRealizedPL(a)} className="shrink-0 text-sm">
          {privateEUR(assetRealizedPL(a), hidden)}
        </Delta>
      </button>
      {moreMenu(a, true)}
    </div>
  );

  return (
    <DataTable
      rows={rows}
      columns={closedColumns}
      rowKey={(a) => a.id}
      caption={`Posições fechadas — ${title}`}
      defaultSort={{ id: "closed", dir: "desc" }}
      onRowClick={props.onOpen}
      renderCard={closedCard}
    />
  );
}
