import { PrismaClient, Prisma } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

const PERMISSIONS: Array<[string, string, string]> = [
  ['employee.read', 'employee', 'View employee records'],
  ['employee.create', 'employee', 'Add employees'],
  ['employee.update', 'employee', 'Edit employee records'],
  ['employee.transfer', 'employee', 'Transfer, promote or redeploy'],
  ['employee.exit', 'employee', 'Process exits'],
  ['leave.approve', 'leave', 'Approve or reject leave'],
  ['leave.apply_on_behalf', 'leave', 'Apply for leave on behalf of an employee'],
  ['leave.override', 'leave', 'Act on any leave request regardless of approver'],
  ['leave.configure', 'leave', 'Configure leave types and policies'],
  ['certification.read', 'certification', 'View certificates and expiry'],
  ['certification.manage', 'certification', 'Record and verify certificates'],
  ['audit.read', 'audit', 'Read the audit trail'],
  ['attendance.punch', 'attendance', 'Punch in and out'],
  ['attendance.review', 'attendance', 'Review flagged punches'],
  ['attendance.configure', 'attendance', 'Configure tracking policy and geofences'],
  // Deliberately separate from employee.read: being able to see someone's
  // record should not mean being able to replay their day.
  ['location.view', 'attendance', 'View an employee location trail'],
  ['deployment.view_all', 'deployment', 'See every site in the daily deployment view'],
  ['deployment.lead', 'deployment', 'Run the sites you lead: week-offs, absent and half-day marks'],
  ['onboarding.manage', 'onboarding', 'Send joining links, review what joiners submit, approve them into the records'],
  ['deployment.manage', 'deployment', 'Set site headcount and leads, freeze days, correct frozen statuses'],
  ['org.manage', 'org', 'Manage locations, departments and designations'],
  ['user.manage', 'iam', 'Manage users and role assignments'],
];

const ROLES: Record<string, { name: string; description: string; permissions: string[] }> = {
  SUPER_ADMIN: {
    name: 'System administrator',
    description: 'Full access. Assign sparingly and review quarterly.',
    permissions: ['*'],
  },
  HR_ADMIN: {
    name: 'HR administrator',
    description: 'Day-to-day HR operations across the organisation.',
    permissions: PERMISSIONS.map(([k]) => k).filter((k) => k !== 'user.manage'),
  },
  HR_EXECUTIVE: {
    name: 'HR executive',
    description: 'Records and certificates, no organisation-wide configuration.',
    permissions: [
      'employee.read', 'employee.create', 'employee.update',
      'certification.read', 'certification.manage', 'leave.apply_on_behalf',
      'attendance.punch', 'attendance.review',
    ],
  },
  MANAGER: {
    name: 'Manager',
    description: 'Approves for their own team.',
    // Reviews flagged punches but cannot replay location trails. That is a
    // deliberate split, not an omission.
    permissions: [
      'employee.read', 'leave.approve', 'certification.read',
      'attendance.punch', 'attendance.review', 'deployment.lead',
    ],
  },
  EMPLOYEE: {
    name: 'Employee',
    description: 'Self-service only.',
    permissions: ['attendance.punch'],
  },
};

/** Certificates that actually gate deployment in aviation, marine and offshore work. */
const CERTIFICATIONS = [
  { code: 'BOSIET', name: 'Basic Offshore Safety Induction and Emergency Training', issuingBody: 'OPITO', category: 'SAFETY' as const, validityMonths: 48, blocksDeployment: true },
  { code: 'STCW-BST', name: 'STCW Basic Safety Training', issuingBody: 'DG Shipping', category: 'REGULATORY' as const, validityMonths: 60, blocksDeployment: true },
  { code: 'MED-OGUK', name: 'Offshore medical fitness certificate', issuingBody: 'Approved examiner', category: 'MEDICAL' as const, validityMonths: 24, blocksDeployment: true },
  { code: 'AME-LIC', name: 'Aircraft maintenance engineer licence', issuingBody: 'DGCA', category: 'REGULATORY' as const, validityMonths: 24, blocksDeployment: true },
  { code: 'CLASS-2-MED', name: 'DGCA Class 2 medical', issuingBody: 'DGCA', category: 'MEDICAL' as const, validityMonths: 12, blocksDeployment: true },
  { code: 'WELD-6G', name: '6G welder qualification', issuingBody: 'Third-party inspection agency', category: 'TECHNICAL' as const, validityMonths: 24, blocksDeployment: false },
  { code: 'H2S', name: 'H2S awareness', issuingBody: 'OPITO', category: 'SAFETY' as const, validityMonths: 24, blocksDeployment: true },
  { code: 'WAH', name: 'Work at height', issuingBody: 'Internal', category: 'SAFETY' as const, validityMonths: 12, blocksDeployment: false },
];

