import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class GetOrderRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}
