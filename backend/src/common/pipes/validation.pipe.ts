import { HttpStatus, ValidationPipe } from '@nestjs/common';

export const createValidationPipe = (): ValidationPipe =>
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    errorHttpStatusCode: HttpStatus.BAD_REQUEST,
  });
