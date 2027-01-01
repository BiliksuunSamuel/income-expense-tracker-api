import { UserResponse } from 'src/dtos/user/user.response.dto';
import { User } from 'src/schemas/user.schema';

export function toUserReponse(user: User): UserResponse {
  const {
    googleAccessToken,
    verificationCode,
    fcmToken,
    password,
    verificationCodeHash,
    otpPurpose,
    otpAttempts,
    lastOtpSentAt,
    otpWindowStartedAt,
    otpSendsInWindow,
    resetAllowedUntil,
    resetCodeHash,
    resetCodeExpiresAt,
    resetCodeAttempts,
    resetCodeLastSentAt,
    resetCodeWindowStartedAt,
    resetCodeSendsInWindow,
    ...others
  } = user;
  return others;
}
