// Icon chips: a stable colour per holding (hash of its id) from the mock's palette.
// Every colour keeps >= 4.5:1 against the near-black chip text (#0B0D17); violet is the lightened #9277FF.
// Holdings get a chip, never a fetched logo: a logo lookup would tell an outside service what you hold
// (owner's decision, 2026-12-04).
export const CHIP_PALETTE = ["#9277FF", "#22D3EE", "#F472B6", "#F59E0B", "#10B981", "#3B82F6", "#EF4444", "#8B5CF6", "#14B8A6", "#EC4899", "#EAB308", "#0EA5E9"] as const;

export function chipColor(id: string): string {
  let h = 5381;
  for (let i = 0; i < id.length; i++) h = ((h << 5) + h + id.charCodeAt(i)) >>> 0;
  return CHIP_PALETTE[h % CHIP_PALETTE.length] as string;
}

/** At most four characters of the id, upper case: its first run of letters and digits ("VWCE.DE" -> "VWCE",
 *  "GC=F" -> "GC", "OTP_BANK" -> "OTP"), or all its runs joined when the first is a single letter ("S&P500" ->
 *  "SP50", "E.ON" -> "EON"). Upper-cased before the cut ("Groß" -> "GROS") and composed first, so an accent
 *  typed as a separate mark stays on its letter. */
export function chipText(id: string): string {
  const runs = id.toUpperCase().normalize("NFC").match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) ?? [];
  const first = runs[0] ?? "";
  const text = Array.from(first).length >= 2 ? first : runs.join("");
  return Array.from(text).slice(0, 4).join("") || "?";
}
