import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class GetActiveOrderRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  tableId!: string;
}
