import { DynamicModule, Module, type Provider } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GetActiveOrderUseCase } from './application/use-cases/get-active-order.use-case';
import { GetOrderUseCase } from './application/use-cases/get-order.use-case';
import { ListOrdersUseCase } from './application/use-cases/list-orders.use-case';
import { createDatabaseOptions } from './infrastructure/config/database.config';
import { validateEnvironment } from './infrastructure/config/environment';
import { createJwtPublicKey } from './infrastructure/config/jwt.config';
import { SERVICE_NAME } from './infrastructure/config/service.config';
import { createUserGatewayOptions } from './infrastructure/config/user-gateway.config';
import { HttpUserGateway } from './infrastructure/gateways/http-user.gateway';
import { TypeOrmOrderRepository } from './infrastructure/persistence/repositories/typeorm-order.repository';
import { HealthController } from './presentation/controllers/health.controller';
import { OrderReadController } from './presentation/controllers/order-read.controller';
import { JWT_PUBLIC_KEY } from './presentation/guards/jwt-auth.guard';

const orderReadProviders: Provider[] = [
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
  ...[ListOrdersUseCase, GetActiveOrderUseCase, GetOrderUseCase].map(
    (UseCase) => ({
      provide: UseCase,
      inject: [TypeOrmOrderRepository, HttpUserGateway],
      useFactory: (orders: TypeOrmOrderRepository, users: HttpUserGateway) =>
        new UseCase(orders, users),
    }),
  ),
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
        ...(environment.DATABASE_ENABLED ? [OrderReadController] : []),
      ],
      providers: [
        { provide: 'SERVICE_NAME', useValue: SERVICE_NAME },
        ...(environment.DATABASE_ENABLED ? orderReadProviders : []),
      ],
    };
  }
}
