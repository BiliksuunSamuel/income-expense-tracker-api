import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseSchema } from '.';
import { ApiProperty } from '@nestjs/swagger';
import { UserRole, UserStatus } from 'src/enums';

@Schema()
export class User extends BaseSchema {
  @Prop()
  @ApiProperty()
  firstName: string;

  @Prop()
  @ApiProperty()
  lastName: string;

  @Prop()
  @ApiProperty()
  email: string;

  @Prop()
  @ApiProperty()
  phoneNumber: string;

  @Prop()
  @ApiProperty()
  verificationCode: string;

  @Prop()
  @ApiProperty()
  isLoggedIn: boolean;

  @ApiProperty()
  @Prop()
  picture: string;

  @Prop()
  @ApiProperty()
  status: UserStatus;

  @Prop()
  @ApiProperty()
  tokenId: string;

  @Prop()
  @ApiProperty()
  fcmToken: string;

  @Prop()
  @ApiProperty()
  googleAccessToken: string;

  @Prop()
  @ApiProperty()
  isGoogleAuth: boolean;

  @Prop()
  password: string;

  @Prop()
  @ApiProperty()
  emailVerified: boolean;

  @Prop()
  @ApiProperty()
  authenticated: boolean;

  @Prop({ default: false })
  @ApiProperty()
  resetPassword: boolean;

  @Prop()
  @ApiProperty()
  otpExpiryTime: Date;

  /// hashOtp() of the code waiting to be entered; the code itself is never
  /// stored. Server-only, as are the fields down to resetAllowedUntil.
  @Prop({ type: String })
  verificationCodeHash?: string | null;

  @Prop({ type: String })
  otpPurpose?: string;

  @Prop()
  otpAttempts?: number;

  @Prop()
  lastOtpSentAt?: Date;

  @Prop()
  otpWindowStartedAt?: Date;

  @Prop()
  otpSendsInWindow?: number;

  /// A password reset code has its own limits, so that asking for one (which
  /// needs no password) never gets in the way of signing in. Server-only.
  @Prop({ type: String })
  resetCodeHash?: string | null;

  @Prop()
  resetCodeExpiresAt?: Date;

  @Prop()
  resetCodeAttempts?: number;

  @Prop()
  resetCodeLastSentAt?: Date;

  @Prop()
  resetCodeWindowStartedAt?: Date;

  @Prop()
  resetCodeSendsInWindow?: number;

  /// Until when reset-password is allowed, after a reset code is verified.
  @Prop({ type: Date })
  resetAllowedUntil?: Date | null;

  @Prop()
  @ApiProperty()
  currency: string;

  @Prop()
  @ApiProperty()
  currencyName: string;

  @Prop({ type: String, enum: UserRole, default: UserRole.User })
  @ApiProperty()
  role: UserRole;
}

export const UserSchema = SchemaFactory.createForClass(User);
