/**
 * Pure argument-rewriting used by PrismaService.forTenant.
 * Kept separate from the client so it can be tested without a database.
 */
export const GLOBAL_MODELS = new Set(['Permission', 'RolePermission', 'UserRole', 'Tenant']);

const WHERE_OPS = new Set([
  'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy',
  'updateMany', 'deleteMany',
]);
const CREATE_OPS = new Set(['create', 'createMany']);
const UNIQUE_OPS = new Set(['findUnique', 'findUniqueOrThrow', 'update', 'delete', 'upsert']);

export type ScopeMode = 'passthrough' | 'filtered' | 'stamped' | 'verify-after';

export function scopeMode(model: string, operation: string): ScopeMode {
  if (GLOBAL_MODELS.has(model)) return 'passthrough';
  if (WHERE_OPS.has(operation)) return 'filtered';
  if (CREATE_OPS.has(operation)) return 'stamped';
  if (UNIQUE_OPS.has(operation)) return 'verify-after';
  return 'passthrough';
}

export function applyTenantScope<T extends Record<string, any>>(
  model: string,
  operation: string,
  args: T,
  tenantId: string,
): T {
  const mode = scopeMode(model, operation);

  if (mode === 'filtered') {
    return { ...args, where: { ...(args.where ?? {}), tenantId } };
  }

  if (mode === 'stamped') {
    const data = args.data;
    return {
      ...args,
      data: Array.isArray(data)
        ? data.map((d: Record<string, unknown>) => ({ ...d, tenantId }))
        : { ...(data ?? {}), tenantId },
    };
  }

  return args;
}

/** True when a returned row belongs to someone else. */
export function isForeignRow(row: unknown, tenantId: string): boolean {
  return (
    typeof row === 'object' &&
    row !== null &&
    'tenantId' in row &&
    (row as { tenantId: unknown }).tenantId !== tenantId
  );
}
