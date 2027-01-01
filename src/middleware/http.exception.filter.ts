import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import { errorSummary } from 'src/utils/log';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest();
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    // Extract error message
    const message =
      exception instanceof HttpException
        ? exception.getResponse()
        : 'Internal server error';

    // No body, query or headers, on any route: they hold what people typed
    // and what signs them in.
    const path = (request.originalUrl ?? request.url).split('?')[0];
    const said =
      exception instanceof HttpException
        ? ((message as any)?.message ?? message)
        : exception;
    this.logger.error(
      `${request.method} ${path} ${status}: ${errorSummary(
        Array.isArray(said) ? said.join(', ') : said,
      )}`,
    );

    response.status(status).json({
      success: false,
      code: status,
      message,
      timestamp: new Date().toISOString(),
    });
  }
}
