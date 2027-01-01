import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NextFunction, Request, Response } from 'express';
import { UserJwtDetails } from 'src/dtos/auth/user.jwt.details';
import { UserRepository } from 'src/repositories/user.repository';
import { toPaginationInfo } from 'src/utils';
import { UserStatus } from 'src/enums';

@Injectable()
export class AuthMiddleware implements NestMiddleware {
  private readonly logger = new Logger(AuthMiddleware.name);
  constructor(
    private readonly jwtService: JwtService,
    private readonly userRepository: UserRepository,
  ) {}
  async use(req: Request, res: Response, next: NextFunction) {
    const token = req.headers.authorization?.split(' ')[1];
    const query = req.query;
    if (query) {
      const paginationInfo = toPaginationInfo(query);
      req.query['page'] = paginationInfo.page as any;
      req.query['pageSize'] = paginationInfo.pageSize as any;
      this.logger.log('request query details', req.query);
    }
    if (token) {
      let payload: UserJwtDetails;
      try {
        payload = await this.jwtService.verifyAsync<UserJwtDetails>(token);
      } catch {
        return res.status(401).send({ message: 'Unauthorized' });
      }
      // A sign-in still waiting for its code is not a session.
      if (!payload?.id || payload.pending) {
        return res.status(401).send({ message: 'Unauthorized' });
      }
      try {
        const user = await this.userRepository.getByIdAsync(payload.id);
        // `authenticated` is missing on older users: only false is refused.
        if (
          !user ||
          user.tokenId !== payload.tokenId ||
          user.authenticated === false
        ) {
          return res.status(401).send({ message: 'Unauthorized' });
        }
        if (user.status === UserStatus.Inactive) {
          return res
            .status(403)
            .send({ message: 'This account is suspended. Contact support.' });
        }
      } catch (error) {
        this.logger.error('Error in AuthMiddleware', error?.message);
        return res
          .status(503)
          .send({ message: 'Service unavailable. Try again shortly.' });
      }
    }
    next();
  }
}
