import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';

interface NormalizedError {
  status: number;
  code: string;
  message: string;
  details?: unknown;
}

const DEFAULT_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  410: 'GONE',
  422: 'UNPROCESSABLE_ENTITY',
  503: 'SERVICE_UNAVAILABLE',
};

/** lock_not_available, deadlock_detected, serialization_failure */
const CONTENTION_PG_CODES = new Set(['55P03', '40P01', '40001']);

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const error = this.normalize(exception);

    if (error.status >= 500) {
      this.logger.error(
        `${req.method} ${req.originalUrl} -> ${error.status} ${error.code}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    res.status(error.status).json({
      statusCode: error.status,
      code: error.code,
      message: error.message,
      details: error.details,
      path: req.originalUrl,
      timestamp: new Date().toISOString(),
      requestId: res.getHeader('X-Request-Id') ?? null,
    });
  }

  private normalize(exception: unknown): NormalizedError {
    if (exception instanceof HttpException) return this.fromHttp(exception);
    if (exception instanceof Prisma.PrismaClientKnownRequestError) return this.fromPrisma(exception);
    if (exception instanceof Prisma.PrismaClientInitializationError) {
      return { status: 503, code: 'DATABASE_UNAVAILABLE', message: 'La base de datos no está disponible' };
    }
    return { status: 500, code: 'INTERNAL_ERROR', message: 'Error interno del servidor' };
  }

  private fromHttp(exception: HttpException): NormalizedError {
    const status = exception.getStatus();
    const body = exception.getResponse();

    if (typeof body === 'string') {
      return { status, code: DEFAULT_CODES[status] ?? 'ERROR', message: body };
    }

    const { message, code, statusCode: _statusCode, error: _error, ...rest } = body as Record<string, unknown>;

    if (Array.isArray(message)) {
      return { status, code: 'VALIDATION_ERROR', message: 'La petición no superó la validación', details: message };
    }

    return {
      status,
      code: typeof code === 'string' ? code : (DEFAULT_CODES[status] ?? 'ERROR'),
      message: typeof message === 'string' ? message : exception.message,
      details: Object.keys(rest).length > 0 ? rest : undefined,
    };
  }

  private fromPrisma(e: Prisma.PrismaClientKnownRequestError): NormalizedError {
    // Errores nativos de Postgres en $queryRaw/$executeRaw llegan como P2010 con meta.code
    const pgCode = (e.meta as { code?: string } | undefined)?.code;
    if (pgCode && CONTENTION_PG_CODES.has(pgCode)) {
      return {
        status: 409,
        code: 'LOCK_CONTENTION',
        message: 'Alta contención sobre los asientos; reintenta en unos instantes',
      };
    }

    switch (e.code) {
      case 'P2025':
        return { status: 404, code: 'NOT_FOUND', message: 'Recurso no encontrado' };
      case 'P2034':
        return { status: 409, code: 'TRANSACTION_CONFLICT', message: 'Conflicto de transacción; reintenta' };
      case 'P2028':
      case 'P2024':
        return {
          status: 503,
          code: 'TRANSACTION_TIMEOUT',
          message: 'El servidor está saturado; reintenta en unos instantes',
        };
      default:
        return { status: 500, code: 'DATABASE_ERROR', message: 'Error de base de datos' };
    }
  }
}
