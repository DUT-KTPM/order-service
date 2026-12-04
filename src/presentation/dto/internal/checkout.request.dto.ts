import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsUUID, Max, Min } from 'class-validator';

export class CheckoutKeyRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  checkoutId!: string;
}

export class PrepareCheckoutRequestDto extends CheckoutKeyRequestDto {
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 2147483647 })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  expectedVersion!: number;
}
