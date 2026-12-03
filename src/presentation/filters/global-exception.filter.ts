import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  OrderApplicationError,
  type OrderApplicationCode,
} from '../../application/errors/order-application.error';
import { OrderValidationError } from '../../domain/errors/order-errors';

const orderErrorStatuses: Partial<Record<OrderApplicationCode, HttpStatus>> = {
  UNAUTHORIZED: HttpStatus.UNAUTHORIZED,
  ACCOUNT_LOCKED: HttpStatus.FORBIDDEN,
  FORBIDDEN: HttpStatus.FORBIDDEN,
  ORDER_NOT_FOUND: HttpStatus.NOT_FOUND,
  DEPENDENCY_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
};

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    let status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    let code =
      status === 400
        ? 'VALIDATION_ERROR'
        : status === 401
          ? 'UNAUTHORIZED'
          : status === 404
            ? 'NOT_FOUND'
            : 'HTTP_ERROR';
    let message = 'Request failed';
    let details: Record<string, unknown> | null = null;
    const orderStatus =
      exception instanceof OrderApplicationError
        ? orderErrorStatuses[exception.code]
        : undefined;
    if (
      exception instanceof OrderApplicationError &&
      orderStatus !== undefined
    ) {
      status = orderStatus;
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (exception instanceof OrderValidationError) {
      status = HttpStatus.BAD_REQUEST;
      code = exception.code;
      message = exception.message;
      details = { field: exception.field };
    } else if (status >= 500) {
      code = 'INTERNAL_SERVER_ERROR';
      message = 'Internal server error';
    } else if (exception instanceof HttpException) {
      const body = exception.getResponse();
      if (typeof body === 'string') message = body;
      else {
        const value = body as { message?: unknown };
        if (typeof value.message === 'string') message = value.message;
        else if (Array.isArray(value.message)) {
          message = 'Request validation failed';
          details = {
            messages: value.message.filter(
              (item): item is string => typeof item === 'string',
            ),
          };
        }
      }
    }
    const response = host.switchToHttp().getResponse<Response>();
    if (status === HttpStatus.UNAUTHORIZED)
      response.setHeader('WWW-Authenticate', 'Bearer');
    response.status(status).json({ error: { code, message, details } });
  }
}
