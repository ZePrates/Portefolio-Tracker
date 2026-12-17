import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AXIS_LINE, AXIS_TICK, ChartFrame, GRID_PROPS } from "@/components/chart-kit";
import { dateXAxis } from "@/lib/chart-dates";
import { todayLisbon } from "@/lib/dates";
import {
  formatDatePt,
  formatDayMonthPt,
  formatMoney,
  formatNumber,
  formatPct,
  formatQuantity,
} from "@/lib/format";
import { getAssetPriceHistory } from "@/lib/price-chart.functions";
import {
  buildPriceChart,
  firstBuyDate,
  isShortRange,
  PRICE_RANGES,
  rangeStart,
  type PriceChartRow,
  type PriceRange,
  type TradeIn,
} from "@/lib/price-chart";
import { cn } from "@/lib/utils";

const UP = "var(--color-success)";
const DOWN = "var(--color-destructive)";
const BUY = "var(--color-chart-1)";
const SELL = "var(--color-chart-4)";
const DIV = "var(--color-chart-3)";

function PriceTooltip({
  active,
  payload,
  currency,
  hidden,
}: {
  active?: boolean;
  payload?: Array<{ payload?: PriceChartRow }>;
  currency: string;
  hidden: boolean;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <div className="min-w-36 rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg">
      <p className="mb-1 font-medium">{formatDatePt(row.date)}</p>
      <p className="num">Fecho: {formatMoney(row.price, currency)}</p>
      {row.trades?.map((t, i) => (
        <p key={i} className="num" style={{ color: t.type === "buy" ? BUY : SELL }}>
          {t.type === "buy" ? "Compra" : "Venda"}
          {hidden ? "" : ` de ${formatQuantity(t.quantity)}`} a {formatMoney(t.price, currency)}
        </p>
      ))}
      {row.exDividend !== undefined && <p style={{ color: DIV }}>Ex-date de dividendo</p>}
    </div>
  );
}

/**
 * Gráfico de preço da posição: fechos do Yahoo no intervalo escolhido, com o
 * preço médio de compra e os pontos das compras, vendas e ex-dates.
 */
