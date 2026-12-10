import { type ReactNode } from 'react';
import { useExitPresence } from '../state/exit-presence.mjs';

export function Collapse({ open, children, id, className }: {
  open: boolean;
  children: ReactNode;
  id?: string;
  className?: string;
}) {
  const present = useExitPresence(open, 240);
  return (
    <div id={id} className={className ? `lc-collapse ${className}` : 'lc-collapse'} data-open={open} inert={!open} aria-hidden={!open}>
      <div className="lc-collapse-clip">{present ? children : null}</div>
    </div>
  );
}
