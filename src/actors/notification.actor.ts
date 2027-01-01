import { Injectable, Logger } from '@nestjs/common';
import { spawnStateless } from 'nact';
import { BaseActor } from './base.actor';
import { FcmNotificationRequest } from 'src/dtos/notification/fcm.notification.request.dto';
import { ProxyHttpService } from 'src/services/proxy-http.service';
import { FirebaseService } from 'src/services/firebase.service';
import { SendSmsRequest } from 'src/common';
import { MailService } from 'src/services/mail.service';
import { EmailRequest } from 'src/dtos/notification/email.request.dto';
import { SmsNotificationDto } from 'src/dtos/notification/sms-notification.dto';
import configuration from 'src/configuration';

interface SmsProviderResponse {
  success?: boolean;
  status?: number;
  message?: string;
  data?: { reference?: string; status?: string }[];
}

const SMS_TIMEOUT_MS = 10_000;

/// Recipient statuses that mean LetsFish took the message (as LiveArch).
/// Anything else is a failure, even when the request itself succeeded.
const SMS_TAKEN = new Set([
  'success',
  'successful',
  'sent',
  'submitted',
  'accepted',
  'queued',
  'pending',
  'delivered',
  'ok',
]);

@Injectable()
export class NotificationsActor extends BaseActor {
  private readonly logger = new Logger(NotificationsActor.name);

  constructor(
    private readonly proxyHttpService: ProxyHttpService,
    private readonly firebaseService: FirebaseService,
    private readonly mailService: MailService,
  ) {
    super();
  }

  //handle sending fcm notification
  sendFcmNotication = spawnStateless(
    this.system,
    async (msg: FcmNotificationRequest, ctx) => {
      try {
        this.logger.debug(
          'received message to send fcm notification',
          msg,
          ctx.name,
        );
        await this.firebaseService.sendNotification(msg);
      } catch (error) {
        this.logger.error(
          'an error occurred while sending fcm notification',
          msg,
          ctx.name,
          error,
        );
      }
    },
  );
  //handle sending a generic email notification
  emailNotificationActor = spawnStateless(
    this.system,
    async (msg: EmailRequest, ctx) => {
      try {
        this.logger.debug('received message to send email notification', msg);
        await this.mailService.sendEmail(msg);
      } catch (error) {
        this.logger.error(
          'an error occurred while sending email notification',
          msg,
          ctx.name,
          error,
        );
      }
    },
  );

  /// Sends an SMS through LetsFish, as LiveArch and Pulse do. Used for admin sign-in
  /// codes; app users' codes still go by email (smsNotificationActor).
  sendSmsNotification = spawnStateless(
    this.system,
    async (msg: SmsNotificationDto) => {
      try {
        const { smsApi, token, senderId } = configuration().sms;
        const res = await this.proxyHttpService.request<SmsProviderResponse>({
          method: 'post',
          url: `${smsApi}/v1/sms`,
          token,
          timeout: SMS_TIMEOUT_MS,
          data: {
            message: msg.message,
            recipients: msg.recipients.map((r) => r.replace(/\D+/g, '')),
            sender_id: senderId,
          },
        });
        if (res?.success === false) {
          this.logger.error('SMS provider rejected the message', res);
          return;
        }
        const failed = res?.data?.find(
          (r) => r.status && !SMS_TAKEN.has(r.status.trim().toLowerCase()),
        );
        if (failed) {
          this.logger.error(
            `SMS not sent: status ${failed.status}, reference ${failed.reference ?? 'none'}`,
          );
          return;
        }
        this.logger.log('SMS sent');
      } catch (error) {
        this.logger.error('Error sending SMS', error?.message ?? error);
      }
    },
  );

  //handle sending sms notification
  smsNotificationActor = spawnStateless(
    this.system,
    async (msg: SendSmsRequest, ctx) => {
      try {
        // Never the message: it carries the code.
        this.logger.debug('sending sms notification', ctx.name);
        await this.mailService.sendEmail({
          to: msg.to,
          text: msg.message,
          html: '',
          subject: 'Verification Code',
        });
      } catch (error) {
        this.logger.error(
          'an error occurred while sending sms notification',
          error?.message,
          ctx.name,
        );
      }
    },
  );
}
