import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as bodyParser from 'body-parser';
import { NextFunction, Request, Response } from 'express';
import { ServerOptions } from 'socket.io';
import configuration from './configuration';
import { hasEdgeKey } from './middleware/edge-key';
import { HttpExceptionFilter } from './middleware/http.exception.filter';

const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/// Socket.IO answers its own requests, outside Express, so it is told to ask
/// for the edge key itself.
class EdgeKeyIoAdapter extends IoAdapter {
  constructor(
    app: INestApplication,
    private readonly key: string,
  ) {
    super(app);
  }

  createIOServer(port: number, options?: ServerOptions) {
    return super.createIOServer(port, {
      ...options,
      // The client script would be served without asking.
      serveClient: false,
      allowRequest: (req, done) => done(null, hasEdgeKey(req, this.key)),
    } as ServerOptions);
  }
}

/// The HTTP set-up, before the app starts listening. The order matters.
export function configureApp(app: INestApplication) {
  const { isProduction, webOrigins, edgeKey } = configuration();

  app.useGlobalPipes(new ValidationPipe());

  // First, so a refused request's body is never read.
  if (edgeKey) {
    app.use((req: Request, res: Response, next: NextFunction) => {
      // `GET /` is left open for the host's health check.
      if (req.method === 'GET' && req.path === '/') return next();
      if (hasEdgeKey(req, edgeKey)) return next();
      res.status(403).json({ message: 'Forbidden' });
    });
    app.useWebSocketAdapter(new EdgeKeyIoAdapter(app, edgeKey));
  } else if (isProduction) {
    new Logger('EdgeKey').warn(
      'EdgeKey is not set: calls that skip Cloudflare are accepted',
    );
  }

  // Only browsers send an Origin. An unknown one just gets no CORS headers.
  app.enableCors({
    origin: (origin, done) =>
      done(
        null,
        webOrigins.includes(origin) ||
          (!isProduction && LOCAL_ORIGIN.test(origin)),
      ),
  });

  // The raw body too, for checking Paystack's webhook signature.
  app.use(
    bodyParser.json({
      limit: '100mb',
      verify: (req: any, _res, buf: Buffer) => {
        req.rawBody = buf;
      },
    }),
  );
  app.use(bodyParser.urlencoded({ limit: '100mb', extended: true }));

  // global exception filter
  app.useGlobalFilters(new HttpExceptionFilter());

  if (isProduction) {
    // No API docs in public.
    app
      .getHttpAdapter()
      .get('/', (_req: Request, res: Response) => res.json({ status: 'ok' }));
    return;
  }
  const config = new DocumentBuilder()
    .setTitle('Income Expense Tracker')
    .setDescription('Income Expense Tracker API Documentation')
    .setVersion('1.0')
    .addTag('IE Tracker')
    .build();
  SwaggerModule.setup('/', app, SwaggerModule.createDocument(app, config));
}
