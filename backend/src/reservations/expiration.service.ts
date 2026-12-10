import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { intFromEnv } from '../common/utils/env';
import { PrismaService } from '../prisma/prisma.service';
import { TX_OPTIONS } from './reservations.constants';
import { releaseSeats } from './seat-release';

@Injectable()
export class ExpirationService {
  private readonly logger = new Logger(ExpirationService.name);
  private readonly batchSize: number;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.batchSize = intFromEnv(config.get<string>('EXPIRATION_BATCH_SIZE'), 200);
  }

  /** Cada 15 segundos. */
  @Cron('*/15 * * * * *', { name: 'release-expired-reservations' })
  async handleCron(): Promise<void> {
    if (this.running) return; // evita solapamiento dentro del mismo proceso
    this.running = true;
    try {
      let total = 0;
      let released: number;
      do {
        released = await this.releaseBatch();
        total += released;
      } while (released === this.batchSize);

      if (total > 0) this.logger.log(`Liberadas ${total} reservas expiradas`);
    } catch (err) {
      this.logger.error('Fallo liberando reservas expiradas', err instanceof Error ? err.stack : String(err));
    } finally {
      this.running = false;
    }
  }

  /**
   * SKIP LOCKED: seguro con varias instancias de la API (cada una toma lotes distintos) y no
   * compite con un confirm()/release() en curso sobre la misma reserva.
   */
  async releaseBatch(): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM reservations
        WHERE status = 'PENDING' AND expires_at <= now()
        ORDER BY expires_at
        LIMIT ${this.batchSize}
        FOR UPDATE SKIP LOCKED`;
      if (rows.length === 0) return 0;

      const ids = rows.map((r) => r.id);
      await releaseSeats(tx, ids);
      await tx.reservation.updateMany({
        where: { id: { in: ids } },
        data: { status: 'EXPIRED', releasedAt: new Date() },
      });
      return ids.length;
    }, TX_OPTIONS);
  }
}
