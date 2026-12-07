import { applyTenantScope, isForeignRow, scopeMode } from './tenant-scope';

const TENANT = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';

describe('tenant scoping', () => {
  it('adds the tenant filter to a read that has no where clause', () => {
    expect(applyTenantScope('Employee', 'findMany', {}, TENANT)).toEqual({
      where: { tenantId: TENANT },
    });
  });

  it('keeps existing filters and cannot be overridden by caller input', () => {
    const args = applyTenantScope<any>(
      'Employee',
      'findMany',
      { where: { status: 'ACTIVE', tenantId: OTHER } },
      TENANT,
    );
    expect(args.where.status).toBe('ACTIVE');
    expect(args.where.tenantId).toBe(TENANT);
  });

  it('scopes deleteMany and updateMany, not just reads', () => {
    const del = applyTenantScope<any>('Employee', 'deleteMany', { where: {} }, TENANT);
    expect(del.where.tenantId).toBe(TENANT);
    const upd = applyTenantScope<any>('LeaveRequest', 'updateMany', {}, TENANT);
    expect(upd.where.tenantId).toBe(TENANT);
  });

  it('stamps the tenant on single and bulk creates', () => {
    expect(applyTenantScope<any>('Employee', 'create', { data: { firstName: 'A' } }, TENANT).data).toEqual({
      firstName: 'A',
      tenantId: TENANT,
    });
    const bulk = applyTenantScope<any>('Employee', 'createMany', { data: [{ a: 1 }, { a: 2 }] }, TENANT);
    expect(bulk.data.every((d: any) => d.tenantId === TENANT)).toBe(true);
  });

  it('leaves global tables alone', () => {
    expect(scopeMode('Permission', 'findMany')).toBe('passthrough');
    expect(applyTenantScope('Permission', 'findMany', { where: { module: 'leave' } }, TENANT)).toEqual({
      where: { module: 'leave' },
    });
  });

  it('checks unique-key reads after the fact, since they take no extra filter', () => {
    expect(scopeMode('Employee', 'findUnique')).toBe('verify-after');
    expect(isForeignRow({ id: 'x', tenantId: OTHER }, TENANT)).toBe(true);
    expect(isForeignRow({ id: 'x', tenantId: TENANT }, TENANT)).toBe(false);
    expect(isForeignRow(null, TENANT)).toBe(false);
  });
});
