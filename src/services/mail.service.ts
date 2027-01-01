import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import configuration from 'src/configuration';
import { EmailRequest } from 'src/dtos/notification/email.request.dto';

export const RESEND_URL = 'https://api.resend.com/emails';
export const RESEND_TIMEOUT_MS = 10_000;
export const RESEND_RETRY_AFTER_MS = 1_000;

type Attempt = { sent: true } | { sent: false; reason: string; retry: boolean };

/// Sends through Resend. Nothing it logs holds the key, an email's text or a
/// full address.
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly settings = configuration().resend;
  private readonly missing = [
    !this.settings.apiKey && 'ResendApiKey',
    !this.settings.from && 'EmailFrom',
  ]
    .filter(Boolean)
    .join(', ');

  constructor() {
    if (this.missing) {
      this.logger.warn(`email is off: ${this.missing} not set`);
    }
  }

  /// Never throws: a failed send is only logged.
  async sendEmail(request: EmailRequest): Promise<void> {
    try {
      const where = `"${request.subject}" to ${domainOf(request.to)}`;
      if (this.missing) {
        this.logger.error(`email not sent: ${where}: ${this.missing} not set`);
        return;
      }

      const { apiKey, from, replyTo } = this.settings;
      const body = JSON.stringify({
        from,
        to: request.to,
        subject: request.subject,
        text: request.text,
        ...(request.html && { html: request.html }),
        ...(replyTo && { reply_to: replyTo }),
      });
      const headers = {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        // The same on the retry, so the email can't go out twice.
        'Idempotency-Key': randomUUID(),
      };

      let attempt = await this.attempt(body, headers, request);
      if (attempt.sent === false && attempt.retry) {
        await new Promise((done) => setTimeout(done, RESEND_RETRY_AFTER_MS));
        attempt = await this.attempt(body, headers, request);
      }
      if (attempt.sent === false) {
        this.logger.error(`email not sent: ${where}: ${attempt.reason}`);
        return;
      }
      this.logger.log(`email sent: ${where}`);
    } catch {
      // Not the error itself: it could quote the request.
      this.logger.error('email not sent: unexpected error');
    }
  }

  private async attempt(
    body: string,
    headers: Record<string, string>,
    request: EmailRequest,
  ): Promise<Attempt> {
    try {
      const res = await fetch(RESEND_URL, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
      });
      if (res.ok) return { sent: true };
      const said = await res.text().catch(() => '');
      return {
        sent: false,
        reason: `HTTP ${res.status} ${this.safeReason(said, request)}`.trim(),
        retry: res.status === 429 || res.status >= 500,
      };
    } catch (error) {
      // Only the kind of failure: a fetch message can quote a header.
      const reason =
        error?.name === 'TimeoutError'
          ? `no answer in ${RESEND_TIMEOUT_MS / 1000} seconds`
          : 'request failed';
      return { sent: false, reason, retry: false };
    }
  }

  /// Resend's `name` and `message`, without anything secret they may repeat.
  private safeReason(body: string, request: EmailRequest): string {
    let said = '';
    try {
      const { name, message } = JSON.parse(body);
      said = [name, message]
        .filter((part) => typeof part === 'string' && part)
        .join(': ');
    } catch {
      // Not JSON (a gateway's error page): the status says enough.
    }
    for (const secret of [
      this.settings.apiKey,
      request.text,
      request.html,
      request.to,
    ]) {
      if (secret) said = said.split(secret).join('[hidden]');
    }
    return (
      said
        .replace(/[^\s<>"'()]+@[^\s<>"'()]+/g, '[address]')
        // A code, even quoted on its own.
        .replace(/\d{4,}/g, '[number]')
        .replace(/\s+/g, ' ')
        .slice(0, 160)
    );
  }
}

function domainOf(address: string): string {
  const at = address?.lastIndexOf('@') ?? -1;
  return at < 0 ? 'unknown domain' : address.slice(at + 1);
}
