// Pure helpers for the Backup & restore page (src/pages/Backup.tsx); the server side is analyzer/backup.py.

/** The server's minimum (analyzer/backup.py MIN_PASSWORD_LENGTH), checked before scrypt runs for nothing. */
export const MIN_PASSWORD_LENGTH = 8;
/** The server's upload limit (analyzer/backup.py MAX_FILE_BYTES). */
export const MAX_BACKUP_BYTES = 50 * 1024 * 1024;

export type Part = "data" | "settings";

export interface ExportForm {
  data: boolean;
  settings: boolean;
  encrypt: boolean;
  password: string;
  confirm: string;
  /** The sign-in password: needed (server-checked) before AI API keys go into an encrypted settings export. */
  account: string;
}

/** Why the export can't run yet, or null when it can. */
export function exportProblem(f: ExportForm): string | null {
  if (!f.data && !f.settings) return "Tick Data, Settings or both.";
  if (!f.encrypt) return null;
  if (f.password.length < MIN_PASSWORD_LENGTH) return `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (f.password !== f.confirm) return "The two passwords don't match.";
  if (f.settings && !f.account) return "Enter your sign-in password to include the AI API keys.";
  return null;
}

const count = new Intl.NumberFormat("hu-HU");

const DATA_WORDS: [table: string, one: string, many: string][] = [
  ["instruments", "holding", "holdings"],
  ["lots", "transaction", "transactions"],
  ["prices", "daily price", "daily prices"],
  ["fx_usd", "exchange rate", "exchange rates"],
  ["ai_conversations", "AI analyst conversation", "AI analyst conversations"],
];

/** "9 holdings, 1 transaction, 3 456 daily prices": the data tables a backup holds (empty ones left out). */
export function describeCounts(counts: Record<string, number>): string {
  const present = DATA_WORDS.filter(([table]) => table in counts);
  if (!present.length) return "";
  const parts = present
    .filter(([table]) => (counts[table] ?? 0) > 0)
    .map(([table, one, many]) => {
      const n = counts[table] ?? 0;
      return `${count.format(n)} ${n === 1 ? one : many}`;
    });
  return parts.length ? parts.join(", ") : "no holdings yet";
}

export function partsText(parts: readonly string[]): string {
  return parts.join(" and ");
}

/** The download's name from Content-Disposition, only if it is the shape the server sends. */
export function fileNameFrom(header: string | null, today: string): string {
  const name = header?.match(/filename="([^"]+)"/)?.[1];
  return name && /^moneylyzer-[\d-]+\.moneylyzer$/.test(name) ? name : `moneylyzer-${today}.moneylyzer`;
}

/** "2026-12-05 14:03" in local time from the server's UTC stamp; anything unreadable is shown as it came. */
export function localStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
