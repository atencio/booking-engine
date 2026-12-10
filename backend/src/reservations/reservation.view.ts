import { ReservationStatus, SeatStatus } from '@prisma/client';

export interface ReservationSeatView {
  id: string;
  label: string;
  row: string;
  number: number;
  tier: string;
  priceCents: number;
  status: SeatStatus;
}

export interface ReservationView {
  id: string;
  eventId: string;
  status: ReservationStatus;
  totalCents: number;
  createdAt: string;
  expiresAt: string;
  confirmedAt: string | null;
  remainingMs: number;
  serverTime: string;
  seats: ReservationSeatView[];
}
