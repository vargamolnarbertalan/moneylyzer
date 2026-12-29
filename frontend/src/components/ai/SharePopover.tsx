import { useId } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ShieldAlert, ShieldCheck, X } from "lucide-react";
import { FULL_DETAIL_ITEMS, RELATIVE_ITEMS, type Provider } from "../../api";
import { Link } from "../../router";

/** The AI analyst's "what this model sees" pill: a tap opens the details and the way to change them (Data & privacy).
 *  Replaces the always-visible full-detail warning box.
 *  `short`: the phone header, where it shares one row with the actions; the spoken name stays the full one. */
export function SharePopover({ provider, short = false }: { provider: Provider; short?: boolean }) {
  const titleId = useId();
  const full = provider.data_level === "full";
  const warn = full && !provider.local;
  const label = `${provider.local ? "Local model · " : ""}${full ? "Shares full detail" : "Shares relative figures"}`;
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className={warn ? "share-pill warn" : "share-pill"} aria-label={short ? label : undefined}>
          {full ? <ShieldAlert aria-hidden="true" /> : <ShieldCheck aria-hidden="true" />}
          <span>{short ? (full ? "Full detail" : "Relative") : label}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="glass explain-pop share-pop" side="bottom" align="start" sideOffset={6} collisionPadding={12} aria-labelledby={titleId}>
          <div className="explain-head">
            <p id={titleId} className="explain-title">
              {full ? <ShieldAlert aria-hidden="true" className={warn ? "warn-ico" : "ok-ico"} /> : <ShieldCheck aria-hidden="true" className="ok-ico" />}
              {full ? "Full detail is on" : "Relative figures only"}
            </p>
            <Popover.Close className="explain-x" aria-label="Close">
              <X aria-hidden="true" />
            </Popover.Close>
          </div>
          {full ? (
            <p>
              {provider.name} gets your {FULL_DETAIL_ITEMS} with each question
              {provider.local ? ", on your own network." : ", linked to your account there."}
            </p>
          ) : (
            <p>
              {provider.name} gets {RELATIVE_ITEMS} only: no amounts, quantities, costs, dates or platforms.
            </p>
          )}
          <Popover.Close asChild>
            <Link className="btn ghost small" to="/privacy#ai">
              Change on Data &amp; privacy
            </Link>
          </Popover.Close>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
