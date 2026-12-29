import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { ApiError, endpoints, errorMessage, type Instrument, type Row } from "../api";
import { Alert } from "../components/Alert";
import { Card, CardHeader } from "../components/Card";
import { BlockSkeleton } from "../components/Skeleton";
import { AddHoldingWizard } from "../components/AddHoldingWizard";
import { HoldingsTable } from "../components/HoldingsTable";
import { OldHoldings } from "../components/OldHoldings";
import { Select } from "../components/Select";
import { ASSET_TYPES, assetTypeOption, parseDecimal } from "../format";
import { useResource, useTitle } from "../hooks";
import { Link, navigate, useSearch } from "../router";
import { useBase, useLive } from "../live";

interface FormState {
  instrument_id: string;
  name: string;
  asset_type: string;
  currency: string;
  market_symbol: string;
  price_divisor: string;
  notes: string;
}

const EMPTY: FormState = {
  instrument_id: "",
  name: "",
  asset_type: "stock",
  currency: "",
  market_symbol: "",
  price_divisor: "1",
  notes: "",
};

function toForm(i: Instrument): FormState {
  return {
    instrument_id: i.instrument_id,
    name: i.name,
    asset_type: i.asset_type,
    currency: i.currency,
    market_symbol: i.market_symbol ?? "",
    price_divisor: String(i.price_divisor),
    notes: i.notes ?? "",
  };
}

/** A holding with its live figures. One the snapshot doesn't have yet (just added, or the server has only just
 *  started) shows what its record says, and dashes for the rest. */
function toRow(i: Instrument, live: Row | undefined): Row {
  const record = { id: i.instrument_id, name: i.name, type: i.asset_type, currency: i.currency, symbol: i.market_symbol };
  if (live) return { ...live, ...record };
  return {
    ...record,
    price: null, price_currency: null, price_source: "stored", as_of: null, prev_close: null, quantity: null, avg_cost: null,
    value: null, value_base: null, cost_base: null, pnl: null, pnl_base: null, pnl_pct: null, today_base: null, today_pct: null,
    lots: 0, sells: 0, realized_base: null, closed: false, spark: [], check: "", weight: null, mwr: null,
  };
}

/** What the delete flow is doing for one holding. */
type DeleteState =
  | { id: string; step: "ask" }
  | { id: string; step: "purchases"; count: number; message: string };