/** Statutory minimums under the Leave and Shops & Establishments framework. */
const LEAVE_TYPES = [
  { code: 'EL', name: 'Earned leave', accrual: { mode: 'MONTHLY', rate: 1.75 }, maxCarryForward: 45, encashable: true, isPaid: true },
  { code: 'CL', name: 'Casual leave', accrual: { mode: 'ANNUAL', rate: 7 }, maxCarryForward: 0, encashable: false, isPaid: true },
  { code: 'SL', name: 'Sick leave', accrual: { mode: 'ANNUAL', rate: 7 }, maxCarryForward: 0, encashable: false, isPaid: true, requiresProof: true, proofAfterDays: 3 },
  { code: 'ML', name: 'Maternity leave', accrual: { mode: 'NONE', rate: 0 }, maxCarryForward: 0, encashable: false, isPaid: true },
  { code: 'PL', name: 'Paternity leave', accrual: { mode: 'ANNUAL', rate: 5 }, maxCarryForward: 0, encashable: false, isPaid: true },
  { code: 'LWP', name: 'Leave without pay', accrual: { mode: 'NONE', rate: 0 }, maxCarryForward: 0, encashable: false, isPaid: false },
  { code: 'COMP', name: 'Compensatory off', accrual: { mode: 'NONE', rate: 0 }, maxCarryForward: 0, encashable: false, isPaid: true },
];

