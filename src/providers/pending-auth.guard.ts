import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/// For otp-verify and otp-resend, which a session token can't use.
@Injectable()
export class PendingAuthGuard extends AuthGuard('jwt-pending') {}
