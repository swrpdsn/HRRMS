export interface Paged<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

export interface EmployeeRow {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
  workEmail: string | null;
  status: string;
  employmentType: string;
  dateOfJoining: string;
  current: {
    department: { id: string; name: string } | null;
    designation: { id: string; name: string } | null;
    location: { id: string; name: string; type: string } | null;
    projectCode: string | null;
  } | null;
}

export interface ExpiryRow {
  id: string;
  employee: { id: string; code: string; name: string; site: string | null; projectCode: string | null };
  certification: { code: string; name: string; blocksDeployment: boolean; category: string };
  certificateNo: string | null;
  expiresOn: string | null;
  daysLeft: number | null;
  expired: boolean;
  blocksDeployment: boolean;
}

export interface LeaveBalanceRow {
  leaveType: { code: string; name: string; unit: string; encashable: boolean };
  periodYear: number;
  opening: number;
  accrued: number;
  consumed: number;
  available: number;
}

export interface LeaveRequestRow {
  id: string;
  fromDate: string;
  toDate: string;
  days: string;
  status: string;
  reason: string | null;
  leaveType: { code: string; name: string };
  employee?: { id: string; employeeCode: string; firstName: string; lastName: string };
}
