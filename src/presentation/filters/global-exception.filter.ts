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
import { MoneyValidationError } from '../../domain/errors/money-validation.error';
import { OrderItemValidationError } from '../../domain/errors/order-item-validation.error';
import {
  OrderRuleError,
  OrderValidationError,
  type OrderRuleCode,
} from '../../domain/errors/order-errors';
import { BillingUnauthorizedException } from '../guards/billing-caller.guard';

const orderErrorStatuses: Record<OrderApplicationCode, HttpStatus> = {
  UNAUTHORIZED: HttpStatus.UNAUTHORIZED,
  ACCOUNT_LOCKED: HttpStatus.FORBIDDEN,
  FORBIDDEN: HttpStatus.FORBIDDEN,
  ORDER_NOT_FOUND: HttpStatus.NOT_FOUND,
  TABLE_NOT_FOUND: HttpStatus.NOT_FOUND,
  PRODUCT_NOT_FOUND: HttpStatus.NOT_FOUND,
  IDEMPOTENCY_KEY_REUSED: HttpStatus.CONFLICT,
  TABLE_INACTIVE: HttpStatus.CONFLICT,
  TABLE_OCCUPIED: HttpStatus.CONFLICT,
  PRODUCT_UNAVAILABLE: HttpStatus.CONFLICT,
  PRODUCT_PRICE_CHANGED: HttpStatus.CONFLICT,
  DEPENDENCY_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
};

const orderRuleStatuses: Record<OrderRuleCode, HttpStatus> = {
  ORDER_ITEM_NOT_FOUND: HttpStatus.NOT_FOUND,
  ORDER_ALREADY_PAID: HttpStatus.CONFLICT,
  ORDER_ALREADY_CANCELLED: HttpStatus.CONFLICT,
  CHECKOUT_IN_PROGRESS: HttpStatus.CONFLICT,
  INVALID_CHECKOUT_ID: HttpStatus.CONFLICT,
  ORDER_IS_EMPTY: HttpStatus.UNPROCESSABLE_ENTITY,
  VERSION_CONFLICT: HttpStatus.CONFLICT,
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
          : status === 403
            ? 'FORBIDDEN'
            : status === 404
              ? 'NOT_FOUND'
              : 'HTTP_ERROR';
    let message = 'Request failed';
    let details: Record<string, unknown> | null = null;
    const ruleStatus =
      exception instanceof OrderRuleError
        ? orderRuleStatuses[exception.code]
        : undefined;
    if (exception instanceof OrderApplicationError) {
      status = orderErrorStatuses[exception.code];
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (
      exception instanceof OrderRuleError &&
      ruleStatus !== undefined
    ) {
      status = ruleStatus;
      code = exception.code;
      message = exception.message;
    } else if (
      exception instanceof OrderValidationError ||
      exception instanceof OrderItemValidationError ||
      exception instanceof MoneyValidationError
    ) {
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
    if (
      status === HttpStatus.UNAUTHORIZED &&
      !(exception instanceof BillingUnauthorizedException)
    )
      response.setHeader('WWW-Authenticate', 'Bearer');
    response.status(status).json({ error: { code, message, details } });
  }
}