async function main(): Promise<void> {
  console.log('Seeding permissions...');
  for (const [key, module, description] of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { key },
      update: { module, description },
      create: { key, module, description },
    });
  }
  await prisma.permission.upsert({
    where: { key: '*' },
    update: {},
    create: { key: '*', module: 'system', description: 'All permissions' },
  });

  const tenant = await prisma.tenant.upsert({
    where: { slug: 'demo-marine' },
    update: {},
    create: {
      name: 'Demo Marine & Offshore',
      slug: 'demo-marine',
      legalName: 'Demo Marine & Offshore Services Private Limited',
    },
  });
  console.log(`Tenant: ${tenant.slug}`);

  const entity = await prisma.legalEntity.upsert({
    where: { tenantId_name: { tenantId: tenant.id, name: 'Demo Marine Services Pvt Ltd' } },
    update: {},
    create: {
      tenantId: tenant.id,
      name: 'Demo Marine Services Pvt Ltd',
      registeredState: 'Maharashtra',
    },
  });

  console.log('Seeding roles...');
  const roleIds: Record<string, string> = {};
  for (const [key, def] of Object.entries(ROLES)) {
    const role = await prisma.role.upsert({
      where: { tenantId_key: { tenantId: tenant.id, key } },
      update: { name: def.name, description: def.description },
      create: { tenantId: tenant.id, key, name: def.name, description: def.description, isSystem: true },
    });
    roleIds[key] = role.id;
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    if (def.permissions.length > 0) {
      const perms = await prisma.permission.findMany({ where: { key: { in: def.permissions } } });
      await prisma.rolePermission.createMany({
        data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })),
        skipDuplicates: true,
      });
    }
  }

  console.log('Seeding org structure...');
  const locations = await Promise.all(
    [
      // Geofence coordinates and radius matter: without them every punch
      // records a distance of zero and the fence judges nothing. A yard needs
      // a far wider radius than an office, and a vessel gets no fence at all
      // because it moves -- which exercises the "no fence configured" path.
      {
        code: 'HO-MUM', name: 'Head office, Mumbai', type: 'OFFICE' as const,
        state: 'Maharashtra', city: 'Mumbai',
        latitude: new Prisma.Decimal('19.0680'), longitude: new Prisma.Decimal('72.8700'),
        geofenceRadiusM: 150,
      },
      {
        code: 'YRD-HZR', name: 'Hazira fabrication yard', type: 'PROJECT_SITE' as const,
        state: 'Gujarat', city: 'Surat',
        latitude: new Prisma.Decimal('21.1000'), longitude: new Prisma.Decimal('72.6500'),
        geofenceRadiusM: 600,
      },
      {
        code: 'VSL-001', name: 'MV Demo Supporter', type: 'VESSEL' as const,
        state: null, city: null,
        latitude: null, longitude: null, geofenceRadiusM: null,
      },
    ].map((l) =>
      prisma.location.upsert({
        where: { tenantId_code: { tenantId: tenant.id, code: l.code } },
        update: {},
        create: { tenantId: tenant.id, ...l },
      }),
    ),
  );

  const departments = await Promise.all(
    [
      { code: 'HR', name: 'Human resources' },
      { code: 'OPS', name: 'Operations' },
      { code: 'QHSE', name: 'Quality, health, safety and environment' },
      { code: 'PROJ', name: 'Projects' },
    ].map((d) =>
      prisma.department.upsert({
        where: { tenantId_code: { tenantId: tenant.id, code: d.code } },
        update: {},
        create: { tenantId: tenant.id, ...d },
      }),
    ),
  );

  const designations = await Promise.all(
    [
      { code: 'MGR-HR', name: 'Manager - human resources', grade: 'M2' },
      { code: 'SUP-WLD', name: 'Welding supervisor', grade: 'S3' },
      { code: 'TECH-2', name: 'Technician grade 2', grade: 'T2' },
      { code: 'PM', name: 'Project manager', grade: 'M3' },
    ].map((d) =>
      prisma.designation.upsert({
        where: { tenantId_code: { tenantId: tenant.id, code: d.code } },
        update: {},
        create: { tenantId: tenant.id, ...d },
      }),
    ),
  );

  console.log('Seeding tracking policy...');
  await prisma.trackingPolicy.upsert({
    where: { tenantId: tenant.id },
    update: {},
    create: {
      tenantId: tenant.id,
      pingIntervalMinutes: 60,
      maxSessionHours: 16,
      pingRetentionDays: 90,
      requireConsent: true,
      policyVersion: '1.0',
      accuracyAllowanceM: 100,
    },
  });

  console.log('Seeding leave types...');
  const leaveTypes = [];
  for (const lt of LEAVE_TYPES) {
    leaveTypes.push(
      await prisma.leaveType.upsert({
        where: { tenantId_code: { tenantId: tenant.id, code: lt.code } },
        update: {},
        create: {
          tenantId: tenant.id,
          code: lt.code,
          name: lt.name,
          accrualPolicy: lt.accrual as Prisma.InputJsonValue,
          maxCarryForward: new Prisma.Decimal(lt.maxCarryForward),
          encashable: lt.encashable,
          isPaid: lt.isPaid,
          requiresProof: 'requiresProof' in lt ? Boolean(lt.requiresProof) : false,
          proofAfterDays: 'proofAfterDays' in lt ? Number(lt.proofAfterDays) : null,
        },
      }),
    );
  }

  console.log('Seeding certifications...');
  for (const c of CERTIFICATIONS) {
    await prisma.certification.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: c.code } },
      update: {},
      create: { tenantId: tenant.id, ...c },
    });
  }

  console.log('Seeding users and employees...');
  const password = process.env.SEED_PASSWORD ?? 'ChangeMe#2026';
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

  const people = [
    { code: 'DM-0001', first: 'Anita', last: 'Rao', email: 'anita.rao@demo.example', role: 'HR_ADMIN', dept: 0, desig: 0, loc: 0, type: 'PERMANENT' as const },
    { code: 'DM-0002', first: 'Rakesh', last: 'Pillai', email: 'rakesh.pillai@demo.example', role: 'MANAGER', dept: 3, desig: 3, loc: 1, type: 'PERMANENT' as const },
    { code: 'DM-0003', first: 'Salim', last: 'Shaikh', email: 'salim.shaikh@demo.example', role: 'EMPLOYEE', dept: 1, desig: 1, loc: 1, type: 'FIXED_TERM' as const },
    { code: 'DM-0004', first: 'Priya', last: 'Menon', email: 'priya.menon@demo.example', role: 'EMPLOYEE', dept: 2, desig: 2, loc: 2, type: 'CONTRACT' as const },
  ];

  const created: Record<string, string> = {};
  for (const p of people) {
    const user = await prisma.user.upsert({
      where: { tenantId_email: { tenantId: tenant.id, email: p.email } },
      update: {},
      create: { tenantId: tenant.id, email: p.email, passwordHash, status: 'ACTIVE' },
    });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: user.id, roleId: roleIds[p.role] } },
      update: {},
      create: { userId: user.id, roleId: roleIds[p.role] },
    });

    const employee = await prisma.employee.upsert({
      where: { tenantId_employeeCode: { tenantId: tenant.id, employeeCode: p.code } },
      update: {},
      create: {
        tenantId: tenant.id,
        legalEntityId: entity.id,
        userId: user.id,
        employeeCode: p.code,
        firstName: p.first,
        lastName: p.last,
        workEmail: p.email,
        dateOfJoining: new Date('2025-04-01'),
        employmentType: p.type,
        status: 'ACTIVE',
      },
    });
    created[p.code] = employee.id;

    const existingAssignment = await prisma.employeeAssignment.findFirst({
      where: { employeeId: employee.id },
    });
    if (!existingAssignment) {
      await prisma.employeeAssignment.create({
        data: {
          tenantId: tenant.id,
          employeeId: employee.id,
          departmentId: departments[p.dept].id,
          designationId: designations[p.desig].id,
          locationId: locations[p.loc].id,
          managerId: p.role === 'EMPLOYEE' ? created['DM-0002'] : null,
          effectiveFrom: new Date('2025-04-01'),
          reason: 'Initial appointment',
        },
      });
    }

    for (const lt of leaveTypes) {
      const policy = lt.accrualPolicy as { mode: string; rate: number };
      const accrued =
        policy.mode === 'MONTHLY' ? policy.rate * 12 : policy.mode === 'ANNUAL' ? policy.rate : 0;
      await prisma.leaveBalance.upsert({
        where: {
          employeeId_leaveTypeId_periodYear: { employeeId: employee.id, leaveTypeId: lt.id, periodYear: 2026 },
        },
        update: {},
        create: {
          tenantId: tenant.id,
          employeeId: employee.id,
          leaveTypeId: lt.id,
          periodYear: 2026,
          accrued: new Prisma.Decimal(accrued),
        },
      });
    }
  }

  // Background tracking is opt-in per employee. Only the two site-based people
  // are enrolled; the HR admin and the project manager are not.
  await prisma.employee.updateMany({
    where: { tenantId: tenant.id, employeeCode: { in: ['DM-0003', 'DM-0004'] } },
    data: { locationTracked: true },
  });

  // Deployment: headcount targets for the two site locations, and the
  // manager as lead of both, so the daily view and his roster screen have content.
  console.log('Seeding deployment...');
  await prisma.deploymentPolicy.upsert({
    where: { tenantId: tenant.id },
    update: {},
    create: { tenantId: tenant.id, cutoffTime: '12:30', timezone: 'Asia/Kolkata', abscondStreakDays: 3 },
  });
  for (const [loc, required, minimum] of [[1, 3, 1], [2, 2, 1]] as const) {
    const locationId = locations[loc].id;
    if ((await prisma.siteRequirement.count({ where: { tenantId: tenant.id, locationId } })) === 0) {
      await prisma.siteRequirement.create({
        data: { tenantId: tenant.id, locationId, requiredHeadcount: required, minOnSite: minimum, effectiveFrom: new Date('2025-04-01') },
      });
    }
    if ((await prisma.siteLead.count({ where: { tenantId: tenant.id, locationId } })) === 0) {
      await prisma.siteLead.create({
        data: { tenantId: tenant.id, locationId, employeeId: created['DM-0002'], effectiveFrom: new Date('2025-04-01') },
      });
    }
  }

  // One certificate already expired and one expiring soon, so the board has content.
  const bosiet = await prisma.certification.findFirst({ where: { tenantId: tenant.id, code: 'BOSIET' } });
  const medical = await prisma.certification.findFirst({ where: { tenantId: tenant.id, code: 'MED-OGUK' } });
  if (bosiet && medical) {
    const soon = new Date();
    soon.setDate(soon.getDate() + 28);
    const past = new Date();
    past.setDate(past.getDate() - 12);

    const existing = await prisma.employeeCertification.count({ where: { tenantId: tenant.id } });
    if (existing === 0) {
      await prisma.employeeCertification.createMany({
        data: [
          {
            tenantId: tenant.id, employeeId: created['DM-0003'], certificationId: bosiet.id,
            certificateNo: 'BOS-99231', issuedOn: new Date('2022-09-01'), expiresOn: soon, status: 'EXPIRING',
          },
          {
            tenantId: tenant.id, employeeId: created['DM-0004'], certificationId: medical.id,
            certificateNo: 'MED-44118', issuedOn: new Date('2024-08-01'), expiresOn: past, status: 'EXPIRED',
          },
        ],
      });
    }
  }

  console.log(`\nSeed complete.`);
  console.log(`  Tenant slug : demo-marine`);
  console.log(`  HR admin    : anita.rao@demo.example`);
  console.log(`  Manager     : rakesh.pillai@demo.example`);
  console.log(`  Employee    : salim.shaikh@demo.example`);
  console.log(`  Password    : ${password}  (override with SEED_PASSWORD)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
