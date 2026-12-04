import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsUUID, Max, Min } from 'class-validator';
import { GetOrderRequestDto } from './get-order.request.dto';
import { parseIntegerQuery } from './parse-integer-query';

const MAX_INT = 2147483647;

export class CreateOrderRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  orderId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  tableId!: string;
}

export class OrderVersionRequestDto {
  @ApiProperty({ type: 'integer', minimum: 1, maximum: MAX_INT })
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  expectedVersion!: number;
}

export class UpdateOrderItemRequestDto extends OrderVersionRequestDto {
  @ApiProperty({ type: 'integer', minimum: 1, maximum: MAX_INT })
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  quantity!: number;
}

export class AddOrderItemRequestDto extends UpdateOrderItemRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  productId!: string;
}

export class OrderItemParamsRequestDto extends GetOrderRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  itemId!: string;
}

export class RemoveOrderItemQueryRequestDto {
  @ApiProperty({ type: 'integer', minimum: 1, maximum: MAX_INT })
  @Transform(parseIntegerQuery)
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  expectedVersion!: number;
}
