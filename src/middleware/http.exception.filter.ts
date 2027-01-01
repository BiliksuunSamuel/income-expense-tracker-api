import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import { EDGE_KEY_HEADER } from './edge-key';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const requestBody = ctx.getRequest().body;
    const requestMethod = ctx.getRequest().method;
    const requestUrl = ctx.getRequest().url;
    const requestHeaders = ctx.getRequest().headers;
    const requestQuery = ctx.getRequest().query;
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    // Extract error message
    const message =
      exception instanceof HttpException
        ? exception.getResponse()
        : 'Internal server error';

    this.logger.error(`HTTP Exception:`, JSON.stringify(message), exception, {
      // Sign-in bodies hold passwords and codes; the header holds the token.
      requestBody: /\/(authentication|admin\/auth)\//.test(requestUrl)
        ? '[hidden]'
        : requestBody,
      requestMethod,
      requestUrl,
      requestHeaders: {
        ...requestHeaders,
        authorization: undefined,
        [EDGE_KEY_HEADER]: undefined,
      },
      requestQuery,
    });

    response.status(status).json({
      success: false,
      code: status,
      message,
      timestamp: new Date().toISOString(),
    });
  }
}
