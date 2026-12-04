import { ApiProperty } from '@nestjs/swagger';
import type { AbortCheckoutOutput } from '../../../application/dto/abort-checkout.output';
import type { InternalOrderOutput } from '../../../application/dto/internal-order.output';
import type { MarkOrderPaidOutput } from '../../../application/dto/mark-order-paid.output';
import type { PrepareCheckoutOutput } from '../../../application/dto/prepare-checkout.output';
import { OrderStatus } from '../../../domain/enums/order-status';
import { OrderResponseDto } from '../responses/order.response.dto';

class InternalOrderDto extends OrderResponseDto implements InternalOrderOutput {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  checkoutId!: string | null;
}

export class InternalOrderResponseDto {
  @ApiProperty({ type: InternalOrderDto }) data!: InternalOrderDto;
}

class PreparedItemDto {
  @ApiProperty() productName!: string;
  @ApiProperty({ type: 'integer' }) unitPrice!: number;
  @ApiProperty({ type: 'integer' }) quantity!: number;
}

class PreparedOrderDto implements PrepareCheckoutOutput {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({ format: 'uuid' }) tableId!: string;
  @ApiProperty({ format: 'uuid' }) checkoutId!: string;
  @ApiProperty({ enum: [OrderStatus.OPEN] }) status!: OrderStatus.OPEN;
  @ApiProperty({ type: 'integer' }) version!: number;
  @ApiProperty({ type: [PreparedItemDto] }) items!: readonly PreparedItemDto[];
  @ApiProperty({ type: 'integer' }) totalAmount!: number;
}

export class PrepareCheckoutResponseDto {
  @ApiProperty({ type: PreparedOrderDto }) data!: PreparedOrderDto;
}

class PaidOrderDto implements MarkOrderPaidOutput {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({ enum: [OrderStatus.PAID] }) status!: OrderStatus.PAID;
  @ApiProperty({ type: 'integer' }) version!: number;
  @ApiProperty({ format: 'date-time' }) closedAt!: string;
}

export class MarkOrderPaidResponseDto {
  @ApiProperty({ type: PaidOrderDto }) data!: PaidOrderDto;
}

class AbortedCheckoutDto implements AbortCheckoutOutput {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty() aborted!: boolean;
  @ApiProperty({ type: 'integer' }) version!: number;
  @ApiProperty() isCheckingOut!: boolean;
}

export class AbortCheckoutResponseDto {
  @ApiProperty({ type: AbortedCheckoutDto }) data!: AbortedCheckoutDto;
}
