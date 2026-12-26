import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { X } from "lucide-react";
import { CartesianGrid, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";
import {
  AXIS_LINE,
  AXIS_TICK,
  ChartFrame,
  ChartLegend,
  ChartTooltip,
  GRID_PROPS,
  INVESTED_COLOR,
  INVESTED_DASH,
} from "@/components/chart-kit";
import { Button, Segmented } from "@/components/ui-bits";
import { ChangePct } from "@/components/sparkline";
import { dateXAxis, formatChartTooltipDate } from "@/lib/chart-dates";
import { getComparisonSeries, SP500_ID } from "@/lib/compare.functions";
import { MAX_COMPARE, rebaseToHundred } from "@/lib/compare";
import { todayLisbon } from "@/lib/dates";
import { formatDatePt, formatNumber } from "@/lib/format";
import { rangeStart, type PriceRange } from "@/lib/price-chart";
import { assetCurrentValue, isOpenPosition, type Asset } from "@/lib/portfolio-types";

const RANGES = (["1M", "6M", "1A", "5A"] as PriceRange[]).map((r) => ({ value: r, label: r }));
const COLORS = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
];
const SP500_COLOR = INVESTED_COLOR;

/**
 * Comparação de até 5 ativos (e do S&P 500) em base 100: todos começam em
 * 100 no início do período, para ver qual se comportou melhor.
 */
export function CompareAssets({ assets }: { assets: Asset[] }) {
  const candidates = useMemo(
    () =>
      assets
        .filter((a) => isOpenPosition(a) && a.class !== "p2p")
        .sort((a, b) => assetCurrentValue(b) - assetCurrentValue(a)),
    [assets],
  );
  const [picked, setPicked] = useState<string[] | null>(null);
  // Por omissão, as 3 maiores posições.
  const selected = picked ?? candidates.slice(0, 3).map((a) => a.id);
  const [sp500, setSp500] = useState(true);
  const [range, setRange] = useState<PriceRange>("1A");
  const from = rangeStart(range, todayLisbon());

  const seriesFn = useServerFn(getComparisonSeries);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["compare-series", [...selected].sort(), from, sp500],
    queryFn: () => seriesFn({ data: { assetIds: selected, from, sp500 } }),
    enabled: selected.length > 0 || sp500,
    staleTime: 10 * 60 * 1000,
  });

  const byId = useMemo(() => new Map(candidates.map((a) => [a.id, a])), [candidates]);
  const order = [...selected, ...(sp500 ? [SP500_ID] : [])];
  const colorOf = (id: string) =>
    id === SP500_ID ? SP500_COLOR : (COLORS[selected.indexOf(id) % COLORS.length] ?? COLORS[0]!);
  const nameOf = (id: string) =>
    id === SP500_ID ? "S&P 500 (EUR)" : (byId.get(id)?.ticker ?? byId.get(id)?.name ?? id);

  const { rows, summary } = useMemo(() => rebaseToHundred(data ?? [], from), [data, from]);
  const visible = order.filter((id) => summary.some((s) => s.id === id && s.change != null));

  const setSelected = (ids: string[]) => setPicked(ids.slice(0, MAX_COMPARE));
  const available = candidates.filter((a) => !selected.includes(a.id));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {selected.map((id) => (
          <span
            key={id}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border pl-2.5 text-xs"
          >
            <span
              aria-hidden
              className="h-2 w-2 rounded-full"
              style={{ background: colorOf(id) }}
            />
            {nameOf(id)}
            <button
              type="button"
              onClick={() => setSelected(selected.filter((x) => x !== id))}
              aria-label={`Tirar ${byId.get(id)?.name ?? id} da comparação`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
            >
              <X aria-hidden className="h-3 w-3" />
            </button>
          </span>
        ))}
        {selected.length < MAX_COMPARE && available.length > 0 && (
          <select
            aria-label="Adicionar ativo à comparação"
            value=""
            onChange={(e) => e.target.value && setSelected([...selected, e.target.value])}
            className="min-h-9 w-full rounded-md border border-border bg-background px-2 py-1 text-xs sm:w-56"
          >
            <option value="">+ Adicionar ativo…</option>
            {available.map((a) => (
              <option key={a.id} value={a.id}>
                {a.ticker ? `${a.ticker} — ${a.name}` : a.name}
              </option>
            ))}
          </select>
        )}
        <label className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground sm:ml-auto">
          <input
            type="checkbox"
            checked={sp500}
            onChange={(e) => setSp500(e.target.checked)}
            className="accent-primary"
          />
          S&amp;P 500
        </label>
        <Segmented
          label="Período da comparação"
          value={range}
          options={RANGES}
          onChange={setRange}
        />
      </div>

      <ChartFrame
        label={`Comparação em base 100 de ${visible.map(nameOf).join(", ")} desde ${formatDatePt(from)}.`}
        height={300}
        loading={isLoading}
        empty={rows.length < 2}
        emptyLabel={
          isError
            ? "Não foi possível obter os preços."
            : order.length === 0
              ? "Escolhe pelo menos um ativo."
              : "Sem fechos suficientes neste período."
        }
      >
        <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid {...GRID_PROPS} />
          <XAxis
            dataKey="date"
            tick={AXIS_TICK}
            axisLine={AXIS_LINE}
            tickLine={false}
            {...dateXAxis(rows.map((r) => r.date))}
          />
          <YAxis
            tick={AXIS_TICK}
            axisLine={false}
            tickLine={false}
            width={44}
            domain={["auto", "auto"]}
            tickFormatter={(v: number) => formatNumber(v, 0)}
          />
          <ReferenceLine y={100} stroke="var(--color-border-strong)" />
          <Tooltip
            content={
              <ChartTooltip
                labelFormatter={formatChartTooltipDate}
                valueFormatter={(v) => formatNumber(v, 1)}
              />
            }
          />
          {visible.map((id) => (
            <Line
              key={id}
              type="monotone"
              dataKey={id}
              name={nameOf(id)}
              stroke={colorOf(id)}
              strokeWidth={id === SP500_ID ? 1.5 : 2}
              strokeDasharray={id === SP500_ID ? INVESTED_DASH : undefined}
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ChartFrame>

      {isError && (
        <Button variant="outline" size="sm" onClick={() => void refetch()}>
          Tentar de novo
        </Button>
      )}

      {visible.length > 0 && (
        <ChartLegend
          items={visible.map((id) => ({
            label: nameOf(id),
            color: colorOf(id),
            dashed: id === SP500_ID,
            value: (
              <ChangePct
                value={summary.find((x) => x.id === id)?.change ?? null}
                className="font-medium"
              />
            ),
          }))}
        />
      )}
    </div>
  );
}
