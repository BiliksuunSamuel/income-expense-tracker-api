import { UserResponse } from '../user/user.response.dto';

/// What a code was sent for, and what a pending token is waiting to finish.
export type OtpPurpose = 'login' | 'signup' | 'reset';

export class UserJwtDetails {
  id: string;
  phoneNumber: string;
  email: string;
  tokenId?: string;
  /// Set on a token from before the code is checked: it only works on
  /// otp-verify and otp-resend. Session tokens don't have it.
  pending?: OtpPurpose;
  // A pending `reset` token has no id or phoneNumber: see PendingJwtStrategy.
  user?: UserResponse;
}
