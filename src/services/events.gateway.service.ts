import { errorSummary } from 'src/utils/log';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { UserRepository } from 'src/repositories/user.repository';
import { checkSession } from 'src/utils/session';

const roomOf = (userId: string) => `user:${userId}`;

/// Every connection belongs to a signed-in user, who only hears from their own
/// devices. Never log a token, a `tokenId` or a message's payload.
@WebSocketGateway({})
export class EventGatewayService implements OnGatewayInit {
  private readonly logger = new Logger(EventGatewayService.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly userRepository: UserRepository,
  ) {}

  afterInit(server: Server) {
    server.use(async (socket, next) => {
      const token: unknown = socket.handshake.auth?.token;
      const session = await this.check(token);
      if (session.status === 'unavailable') {
        return next(new Error('Service unavailable'));
      }
      if (session.status !== 'ok') return next(new Error('Unauthorized'));
      // Kept to check again later: the token can be replaced meanwhile.
      socket.data.token = token;
      await socket.join(roomOf(session.userId));
      next();
    });
  }

  /// A device has just signed in: tells the user's other devices. What the
  /// client sent is ignored.
  @SubscribeMessage('signIn')
  async handleSignInEvent(@ConnectedSocket() client: Socket) {
    const session = await this.check(client.data.token);
    if (session.status === 'unavailable') return;
    // A replaced token must not sign out the device that replaced it.
    if (session.status !== 'ok') {
      client.disconnect(true);
      return;
    }
    const { userId, tokenId } = session;
    client.to(roomOf(userId)).emit('signIn', { userId, tokenId });
  }

  private async check(token: unknown) {
    const session = await checkSession(
      this.jwtService,
      this.userRepository,
      typeof token === 'string' ? token : '',
    );
    if (session.status === 'unavailable') {
      this.logger.error(
        'could not check a socket',
        errorSummary(session.error),
      );
    }
    return session;
  }
}
