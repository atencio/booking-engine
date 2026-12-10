import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, ReservationStatus, SeatStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { intFromEnv } from '../common/utils/env';
import { PrismaService } from '../prisma/prisma.service';
import { LockSeatsDto } from './dto/lock-seats.dto';
import { ReservationView } from './reservation.view';
import { TX_OPTIONS } from './reservations.constants';
import { releaseSeats } from './seat-release';

interface SeatLockRow {
  id: string;
  status: SeatStatus;
  priceCents: number;
}

interface ReservationLockRow {
  id: string;
  clientId: string;
  status: ReservationStatus;
  expired: boolean;
  seatCount: number;
}

@Injectable()
export class ReservationsService {
  private readonly ttlSeconds: number;
  private readonly maxSeats: number;
  private readonly lockTimeoutMs: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.ttlSeconds = intFromEnv(config.get<string>('LOCK_TTL_SECONDS'), 300);
    this.maxSeats = intFromEnv(config.get<string>('MAX_SEATS_PER_RESERVATION'), 8);
    this.lockTimeoutMs = intFromEnv(config.get<string>('LOCK_TIMEOUT_MS'), 3000);
  }

  // ---------------------------------------------------------------------------
  // POST /reservations/lock
  // ---------------------------------------------------------------------------
  async lock(clientId: string, dto: LockSeatsDto): Promise<ReservationView> {
    if (dto.seatIds.length > this.maxSeats) {
      throw new UnprocessableEntityException({
        code: 'TOO_MANY_SEATS',
        message: `Máximo ${this.maxSeats} asientos por reserva`,
      });
    }

    // Orden determinista de adquisición de locks => sin deadlocks entre peticiones solapadas
    const seatIds = [...dto.seatIds].sort();
    const reservationId = randomUUID();

    return this.prisma.$transaction(async (tx) => {
      // Espera acotada por bloqueos de fila (se traduce a 409 LOCK_CONTENTION si vence)
      await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = ${this.lockTimeoutMs}`);

      // Serializa peticiones del MISMO cliente+evento (evita doble reserva activa por doble clic)
      await tx.$queryRaw`
        SELECT 1 AS ok FROM (
          SELECT pg_advisory_xact_lock(hashtextextended(${`${clientId}:${dto.eventId}`}, 0))
        ) AS t`;

      const active = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM reservations
        WHERE client_id = ${clientId}::uuid
          AND event_id = ${dto.eventId}::uuid
          AND status = 'PENDING'
          AND expires_at > now()
        LIMIT 1`;
      if (active.length > 0) {
        throw new ConflictException({
          code: 'ACTIVE_RESERVATION_EXISTS',
          message: 'Ya tienes una reserva activa para este evento; confírmala o cancélala primero',
          reservationId: active[0].id,
        });
      }

      // Bloqueo pesimista a nivel de fila. Los competidores esperan aquí; al despertar,
      // PostgreSQL (READ COMMITTED) les devuelve la versión ya actualizada de la fila.
      const seats = await tx.$queryRaw<SeatLockRow[]>`
        SELECT id, status::text AS status, price_cents AS "priceCents"
        FROM seats
        WHERE event_id = ${dto.eventId}::uuid
          AND id = ANY(${seatIds}::uuid[])
        ORDER BY id
        FOR UPDATE`;

      if (seats.length !== seatIds.length) {
        const found = new Set(seats.map((s) => s.id));
        throw new NotFoundException({
          code: 'SEATS_NOT_FOUND',
          message: 'Uno o más asientos no existen para este evento',
          missingSeatIds: seatIds.filter((id) => !found.has(id)),
        });
      }

      const unavailable = seats.filter((s) => s.status !== 'AVAILABLE').map((s) => s.id);
      if (unavailable.length > 0) {
        throw new ConflictException({
          code: 'SEATS_UNAVAILABLE',
          message: 'Uno o más asientos ya no están disponibles',
          unavailableSeatIds: unavailable,
        });
      }

      const totalCents = seats.reduce((acc, s) => acc + s.priceCents, 0);

      // expires_at con el reloj de PostgreSQL (fuente única de verdad temporal)
      await tx.$executeRaw`
        INSERT INTO reservations (id, event_id, client_id, status, total_cents, expires_at, created_at)
        VALUES (${reservationId}::uuid, ${dto.eventId}::uuid, ${clientId}::uuid, 'PENDING',
                ${totalCents}::int, now() + (${this.ttlSeconds}::int * interval '1 second'), now())`;

      // UPDATE condicional: defensa en profundidad además del FOR UPDATE
      const { count } = await tx.seat.updateMany({
        where: { id: { in: seatIds }, eventId: dto.eventId, status: 'AVAILABLE' },
        data: { status: 'LOCKED', reservationId, version: { increment: 1 } },
      });
      if (count !== seatIds.length) {
        throw new ConflictException({
          code: 'SEATS_UNAVAILABLE',
          message: 'Uno o más asientos ya no están disponibles',
        });
      }

      return this.loadView(tx, reservationId);
    }, TX_OPTIONS);
  }

  // ---------------------------------------------------------------------------
  // POST /reservations/:id/confirm  (pago simulado)
  // ---------------------------------------------------------------------------
  async confirm(clientId: string, id: string): Promise<ReservationView> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = ${this.lockTimeoutMs}`);

      const reservation = await this.lockReservation(tx, id);
      this.assertOwner(reservation, clientId);

      if (reservation.status === 'CONFIRMED') return this.loadView(tx, id); // idempotente

      if (reservation.status === 'EXPIRED' || (reservation.status === 'PENDING' && reservation.expired)) {
        throw new GoneException({
          code: 'RESERVATION_EXPIRED',
          message: 'La reserva expiró; vuelve a seleccionar tus asientos',
        });
      }
      if (reservation.status !== 'PENDING') {
        throw new ConflictException({
          code: 'RESERVATION_NOT_ACTIVE',
          message: `La reserva está ${reservation.status} y no puede confirmarse`,
        });
      }

      const { count } = await tx.seat.updateMany({
        where: { reservationId: id, status: 'LOCKED' },
        data: { status: 'CONFIRMED', version: { increment: 1 } },
      });
      if (count !== reservation.seatCount) {
        throw new ConflictException({
          code: 'RESERVATION_INCONSISTENT',
          message: 'El estado de los asientos cambió; operación abortada',
        });
      }

      await tx.reservation.update({
        where: { id },
        data: { status: 'CONFIRMED', confirmedAt: new Date() },
      });
      return this.loadView(tx, id);
    }, TX_OPTIONS);
  }

  // ---------------------------------------------------------------------------
  // DELETE /reservations/:id
  // ---------------------------------------------------------------------------
  async release(clientId: string, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = ${this.lockTimeoutMs}`);

      const reservation = await this.lockReservation(tx, id);
      this.assertOwner(reservation, clientId);

      if (reservation.status === 'CONFIRMED') {
        throw new ConflictException({
          code: 'RESERVATION_ALREADY_CONFIRMED',
          message: 'Una reserva confirmada no puede cancelarse con este endpoint',
        });
      }
      if (reservation.status !== 'PENDING') return; // CANCELLED / EXPIRED: idempotente

      await releaseSeats(tx, [id]);
      await tx.reservation.update({
        where: { id },
        data: { status: 'CANCELLED', releasedAt: new Date() },
      });
    }, TX_OPTIONS);
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /** Orden global de locks: reserva -> asientos (lock() nunca espera por una reserva => sin ciclos). */
  private async lockReservation(tx: Prisma.TransactionClient, id: string): Promise<ReservationLockRow> {
    const rows = await tx.$queryRaw<ReservationLockRow[]>`
      SELECT r.id,
             r.client_id::text AS "clientId",
             r.status::text AS status,
             (r.expires_at <= now()) AS expired,
             (SELECT count(*)::int FROM seats s WHERE s.reservation_id = r.id) AS "seatCount"
      FROM reservations r
      WHERE r.id = ${id}::uuid
      FOR UPDATE OF r`;

    const reservation = rows[0];
    if (!reservation) {
      throw new NotFoundException({ code: 'RESERVATION_NOT_FOUND', message: 'La reserva no existe' });
    }
    return reservation;
  }

  private assertOwner(reservation: ReservationLockRow, clientId: string): void {
    if (reservation.clientId !== clientId) {
      throw new ForbiddenException({
        code: 'NOT_RESERVATION_OWNER',
        message: 'La reserva pertenece a otro cliente',
      });
    }
  }

  private async loadView(tx: Prisma.TransactionClient, id: string): Promise<ReservationView> {
    const r = await tx.reservation.findUniqueOrThrow({
      where: { id },
      include: { seats: { orderBy: [{ row: 'asc' }, { number: 'asc' }] } },
    });
    return {
      id: r.id,
      eventId: r.eventId,
      status: r.status,
      totalCents: r.totalCents,
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
      confirmedAt: r.confirmedAt ? r.confirmedAt.toISOString() : null,
      remainingMs: Math.max(0, r.expiresAt.getTime() - Date.now()),
      serverTime: new Date().toISOString(),
      seats: r.seats.map((s) => ({
        id: s.id,
        label: s.label,
        row: s.row,
        number: s.number,
        tier: s.tier,
        priceCents: s.priceCents,
        status: s.status,
      })),
    };
  }
}
