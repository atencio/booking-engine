import { Prisma } from '@prisma/client';

/** Opciones de las transacciones interactivas. maxWait cubre la espera por una conexión del pool. */
export const TX_OPTIONS = {
  maxWait: 10_000,
  timeout: 15_000,
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
} as const;
