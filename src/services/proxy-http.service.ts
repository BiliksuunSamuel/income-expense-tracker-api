import { HttpService } from '@nestjs/axios';
import { Injectable, Logger } from '@nestjs/common';
import { HttpRequestDto } from 'src/dtos/common/http.request.dto';

@Injectable()
export class ProxyHttpService {
  private readonly logger = new Logger(ProxyHttpService.name);
  constructor(private readonly httpService: HttpService) {}

  async request<T>(request: HttpRequestDto): Promise<T> {
    try {
      // Never the request itself: it carries the secret key.
      this.logger.debug(`making http request ${request.method} ${request.url}`);

      const res = await this.httpService.axiosRef({
        method: request.method,
        url: request.url,
        headers: {
          ...request.headers,
          Authorization: `Bearer ${request.token}`,
        },
        params: request.params,
        data: request.data,
        timeout: request.timeout,
      });
      this.logger.debug('response from http request', res.data);
      return res.data as T;
    } catch (error) {
      this.logger.error(
        `an error occurred while making http request ${request.method} ${request.url}`,
        error?.response?.data ?? error?.message,
      );
      throw error;
    }
  }
}
