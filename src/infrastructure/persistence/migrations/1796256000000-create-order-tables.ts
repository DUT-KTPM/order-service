import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateOrderTables1796256000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE orders (
        id uuid PRIMARY KEY,
        table_id uuid NOT NULL,
        staff_id uuid NOT NULL,
        status varchar(20) NOT NULL DEFAULT 'OPEN',
        version integer NOT NULL DEFAULT 1,
        checkout_id uuid UNIQUE,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        closed_at timestamptz,
        CONSTRAINT ck_orders_status CHECK (status IN ('OPEN', 'PAID', 'CANCELLED')),
        CONSTRAINT ck_orders_version CHECK (version >= 1),
        CONSTRAINT ck_orders_closed_at CHECK (
          (status = 'OPEN' AND closed_at IS NULL) OR
          (status IN ('PAID', 'CANCELLED') AND closed_at IS NOT NULL)
        ),
        CONSTRAINT ck_orders_paid_checkout CHECK (status <> 'PAID' OR checkout_id IS NOT NULL),
        CONSTRAINT ck_orders_cancelled_checkout CHECK (status <> 'CANCELLED' OR checkout_id IS NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_orders_open_table ON orders(table_id) WHERE status = 'OPEN'
    `);
    await queryRunner.query(`
      CREATE INDEX idx_orders_table_created ON orders(table_id, created_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX idx_orders_created_at ON orders(created_at DESC)
    `);
    await queryRunner.query(`
      CREATE TABLE order_items (
        id uuid PRIMARY KEY,
        order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
        product_id uuid NOT NULL,
        product_name varchar(150) NOT NULL,
        unit_price bigint NOT NULL,
        quantity integer NOT NULL,
        CONSTRAINT ck_order_items_unit_price CHECK (unit_price BETWEEN 1 AND 9007199254740991),
        CONSTRAINT ck_order_items_quantity CHECK (quantity > 0),
        CONSTRAINT uq_order_items_product_price UNIQUE (order_id, product_id, unit_price)
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE order_items');
    await queryRunner.query('DROP TABLE orders');
  }
}
