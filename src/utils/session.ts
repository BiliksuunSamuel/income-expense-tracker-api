import { JwtService } from '@nestjs/jwt';
import { UserJwtDetails } from 'src/dtos/auth/user.jwt.details';
import { UserStatus } from 'src/enums';
import { UserRepository } from 'src/repositories/user.repository';

export type SessionCheck =
  | { status: 'ok'; userId: string; tokenId: string }
  | { status: 'unauthorized' }
  | { status: 'suspended' }
  | { status: 'unavailable'; error: Error };

/// Whether [token] is a session that still works, for requests and sockets alike.
export async function checkSession(
  jwtService: JwtService,
  userRepository: UserRepository,
  token: string,
): Promise<SessionCheck> {
  let payload: UserJwtDetails;
  try {
    payload = await jwtService.verifyAsync<UserJwtDetails>(token);
  } catch {
    return { status: 'unauthorized' };
  }
  // A sign-in still waiting for its code is not a session.
  if (!payload?.id || payload.pending) return { status: 'unauthorized' };
  try {
    const user = await userRepository.getByIdAsync(payload.id);
    // `authenticated` is missing on older users: only false is refused.
    if (
      !user ||
      user.tokenId !== payload.tokenId ||
      user.authenticated === false
    ) {
      return { status: 'unauthorized' };
    }
    if (user.status === UserStatus.Inactive) return { status: 'suspended' };
  } catch (error) {
    return { status: 'unavailable', error };
  }
  return { status: 'ok', userId: payload.id, tokenId: payload.tokenId };
}
