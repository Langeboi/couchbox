import { useEffect, useRef } from 'react';
import { pushLayer, type Action } from './input';

/** Subscribe a component to controller/keyboard input while it is mounted and active. */
export function useLayer(handler: (a: Action) => boolean | void, active = true) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!active) return;
    return pushLayer((a) => ref.current(a));
  }, [active]);
}
