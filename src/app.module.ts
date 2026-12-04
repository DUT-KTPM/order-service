import { randomUUID } from 'node:crypto';
import { DynamicModule, Module, type Provider } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AbortCheckoutUseCase } from './application/use-cases/abort-checkout.use-case';
import { AddOrderItemUseCase } from './application/use-cases/add-order-item.use-case';
import { CancelOrderUseCase } from './application/use-cases/cancel-order.use-case';
import { CreateOrderUseCase } from './application/use-cases/create-order.use-case';
import { GetActiveOrderUseCase } from './application/use-cases/get-active-order.use-case';
import { GetInternalOrderUseCase } from './application/use-cases/get-internal-order.use-case';
import { GetOrderUseCase } from './application/use-cases/get-order.use-case';
import { ListOrdersUseCase } from './application/use-cases/list-orders.use-case';
import { MarkOrderPaidUseCase } from './application/use-cases/mark-order-paid.use-case';
import { PrepareCheckoutUseCase } from './application/use-cases/prepare-checkout.use-case';
import { RemoveOrderItemUseCase } from './application/use-cases/remove-order-item.use-case';
import { UpdateOrderItemQuantityUseCase } from './application/use-cases/update-order-item-quantity.use-case';
import { createBillingTokenDigest } from './infrastructure/config/billing-auth.config';
import { createDatabaseOptions } from './infrastructure/config/database.config';
import { validateEnvironment } from './infrastructure/config/environment';
import { createJwtPublicKey } from './infrastructure/config/jwt.config';
import {
  createMenuGatewayOptions,
  createTableGatewayOptions,
} from './infrastructure/config/menu-table-gateway.config';
import { SERVICE_NAME } from './infrastructure/config/service.config';
import { createUserGatewayOptions } from './infrastructure/config/user-gateway.config';
import { HttpMenuGateway } from './infrastructure/gateways/http-menu.gateway';
import { HttpTableGateway } from './infrastructure/gateways/http-table.gateway';
import { HttpUserGateway } from './infrastructure/gateways/http-user.gateway';
import { TypeOrmOrderRepository } from './infrastructure/persistence/repositories/typeorm-order.repository';
import { HealthController } from './presentation/controllers/health.controller';
import { OrderInternalController } from './presentation/controllers/order-internal.controller';
import { OrderReadController } from './presentation/controllers/order-read.controller';
import { OrderWriteController } from './presentation/controllers/order-write.controller';
import { BILLING_TOKEN_DIGEST } from './presentation/guards/billing-caller.guard';
import { JWT_PUBLIC_KEY } from './presentation/guards/jwt-auth.guard';

