import { chipColor, chipText } from "../chip";

/** A holding's coloured initials chip, the same colour it has in the allocation pie. Decorative: the
 *  holding's name always sits next to it, so screen readers skip it. */
export function HoldingChip({ id, size }: { id: string; size?: "sm" }) {
  return (
    <span className={size ? `ic ic-${size}` : "ic"} style={{ background: chipColor(id) }} aria-hidden="true">
      {chipText(id)}
    </span>
  );
}