export function HoldingsPage() {
  useTitle("Holdings");
  const list = useResource(() => endpoints.instruments(), []);
  const [editing, setEditing] = useState<{ mode: "add" } | { mode: "edit"; id: string } | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [delState, setDelState] = useState<DeleteState | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  const [delError, setDelError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  // Adding goes through the wizard; this form only edits an existing holding.
  const open = (mode: "add" | { edit: Instrument }) => {
    if (mode === "add") {
      setEditing({ mode: "add" });
    } else {
      setForm(toForm(mode.edit));
      setEditing({ mode: "edit", id: mode.edit.instrument_id });
    }
  };

  useEffect(() => {
    if (editing?.mode === "edit") {
      formRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      formRef.current?.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus({ preventScroll: true });
    }
  }, [editing]);

  // /holdings?add=1 (e.g. from the empty Overview) opens the add-holding wizard at once.
  const search = useSearch();
  useEffect(() => {
    if (new URLSearchParams(search).get("add") === "1") {
      setEditing({ mode: "add" });
      navigate("/holdings", { replace: true });
    }
  }, [search]);

  const remove = async (id: string, confirmPurchases: number) => {
    setDelBusy(true);
    setDelError(null);
    try {
      await endpoints.deleteInstrument(id, confirmPurchases);
      setDelState(null);
      list.reload();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const m = /confirm_purchases=(\d+)/.exec(err.message);
        if (m) {
          setDelState({ id, step: "purchases", count: Number(m[1]), message: err.message });
          setDelBusy(false);
          return;
        }
      }
      setDelError(errorMessage(err));
    } finally {
      setDelBusy(false);
    }
  };

  const live = useLive();
  const base = useBase();
  const items = list.data ?? [];
  const rows = useMemo(() => {
    const byId = new Map((live.snapshot?.rows ?? []).map((r) => [r.id, r]));
    return (list.data ?? []).map((i) => toRow(i, byId.get(i.instrument_id)));
  }, [list.data, live.snapshot]);
  const actions = (r: Row) => (
    <span className="acts-in">
      <button
        type="button"
        className="icon-btn"
        onClick={() => {
          const i = items.find((x) => x.instrument_id === r.id);
          if (i) open({ edit: i });
        }}
        aria-label={`Edit ${r.name}`}
        title={`Edit ${r.name}`}
      >
        <Pencil aria-hidden="true" />
      </button>
      {delState?.id !== r.id && (
        <button
          type="button"
          className="icon-btn"
          onClick={() => {
            setDelError(null);
            setDelState({ id: r.id, step: "ask" });
          }}
          aria-label={`Delete ${r.name}`}
          title={`Delete ${r.name}`}
        >
          <Trash2 aria-hidden="true" />
        </button>
      )}
    </span>
  );
  return (
    <>
      <div className="stack">
        {editing?.mode === "add" && (
          <AddHoldingWizard
            existing={list.data ?? null}
            onClose={() => {
              setEditing(null);
              window.requestAnimationFrame(() => addButton.current?.focus());
            }}
            onSaved={list.reload}
          />
        )}
        {editing?.mode === "edit" && (
          <HoldingForm
            formRef={formRef}
            form={form}
            setForm={setForm}
            onCancel={() => setEditing(null)}
            onGone={list.reload}
            onSaved={() => {
              setEditing(null);
              list.reload();
            }}
          />
        )}

        {list.data && <OldHoldings items={list.data} onDone={list.reload} />}

        <Card as="section" aria-labelledby="hold-h">
          <CardHeader
            id="hold-h"
            title="Your holdings"
            aside={
              <button type="button" className="btn small add-btn" ref={addButton} onClick={() => open("add")}>
                <Plus aria-hidden="true" />
                {/* Same trick as the Ask button: both labels in one cell, the name stays "Add holding". */}
                <span className="swap-labels">
                  <span className="swap-rest">Add holding</span>
                  <span className="swap-hover" aria-hidden="true">
                    Track another
                  </span>
                </span>
              </button>
            }
          />
          {list.loading && !list.data ? (
            <BlockSkeleton rows={3} />
          ) : list.error && !list.data ? (
            <Alert tone="err">{list.error}</Alert>
          ) : items.length === 0 ? (
            <div className="empty">
              <b>No holdings yet</b>
              Add one by hand, or import many at once from a CSV.
              <div className="btn-row">
                <button type="button" className="btn" onClick={() => open("add")}>
                  Add a holding
                </button>
                <Link className="btn ghost" to="/import">
                  Import CSV
                </Link>
              </div>
            </div>
          ) : (
            <>
              {delError && (
                <div style={{ marginBottom: 10 }}>
                  <Alert tone="err">{delError}</Alert>
                </div>
              )}
              <HoldingsTable
                rows={rows}
                base={base}
                flashes={live.flashes}
                actions={actions}
                expanded={(r) =>
                  delState?.id === r.id ? (
                    <div className="confirm" role="group" aria-label={`Confirm delete ${r.id}`}>
                      {delState.step === "ask" ? (
                        <>
                          <span>Delete {r.name}?</span>
                          <button type="button" className="btn danger small" disabled={delBusy} onClick={() => remove(r.id, 0)}>
                            Yes, delete
                          </button>
                        </>
                      ) : (
                        <>
                          <span>{delState.message}</span>
                          <button type="button" className="btn danger small" disabled={delBusy} onClick={() => remove(r.id, delState.count)}>
                            Delete anyway
                          </button>
                        </>
                      )}
                      <button type="button" className="btn ghost small" disabled={delBusy} onClick={() => setDelState(null)} autoFocus>
                        Cancel
                      </button>
                    </div>
                  ) : null
                }
              />
            </>
          )}
        </Card>
      </div>
    </>
  );
}

/** Edits an existing holding (adding one is AddHoldingWizard's job). */
interface HoldingFormProps {
  formRef: RefObject<HTMLFormElement | null>;
  form: FormState;
  setForm: (f: FormState) => void;
  onCancel: () => void;
  onSaved: () => void;
  /** The holding no longer exists (404). */
  onGone: () => void;
}

