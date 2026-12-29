// The one holdings table: the whole list on the Holdings page (filters, Edit and Delete), the largest few on the
// Overview. The columns, sorting and phone cards are the same in both.
import { useMemo, type ReactNode } from "react";
import type { Row } from "../api";
import { ASSET_TYPES, DASH, asOfLabel, assetTypeOption, isNum, money, mwrBasis, pct, plainPct, priceWithCcy, qty, signClass, signedMoney, typeLabel } from "../format";
import { currencySplit } from "../pnl";
import { useSortFilter } from "../useSortFilter";
import { DataTable, type Column, type PhoneSortOption } from "./DataTable";
import { HoldingChip } from "./HoldingChip";
import { Pill } from "./Pill";
import { Sparkline } from "./Sparkline";

/** The holding's price in the reporting currency, so prices in different currencies sort against each other. */
const unitBase = (r: Row): number | null => (isNum(r.value_base) && isNum(r.quantity) && r.quantity > 0 ? r.value_base / r.quantity : null);

// A holding's weight is its value over the total, so one order serves both.
const PHONE_SORT: readonly PhoneSortOption[] = [
  { key: "value", label: "Value and weight", dir: "desc" },
  { key: "pnl_pct", label: "P/L %", dir: "desc" },
  { key: "pnl", label: "P/L amount", dir: "desc" },
  { key: "today_pct", label: "Today %", dir: "desc" },
  { key: "mwr", label: "Annual return", dir: "desc" },
  { key: "name", label: "Name", dir: "asc" },
  { key: "type", label: "Type", dir: "asc" },
];

const PL_OPTIONS = [
  { value: "all", label: "All P/L" },
  { value: "gains", label: "Gains only" },
  { value: "losses", label: "Losses only" },
] as const;

/** Under a foreign holding's P/L: the same in its own currency, as a broker app shows it. */
function LocalPnl({ row, base }: { row: Row; base: string }) {
  const split = row.closed ? null : currencySplit(row, base);
  if (!split) return null;
  return (
    <small className="pl-local" title={`P/L in ${split.currency}, without the exchange-rate move since you bought`}>
      {split.currency} {pct(split.local)}
    </small>
  );
}

function makeColumns(base: string): readonly Column<Row>[] {
  return [
    { key: "icon", header: "Symbol", hideHeader: true, className: "c-ic", cell: (r) => <HoldingChip id={r.id} /> },
    {
      key: "name",
      header: "Name",
      sortKey: "name",
      className: "c-nm",
      link: true,
      cell: (r) => (
        <span className="nm">
          <b>{r.name}</b>
          <small>
            {[r.symbol || r.id, typeLabel(r.type), r.currency].filter(Boolean).join(" · ")}
            {/* everything bought has been sold: kept for its realized P/L, out of the portfolio's value */}
            {r.closed && " · Closed"}
          </small>
          {r.check && (
            <small className="check" title={r.check}>
              {r.check}
            </small>
          )}
        </span>
      ),
    },
    {
      key: "price",
      header: "Price",
      sortKey: "price",
      align: "right",
      className: "c-px",
      cell: (r) => (
        <span className="px">
          {isNum(r.price) ? priceWithCcy(r.price, r.price_currency) : DASH}
          <small>
            {isNum(r.quantity) ? `${qty(r.quantity)} ${r.quantity === 1 ? "unit" : "units"}` : DASH} · <span className="tag">{r.price_source}</span>
          </small>
          {isNum(r.price) && r.as_of && <span className="sr-only"> as of {asOfLabel(r.as_of)}</span>}
        </span>
      ),
    },
    { key: "trend", header: "Trend", className: "c-sp", cell: (r) => <Sparkline values={r.spark} /> },
    {
      key: "value",
      header: `Value (${base})`,
      label: "Value",
      sortKey: "value",
      align: "right",
      className: "c-val",
      cell: (r) => (
        <span className="val">
          {money(r.value_base, base)}
          {isNum(r.weight) && (
            <small title="Share of the portfolio's value">
              {plainPct(r.weight)}
              <span className="sr-only"> of the portfolio</span>
            </small>
          )}
        </span>
      ),
    },
    {
      key: "pl",
      header: "P/L",
      term: "unrealizedPL",
      sortKey: "pnl_pct",
      align: "right",
      className: "c-pl",
      cell: (r) => (
        <span className="pl">
          <Pill fraction={r.pnl_pct} />
          {isNum(r.pnl_base) && <small className={signClass(r.pnl_base)}>{signedMoney(r.pnl_base, base)}</small>}
          <LocalPnl row={r} base={base} />
        </span>
      ),
    },
    {
      key: "mwr",
      header: "Annual return",
      term: "xirr",
      sortKey: "mwr",
      align: "right",
      className: "c-ret",
      cell: (r) =>
        r.mwr ? (
          <span className="ret" title={mwrBasis(r.mwr)}>
            <Pill fraction={r.mwr.rate} />
            {/* the column is narrow: the short form shows, the full one is read out and in the tooltip */}
            <small aria-hidden="true">{r.mwr.annualised ? "a year" : `since ${r.mwr.since}`}</small>
            <span className="sr-only">{mwrBasis(r.mwr)}</span>
          </span>
        ) : (
          <span className="ret" title="Needs transactions with known amounts">
            {DASH}
          </span>
        ),
    },
  ];
}

