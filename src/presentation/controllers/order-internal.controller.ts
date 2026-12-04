import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { AbortCheckoutUseCase } from '../../application/use-cases/abort-checkout.use-case';
import { GetInternalOrderUseCase } from '../../application/use-cases/get-internal-order.use-case';
import { MarkOrderPaidUseCase } from '../../application/use-cases/mark-order-paid.use-case';
import { PrepareCheckoutUseCase } from '../../application/use-cases/prepare-checkout.use-case';
import { VerifiedBillingCaller } from '../decorators/billing-caller.decorator';
import {
  CheckoutKeyRequestDto,
  PrepareCheckoutRequestDto,
} from '../dto/internal/checkout.request.dto';
import {
  AbortCheckoutResponseDto,
  InternalOrderResponseDto,
  MarkOrderPaidResponseDto,
  PrepareCheckoutResponseDto,
} from '../dto/internal/checkout.response.dto';
import { GetOrderRequestDto } from '../dto/requests/get-order.request.dto';
import { BillingCallerGuard } from '../guards/billing-caller.guard';

@ApiTags('Internal Orders')
@ApiSecurity({ serviceName: [], serviceToken: [] })
@ApiResponse({ status: 400, description: 'VALIDATION_ERROR' })
@ApiResponse({ status: 401, description: 'UNAUTHORIZED' })
@ApiResponse({ status: 403, description: 'FORBIDDEN' })
@ApiResponse({ status: 404, description: 'ORDER_NOT_FOUND' })
@ApiResponse({ status: 503, description: 'DEPENDENCY_UNAVAILABLE' })
@UseGuards(BillingCallerGuard)
@Controller('internal/orders')
export class OrderInternalController {
  constructor(
    private readonly readOrder: GetInternalOrderUseCase,
    private readonly prepareCheckout: PrepareCheckoutUseCase,
    private readonly markOrderPaid: MarkOrderPaidUseCase,
    private readonly abortCheckout: AbortCheckoutUseCase,
  ) {}

  @Get(':id')
  @ApiOkResponse({ type: InternalOrderResponseDto })
  async get(
    @Param() { id }: GetOrderRequestDto,
    @VerifiedBillingCaller() caller: 'billing',
  ): Promise<InternalOrderResponseDto> {
    return { data: await this.readOrder.execute({ orderId: id }, caller) };
  }

  @Post(':id/prepare-checkout')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: PrepareCheckoutResponseDto })
  @ApiResponse({
    status: 409,
    description: 'Checkout key, order state or version conflict',
  })
  @ApiResponse({ status: 422, description: 'ORDER_IS_EMPTY' })
  async prepare(
    @Param() { id }: GetOrderRequestDto,
    @Body() body: PrepareCheckoutRequestDto,
    @VerifiedBillingCaller() caller: 'billing',
  ): Promise<PrepareCheckoutResponseDto> {
    return {
      data: await this.prepareCheckout.execute(
        { ...body, orderId: id },
        caller,
      ),
    };
  }

  @Post(':id/mark-paid')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: MarkOrderPaidResponseDto })
  @ApiResponse({
    status: 409,
    description: 'Checkout key, order state or version conflict',
  })
  async markPaid(
    @Param() { id }: GetOrderRequestDto,
    @Body() body: CheckoutKeyRequestDto,
    @VerifiedBillingCaller() caller: 'billing',
  ): Promise<MarkOrderPaidResponseDto> {
    return {
      data: await this.markOrderPaid.execute({ ...body, orderId: id }, caller),
    };
  }

  @Post(':id/abort-checkout')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: AbortCheckoutResponseDto })
  @ApiResponse({
    status: 409,
    description: 'Checkout key, order state or version conflict',
  })
  async abort(
    @Param() { id }: GetOrderRequestDto,
    @Body() body: CheckoutKeyRequestDto,
    @VerifiedBillingCaller() caller: 'billing',
  ): Promise<AbortCheckoutResponseDto> {
    return {
      data: await this.abortCheckout.execute({ ...body, orderId: id }, caller),
    };
  }
}
