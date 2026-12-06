import { useId, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Sparkles, X } from "lucide-react";
import type { QuickPrompt } from "../../advisor";

/** The ready-made questions behind one button, in their own look, apart from the page's action buttons
 *  (2026-12-06 mock, requests #2 and #3). Picking one sends it and closes the popover. */
export function StartersPopover({ prompts, disabled, onPick }: { prompts: readonly QuickPrompt[]; disabled: boolean; onPick: (question: string) => void }) {
  const titleId = useId();
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" className="starter-btn" disabled={disabled}>
          <Sparkles aria-hidden="true" />
          Conversation starters
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="glass explain-pop starters-pop" side="bottom" align="start" sideOffset={6} collisionPadding={12} aria-labelledby={titleId}>
          <div className="explain-head">
            <p id={titleId} className="explain-title">
              <Sparkles aria-hidden="true" className="spark-ico" />
              Conversation starters
            </p>
            <Popover.Close className="explain-x" aria-label="Close">
              <X aria-hidden="true" />
            </Popover.Close>
          </div>
          <p className="muted">Ready-made questions. Pick one to send it.</p>
          <div className="starter-grid">
            {prompts.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => {
                  setOpen(false);
                  onPick(q.question);
                }}
              >
                {q.label}
              </button>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