interface HoldingsTableProps {
  rows: readonly Row[];
  base: string;
  flashes: Record<string, "up" | "down">;
  /** Only the first few in the current order, without the filter bar (the Overview). */
  limit?: number;
  /** Buttons at the end of each row (Edit, Delete). */
  actions?: (row: Row) => ReactNode;
  expanded?: (row: Row) => ReactNode;
}

export function HoldingsTable({ rows, base, flashes, limit, actions, expanded }: HoldingsTableProps) {
  const short = limit !== undefined;
  const common = useMemo(() => makeColumns(base), [base]);
  const columns = actions ? [...common, { key: "actions", header: "Actions", hideHeader: true, className: "acts", cell: actions }] : common;
  const sf = useSortFilter<Row>({
    id: short ? "overview-holdings" : "holdings-manage",
    rows,
    saveFilter: !short, // no filter bar in the short list, so a filter saved by an older version must not apply either
    fields: {
      name: { type: "text", value: (r) => r.name },
      type: { type: "text", value: (r) => typeLabel(r.type) },
      price: { type: "number", value: unitBase },
      value: { type: "number", value: (r) => r.value_base },
      pnl: { type: "number", value: (r) => r.pnl_base },
      pnl_pct: { type: "number", value: (r) => r.pnl_pct },
      today_pct: { type: "number", value: (r) => r.today_pct },
      mwr: { type: "number", value: (r) => r.mwr?.rate ?? null },
    },
    search: (r) => [r.name, r.id, r.symbol, typeLabel(r.type), r.currency].filter(Boolean).join(" "),
    defaultSort: { key: "value", dir: "desc" },
    selects: [
      {
        key: "type",
        label: "Asset type",
        options: [{ value: "all", label: "All types" }, ...ASSET_TYPES.map((t) => ({ value: t, label: assetTypeOption(t) }))],
        test: (r, v) => v === "all" || r.type === v,
      },
      {
        key: "pl",
        label: "Profit and loss",
        options: PL_OPTIONS,
        test: (r, v) => (v === "gains" ? isNum(r.pnl_pct) && r.pnl_pct > 0 : v === "losses" ? isNum(r.pnl_pct) && r.pnl_pct < 0 : true),
      },
    ],
  });
  return (
    <DataTable
      sf={sf}
      columns={columns}
      rowKey={(r) => r.id}
      label="holdings"
      variant="rows"
      className={actions ? "with-acts" : undefined}
      rowHref={(r) => `/holding/${encodeURIComponent(r.id)}`}
      rowClassName={(r) => (flashes[r.id] ? `flash-${flashes[r.id]}` : undefined)}
      phoneSort={PHONE_SORT}
      noFilter={short}
      limit={limit}
      expanded={expanded}
    />
  );
}
