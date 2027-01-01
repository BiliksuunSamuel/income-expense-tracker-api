export class HttpRequestDto {
  url: string;
  method: 'get' | 'post' | 'put' | 'delete';
  headers?: object;
  data?: object;
  params?: object;
  token?: string;
  /// Milliseconds to wait for an answer; no limit when left out.
  timeout?: number;
}
