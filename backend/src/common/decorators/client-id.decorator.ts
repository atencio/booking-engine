import { BadRequestException, createParamDecorator, ExecutionContext } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { Request } from 'express';

/** Extrae y valida el header X-Client-Id (UUID v4 generado por el frontend). */
export const ClientId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const value = ctx.switchToHttp().getRequest<Request>().header('x-client-id');
  if (!value || !isUUID(value, '4')) {
    throw new BadRequestException({
      code: 'INVALID_CLIENT_ID',
      message: 'El header X-Client-Id es obligatorio y debe ser un UUID v4 válido',
    });
  }
  return value.toLowerCase();
});
