import { Column, Entity, OneToMany, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { OrderStatus } from '../../../domain/enums/order-status';
import { OrderItemOrmEntity } from './order-item.orm-entity';

@Entity('orders')
export class OrderOrmEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid', { name: 'table_id' })
  tableId!: string;

  @Column('uuid', { name: 'staff_id' })
  staffId!: string;

  @Column('varchar', { length: 20, default: OrderStatus.OPEN })
  status!: OrderStatus;

  @Column('integer', { default: 1 })
  version!: number;

  @Column('uuid', { name: 'checkout_id', nullable: true })
  checkoutId!: string | null;

  @Column('timestamptz', { name: 'created_at', default: () => 'now()' })
  createdAt!: Date;

  @Column('timestamptz', { name: 'updated_at', default: () => 'now()' })
  updatedAt!: Date;

  @Column('timestamptz', { name: 'closed_at', nullable: true })
  closedAt!: Date | null;

  // Undefined means the relation was not loaded. [] means a loaded empty order.
  @OneToMany(() => OrderItemOrmEntity, (item) => item.order)
  items?: Relation<OrderItemOrmEntity[]>;
}
