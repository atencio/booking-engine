import { Prisma } from '@prisma/client';

/** Devuelve a AVAILABLE los asientos LOCKED de las reservas indicadas (un único UPDATE atómico). */
export async function releaseSeats(tx: Prisma.TransactionClient, reservationIds: string[]): Promise<number> {
  const { count } = await tx.seat.updateMany({
    where: { reservationId: { in: reservationIds }, status: 'LOCKED' },
    data: { status: 'AVAILABLE', reservationId: null, version: { increment: 1 } },
  });
  return count;
}
