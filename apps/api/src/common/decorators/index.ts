import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

export const PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(PUBLIC_KEY, true);

export const PERMISSIONS_KEY = 'permissions';
/** Guard requires the caller to hold ALL listed permission keys. */
export const RequirePermissions = (...keys: string[]) => SetMetadata(PERMISSIONS_KEY, keys);

export const AUDIT_KEY = 'audit';
export const Audit = (entityType: string, action?: string) =>
  SetMetadata(AUDIT_KEY, { entityType, action });

export interface AuthUser {
  userId: string;
  tenantId: string;
  email: string;
  employeeId: string | null;
  permissions: string[];
}

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user as AuthUser;
});
