import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import constants from 'src/constants';
import { UserJwtDetails } from 'src/dtos/auth/user.jwt.details';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: constants().secret,
    });
  }

  async validate(payload: any): Promise<UserJwtDetails> {
    // A sign-in still waiting for its code is not a session.
    if (!payload?.id || payload.pending) throw new UnauthorizedException();
    return {
      id: payload.id,
      phoneNumber: payload?.phoneNumber,
      email: payload?.email,
      tokenId: payload.tokenId,
    };
  }
}
