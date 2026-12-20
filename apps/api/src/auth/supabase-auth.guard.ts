import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { AuthenticatedRequest } from './authenticated-request.js';

const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function getKeySet(supabaseUrl: string): ReturnType<typeof createRemoteJWKSet> {
  const issuer = `${supabaseUrl.replace(/\/$/, '')}/auth/v1`;
  const existing = keySets.get(issuer);
  if (existing) return existing;

  const keySet = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  keySets.set(issuer, keySet);
  return keySet;
}

@Injectable()
export class SupabaseAuthGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    request.userId = null;

    if (!authorization) return true;

    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    if (!match?.[1]) {
      throw new UnauthorizedException(
        'Use an Authorization: Bearer <token> header.',
      );
    }

    const supabaseUrl = this.config
      .get<string>('SUPABASE_URL')
      ?.replace(/\/$/, '');
    if (!supabaseUrl) {
      throw new ServiceUnavailableException(
        'Supabase authentication is not configured. Set SUPABASE_URL to verify bearer tokens.',
      );
    }

    try {
      const { payload } = await jwtVerify(match[1], getKeySet(supabaseUrl), {
        issuer: `${supabaseUrl}/auth/v1`,
        audience: 'authenticated',
      });
      if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
        throw new UnauthorizedException(
          'The bearer token does not contain a user ID.',
        );
      }
      request.userId = payload.sub;
      return true;
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new UnauthorizedException(
        'The bearer token is invalid or expired.',
      );
    }
  }
}
