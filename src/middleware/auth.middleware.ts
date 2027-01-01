import { errorSummary } from 'src/utils/log';
import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NextFunction, Request, Response } from 'express';
import { UserRepository } from 'src/repositories/user.repository';
import { toPaginationInfo } from 'src/utils';
import { checkSession } from 'src/utils/session';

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
    }
    if (token) {
      const session = await checkSession(
        this.jwtService,
        this.userRepository,
        token,
      );
      if (session.status === 'unauthorized') {
        return res.status(401).send({ message: 'Unauthorized' });
      }
      if (session.status === 'suspended') {
        return res
          .status(403)
          .send({ message: 'This account is suspended. Contact support.' });
      }
      if (session.status === 'unavailable') {
        this.logger.error(
          'Error in AuthMiddleware',
          errorSummary(session.error),
        );
        return res
          .status(503)
          .send({ message: 'Service unavailable. Try again shortly.' });
      }
    }
    next();
  }
}
