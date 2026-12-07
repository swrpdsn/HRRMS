import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../../common/prisma/prisma.service';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async validateUser(tenantSlug: string, email: string, password: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { slug: tenantSlug } });
    if (!tenant || tenant.status !== 'ACTIVE') {
      throw new UnauthorizedException('Email or password is incorrect.');
    }

    const user = await this.prisma.user.findUnique({
      where: { tenantId_email: { tenantId: tenant.id, email: email.toLowerCase() } },
      include: {
        employee: { select: { id: true } },
        userRoles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
      },
    });

    // Constant-ish work whether or not the user exists, so timing doesn't leak accounts.
    if (!user || user.deletedAt || user.status !== 'ACTIVE') {
      await argon2.hash(password).catch(() => undefined);
      throw new UnauthorizedException('Email or password is incorrect.');
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new ForbiddenException('Account is locked. Try again later or reset your password.');
    }

    const ok = await argon2.verify(user.passwordHash, password).catch(() => false);
    if (!ok) {
      const failed = user.failedLoginCount + 1;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: failed,
          lockedUntil:
            failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
        },
      });
      throw new UnauthorizedException('Email or password is incorrect.');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });

    const permissions = [
      ...new Set(user.userRoles.flatMap((ur) => ur.role.permissions.map((rp) => rp.permission.key))),
    ];

    return {
      userId: user.id,
      tenantId: user.tenantId,
      email: user.email,
      employeeId: user.employee?.id ?? null,
      permissions,
    };
  }

  async issueTokens(
    payload: { userId: string; tenantId: string; email: string; employeeId: string | null; permissions: string[] },
    context: { familyId?: string; ip?: string; userAgent?: string } = {},
  ): Promise<TokenPair> {
    const accessTtl = this.config.get<string>('JWT_ACCESS_TTL', '15m');
    const refreshDays = Number(this.config.get('JWT_REFRESH_TTL_DAYS', '30'));

    const accessToken = await this.jwt.signAsync(
      {
        sub: payload.userId,
        tid: payload.tenantId,
        email: payload.email,
        eid: payload.employeeId,
        perms: payload.permissions,
      },
      { expiresIn: accessTtl },
    );

    const refreshToken = randomUUID() + randomUUID().replace(/-/g, '');
    const expiresAt = new Date(Date.now() + refreshDays * 86_400_000);

    await this.prisma.refreshToken.create({
      data: {
        tenantId: payload.tenantId,
        userId: payload.userId,
        tokenHash: this.hash(refreshToken),
        familyId: context.familyId ?? randomUUID(),
        expiresAt,
        ip: context.ip,
        userAgent: context.userAgent,
      },
    });

    return { accessToken, refreshToken, expiresIn: 900 };
  }

  /**
   * Rotates the refresh token. If a token that was already used comes back,
   * the whole family is revoked — that is the signature of a stolen token.
   */
  async refresh(refreshToken: string, context: { ip?: string; userAgent?: string }): Promise<TokenPair> {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.hash(refreshToken) },
    });

    if (!stored) throw new UnauthorizedException('Session expired. Sign in again.');

    if (stored.revokedAt) {
      await this.prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Session expired. Sign in again.');
    }

    if (stored.expiresAt < new Date()) {
      throw new UnauthorizedException('Session expired. Sign in again.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: stored.userId },
      include: {
        employee: { select: { id: true } },
        userRoles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
      },
    });
    if (!user || user.status !== 'ACTIVE' || user.deletedAt) {
      throw new UnauthorizedException('Session expired. Sign in again.');
    }

    const permissions = [
      ...new Set(user.userRoles.flatMap((ur) => ur.role.permissions.map((rp) => rp.permission.key))),
    ];

    const pair = await this.issueTokens(
      {
        userId: user.id,
        tenantId: user.tenantId,
        email: user.email,
        employeeId: user.employee?.id ?? null,
        permissions,
      },
      { familyId: stored.familyId, ...context },
    );

    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });

    return pair;
  }

  async logout(refreshToken: string): Promise<void> {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.hash(refreshToken) },
    });
    if (!stored) return;
    await this.prisma.refreshToken.updateMany({
      where: { familyId: stored.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  static hashPassword(plain: string): Promise<string> {
    return argon2.hash(plain, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  }
}
