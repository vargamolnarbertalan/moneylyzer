import { useId, type ReactNode } from "react";

/** An on/off setting that applies at once: a native checkbox (keyboard, labels, forced colours) drawn as a switch. */
export function Switch({ label, help, checked, onChange }: { label: string; help: ReactNode; checked: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <div className="switch-row">
      <label className="switch-label" htmlFor={id}>
        {label}
      </label>
      <input id={id} type="checkbox" role="switch" className="switch" checked={checked} aria-describedby={`${id}h`} onChange={(e) => onChange(e.target.checked)} />
      <p className="sub" id={`${id}h`}>
        {help}
      </p>
    </div>
  );
}
