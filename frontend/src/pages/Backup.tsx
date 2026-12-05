import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Download, Undo2, Upload } from "lucide-react";
import { endpoints, errorMessage, type BackupSummary, type RestorePoint } from "../api";
import { MAX_BACKUP_BYTES, describeCounts, exportProblem, fileNameFrom, localStamp, partsText, type Part } from "../backup";
import { Alert } from "../components/Alert";
import { Card, CardHeader } from "../components/Card";
import { localISODate } from "../format";
import { useTitle } from "../hooks";
import { readSession, removeSession, writeSession } from "../storage";

/** A message carried over the reload that follows an import or undo (prefs and currency are read again). */
const DONE_KEY = "backup_done";

function reloadWith(message: string) {
  writeSession(DONE_KEY, message);
  window.location.reload();
}

function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function ExportCard() {
  const uid = useId();
  const [data, setData] = useState(true);
  const [settings, setSettings] = useState(true);
  const [encrypt, setEncrypt] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaved(null);
    const problem = exportProblem({ data, settings, encrypt, password, confirm, account });
    if (problem) return setError(problem);
    setBusy(true);
    try {
      const { blob, disposition } = await endpoints.backupExport(data, settings, encrypt ? password : null, encrypt && settings ? account : null);
      const name = fileNameFrom(disposition, localISODate());
      saveFile(blob, name);
      setSaved(name);
      setPassword("");
      setConfirm("");
      setAccount("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card as="section" aria-labelledby={`${uid}h`}>
      <CardHeader id={`${uid}h`} title="Export" />
      <p className="sub">One file to keep somewhere safe, or to load into another Moneylyzer.</p>
      <form className="form" onSubmit={submit} noValidate style={{ marginTop: 14 }}>
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={data} onChange={(e) => setData(e.target.checked)} aria-describedby={`${uid}dh`} />
            <span>Data</span>
          </label>
          <span id={`${uid}dh`} className="help">
            Holdings, transactions, price history, exchange rates and saved AI analyst conversations.
          </span>
        </div>
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={settings} onChange={(e) => setSettings(e.target.checked)} aria-describedby={`${uid}sh`} />
            <span>Settings</span>
          </label>
          <span id={`${uid}sh`} className="help">
            Reporting currency, live updates, display choices, AI models and the analyst's persona. Your sign-in stays with this
            server.
          </span>
        </div>
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={encrypt} onChange={(e) => setEncrypt(e.target.checked)} aria-describedby={`${uid}eh`} />
            <span>Encrypt with a password</span>
          </label>
          <span id={`${uid}eh`} className="help">
            Only an encrypted file carries your AI API keys. The password is not stored anywhere: without it the file can't be
            opened.
          </span>
        </div>
        {encrypt && (
          <>
            <div className="field">
              <label htmlFor={`${uid}p`}>Password (at least 8 characters)</label>
              <input id={`${uid}p`} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor={`${uid}c`}>Password again</label>
              <input id={`${uid}c`} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </div>
            {settings && (
              <div className="field">
                <label htmlFor={`${uid}a`}>Your sign-in password</label>
                <input id={`${uid}a`} type="password" autoComplete="current-password" value={account} onChange={(e) => setAccount(e.target.value)} aria-describedby={`${uid}ah`} />
                <span id={`${uid}ah`} className="help">
                  The one you sign in to Moneylyzer with. Asked before your AI API keys leave this server.
                </span>
              </div>
            )}
          </>
        )}
        {settings && !encrypt && <Alert tone="info">This file won't include your AI API keys. After importing it, enter them again in Settings.</Alert>}
        <div className="btn-row">
          <button type="submit" className="btn" disabled={busy || (!data && !settings)}>
            {busy ? <span className="spinner" aria-hidden="true" /> : <Download aria-hidden="true" />}
            {busy ? "Preparing…" : "Download backup"}
          </button>
        </div>
        {saved && <Alert tone="ok">Saved {saved}. Keep it somewhere other than this server.</Alert>}
        {error && <Alert tone="err">{error}</Alert>}
      </form>
    </Card>
  );
}

type Step = { kind: "pick" } | { kind: "password" } | { kind: "review"; summary: BackupSummary };

function ImportCard({ onUndoChange }: { onUndoChange: () => void }) {
  const uid = useId();
  const input = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [parts, setParts] = useState<Part[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setFile(null);
    setPassword("");
    setStep({ kind: "pick" });
    setParts([]);
    setError(null);
    if (input.current) input.current.value = "";
  };

  const check = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!file) return setError("Choose a backup file first.");
    if (file.size > MAX_BACKUP_BYTES) return setError("The backup is larger than 50 MB.");
    setBusy(true);
    try {
      const res = await endpoints.backupPreview(file, password || null);
      if ("needs_password" in res) {
        setStep({ kind: "password" });
      } else {
        setStep({ kind: "review", summary: res });
        setParts(res.parts);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const replace = async () => {
    if (!file || !parts.length) return;
    setError(null);
    setBusy(true);
    try {
      const res = await endpoints.backupImport(file, password || null, parts);
      onUndoChange();
      reloadWith(`Imported the ${partsText(res.parts)} from the backup of ${localStamp(res.created_at)}.`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  const toggle = (part: Part, on: boolean) => setParts((now) => (on ? [...new Set([...now, part])] : now.filter((p) => p !== part)));

  return (
    <Card as="section" aria-labelledby={`${uid}h`}>
      <CardHeader id={`${uid}h`} title="Import" />
      <p className="sub">Load a backup made by Moneylyzer, here or on another server. You'll see what's in it before anything changes.</p>
      {step.kind !== "review" ? (
        <form className="form" onSubmit={check} noValidate style={{ marginTop: 14 }}>
          <div className="field">
            <label htmlFor={`${uid}f`}>Backup file (.moneylyzer, up to 50 MB)</label>
            <input
              id={`${uid}f`}
              ref={input}
              type="file"
              accept=".moneylyzer"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setStep({ kind: "pick" });
                setPassword("");
                setError(null);
              }}
            />
          </div>
          {step.kind === "password" && (
            <div className="field">
              <label htmlFor={`${uid}p`}>This backup is encrypted: its password</label>
              <input id={`${uid}p`} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
            </div>
          )}
          <div className="btn-row">
            <button type="submit" className="btn" disabled={busy || !file || (step.kind === "password" && !password)}>
              {busy ? <span className="spinner" aria-hidden="true" /> : <Upload aria-hidden="true" />}
              {busy ? "Reading…" : step.kind === "password" ? "Open backup" : "Check file"}
            </button>
          </div>
          {error && <Alert tone="err">{error}</Alert>}
        </form>
      ) : (
        <Review summary={step.summary} parts={parts} toggle={toggle} busy={busy} error={error} onReplace={replace} onCancel={reset} />
      )}
    </Card>
  );
}

function Review({
  summary,
  parts,
  toggle,
  busy,
  error,
  onReplace,
  onCancel,
}: {
  summary: BackupSummary;
  parts: Part[];
  toggle: (part: Part, on: boolean) => void;
  busy: boolean;
  error: string | null;
  onReplace: () => void;
  onCancel: () => void;
}) {
  const uid = useId();
  const has = (p: Part) => summary.parts.includes(p);
  const facts = [
    `Made ${localStamp(summary.created_at)}`,
    summary.app_version ? `by Moneylyzer ${summary.app_version}` : "",
    summary.encrypted ? "encrypted" : "not encrypted",
  ].filter(Boolean);
  return (
    <div className="form" style={{ marginTop: 14 }}>
      <p className="sub">{facts.join(" · ")}</p>
      <fieldset className="field" aria-describedby={`${uid}w`}>
        <legend className="lbl">Replace on this server</legend>
        <label className="check">
          <input type="checkbox" checked={parts.includes("data")} disabled={!has("data") || busy} onChange={(e) => toggle("data", e.target.checked)} />
          <span>Data{has("data") ? `: ${describeCounts(summary.counts)}` : " (not in this file)"}</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={parts.includes("settings")} disabled={!has("settings") || busy} onChange={(e) => toggle("settings", e.target.checked)} />
          <span>
            Settings
            {has("settings")
              ? summary.keys_included
                ? ", with AI API keys (they replace the ones saved here)"
                : ", without AI API keys (the ones saved here stay)"
              : " (not in this file)"}
          </span>
        </label>
      </fieldset>
      {parts.includes("settings") && summary.providers.length > 0 && (
        <div className="sub">
          <p>AI models in this backup:</p>
          <ul className="plain-list">
            {summary.providers.map((m) => (
              <li key={`${m.name}|${m.base_url}|${m.model}`}>
                {m.name}
                {m.base_url ? ` (${m.base_url})` : ""}
                {m.default ? " · default" : ""}
              </li>
            ))}
          </ul>
          <p>They come in at relative detail; switch a model to full detail in Settings if you want it to see amounts.</p>
        </div>
      )}
      {parts.length > 0 && (
        <div id={`${uid}w`} className="warn-panel" role="group" aria-label="Confirm the import">
          <p>
            This replaces all your current {partsText(parts)} on this server with the backup's. What's here now is saved first, so you
            can undo it on this page.
          </p>
          <div className="btn-row">
            <button type="button" className="btn danger" disabled={busy} onClick={onReplace}>
              {busy && <span className="spinner" aria-hidden="true" />}
              {busy ? "Importing…" : `Replace ${partsText(parts)}`}
            </button>
            <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {parts.length === 0 && (
        <div className="btn-row">
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
      {error && <Alert tone="err">{error}</Alert>}
    </div>
  );
}

function UndoCard({ point }: { point: RestorePoint }) {
  const uid = useId();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const undo = async () => {
    setBusy(true);
    setError(null);
    try {
      await endpoints.undoImport();
      reloadWith(`Undone: your ${partsText(point.parts)} are back as they were before the import.`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Card as="section" aria-labelledby={`${uid}h`}>
      <CardHeader id={`${uid}h`} title="Undo the last import" />
      <p className="sub">
        Your {partsText(point.parts)} as they were on {localStamp(point.created_at)}, just before the last import replaced them.
      </p>
      <div className="btn-row" style={{ marginTop: 12 }}>
        {!asking ? (
          <button type="button" className="btn ghost" onClick={() => setAsking(true)}>
            <Undo2 aria-hidden="true" />
            Undo the last import
          </button>
        ) : (
          <>
            <button type="button" className="btn danger" disabled={busy} onClick={undo}>
              {busy && <span className="spinner" aria-hidden="true" />}
              {busy ? "Undoing…" : `Yes, bring back my ${partsText(point.parts)}`}
            </button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setAsking(false)}>
              Keep the import
            </button>
          </>
        )}
      </div>
      {error && <Alert tone="err">{error}</Alert>}
    </Card>
  );
}

export function BackupPage() {
  useTitle("Backup & restore");
  const [done, setDone] = useState<string | null>(null);
  const [point, setPoint] = useState<RestorePoint | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const message = readSession<string>(DONE_KEY);
    if (message) {
      setDone(message);
      removeSession(DONE_KEY);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    endpoints
      .restorePoint()
      .then((r) => !cancelled && setPoint(r.point))
      .catch(() => !cancelled && setPoint(null)); // the page still works without the undo card
    return () => {
      cancelled = true;
    };
  }, [tick]);

  return (
    <div className="stack">
      {done && (
        <Alert tone="ok" onDismiss={() => setDone(null)}>
          {done}
        </Alert>
      )}
      <div className="cols2">
        <ExportCard />
        <div className="stack">
          <ImportCard onUndoChange={() => setTick((t) => t + 1)} />
          {point && <UndoCard point={point} />}
        </div>
      </div>
    </div>
  );
}