const orderProviders: Provider[] = [
  {
    provide: JWT_PUBLIC_KEY,
    inject: [ConfigService],
    useFactory: (settings: ConfigService) =>
      createJwtPublicKey(settings.get<string>('JWT_PUBLIC_KEY')),
  },
  {
    provide: HttpUserGateway,
    inject: [ConfigService],
    useFactory: (settings: ConfigService) =>
      new HttpUserGateway(
        createUserGatewayOptions(
          settings.get<string>('USER_SERVICE_URL'),
          settings.get<string>('ORDER_SERVICE_TOKEN'),
        ),
      ),
  },
  {
    provide: TypeOrmOrderRepository,
    inject: [DataSource],
    useFactory: (source: DataSource) => new TypeOrmOrderRepository(source),
  },
  ...[
    ListOrdersUseCase,
    GetActiveOrderUseCase,
    GetOrderUseCase,
    RemoveOrderItemUseCase,
  ].map((UseCase) => ({
    provide: UseCase,
    inject: [TypeOrmOrderRepository, HttpUserGateway],
    useFactory: (orders: TypeOrmOrderRepository, users: HttpUserGateway) =>
      new UseCase(orders, users),
  })),
  {
    provide: HttpMenuGateway,
    inject: [ConfigService],
    useFactory: (settings: ConfigService) => {
      const url = settings.get<string>('MENU_SERVICE_URL');
      return new HttpMenuGateway(
        url?.trim()
          ? createMenuGatewayOptions(
              url,
              settings.get<string>('ORDER_SERVICE_TOKEN'),
            )
          : null,
      );
    },
  },
  {
    provide: HttpTableGateway,
    inject: [ConfigService],
    useFactory: (settings: ConfigService) => {
      const url = settings.get<string>('TABLE_SERVICE_URL');
      return new HttpTableGateway(
        url?.trim()
          ? createTableGatewayOptions(
              url,
              settings.get<string>('ORDER_SERVICE_TOKEN'),
            )
          : null,
      );
    },
  },
  ...[CreateOrderUseCase, CancelOrderUseCase].map((UseCase) => ({
    provide: UseCase,
    inject: [TypeOrmOrderRepository, HttpTableGateway, HttpUserGateway],
    useFactory: (
      orders: TypeOrmOrderRepository,
      tables: HttpTableGateway,
      users: HttpUserGateway,
    ) => new UseCase(orders, tables, users),
  })),
  {
    provide: AddOrderItemUseCase,
    inject: [TypeOrmOrderRepository, HttpMenuGateway, HttpUserGateway],
    useFactory: (
      orders: TypeOrmOrderRepository,
      menu: HttpMenuGateway,
      users: HttpUserGateway,
    ) => new AddOrderItemUseCase(orders, menu, users, { nextId: randomUUID }),
  },
  {
    provide: UpdateOrderItemQuantityUseCase,
    inject: [TypeOrmOrderRepository, HttpMenuGateway, HttpUserGateway],
    useFactory: (
      orders: TypeOrmOrderRepository,
      menu: HttpMenuGateway,
      users: HttpUserGateway,
    ) => new UpdateOrderItemQuantityUseCase(orders, menu, users),
  },
];

const billingProviders: Provider[] = [
  {
    provide: BILLING_TOKEN_DIGEST,
    inject: [ConfigService],
    useFactory: (settings: ConfigService) =>
      createBillingTokenDigest(
        settings.get<string>('BILLING_SERVICE_TOKEN'),
        settings.get<string>('ORDER_SERVICE_TOKEN'),
      ),
  },
  ...[
    GetInternalOrderUseCase,
    PrepareCheckoutUseCase,
    MarkOrderPaidUseCase,
    AbortCheckoutUseCase,
  ].map((UseCase) => ({
    provide: UseCase,
    inject: [TypeOrmOrderRepository],
    useFactory: (orders: TypeOrmOrderRepository) => new UseCase(orders),
  })),
];

@Module({})
export class AppModule {
  static async register(): Promise<DynamicModule> {
    const config = await ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      validate: validateEnvironment,
    });
    const environment = validateEnvironment(process.env);
    const billingEnabled =
      environment.DATABASE_ENABLED &&
      Boolean(process.env.BILLING_SERVICE_TOKEN);
    return {
      module: AppModule,
      imports: [
        config,
        ...(environment.DATABASE_ENABLED
          ? [
              TypeOrmModule.forRootAsync({
                inject: [ConfigService],
                useFactory: (settings: ConfigService) => ({
                  ...createDatabaseOptions(
                    settings.get<string>('DATABASE_URL'),
                  ),
                  retryAttempts: 1,
                  verboseRetryLog: false,
                }),
              }),
            ]
          : []),
      ],
      controllers: [
        HealthController,
        ...(environment.DATABASE_ENABLED
          ? [OrderReadController, OrderWriteController]
          : []),
        ...(billingEnabled ? [OrderInternalController] : []),
      ],
      providers: [
        { provide: 'SERVICE_NAME', useValue: SERVICE_NAME },
        ...(environment.DATABASE_ENABLED ? orderProviders : []),
        ...(billingEnabled ? billingProviders : []),
      ],
    };
  }
}
