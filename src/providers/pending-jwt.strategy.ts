import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import constants from 'src/constants';
import { UserJwtDetails } from 'src/dtos/auth/user.jwt.details';

/// Accepts only pending tokens: those from before the code is checked.
/// A `reset` token is given to anyone who knows an email, and a token can be
/// read by its holder, so it names the account by that email alone.
@Injectable()
export class PendingJwtStrategy extends PassportStrategy(
  Strategy,
  'jwt-pending',
) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: constants().secret,
    });
  }

  async validate(payload: any): Promise<UserJwtDetails> {
    const known = ['login', 'signup', 'reset'].includes(payload?.pending);
    const account = payload?.pending === 'reset' ? payload.email : payload?.id;
    if (!known || !account) throw new UnauthorizedException();
    return {
      id: payload.id,
      phoneNumber: payload.phoneNumber,
      email: payload.email,
      pending: payload.pending,
    };
  }
}
