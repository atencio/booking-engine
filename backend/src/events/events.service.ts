import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SeatStatus } from '@prisma/client';
import { boolFromEnv } from '../common/utils/env';
import { PrismaService } from '../prisma/prisma.service';

export interface SeatView {
  id: string;
  label: string;
  row: string;
  number: number;
  tier: string;
  priceCents: number;
  status: SeatStatus;
  /** true si el asiento pertenece (LOCKED o CONFIRMED) a una reserva de este cliente */
  mine: boolean;
}

@Injectable()
export class EventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async list() {
    const events = await this.prisma.event.findMany({
      orderBy: { startsAt: 'asc' },
      include: { _count: { select: { seats: true } } },
    });
    return events.map((e) => ({
      id: e.id,
      name: e.name,
      description: e.description,
      venue: e.venue,
      startsAt: e.startsAt.toISOString(),
      totalSeats: e._count.seats,
    }));
  }

  async getSeatMap(eventId: string, clientId: string) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId } });
    if (!event) {
      throw new NotFoundException({ code: 'EVENT_NOT_FOUND', message: 'El evento no existe' });
    }

    const [seats, mine] = await Promise.all([
      this.prisma.seat.findMany({
        where: { eventId },
        orderBy: [{ row: 'asc' }, { number: 'asc' }],
        select: {
          id: true,
          label: true,
          row: true,
          number: true,
          tier: true,
          priceCents: true,
          status: true,
          reservation: { select: { clientId: true } },
        },
      }),
      // Reloj de la BD: la cuenta regresiva no depende del reloj del cliente ni del de la app
      this.prisma.$queryRaw<{ id: string; expiresAt: Date; remainingMs: number }[]>`
        SELECT id,
               expires_at AS "expiresAt",
               (EXTRACT(EPOCH FROM (expires_at - now())) * 1000)::float8 AS "remainingMs"
        FROM reservations
        WHERE client_id = ${clientId}::uuid
          AND event_id = ${eventId}::uuid
          AND status = 'PENDING'
          AND expires_at > now()
        ORDER BY created_at DESC
        LIMIT 1`,
    ]);

    const seatViews: SeatView[] = seats.map((s) => ({
      id: s.id,
      label: s.label,
      row: s.row,
      number: s.number,
      tier: s.tier,
      priceCents: s.priceCents,
      status: s.status,
      mine: s.reservation?.clientId === clientId,
    }));

    const active = mine[0];
    return {
      event: {
        id: event.id,
        name: event.name,
        description: event.description,
        venue: event.venue,
        startsAt: event.startsAt.toISOString(),
      },
      seats: seatViews,
      summary: {
        available: seatViews.filter((s) => s.status === 'AVAILABLE').length,
        locked: seatViews.filter((s) => s.status === 'LOCKED').length,
        confirmed: seatViews.filter((s) => s.status === 'CONFIRMED').length,
      },
      myReservation: active
        ? {
            id: active.id,
            expiresAt: active.expiresAt.toISOString(),
            remainingMs: Math.max(0, Math.round(active.remainingMs)),
          }
        : null,
      serverTime: new Date().toISOString(),
    };
  }

  /** Solo demos: deja el evento como recién sembrado. */
  async reset(eventId: string): Promise<{ ok: true }> {
    if (!boolFromEnv(this.config.get<string>('ALLOW_DEMO_RESET'), false)) {
      throw new ForbiddenException({ code: 'RESET_DISABLED', message: 'El reinicio de demo está deshabilitado' });
    }
    const exists = await this.prisma.event.count({ where: { id: eventId } });
    if (!exists) {
      throw new NotFoundException({ code: 'EVENT_NOT_FOUND', message: 'El evento no existe' });
    }

    await this.prisma.$transaction([
      this.prisma.seat.updateMany({
        where: { eventId },
        data: { status: 'AVAILABLE', reservationId: null, version: { increment: 1 } },
      }),
      this.prisma.reservation.deleteMany({ where: { eventId } }),
    ]);
    return { ok: true };
  }
}
