import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { CalendarDays } from "lucide-react";
import {
  Badge,
  Card,
  ErrorState,
  KpiGridSkeleton,
  MetricCard,
  Segmented,
} from "@/components/ui-bits";
import { DataTable, type Column } from "@/components/data-table";
import { DividendCalendarView } from "@/components/dividend-calendar-view";
import { usePrivateMode } from "@/components/private-mode";
import { getDividendCalendar } from "@/lib/insights.functions";
import { todayLisbon } from "@/lib/dates";
import { listDividends } from "@/lib/portfolio.functions";
import { withAnnounced, type CalendarEvent } from "@/lib/announced-dividends";
import type { Dividend } from "@/lib/portfolio-types";
import { formatDatePt } from "@/lib/format";
import { privateQuantity } from "@/components/private-quantity";
import { privateEUR, privateMoney } from "@/components/private-value";

const HORIZONS = [6, 12, 24] as const;

const originBadge = (e: CalendarEvent) =>
  e.announced ? <Badge tone="info">Anunciado</Badge> : <Badge>Projetado</Badge>;

/** Projeção dos próximos dividendos (separador "Calendário" da página Dividendos). */
export function DividendCalendarPanel() {
  const { hidden } = usePrivateMode();
  const fetchCalendar = useServerFn(getDividendCalendar);
  const [months, setMonths] = useState<(typeof HORIZONS)[number]>(12);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["dividend-calendar", months],
    queryFn: () => fetchCalendar({ data: { months } }),
    placeholderData: keepPreviousData,
  });
  const fetchDividends = useServerFn(listDividends);
  const dividendsQ = useQuery({ queryKey: ["dividends"], queryFn: () => fetchDividends() });

  const today = todayLisbon();
  const events = useMemo(
    () => withAnnounced(data?.events ?? [], (dividendsQ.data ?? []) as Dividend[], today),
    [data?.events, dividendsQ.data, today],
  );
  const announced = events.filter((e) => e.announced);
  const sum = (rows: CalendarEvent[], key: "net" | "gross") => rows.reduce((s, e) => s + e[key], 0);

  const columns: Column<CalendarEvent>[] = [
    {
      id: "payment",
      header: "Pagamento",
      required: true,
      sortValue: (e) => e.paymentDate,
      cell: (e) => formatDatePt(e.paymentDate),
    },
    {
      id: "asset",
      header: "Ativo",
      required: true,
      sortValue: (e) => e.assetName.toLowerCase(),
      cell: (e) => <span className="font-medium">{e.assetName}</span>,
    },
    {
      id: "origin",
      header: "Origem",
      sortValue: (e) => (e.announced ? 0 : 1),
      cell: originBadge,
    },
    {
      id: "ex",
      header: "Ex-dividendo",
      defaultHidden: true,
      sortValue: (e) => e.exDate,
      cell: (e) => formatDatePt(e.exDate),
    },
    {
      id: "qty",
      header: "Qtd.",
      align: "right",
      sortValue: (e) => e.quantity,
      cell: (e) => privateQuantity(e.quantity, hidden),
    },
    {
      id: "perShare",
      header: "Por ação",
      align: "right",
      defaultHidden: true,
      sortValue: (e) => e.perShareNative,
      cell: (e) => privateMoney(e.perShareNative, e.currency, hidden),
    },
    {
      id: "gross",
      header: "Bruto",
      align: "right",
      sortValue: (e) => e.gross,
      cell: (e) => privateEUR(e.gross, hidden),
    },
    {
      id: "net",
      header: "Líquido",
      align: "right",
      required: true,
      sortValue: (e) => e.net,
      cell: (e) => <span className="font-medium">{privateEUR(e.net, hidden)}</span>,
    },
  ];

  const card = (e: CalendarEvent) => (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="font-medium leading-snug">{e.assetName}</p>
        <p className="text-xs text-muted-foreground">
          {formatDatePt(e.paymentDate)}
          {e.quantity > 0 && <> · {privateQuantity(e.quantity, hidden)} un.</>}
        </p>
        {e.announced && <div className="mt-1">{originBadge(e)}</div>}
      </div>
      <div className="shrink-0 text-right">
        <p className="num font-semibold">{privateEUR(e.net, hidden)}</p>
        <p className="num text-xs text-muted-foreground">bruto {privateEUR(e.gross, hidden)}</p>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-muted-foreground">
          Junta os dividendos já anunciados aos projetados pelo histórico de cada ativo, com a
          retenção na fonte do país.
        </p>
        <Segmented
          label="Horizonte"
          value={months}
          options={HORIZONS.map((h) => ({ value: h, label: `${h} meses` }))}
          onChange={setMonths}
          className="bg-card"
        />
      </div>

      {isError || dividendsQ.isError ? (
        <ErrorState
          onRetry={() => {
            if (isError) void refetch();
            if (dividendsQ.isError) void dividendsQ.refetch();
          }}
        />
      ) : isLoading || dividendsQ.isLoading || !data ? (
        <KpiGridSkeleton count={3} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-3">
            <MetricCard
              label={`Líquido previsto (${months} meses)`}
              value={privateEUR(sum(events, "net"), hidden)}
              sub={
                announced.length > 0 ? (
                  <>já anunciados: {privateEUR(sum(announced, "net"), hidden)}</>
                ) : (
                  "Só projeção: nada anunciado neste momento"
                )
              }
              className="col-span-2 lg:col-span-1"
            />
            <MetricCard label="Bruto previsto" value={privateEUR(sum(events, "gross"), hidden)} />
            <MetricCard label="Pagamentos previstos" value={String(events.length)} />
          </div>

          <Card
            title="Calendário"
            icon={<CalendarDays aria-hidden className="h-4 w-4 text-primary" />}
            description="Os projetados são estimativas: o valor real depende da decisão de cada empresa."
          >
            {events.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Sem pagamentos projetados: faltam dividendos no histórico.
              </p>
            ) : (
              <DividendCalendarView events={events} today={today} months={months} />
            )}
          </Card>

          {events.length > 0 && (
            <section aria-labelledby="cal-lista" className="space-y-3">
              <h2 id="cal-lista" className="text-base font-semibold">
                Pagamentos previstos
              </h2>
              <DataTable
                rows={events}
                columns={columns}
                rowKey={(e) => `${e.assetId}-${e.exDate}-${e.paymentDate}`}
                caption="Pagamentos de dividendos previstos"
                storageKey="calendar"
                defaultSort={{ id: "payment", dir: "asc" }}
                searchText={(e) => e.assetName}
                searchPlaceholder="Pesquisar ativo…"
                pageSize={25}
                renderCard={card}
              />
            </section>
          )}

          {data.skipped.length > 0 && (
            <Card title="Fora da projeção" description="Ativos sem histórico suficiente.">
              <ul className="space-y-1.5 text-sm">
                {data.skipped.map((s) => (
                  <li
                    key={s.assetId}
                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
                  >
                    <span className="min-w-0">{s.assetName}</span>
                    <Badge>{s.reason}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
