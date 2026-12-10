export type SeatStatus = 'AVAILABLE' | 'LOCKED' | 'CONFIRMED';
export type Busy = 'lock' | 'confirm' | 'release' | 'reset' | null;

export interface EventSummary {
  id: string;
  name: string;
  description: string | null;
  venue: string;
  startsAt: string;
  totalSeats: number;
}

export interface Seat {
  id: string;
  label: string;
  row: string;
  number: number;
  tier: string;
  priceCents: number;
  status: SeatStatus;
  /** El asiento pertenece (LOCKED o CONFIRMED) a una reserva de este cliente */
  mine: boolean;
}

export interface MyReservation {
  id: string;
  expiresAt: string;
  remainingMs: number;
}

export interface SeatMapResponse {
  event: Omit<EventSummary, 'totalSeats'>;
  seats: Seat[];
  summary: { available: number; locked: number; confirmed: number };
  myReservation: MyReservation | null;
  serverTime: string;
}

export interface ReservationView {
  id: string;
  eventId: string;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED';
  totalCents: number;
  expiresAt: string;
  remainingMs: number;
}

export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
  requestId?: string | null;
}
