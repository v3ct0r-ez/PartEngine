import { InfoDot } from '@/components/info-dot';
import { cloneElement, useId, type ReactElement } from 'react';

/**
 * Form field: label, optional "?" tip and one control. The tip stays outside the
 * <label>, so it neither ends up in the control's name nor steals its clicks.
 */
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactElement<{ id?: string }>;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <label htmlFor={id}>{label}</label>
        {hint && <InfoDot text={hint} />}
      </span>
      {cloneElement(children, { id })}
    </div>
  );
}