function HoldingForm({ formRef, form, setForm, onCancel, onSaved, onGone }: HoldingFormProps) {
  const uid = useId();
  // fund:<ISIN> prices exist only for Hungarian funds: mention it to HUF users or where it is already used
  const base = useLive().snapshot?.base_currency;
  const fundHint = base === "HUF" || form.currency.trim().toUpperCase() === "HUF" || form.market_symbol.trim().startsWith("fund:");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof FormState) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const fid = (k: string) => `${uid}${k}`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const id = form.instrument_id.trim();
    const div = parseDecimal(form.price_divisor);
    const currency = form.currency.trim().toUpperCase();
    if (!form.name.trim()) return setError("Enter a name.");
    if (!/^[A-Z]{3}$/.test(currency)) return setError("Currency is a 3-letter code such as HUF, EUR or USD.");
    if (div === null || div <= 0) return setError("Price divisor must be a number above zero (1 if unsure).");
    setBusy(true);
    try {
      await endpoints.saveInstrument({
        instrument_id: id,
        name: form.name.trim(),
        asset_type: form.asset_type,
        currency,
        market_symbol: form.market_symbol.trim() || null,
        price_divisor: div,
        notes: form.notes.trim() || null,
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      // deleted on another device: the message stays here, the list drops the row
      if (err instanceof ApiError && err.status === 404) onGone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card as="section" aria-labelledby={fid("h")}>
      <CardHeader id={fid("h")} title={`Edit ${form.instrument_id}`} />
      <form ref={formRef} className="form" onSubmit={submit} noValidate>
        <div className="form-grid">
          <div className="field">
            <label htmlFor={fid("id")}>Instrument ID</label>
            <input id={fid("id")} value={form.instrument_id} disabled autoComplete="off" spellCheck={false} aria-describedby={fid("idh")} />
            <span id={fid("idh")} className="help">
              The ID cannot change.
            </span>
          </div>
          <div className="field">
            <label htmlFor={fid("name")}>Name</label>
            <input id={fid("name")} value={form.name} onChange={set("name")} autoComplete="off" required />
          </div>
          <div className="field">
            <label htmlFor={fid("type")}>Asset type</label>
            <Select
              id={fid("type")}
              value={form.asset_type}
              onValueChange={(v) => set("asset_type")({ target: { value: v } })}
              options={ASSET_TYPES.map((t) => ({ value: t, label: assetTypeOption(t) }))}
            />
          </div>
          <div className="field">
            <label htmlFor={fid("ccy")}>Currency</label>
            <input id={fid("ccy")} value={form.currency} onChange={set("currency")} maxLength={3} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="HUF" required />
          </div>
          <div className="field wide">
            <label htmlFor={fid("sym")}>Market symbol, optional</label>
            <input id={fid("sym")} value={form.market_symbol} onChange={set("market_symbol")} autoComplete="off" spellCheck={false} aria-describedby={fid("symh")} />
            <span id={fid("symh")} className="help">
              {fundHint ? "Yahoo ticker (e.g. VWCE.DE, GC=F), or fund:<ISIN> for a Hungarian investment fund" : "Yahoo ticker (e.g. VWCE.DE, GC=F)"}
            </span>
          </div>
          <div className="field">
            <label htmlFor={fid("div")}>Price divisor</label>
            <input id={fid("div")} inputMode="decimal" value={form.price_divisor} onChange={set("price_divisor")} autoComplete="off" aria-describedby={fid("divh")} />
            <span id={fid("divh")} className="help">
              1 unless prices are quoted per 100 units or in minor units
            </span>
          </div>
          <div className="field">
            <label htmlFor={fid("notes")}>Notes, optional</label>
            <input id={fid("notes")} value={form.notes} onChange={set("notes")} autoComplete="off" />
          </div>
        </div>
        {error && <Alert tone="err">{error}</Alert>}
        <div className="btn-row">
          <button type="submit" className="btn" disabled={busy}>
            {busy && <span className="spinner" aria-hidden="true" />}
            {busy ? "Saving…" : "Save changes"}
          </button>
          <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        </div>
      </form>
    </Card>
  );
}
