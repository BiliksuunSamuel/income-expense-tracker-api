import { errorSummary } from 'src/utils/log';
import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthResponse } from 'src/dtos/auth/auth.response.dto';
import { OtpPurpose, UserJwtDetails } from 'src/dtos/auth/user.jwt.details';
import { OtpPolicy, UserOtpPolicy } from 'src/constants/otp.policy';
import { hashOtp, otpMatches } from 'src/utils/otp';
import { VerifyOtpRequest } from 'src/dtos/auth/verify.otp.request.dto';
import {
  generateId,
  generateOtp,
  hashPassword,
  verifyPassword,
} from 'src/utils';
import { toUserReponse } from 'src/extensions/user.entensions';
import { UserResponse } from 'src/dtos/user/user.response.dto';
import { LoginRequest } from 'src/dtos/auth/login.request.dto';
import { NotificationsActor } from 'src/actors/notification.actor';
import { dispatch } from 'nact';
import { User } from 'src/schemas/user.schema';
import { ApiResponseDto } from 'src/common/api.response.dto';
import { GoogleAuthRequestDto } from 'src/dtos/auth/google.auth.request.dto';
import { UserRepository } from 'src/repositories/user.repository';
import { UserRegisterRequest } from 'src/dtos/auth/user.register.request.dto';
import { UserRole, UserStatus } from 'src/enums';
import { ProxyHttpService } from 'src/services/proxy-http.service';
import configuration from 'src/configuration';
import { GoogleAuthUserRequestDto } from 'src/dtos/common/google.auth.user.request.dto';
import { GoogleAuthUserInfo } from 'src/dtos/auth/google.auth.user.info.dto';
import { ResetPasswordRequestDto } from 'src/dtos/auth/reset.password.request.dto';
import { CommonResponses } from 'src/helper/common.responses.helper';
import { CurrencyRequest } from 'src/dtos/user/currency.request.dto';
import { SubscriptionService } from './subscription.service';
import { Request } from 'express';
import { InvoiceActor } from 'src/actors/invoice.actor';

/// Where a code is kept. Login and signup share one; reset has its own.
const SIGN_IN_CODE = {
  hash: 'verificationCodeHash',
  expiresAt: 'otpExpiryTime',
  attempts: 'otpAttempts',
  lastSentAt: 'lastOtpSentAt',
  windowStartedAt: 'otpWindowStartedAt',
  sends: 'otpSendsInWindow',
} as const;
const RESET_CODE = {
  hash: 'resetCodeHash',
  expiresAt: 'resetCodeExpiresAt',
  attempts: 'resetCodeAttempts',
  lastSentAt: 'resetCodeLastSentAt',
  windowStartedAt: 'resetCodeWindowStartedAt',
  sends: 'resetCodeSendsInWindow',
} as const;

