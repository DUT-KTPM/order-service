import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiOkResponse,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { GetActiveOrderUseCase } from '../../application/use-cases/get-active-order.use-case';
import { GetOrderUseCase } from '../../application/use-cases/get-order.use-case';
import { ListOrdersUseCase } from '../../application/use-cases/list-orders.use-case';
import { ActorId } from '../decorators/actor-id.decorator';
import { GetActiveOrderRequestDto } from '../dto/requests/get-active-order.request.dto';
import { GetOrderRequestDto } from '../dto/requests/get-order.request.dto';
import { ListOrdersRequestDto } from '../dto/requests/list-orders.request.dto';
import {
  ActiveOrderResponseDto,
  OrderDetailResponseDto,
  OrderListResponseDto,
  OrderResponseDto,
} from '../dto/responses/order.response.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';

@ApiTags('Orders')
@ApiExtraModels(OrderResponseDto)
@ApiBearerAuth('bearerAuth')
@ApiResponse({ status: 400, description: 'VALIDATION_ERROR' })
@ApiResponse({ status: 401, description: 'UNAUTHORIZED' })
@ApiResponse({ status: 403, description: 'ACCOUNT_LOCKED or FORBIDDEN' })
@ApiResponse({ status: 503, description: 'DEPENDENCY_UNAVAILABLE' })
@UseGuards(JwtAuthGuard)
@Controller('api/orders')
export class OrderReadController {
  constructor(
    private readonly listOrders: ListOrdersUseCase,
    private readonly getActiveOrder: GetActiveOrderUseCase,
    private readonly getOrder: GetOrderUseCase,
  ) {}

  @Get()
  @ApiOkResponse({ type: OrderListResponseDto })
  async list(
    @Query() query: ListOrdersRequestDto,
    @ActorId() actorId: string,
  ): Promise<OrderListResponseDto> {
    const { orders, page, limit, total } = await this.listOrders.execute(
      query,
      actorId,
    );
    return { data: orders, meta: { page, limit, total } };
  }

  @Get('active')
  @ApiOkResponse({ type: ActiveOrderResponseDto })
  async active(
    @Query() query: GetActiveOrderRequestDto,
    @ActorId() actorId: string,
  ): Promise<ActiveOrderResponseDto> {
    return { data: await this.getActiveOrder.execute(query, actorId) };
  }

  @Get(':id')
  @ApiOkResponse({ type: OrderDetailResponseDto })
  @ApiResponse({ status: 404, description: 'ORDER_NOT_FOUND' })
  async detail(
    @Param() params: GetOrderRequestDto,
    @ActorId() actorId: string,
  ): Promise<OrderDetailResponseDto> {
    return {
      data: await this.getOrder.execute({ orderId: params.id }, actorId),
    };
  }
}
