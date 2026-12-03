import { validateEnvironment } from '../../src/infrastructure/config/environment';
import { createUserGatewayOptions } from '../../src/infrastructure/config/user-gateway.config';
import {
  createDatabaseOptions,
  createMigrationOptions,
} from '../../src/infrastructure/config/database.config';
import { OrderItemOrmEntity } from '../../src/infrastructure/persistence/entities/order-item.orm-entity';
import { OrderOrmEntity } from '../../src/infrastructure/persistence/entities/order.orm-entity';
import { CreateOrderTables1796256000000 } from '../../src/infrastructure/persistence/migrations/1796256000000-create-order-tables';

describe('configuration boundaries', () => {
  it('requires an HTTP origin and a valid token for the User gateway', () => {
    expect(
      createUserGatewayOptions('http://user-service:3001/', 'test-token'),
    ).toEqual({
      origin: 'http://user-service:3001',
      serviceToken: 'test-token',
      timeoutMs: 2000,
    });
    for (const url of [
      'file:///tmp/user',
      'https://user:private@example.invalid',
      'https://example.invalid/internal',
      'https://example.invalid/?query=value',
    ]) {
      expect(() => createUserGatewayOptions(url, 'test-token')).toThrow(
        'USER_SERVICE_URL must be an HTTP(S) origin',
      );
    }
    for (const token of [undefined, '', 'test token', 'test-token\r\n']) {
      expect(() =>
        createUserGatewayOptions('http://user-service:3001', token),
      ).toThrow(
        'ORDER_SERVICE_TOKEN must be a nonempty service token without whitespace',
      );
    }
  });
  it('defaults to DB-free health without connection credentials', () => {
    expect(validateEnvironment({})).toMatchObject({
      PORT: 3004,
      DATABASE_ENABLED: false,
    });
  });
  it.each(['0', '65536', '3.2', 'bad', ''])(
    'rejects invalid PORT %s',
    (PORT) => {
      expect(() => validateEnvironment({ PORT })).toThrow('PORT');
    },
  );
  it('does not silently accept a misspelled DB flag', () => {
    expect(() => validateEnvironment({ DATABASE_ENABLED: 'yes' })).toThrow(
      'DATABASE_ENABLED',
    );
  });
  it('requires an owned DB URL when enabled without exposing the value', () => {
    expect(() => validateEnvironment({ DATABASE_ENABLED: 'true' })).toThrow(
      'DATABASE_URL is required',
    );
    expect(() => createDatabaseOptions('private-value')).toThrow(
      'DATABASE_URL must be a PostgreSQL URL',
    );
  });
  it('rejects non-TLS URLs and non-neondb targets', () => {
    expect(() =>
      createDatabaseOptions('postgresql://example.invalid/neondb'),
    ).toThrow('requires TLS');
    expect(() =>
      createDatabaseOptions(
        'postgresql://example.invalid/other?sslmode=require',
      ),
    ).toThrow('neondb');
  });
  it('preserves verified TLS and never synchronizes or runs migrations on startup', () => {
    const options = createDatabaseOptions(
      'postgresql://example.invalid/neondb?sslmode=require',
    );
    expect(options).toMatchObject({
      ssl: { rejectUnauthorized: true },
      synchronize: false,
      migrationsRun: false,
      migrations: [],
    });
    expect(options.entities).toEqual([OrderOrmEntity, OrderItemOrmEntity]);
    expect(options.url).not.toContain('sslmode');
    expect(() =>
      createDatabaseOptions(
        'postgresql://example.invalid/neondb?sslmode=require&sslcert=unsafe',
      ),
    ).toThrow('unsupported TLS');
  });
  it('requires a direct migration endpoint without falling back to runtime URL', () => {
    expect(() => createMigrationOptions(undefined)).toThrow(
      'DIRECT_DATABASE_URL is required',
    );
    expect(() =>
      createMigrationOptions(
        'postgresql://ep-example-pooler.example.invalid/neondb?sslmode=require',
      ),
    ).toThrow('direct endpoint');
    const options = createMigrationOptions(
      'postgresql://example.invalid/neondb?sslmode=verify-full',
    );
    expect(options).toMatchObject({
      ssl: { rejectUnauthorized: true },
      synchronize: false,
      migrationsRun: false,
    });
    expect(options.entities).toEqual([OrderOrmEntity, OrderItemOrmEntity]);
    expect(options.migrations).toEqual([CreateOrderTables1796256000000]);
  });
});
