import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { boolFromEnv } from '../common/utils/env';
import { PrismaService } from '../prisma/prisma.service';

interface TierConfig {
  tier: string;
  priceCents: number;
  rows: string[];
}

const TIERS: TierConfig[] = [
  { tier: 'VIP', priceCents: 15000, rows: ['A'] },
  { tier: 'Premium', priceCents: 9000, rows: ['B', 'C'] },
  { tier: 'General', priceCents: 4500, rows: ['D', 'E'] },
];
const SEATS_PER_ROW = 10; // 5 filas x 10 = 50 asientos

@Injectable()
export class SeederService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SeederService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (boolFromEnv(this.config.get<string>('SEED_ON_BOOT'), true)) {
      await this.run();
    }
  }

  /** Idempotente: solo siembra cuando no existe ningún evento. */
  async run(): Promise<void> {
    if ((await this.prisma.event.count()) > 0) {
      this.logger.log('Seeder omitido: ya existen eventos');
      return;
    }

    const seats = TIERS.flatMap(({ tier, priceCents, rows }) =>
      rows.flatMap((row) =>
        Array.from({ length: SEATS_PER_ROW }, (_, i) => ({
          row,
          number: i + 1,
          label: `${row}${i + 1}`,
          tier,
          priceCents,
        })),
      ),
    );

    const event = await this.prisma.event.create({
      data: {
        name: 'Concierto Sinfónico Aurora 2027',
        description: 'Noche de gala con orquesta completa. Cupo limitado a 50 asientos numerados.',
        venue: 'Teatro Metropolitano',
        startsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        seats: { createMany: { data: seats } },
      },
    });

    this.logger.log(`Evento de ejemplo creado (${event.id}) con ${seats.length} asientos`);
  }
}
