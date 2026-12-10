import { useEffect, useState } from 'react';

/** Milisegundos restantes hasta `deadline` (epoch local) o null si no hay cuenta activa. */
export function useCountdown(deadline: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (deadline === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [deadline]);

  return deadline === null ? null : Math.max(0, deadline - now);
}
