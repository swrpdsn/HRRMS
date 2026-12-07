import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, tap } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { AUDIT_KEY, AuthUser } from '../decorators';
import { redact } from '../redact';

const METHOD_ACTION: Record<string, string> = {
  POST: 'CREATE',
  PATCH: 'UPDATE',
  PUT: 'UPDATE',
  DELETE: 'DELETE',
};

/**
 * Writes an AuditLog row for every mutating request on a decorated handler.
 * Reads are not audited here — exports are, via an explicit @Audit('...','EXPORT').
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const meta = this.reflector.get<{ entityType: string; action?: string }>(
      AUDIT_KEY,
      context.getHandler(),
    );
    if (!meta) return next.handle();

    const req = context.switchToHttp().getRequest();
    const user = req.user as AuthUser | undefined;
    const action = meta.action ?? METHOD_ACTION[req.method] ?? 'READ';
    if (action === 'READ') return next.handle();

    return next.handle().pipe(
      tap({
        next: (result: any) => {
          if (!user?.tenantId) return;
          void this.prisma.auditLog
            .create({
              data: {
                tenantId: user.tenantId,
                actorId: user.userId,
                actorEmail: user.email,
                action,
                entityType: meta.entityType,
                entityId: result?.id ?? req.params?.id ?? null,
                before: req.auditBefore ? redact(req.auditBefore) : undefined,
                after: result ? redact(result) : undefined,
                ip: req.ip,
                userAgent: req.headers?.['user-agent'],
                requestId: req.headers?.['x-request-id'],
              },
            })
            .catch(() => undefined); // audit write must never break the request
        },
      }),
    );
  }
}
