import {
  MiddlewareConsumer,
  Module,
  RequestMethod,
  Patch,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { HttpModule } from '@nestjs/axios';
import { ScheduleModule } from '@nestjs/schedule';
import loadControllers from 'src/functions/load.controllers';
import loadServices from 'src/functions/load.services';
import { JwtModule } from '@nestjs/jwt';
import constants from 'src/constants';
import loadRepositories from 'src/functions/load.repositories';
import { GoogleAuthStrategy } from 'src/providers/google.auth.strategy';
import { LocalStrategy } from 'src/providers/local.strategy';
import { JwtStrategy } from 'src/providers/jwt.strategy';
import { PendingJwtStrategy } from 'src/providers/pending-jwt.strategy';
import configuration from 'src/configuration';
import { AuthMiddleware } from 'src/middleware/auth.middleware';
import { loadSchemas } from 'src/functions/load.schemas';
import loadActors from 'src/functions/load.actors';
import { RolesGuard } from 'src/providers/roles.guard';
import { SubscriptionMiddleware } from 'src/middleware/subscription.middleware';

@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath: '.env',
      isGlobal: true,
      load: [configuration],
      ignoreEnvFile: true,
    }),
    MongooseModule.forRoot(configuration().dbConnectionString),
    MongooseModule.forFeature([...loadSchemas()]),
    ScheduleModule.forRoot(),
    JwtModule.register({
      global: true,
      secret: constants().secret,
      signOptions: { expiresIn: '3600000hrs' },
    }),
    HttpModule.register({
      timeout: 5000,
    }),
  ],
  controllers: [...loadControllers],
  providers: [
    GoogleAuthStrategy,
    LocalStrategy,
    JwtStrategy,
    PendingJwtStrategy,
    RolesGuard,
    ...loadRepositories,
    ...loadServices,
    ...loadActors,
  ],
})
export class AppModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(SubscriptionMiddleware)
      .exclude(
        // the console: its own sign-in and guards
        { path: 'api/admin/(.*)', method: RequestMethod.ALL },

        // auth endpoints
        { path: 'api/authentication/login', method: RequestMethod.POST },
        { path: 'api/authentication/otp-verify', method: RequestMethod.PATCH },
        { path: 'api/authentication/otp-resend', method: RequestMethod.POST },
        { path: 'api/authentication/google-auth', method: RequestMethod.POST },
        { path: 'api/authentication/logout', method: RequestMethod.POST },
        { path: 'api/authentication/profile', method: RequestMethod.GET },
        { path: 'api/authentication/register', method: RequestMethod.POST },
        // signed out, or only just verified: no plan to check
        {
          path: 'api/authentication/forgot-password',
          method: RequestMethod.PATCH,
        },
        {
          path: 'api/authentication/reset-password',
          method: RequestMethod.PATCH,
        },

        //billing plans
        { path: 'api/billing-plans', method: RequestMethod.GET }, // get all plans
        { path: 'api/billing-plans', method: RequestMethod.POST }, // add plan
        { path: 'api/billing-plans/(.*)', method: RequestMethod.GET }, // get plan by id
        { path: 'api/billing-plans/(.*)', method: RequestMethod.PATCH }, // update plan by id

        // subscriptions
        { path: 'api/subscriptions', method: RequestMethod.POST }, // create
        { path: 'api/subscriptions/(.*)', method: RequestMethod.GET }, // any GET under /subscriptions/*

        // your data: always open, whatever the plan
        { path: 'api/me/data', method: RequestMethod.GET },
        { path: 'api/me', method: RequestMethod.DELETE },

        // invoices
        { path: 'api/invoices/pay/(.*)', method: RequestMethod.POST }, // /pay/:id
        { path: 'api/invoices/update-status', method: RequestMethod.GET },
        { path: 'api/invoices/(.*)/confirm', method: RequestMethod.POST },

        // Paystack's events
        { path: 'api/payments/paystack/webhook', method: RequestMethod.POST },
        { path: 'api/invoices/client', method: RequestMethod.GET },
        { path: 'api/invoices/(.*)', method: RequestMethod.GET }, // /:invoiceId and any other GET under invoices
      )
      .forRoutes({
        path: '*',
        method: RequestMethod.ALL,
      });

    consumer
      .apply(AuthMiddleware)
      .exclude(
        { path: 'api/admin/(.*)', method: RequestMethod.ALL },
        { path: 'api/authentication/login', method: RequestMethod.POST },
        { path: 'api/authentication/otp-verify', method: RequestMethod.PATCH },
        { path: 'api/authentication/otp-resend', method: RequestMethod.POST },
        { path: 'api/authentication/logout', method: RequestMethod.POST },
        { path: 'api/authentication/google-auth', method: RequestMethod.POST },
        { path: 'api/authentication/register', method: RequestMethod.POST },
        // whatever token comes with it, asking to reset needs none
        {
          path: 'api/authentication/forgot-password',
          method: RequestMethod.PATCH,
        },
        // the website's pricing
        { path: 'api/billing-plans/public', method: RequestMethod.GET },
      )
      .forRoutes({
        path: '*',
        method: RequestMethod.ALL,
      });
  }
}
