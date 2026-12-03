import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { OrderOrmEntity } from './order.orm-entity';

@Entity('order_items')
export class OrderItemOrmEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid', { name: 'order_id' })
  orderId!: string;

  @ManyToOne(() => OrderOrmEntity, (order) => order.items, {
    nullable: false,
    onDelete: 'RESTRICT',
  })
  @JoinColumn({ name: 'order_id' })
  order?: Relation<OrderOrmEntity>;

  @Column('uuid', { name: 'product_id' })
  productId!: string;

  @Column('varchar', { name: 'product_name', length: 150 })
  productName!: string;

  // The PostgreSQL driver returns bigint as text by default.
  @Column('bigint', { name: 'unit_price' })
  unitPrice!: string;

  @Column('integer')
  quantity!: number;
}
