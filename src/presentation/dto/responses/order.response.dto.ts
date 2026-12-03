import { ApiProperty, getSchemaPath } from '@nestjs/swagger';
import type {
  OrderItemOutput,
  OrderOutput,
} from '../../../application/dto/order.output';
import { OrderStatus } from '../../../domain/enums/order-status';

export class OrderItemResponseDto implements OrderItemOutput {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty() productName!: string;
  @ApiProperty({ type: 'integer' }) unitPrice!: number;
  @ApiProperty({ type: 'integer' }) quantity!: number;
  @ApiProperty({ type: 'integer' }) subtotal!: number;
}

export class OrderResponseDto implements OrderOutput {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) tableId!: string;
  @ApiProperty({ format: 'uuid' }) staffId!: string;
  @ApiProperty({ enum: OrderStatus }) status!: OrderStatus;
  @ApiProperty({ type: 'integer' }) version!: number;
  @ApiProperty() isCheckingOut!: boolean;
  @ApiProperty({ type: [OrderItemResponseDto] })
  items!: readonly OrderItemResponseDto[];
  @ApiProperty({ type: 'integer' }) totalAmount!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  closedAt!: string | null;
}

export class OrderDetailResponseDto {
  @ApiProperty({ type: OrderResponseDto }) data!: OrderResponseDto;
}

export class ActiveOrderResponseDto {
  @ApiProperty({
    oneOf: [
      { $ref: getSchemaPath(OrderResponseDto) },
      { type: 'object', nullable: true, enum: [null] },
    ],
  })
  data!: OrderResponseDto | null;
}

class OrderPageMetaResponseDto {
  @ApiProperty({ type: 'integer' }) page!: number;
  @ApiProperty({ type: 'integer' }) limit!: number;
  @ApiProperty({ type: 'integer' }) total!: number;
}

export class OrderListResponseDto {
  @ApiProperty({ type: [OrderResponseDto] }) data!: readonly OrderResponseDto[];
  @ApiProperty({ type: OrderPageMetaResponseDto })
  meta!: OrderPageMetaResponseDto;
}
