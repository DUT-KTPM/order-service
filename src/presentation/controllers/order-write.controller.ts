import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { AddOrderItemUseCase } from '../../application/use-cases/add-order-item.use-case';
import { CancelOrderUseCase } from '../../application/use-cases/cancel-order.use-case';
import { CreateOrderUseCase } from '../../application/use-cases/create-order.use-case';
import { RemoveOrderItemUseCase } from '../../application/use-cases/remove-order-item.use-case';
import { UpdateOrderItemQuantityUseCase } from '../../application/use-cases/update-order-item-quantity.use-case';
import { ActorId } from '../decorators/actor-id.decorator';
import { GetOrderRequestDto } from '../dto/requests/get-order.request.dto';
import {
  AddOrderItemRequestDto,
  CreateOrderRequestDto,
  OrderItemParamsRequestDto,
  OrderVersionRequestDto,
  RemoveOrderItemQueryRequestDto,
  UpdateOrderItemRequestDto,
} from '../dto/requests/order-write.request.dto';
import { OrderDetailResponseDto } from '../dto/responses/order.response.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';

@ApiTags('Orders')
@ApiBearerAuth('bearerAuth')
@ApiResponse({ status: 400, description: 'VALIDATION_ERROR' })
@ApiResponse({ status: 401, description: 'UNAUTHORIZED' })
@ApiResponse({ status: 403, description: 'ACCOUNT_LOCKED or FORBIDDEN' })
@ApiResponse({ status: 503, description: 'DEPENDENCY_UNAVAILABLE' })
@UseGuards(JwtAuthGuard)
@Controller('api/orders')
export class OrderWriteController {
  constructor(
    private readonly createOrder: CreateOrderUseCase,
    private readonly addItem: AddOrderItemUseCase,
    private readonly updateItem: UpdateOrderItemQuantityUseCase,
    private readonly removeItem: RemoveOrderItemUseCase,
    private readonly cancelOrder: CancelOrderUseCase,
  ) {}

  @Post()
  @ApiCreatedResponse({ type: OrderDetailResponseDto })
  @ApiOkResponse({
    type: OrderDetailResponseDto,
    description: 'Existing order for the same request',
  })
  @ApiResponse({ status: 404, description: 'TABLE_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description: 'IDEMPOTENCY_KEY_REUSED, TABLE_INACTIVE or TABLE_OCCUPIED',
  })
  async create(
    @Body() body: CreateOrderRequestDto,
    @ActorId() actorId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OrderDetailResponseDto> {
    const { order, created } = await this.createOrder.execute(body, actorId);
    response.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return { data: order };
  }

  @Post(':id/items')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: OrderDetailResponseDto })
  @ApiResponse({
    status: 404,
    description: 'ORDER_NOT_FOUND or PRODUCT_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description: 'Order state, product availability or version conflict',
  })
  async add(
    @Param() { id }: GetOrderRequestDto,
    @Body() body: AddOrderItemRequestDto,
    @ActorId() actorId: string,
  ): Promise<OrderDetailResponseDto> {
    return {
      data: await this.addItem.execute({ ...body, orderId: id }, actorId),
    };
  }

  @Patch(':id/items/:itemId')
  @ApiOkResponse({ type: OrderDetailResponseDto })
  @ApiResponse({
    status: 404,
    description: 'ORDER_NOT_FOUND, ORDER_ITEM_NOT_FOUND or PRODUCT_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description: 'Order state, product price, availability or version conflict',
  })
  async update(
    @Param() { id, itemId }: OrderItemParamsRequestDto,
    @Body() body: UpdateOrderItemRequestDto,
    @ActorId() actorId: string,
  ): Promise<OrderDetailResponseDto> {
    return {
      data: await this.updateItem.execute(
        { ...body, orderId: id, itemId },
        actorId,
      ),
    };
  }

  @Delete(':id/items/:itemId')
  @ApiOkResponse({ type: OrderDetailResponseDto })
  @ApiResponse({
    status: 404,
    description: 'ORDER_NOT_FOUND or ORDER_ITEM_NOT_FOUND',
  })
  @ApiResponse({ status: 409, description: 'Order state or version conflict' })
  async remove(
    @Param() { id, itemId }: OrderItemParamsRequestDto,
    @Query() { expectedVersion }: RemoveOrderItemQueryRequestDto,
    @ActorId() actorId: string,
  ): Promise<OrderDetailResponseDto> {
    return {
      data: await this.removeItem.execute(
        { orderId: id, itemId, expectedVersion },
        actorId,
      ),
    };
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: OrderDetailResponseDto })
  @ApiResponse({ status: 404, description: 'ORDER_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'Order state or version conflict' })
  async cancel(
    @Param() { id }: GetOrderRequestDto,
    @Body() { expectedVersion }: OrderVersionRequestDto,
    @ActorId() actorId: string,
  ): Promise<OrderDetailResponseDto> {
    return {
      data: await this.cancelOrder.execute(
        { orderId: id, expectedVersion },
        actorId,
      ),
    };
  }
}
