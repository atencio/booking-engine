const KEY = 'booking-engine:client-id';
let memoryFallback: string | null = null;

/** UUID v4. crypto.randomUUID solo existe en contextos seguros (https/localhost): hay fallback. */
export function generateUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0'));
  return `${h.slice(0, 4).join('')}-${h.slice(4, 6).join('')}-${h.slice(6, 8).join('')}-${h.slice(8, 10).join('')}-${h.slice(10).join('')}`;
}

/** sessionStorage => un cliente distinto por pestaña (útil para probar "bloqueado por otro"). */
export function getClientId(): string {
  try {
    let id = sessionStorage.getItem(KEY);
    if (!id) {
      id = generateUuid();
      sessionStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    memoryFallback ??= generateUuid();
    return memoryFallback;
  }
}
