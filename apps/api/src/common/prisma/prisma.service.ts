import { ForbiddenException, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { applyTenantScope, isForeignRow, scopeMode } from './tenant-scope';

export type TenantClient = ReturnType<PrismaService['forTenant']>;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({ log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'] });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Returns a client where every read, write and delete is forced into one
   * tenant, so a forgotten filter in a service cannot leak another customer's
   * data. Services still pass tenantId on creates to satisfy Prisma's types —
   * the extension overwrites it, so a wrong value cannot get through.
   *
   * Unique-key operations accept no extra filter, so their results are checked
   * after the fact and rejected on mismatch.
   *
   * This is the application-layer guard. Postgres row-level security is the
   * intended second layer — see docs/ARCHITECTURE.md.
   */
  forTenant(tenantId: string) {
    if (!tenantId) throw new ForbiddenException('Tenant context missing');

    return this.$extends({
      query: {
        $allModels: {
          async $allOperations({ model, operation, args, query }: any) {
            if (scopeMode(model, operation) === 'verify-after') {
              const result = await query(args);
              const rows = Array.isArray(result) ? result : [result];
              for (const row of rows) {
                if (isForeignRow(row, tenantId)) {
                  throw new ForbiddenException('Cross-tenant access denied');
                }
              }
              return result;
            }
            return query(applyTenantScope(model, operation, args, tenantId));
          },
        },
      },
    });
  }
}