export function AssetPriceChart({
  assetId,
  transactions,
  averagePrice,
  averageCurrency,
  averagePriceEur,
  hidden,
}: {
  assetId: string;
  transactions: readonly TradeIn[];
  /** Preço médio de compra na moeda nativa do ativo. */
  averagePrice: number | null;
  averageCurrency: string | null;
  /** Preço médio de compra em EUR (com o câmbio da corretora). */
  averagePriceEur: number | null;
  hidden: boolean;
}) {
  const firstBuy = useMemo(() => firstBuyDate(transactions), [transactions]);
  // Por omissão mostra a posição toda: todas as compras e o preço médio.
  const [range, setRange] = useState<PriceRange>(firstBuy ? "Posição" : "1A");
  const historyFn = useServerFn(getAssetPriceHistory);
  const today = todayLisbon();
  const from = rangeStart(range, today, firstBuy);
  const [currencyMode, setCurrencyMode] = useState<"auto" | "native" | "EUR">("auto");
  const { data, isLoading, isError } = useQuery({
    queryKey: ["asset-price-history", assetId, from, currencyMode],
    queryFn: () => historyFn({ data: { assetId, from, currency: currencyMode } }),
    staleTime: 30 * 60 * 1000,
    retry: 1,
  });

  const chart = useMemo(
    () =>
      data
        ? buildPriceChart({
            points: data.points,
            currency: data.currency,
            trades: data.spot ? [] : transactions,
            exDates: data.spot ? [] : data.exDates,
            ...(data.spot
              ? { averagePrice: null, averageCurrency: null }
              : data.currency === "EUR" && (averageCurrency ?? "").toUpperCase() !== "EUR"
                ? { averagePrice: averagePriceEur, averageCurrency: "EUR" }
                : { averagePrice, averageCurrency }),
          })
        : null,
    [data, transactions, averagePrice, averageCurrency, averagePriceEur],
  );

  // Sem símbolo (P2P, preço manual): não há gráfico a mostrar.
  if (data === null && !isLoading && !isError) return null;

  const currency = data?.currency ?? "EUR";
  const up = (chart?.changePct ?? 0) >= 0;
  const color = up ? UP : DOWN;
  const dates = chart?.rows.map((r) => r.date) ?? [];
  const axis = isShortRange(range, from, today)
    ? { tickFormatter: formatDayMonthPt, minTickGap: 32 }
    : dateXAxis(dates);
  const gradientId = `price-fill-${assetId}`;

  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">
            {data?.spot ? "Cotação spot" : "Preço"}
            {data && (
              <span className="ml-2 font-normal text-muted-foreground">
                {data.symbol} · {currency}
                {data.spot ? " por onça" : ""}
              </span>
            )}
          </h3>
          {data?.converted && (
            <p className="text-xs text-muted-foreground">
              Convertido de {data.quoteCurrency} para EUR pelo câmbio de cada dia; compras e preço
              médio em euros, com o câmbio da corretora.
            </p>
          )}
          {chart && (
            <p className="num text-xs text-muted-foreground">
              {formatMoney(chart.last, currency)}{" "}
              <span className={up ? "text-success" : "text-destructive"}>
                {chart.changePct >= 0 ? "+" : ""}
                {formatPct(chart.changePct)}
              </span>{" "}
              no período · mín. {formatMoney(chart.min, currency)} · máx.{" "}
              {formatMoney(chart.max, currency)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data && data.quoteCurrency !== "EUR" && (
            <div className="flex gap-1" role="group" aria-label="Moeda do gráfico">
              {(["EUR", data.quoteCurrency] as const).map((c) => {
                const active = data.currency === c;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCurrencyMode(c === "EUR" ? "EUR" : "native")}
                    aria-pressed={active}
                    className={cn(
                      "rounded-md border px-2 py-1 text-xs font-medium transition-colors",
                      active
                        ? "border-primary text-primary"
                        : "border-border text-muted-foreground hover:bg-muted",
                    )}
                  >
                    {c}
                  </button>
                );
              })}
            </div>
          )}
          <div className="flex gap-1" role="group" aria-label="Intervalo do gráfico">
            {PRICE_RANGES.filter((r) => r !== "Posição" || firstBuy).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                aria-pressed={range === r}
                className={cn(
                  "rounded-md px-2 py-1 text-xs font-medium transition-colors",
                  range === r
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted",
                )}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      <ChartFrame
        label={
          chart
            ? `Preço de ${data?.symbol} no período: de ${formatMoney(chart.first, currency)} para ${formatMoney(chart.last, currency)} (${formatPct(chart.changePct)}).`
            : "Gráfico de preço"
        }
        height={240}
        loading={isLoading}
        empty={!chart}
        emptyLabel={
          isError || data === null
            ? "Não foi possível obter o histórico de preços."
            : "Sem fechos suficientes neste intervalo."
        }
      >
        <ComposedChart data={chart?.rows ?? []} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.25} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid {...GRID_PROPS} />
          <XAxis dataKey="date" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} {...axis} />
          <YAxis
            tick={AXIS_TICK}
            axisLine={false}
            tickLine={false}
            width={56}
            domain={["auto", "auto"]}
            tickFormatter={(v: number) => formatNumber(v, v >= 1000 ? 0 : 2)}
          />
          <Tooltip
            content={<PriceTooltip currency={currency} hidden={hidden} />}
            cursor={{ stroke: "var(--color-border-strong)" }}
          />
          {chart?.averagePrice != null && (
            <ReferenceLine
              y={chart.averagePrice}
              ifOverflow="extendDomain"
              stroke="var(--color-muted-foreground)"
              strokeDasharray="4 4"
              label={{
                value: `Preço médio ${formatMoney(chart.averagePrice, currency)}`,
                position: "insideTopLeft",
                fontSize: 10,
                fill: "var(--color-muted-foreground)",
              }}
            />
          )}
          <Area
            type="monotone"
            dataKey="price"
            name="Fecho"
            stroke={color}
            strokeWidth={1.75}
            fill={`url(#${gradientId})`}
            isAnimationActive={false}
            dot={false}
            activeDot={{ r: 3 }}
          />
          <Line
            dataKey="exDividend"
            name="Ex-date"
            stroke="none"
            isAnimationActive={false}
            dot={{ r: 3, fill: DIV, stroke: "var(--color-background)", strokeWidth: 1 }}
            activeDot={false}
            legendType="none"
          />
          <Line
            dataKey="buy"
            name="Compra"
            stroke="none"
            isAnimationActive={false}
            dot={{ r: 4.5, fill: BUY, stroke: "var(--color-background)", strokeWidth: 1.5 }}
            activeDot={false}
            legendType="none"
          />
          <Line
            dataKey="sell"
            name="Venda"
            stroke="none"
            isAnimationActive={false}
            dot={{ r: 4.5, fill: SELL, stroke: "var(--color-background)", strokeWidth: 1.5 }}
            activeDot={false}
            legendType="none"
          />
        </ComposedChart>
      </ChartFrame>

      {chart && (chart.buys > 0 || chart.sells > 0 || chart.exDates > 0 || chart.averagePrice) && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {chart.buys > 0 && (
            <li className="flex items-center gap-1.5">
              <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: BUY }} />
              Compras ({chart.buys})
            </li>
          )}
          {chart.sells > 0 && (
            <li className="flex items-center gap-1.5">
              <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: SELL }} />
              Vendas ({chart.sells})
            </li>
          )}
          {chart.exDates > 0 && (
            <li className="flex items-center gap-1.5">
              <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: DIV }} />
              Ex-dates ({chart.exDates})
            </li>
          )}
          {chart.averagePrice != null && (
            <li className="flex items-center gap-1.5">
              <span aria-hidden className="w-3 border-t border-dashed border-muted-foreground" />
              Preço médio de compra
            </li>
          )}
        </ul>
      )}
      {chart && chart.tradesBefore > 0 && (
        <p className="text-xs text-muted-foreground">
          {chart.tradesBefore === 1
            ? "1 movimento é anterior a este intervalo"
            : `${chart.tradesBefore} movimentos são anteriores a este intervalo`}
          {firstBuy ? " — escolhe «Posição» para ver todas as compras." : "."}
        </p>
      )}
      {data?.spot && (
        <p className="text-xs text-muted-foreground">
          Cotação internacional do metal; o valor da posição usa o preço por grama em EUR.
        </p>
      )}
    </section>
  );
}