function codeFields(purpose: OtpPurpose) {
  return purpose === 'reset' ? RESET_CODE : SIGN_IN_CODE;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  constructor(
    private readonly jwtService: JwtService,
    @InjectModel(User.name) private readonly userRepository: Model<User>,
    private readonly userRepo: UserRepository,
    private readonly notificationActor: NotificationsActor,
    private readonly proxyHttpService: ProxyHttpService,
    private readonly subscriptionService: SubscriptionService,
    private readonly invoiceActor: InvoiceActor,
  ) {}

  /// Who the request's session token belongs to; null without a good one.
  /// Throws when the database fails, which isn't the same as signed out.
  async getAuthDetails(req: Request): Promise<UserJwtDetails | null> {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token || token === 'null' || token === 'undefined') return null;
    let payload: UserJwtDetails;
    try {
      payload = await this.jwtService.verifyAsync<UserJwtDetails>(token);
    } catch {
      return null;
    }
    if (!payload?.id || payload.pending) return null;
    payload.user = await this.userRepository.findOne({ id: payload.id }).lean();
    return payload;
  }

  //handle update user fcm token
  async updateUserFcmTokenAsync(
    userId: string,
    fcmToken: string,
  ): Promise<ApiResponseDto<boolean>> {
    try {
      this.logger.debug('updating user fcm token\n', userId);
      const user = await this.userRepo.updateUserFcmTokenAsync(
        userId,
        fcmToken,
      );
      if (!user) {
        return CommonResponses.NotFoundResponse<boolean>();
      }
      return CommonResponses.OkResponse<boolean>(
        true,
        'User fcm token updated successfully',
      );
    } catch (error) {
      this.logger.error(
        'an error occurred while updating user fcm token\n',
        userId,
        errorSummary(error),
      );
      return CommonResponses.InternalServerErrorResponse<boolean>(
        'An error occurred while updating user fcm token',
      );
    }
  }

  //get profile
  async getProfile(
    auth: UserJwtDetails,
  ): Promise<ApiResponseDto<AuthResponse>> {
    try {
      const user = await this.userRepository.findOne({ id: auth.id }).lean();
      if (!user) {
        return CommonResponses.NotFoundResponse<AuthResponse>();
      }
      const subscription =
        await this.subscriptionService.getUserActiveSubscription(auth.id);
      return CommonResponses.OkResponse<AuthResponse>(
        {
          user: toUserReponse(user),
          token: await this.generateToken({
            id: user.id,
            email: user.email,
            phoneNumber: user.phoneNumber,
            tokenId: user.tokenId,
          }),
          subscription: subscription.data,
        },
        'User profile retrieved successfully',
      );
    } catch (error) {
      this.logger.error(
        'an error occurred while getting user profile',
        errorSummary(error),
      );
      return CommonResponses.InternalServerErrorResponse<AuthResponse>(
        'An error occurred while getting user profile',
      );
    }
  }

  //update user currency
  async updateUserCurrencyAsync(
    userId: string,
    request: CurrencyRequest,
  ): Promise<ApiResponseDto<AuthResponse>> {
    try {
      const user = await this.userRepo.getByIdAsync(userId);
      if (!user) {
        return CommonResponses.NotFoundResponse<AuthResponse>();
      }
      user.currency = request.code;
      user.currencyName = request.name;
      user.updatedAt = new Date();
      user.updatedBy = userId;
      user.tokenId = generateId();
      const res = await this.userRepo.updateAsync(user.email, user);
      if (!res) {
        return CommonResponses.InternalServerErrorResponse<AuthResponse>(
          'An error occurred while updating user currency',
        );
      }
      return CommonResponses.OkResponse<AuthResponse>(
        {
          user: toUserReponse(user),
          token: await this.generateToken({
            id: user.id,
            email: user.email,
            phoneNumber: user.phoneNumber,
            tokenId: user.tokenId,
          }),
        },
        'User currency updated successfully',
      );
    } catch (error) {
      this.logger.error(
        'an error occurred while updating user currency\n',
        userId,
        errorSummary(error),
      );
      return CommonResponses.InternalServerErrorResponse<AuthResponse>(
        'An error occurred while updating user currency',
      );
    }
  }

  //handle reset password
  async resetPassword(
    request: ResetPasswordRequestDto,
    auth: UserJwtDetails,
    now = new Date(),
  ): Promise<ApiResponseDto<AuthResponse>> {
    try {
      if (request.password !== request.confirmPassword) {
        return {
          message: 'Password do not match',
          code: HttpStatus.CONFLICT,
        };
      }

      const password = await hashPassword(request.password);
      // Checked and closed in one step, so the window is used only once.
      const user = await this.userRepository
        .findOneAndUpdate(
          { id: auth.id, resetAllowedUntil: { $gt: now } },
          {
            $set: {
              password,
              updatedAt: now,
              updatedBy: auth.email,
              isLoggedIn: true,
              tokenId: generateId(),
              authenticated: true,
              resetPassword: false,
              resetAllowedUntil: null,
              verificationCodeHash: null,
              resetCodeHash: null,
            },
          },
          { new: true },
        )
        .lean();
      if (!user) {
        return {
          message: 'Verify a new code before changing your password.',
          code: HttpStatus.FORBIDDEN,
        };
      }
      const response: AuthResponse = {
        user: toUserReponse(user),
        token: await this.generateToken({
          id: user.id,
          email: user.email,
          phoneNumber: user.phoneNumber,
          tokenId: user.tokenId,
        }),
      };
      return {
        message: 'Password reset successful',
        code: HttpStatus.OK,
        data: response,
      };
    } catch (error) {
      this.logger.error(
        'an error occurred resetting customer password',
        errorSummary(error),
      );
      return {
        message: 'Sorry,something went wrong',
        code: HttpStatus.INTERNAL_SERVER_ERROR,
      };
    }
  }

  //handle forgot password
  async forgotPassword(
    email: string,
    now = new Date(),
  ): Promise<ApiResponseDto<AuthResponse>> {
    try {
      const user = await this.userRepo.getByEmailAsync(email);
      if (!user) {
        return {
          message: 'Email not found',
          code: HttpStatus.NOT_FOUND,
        };
      }
      const sent = await this.sendCode(user, 'reset', now);
      if ('wait' in sent) return sent.wait;
      return {
        code: HttpStatus.OK,
        data: await this.pendingResponse(user, 'reset', sent.expiresAt),
      };
    } catch (error) {
      this.logger.error(
        'an error occurred while resetting password',
        errorSummary(error),
      );
      return {
        message: 'Sorry,something went wrong',
        code: HttpStatus.INTERNAL_SERVER_ERROR,
      };
    }
  }

  //handle google auth
  async googleAuth(
    request: GoogleAuthUserRequestDto,
  ): Promise<ApiResponseDto<AuthResponse>> {
    try {
      const googleUserInfo =
        await this.proxyHttpService.request<GoogleAuthUserInfo>({
          method: 'get',
          url: configuration().googleAuthUrl,
          token: request.accessToken,
        });

      if (!googleUserInfo) {
        return {
          message: 'An error occurred while authenticating account',
          code: HttpStatus.FAILED_DEPENDENCY,
        };
      }
      const data: GoogleAuthRequestDto = {
        email: googleUserInfo.email,
        picture: googleUserInfo.picture,
        firstName: googleUserInfo.given_name,
        lastName: googleUserInfo.family_name,
        accessToken: request.accessToken,
        emailVerified: googleUserInfo.email_verified,
        fcmToken: request.fcmToken,
      };
      const user = await this.userRepo.handleGoogleAuthAsync(data);
      if (!user) {
        return {
          message: 'An error occurred while authenticating account',
          code: HttpStatus.FAILED_DEPENDENCY,
        };
      }
      //delay for 1 second to allow user subscription to be set up
      await new Promise((resolve) => setTimeout(resolve, 1000));

      //get user active subscription
      const subscription =
        await this.subscriptionService.getUserActiveSubscription(user.id);
      const response: AuthResponse = {
        user: toUserReponse(user),
        token: await this.generateToken({
          id: user.id,
          email: user.email,
          phoneNumber: user.phoneNumber,
          tokenId: user.tokenId,
        }),
        subscription: subscription.data,
      };
      return {
        message: 'Account verification successful',
        code: HttpStatus.OK,
        data: response,
      };
    } catch (error) {
      this.logger.error(
        'an error occurred while authenticating account',
        errorSummary(error),
      );
      return {
        message: 'Sorry,something went wrong',
        code: HttpStatus.INTERNAL_SERVER_ERROR,
      };
    }
  }

  async registerUser(
    request: UserRegisterRequest,
    now = new Date(),
  ): Promise<ApiResponseDto<AuthResponse>> {
    try {
      const emailUser = await this.userRepo.getByEmailAsync(request.email);
      if (emailUser) {
        return {
          message: 'Email already exist',
          code: HttpStatus.CONFLICT,
        };
      }
      const newUser: User = {
        ...request,
        id: generateId(),
        createdAt: new Date(),
        updatedAt: new Date(),
        isLoggedIn: false,
        verificationCode: undefined,
        tokenId: generateId(),
        picture: null,
        status: UserStatus.Active,
        fcmToken: null,
        isGoogleAuth: false,
        googleAccessToken: null,
        password: await hashPassword(request.password),
        updatedBy: null,
        createdBy: request.email,
        phoneNumber: null,
        emailVerified: false,
        authenticated: false,
        resetPassword: false,
        otpExpiryTime: null,
        role: UserRole.User, // Default role set to User
      };
      const user = await this.userRepo.addAsync(newUser);
      if (!user) {
        return {
          message: 'An error occurred while registering user',
          code: HttpStatus.FAILED_DEPENDENCY,
        };
      }

      const sent = await this.sendCode(user, 'signup', now);
      if ('wait' in sent) return sent.wait;
      return {
        code: HttpStatus.CREATED,
        data: await this.pendingResponse(user, 'signup', sent.expiresAt),
      };
    } catch (error) {
      this.logger.error(
        'an error occurred while registering user',
        errorSummary(error),
      );
      return {
        message: 'Sorry,something went wrong',
        code: HttpStatus.INTERNAL_SERVER_ERROR,
      };
    }
  }

  /// The right code, for the purpose it was sent for, starts a session.
  async verifyOtpCode(
    request: VerifyOtpRequest,
    auth: UserJwtDetails,
    now = new Date(),
  ): Promise<ApiResponseDto<AuthResponse>> {
    try {
      const account = await this.pendingAccount(auth);
      if (!account) {
        return {
          message: 'Account not found',
          code: HttpStatus.NOT_FOUND,
        };
      }

      const reset = auth.pending === 'reset';
      const fields = codeFields(auth.pending);
      const hash = account[fields.hash];
      if (!hash) {
        return CommonResponses.UnauthorizedResponse(
          'That code has ended. Ask for a new one.',
        );
      }
      // A login code can't finish a signup, or the other way round.
      if (!reset && account.otpPurpose !== auth.pending) {
        return CommonResponses.UnauthorizedResponse(
          'Invalid verification code',
        );
      }
      const expiresAt = account[fields.expiresAt];
      if (!expiresAt || new Date(expiresAt) <= now) {
        await this.forgetCode(account.id, auth.pending, hash);
        return CommonResponses.UnauthorizedResponse(
          'Verification code has expired',
        );
      }

      // Each guess is counted before it is checked, in one atomic step, so
      // parallel requests can't get extra guesses.
      const counted = await this.userRepository
        .findOneAndUpdate(
          {
            id: account.id,
            [fields.hash]: hash,
            [fields.attempts]: { $lt: OtpPolicy.maxAttempts },
          },
          { $inc: { [fields.attempts]: 1 } },
          { new: true },
        )
        .lean();
      const tooManyWrong = 'Too many wrong codes. Ask for a new one.';
      if (!counted) {
        return CommonResponses.UnauthorizedResponse(tooManyWrong);
      }
      if (!otpMatches(String(request.code ?? ''), hash)) {
        if (counted[fields.attempts] >= OtpPolicy.maxAttempts) {
          await this.forgetCode(account.id, auth.pending, hash);
          return CommonResponses.UnauthorizedResponse(tooManyWrong);
        }
        return CommonResponses.UnauthorizedResponse(
          'Invalid verification code',
        );
      }

      // Only the request that takes the code away gets the session.
      const user = await this.userRepository
        .findOneAndUpdate(
          { id: account.id, [fields.hash]: hash },
          {
            $set: {
              [fields.hash]: null,
              [fields.attempts]: 0,
              updatedAt: now,
              updatedBy: account.email,
              isLoggedIn: true,
              tokenId: generateId(),
              authenticated: true,
              emailVerified: true,
              fcmToken: request.fcmToken,
              resetPassword: reset,
              resetAllowedUntil: reset
                ? new Date(now.getTime() + UserOtpPolicy.resetWindowMs)
                : null,
            },
            $unset: { verificationCode: 1 },
          },
          { new: true },
        )
        .lean();
      if (!user) {
        return CommonResponses.UnauthorizedResponse(
          'That code has ended. Ask for a new one.',
        );
      }
      dispatch(this.invoiceActor.setupSubscriptionForNewUser, { user });

      //delay for 1 second to allow user subscription to be set up
      await new Promise((resolve) => setTimeout(resolve, 1000));

      const subscription =
        await this.subscriptionService.getUserActiveSubscription(user.id);
      const response: AuthResponse = {
        user: toUserReponse(user),
        token: await this.generateToken({
          id: user.id,
          email: user.email,
          phoneNumber: user.phoneNumber,
          tokenId: user.tokenId,
        }),
        subscription: subscription.data,
      };
      return {
        message: 'Account verification successful',
        code: HttpStatus.OK,
        data: response,
      };
    } catch (error) {
      this.logger.error(
        'an error occurred verifying customer authentication code',
        errorSummary(error),
      );
      return {
        message: 'Sorry,something went wrong',
        code: HttpStatus.INTERNAL_SERVER_ERROR,
      };
    }
  }

  //handle account logout
  async logout(user: UserJwtDetails): Promise<ApiResponseDto<AuthResponse>> {
    try {
      const account = await this.userRepository
        .findOneAndUpdate(
          { id: user.id },
          {
            tokenId: generateId(),
            updatedAt: new Date(),
            authenticated: false,
            fcmToken: null,
            updatedBy: user.phoneNumber,
          },
        )
        .lean();
      if (!account) {
        return {
          message: 'Account not found',
          code: HttpStatus.NOT_FOUND,
        };
      }
      return {
        message: 'Logout successful',
        code: HttpStatus.OK,
      };
    } catch (error) {
      this.logger.error(
        'an error occurred while logging out',
        errorSummary(error),
      );
      return {
        message: 'Sorry,something went wrong',
        code: HttpStatus.INTERNAL_SERVER_ERROR,
      };
    }
  }

  // resend verification code;
  async resendOtp(
    data: UserJwtDetails,
    now = new Date(),
  ): Promise<ApiResponseDto<AuthResponse>> {
    try {
      const user = await this.pendingAccount(data);
      if (!user) {
        return {
          message: 'user not found',
          code: HttpStatus.NOT_FOUND,
        };
      }
      const sent = await this.sendCode(user, data.pending, now);
      if ('wait' in sent) return sent.wait;
      return {
        code: HttpStatus.OK,
        data: await this.pendingResponse(user, data.pending, sent.expiresAt),
      };
    } catch (error) {
      this.logger.error(
        'an error occurred while resending otp',
        errorSummary(error),
      );
      return {
        message: 'Sorry,something went wrong',
        code: HttpStatus.INTERNAL_SERVER_ERROR,
      };
    }
  }

  //This method is called by the validateUser method
  async login(
    request: LoginRequest,
    now = new Date(),
  ): Promise<ApiResponseDto<AuthResponse>> {
    try {
      const user = await this.userRepo.getByEmailAsync(request.email);
      if (!user) {
        return {
          message: 'Incorrect email address or password',
          code: HttpStatus.UNAUTHORIZED,
        };
      }

      if (user.isGoogleAuth) {
        return {
          message: 'Please login with your google account',
          code: HttpStatus.UNAUTHORIZED,
        };
      }

      const passwordMatch = await verifyPassword(
        request.password,
        user.password,
      );
      if (!passwordMatch) {
        return {
          message: 'Incorrect email address or password',
          code: HttpStatus.UNAUTHORIZED,
        };
      }

      // The app review account needs no code after the right password.
      const systemEmail = 'incomeexpense.montrac@gmail.com';
      if (user.email === systemEmail) return this.startReviewSession(user, now);

      const sent = await this.sendCode(user, 'login', now);
      if ('wait' in sent) return sent.wait;
      return {
        code: HttpStatus.OK,
        data: await this.pendingResponse(user, 'login', sent.expiresAt),
      };
    } catch (error) {
      this.logger.error(
        'an error occurred during user login',
        errorSummary(error),
      );
      return {
        message: 'sorry,something went wrong',
        code: HttpStatus.INTERNAL_SERVER_ERROR,
      };
    }
  }

  private async startReviewSession(
    account: User,
    now: Date,
  ): Promise<ApiResponseDto<AuthResponse>> {
    const user = await this.userRepository
      .findOneAndUpdate(
        { id: account.id },
        {
          $set: {
            isLoggedIn: true,
            authenticated: true,
            resetPassword: false,
            tokenId: generateId(),
            updatedAt: now,
            updatedBy: account.email,
          },
          $unset: { verificationCode: 1 },
        },
        { new: true },
      )
      .lean();
    if (!user) {
      return {
        message: 'Sorry,an error occured',
        code: HttpStatus.FAILED_DEPENDENCY,
      };
    }
    return {
      code: HttpStatus.OK,
      data: {
        user: toUserReponse(user),
        token: await this.generateToken({
          id: user.id,
          email: user.email,
          phoneNumber: user.phoneNumber,
          tokenId: user.tokenId,
        }),
      },
    };
  }

  /// Makes and sends a code, within the limits; or the response to wait.
  /// Leaves the user's sessions alone: anyone who knows an email can ask.
  private async sendCode(
    user: User,
    purpose: OtpPurpose,
    now: Date,
  ): Promise<{ expiresAt: Date } | { wait: ApiResponseDto<any> }> {
    const fields = codeFields(purpose);
    const lastSentAt = user[fields.lastSentAt];
    const last = lastSentAt ? new Date(lastSentAt).getTime() : 0;
    const sinceLast = now.getTime() - last;
    if (last && sinceLast < OtpPolicy.resendCooldownMs) {
      const seconds = Math.ceil(
        (OtpPolicy.resendCooldownMs - sinceLast) / 1000,
      );
      return { wait: waitResponse(seconds) };
    }
    let windowStart = user[fields.windowStartedAt]
      ? new Date(user[fields.windowStartedAt])
      : now;
    let sends = user[fields.sends] ?? 0;
    if (now.getTime() - windowStart.getTime() > OtpPolicy.windowMs) {
      windowStart = now;
      sends = 0;
    }
    if (sends >= OtpPolicy.maxSendsPerWindow) {
      return { wait: tooMany('Too many codes. Try again in an hour.') };
    }

    const code = generateOtp();
    const expiresAt = new Date(now.getTime() + UserOtpPolicy.ttlMs);
    // Only if no other request has sent one since we read the user.
    const saved = await this.userRepository
      .findOneAndUpdate(
        { id: user.id, [fields.lastSentAt]: lastSentAt ?? null },
        {
          $set: {
            [fields.hash]: hashOtp(code),
            [fields.expiresAt]: expiresAt,
            [fields.attempts]: 0,
            [fields.lastSentAt]: now,
            [fields.windowStartedAt]: windowStart,
            [fields.sends]: sends + 1,
            ...(purpose !== 'reset' && { otpPurpose: purpose }),
          },
          $unset: { verificationCode: 1 },
        },
        { new: true },
      )
      .lean();
    if (!saved) {
      return { wait: waitResponse(OtpPolicy.resendCooldownMs / 1000) };
    }
    this.sendCodeEmail(user.email, code);
    return { expiresAt };
  }

  private sendCodeEmail(to: string, code: string) {
    dispatch(this.notificationActor.codeEmailActor, {
      to,
      code,
    });
  }

  /// The reply while a code is awaited. `authenticated: false` sends the app
  /// to its code screen; the stored user is not changed.
  private async pendingResponse(
    user: User,
    purpose: OtpPurpose,
    expiresAt: Date,
  ): Promise<AuthResponse> {
    const flags = {
      isLoggedIn: false,
      authenticated: false,
      resetPassword: purpose === 'reset',
      otpExpiryTime: expiresAt,
    };
    // Anyone who knows an email can ask to reset, so that reply (and its
    // token) holds nothing about the account they didn't already know.
    const reset = purpose === 'reset';
    return {
      user: reset
        ? ({ email: user.email, ...flags } as unknown as UserResponse)
        : toUserReponse({ ...user, ...flags, tokenId: null }),
      token: await this.jwtService.signAsync(
        reset
          ? { email: user.email, pending: purpose }
          : {
              id: user.id,
              email: user.email,
              phoneNumber: user.phoneNumber,
              pending: purpose,
            },
        { expiresIn: UserOtpPolicy.pendingTokenTtl },
      ),
    };
  }

  /// The account a pending token is for.
  private pendingAccount(auth: UserJwtDetails) {
    return this.userRepository
      .findOne(
        auth.pending === 'reset' ? { email: auth.email } : { id: auth.id },
      )
      .lean();
  }

  private forgetCode(userId: string, purpose: OtpPurpose, hash: string) {
    const fields = codeFields(purpose);
    return this.userRepository.updateOne(
      { id: userId, [fields.hash]: hash },
      { $set: { [fields.hash]: null, [fields.attempts]: 0 } },
    );
  }

  async validateUser(username: string): Promise<User> {
    const user = null; // await this.userService.getByUsername(username);
    if (!user) {
      throw new HttpException(
        'Incorrect login email or phone number',
        HttpStatus.UNAUTHORIZED,
      );
    }
    return user;
  }

  async generateToken(payload: UserJwtDetails): Promise<string> {
    return await this.jwtService.signAsync(payload);
  }
}

function tooMany(message: string): ApiResponseDto<any> {
  return { code: 429, message, data: null } as ApiResponseDto<any>;
}

function waitResponse(seconds: number): ApiResponseDto<any> {
  return tooMany(`Wait ${seconds}s before asking for another code.`);
}
