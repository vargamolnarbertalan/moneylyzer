import { useId, useState } from "react";
import { Trash2 } from "lucide-react";
import { endpoints, errorMessage } from "../api";
import { removalSummary } from "../removal";
import { Link, navigate } from "../router";
import { Alert } from "./Alert";
import { Card, CardHeader } from "./Card";

/** The bottom of a holding's page: delete it with everything recorded for it, after an in-page confirmation. */
export function RemoveHolding({ id, name, transactions, prices }: { id: string; name: string; transactions: number; prices: number }) {
  const uid = useId();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      // the transaction count confirms what goes: the server refuses if it changed in the meantime
      await endpoints.deleteInstrument(id, transactions);
      navigate("/holdings", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Card as="section" aria-labelledby={`${uid}h`} className="remove-holding">
      <CardHeader id={`${uid}h`} title="Remove holding" />
      {!asking ? (
        <>
          <p className="sub">Delete {name} from Moneylyzer with all its transactions and stored prices.</p>
          <div className="btn-row" style={{ marginTop: 12 }}>
            <button type="button" className="btn ghost" onClick={() => setAsking(true)}>
              <Trash2 aria-hidden="true" />
              Remove holding…
            </button>
          </div>
        </>
      ) : (
        <div className="warn-panel" role="group" aria-label={`Confirm removing ${name}`} style={{ marginTop: 4 }}>
          <p>{removalSummary(name, transactions, prices)} It can't be undone here.</p>
          <p>
            Might you want it back? <Link to="/backup">Download a backup</Link> first.
          </p>
          <div className="btn-row">
            <button type="button" className="btn danger" disabled={busy} onClick={remove}>
              {busy && <span className="spinner" aria-hidden="true" />}
              {busy ? "Removing…" : `Yes, remove ${name}`}
            </button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setAsking(false)} autoFocus>
              Keep it
            </button>
          </div>
        </div>
      )}
      {error && <Alert tone="err">{error}</Alert>}
    </Card>
  );
}
