/**
 * Checks on what a new joiner types. Pure, so every rule is tested.
 */

// Verhoeff check digit, used by Aadhaar: catches every single-digit slip and
// every swap of neighbouring digits.
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export function verhoeffValid(num: string): boolean {
  let c = 0;
  const digits = num.split('').reverse().map(Number);
  for (let i = 0; i < digits.length; i++) c = D[c][P[i % 8][digits[i]]];
  return c === 0;
}

export function aadhaarValid(raw: string): boolean {
  const d = raw.replace(/\s|-/g, '');
  return /^[2-9]\d{11}$/.test(d) && verhoeffValid(d);
}

export const panValid = (s: string) => /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(s.trim().toUpperCase());
export const ifscValid = (s: string) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(s.trim().toUpperCase());
export const mobileValid = (s: string) => /^[6-9]\d{9}$/.test(s.replace(/\D/g, '').slice(-10)) && s.replace(/\D/g, '').length >= 10;
export const accountValid = (s: string) => /^\d{9,18}$/.test(s.replace(/\s/g, ''));
export const emailValid = (s: string) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(s.trim());

export function tenDigits(s: string): string {
  return s.replace(/\D/g, '').slice(-10);
}

/** What the joiner types. Everything optional while saving a draft. */
export interface JoinForm {
  fullName?: string;
  fatherName?: string;
  dateOfBirth?: string;
  gender?: 'MALE' | 'FEMALE' | 'OTHER';
  altMobile?: string;
  email?: string;
  currentAddress?: string;
  permanentAddress?: string;
  emergencyName?: string;
  emergencyRelation?: string;
  emergencyMobile?: string;
  qualification?: string;
  aadhaarNumber?: string;
  pan?: string;
  uan?: string;
  esicNumber?: string;
  bankHolderName?: string;
  bankName?: string;
  ifsc?: string;
  accountNumber?: string;
  accountNumberConfirm?: string;
}

export const REQUIRED_FIELDS: Array<keyof JoinForm> = [
  'fullName', 'fatherName', 'dateOfBirth', 'gender', 'currentAddress', 'permanentAddress',
  'emergencyName', 'emergencyMobile', 'aadhaarNumber', 'bankHolderName', 'ifsc', 'accountNumber',
];

export const REQUIRED_DOCS = ['PHOTO', 'AADHAAR_FRONT', 'AADHAAR_BACK', 'BANK_PROOF'] as const;
export const DOC_KINDS = ['PHOTO', 'AADHAAR_FRONT', 'AADHAAR_BACK', 'PAN', 'BANK_PROOF', 'EDUCATION', 'OTHER'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

/**
 * Field-by-field problems. With `final` the required fields must be there;
 * without it (a draft) only what has been typed is checked.
 */
export function checkForm(f: JoinForm, final: boolean, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  const filled = (k: keyof JoinForm) => typeof f[k] === 'string' && (f[k] as string).trim() !== '';
  if (final) for (const k of REQUIRED_FIELDS) if (!filled(k)) e[k] = 'Required';

  if (filled('dateOfBirth')) {
    const dob = f.dateOfBirth!;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || isNaN(Date.parse(dob))) e.dateOfBirth = 'Not a date';
    else {
      const age = (Date.parse(today) - Date.parse(dob)) / (365.25 * 86_400_000);
      if (age < 18) e.dateOfBirth = 'Must be 18 or older';
      else if (age > 70) e.dateOfBirth = 'Check the year';
    }
  }
  if (f.gender && !['MALE', 'FEMALE', 'OTHER'].includes(f.gender)) e.gender = 'Pick one';
  if (filled('altMobile') && !mobileValid(f.altMobile!)) e.altMobile = 'Not a mobile number';
  if (filled('emergencyMobile') && !mobileValid(f.emergencyMobile!)) e.emergencyMobile = 'Not a mobile number';
  if (filled('email') && !emailValid(f.email!)) e.email = 'Not an email address';
  if (filled('aadhaarNumber') && !aadhaarValid(f.aadhaarNumber!)) e.aadhaarNumber = 'Not a valid Aadhaar number — check the digits';
  if (filled('pan') && !panValid(f.pan!)) e.pan = 'PAN looks like ABCDE1234F';
  if (filled('uan') && !/^\d{12}$/.test(f.uan!.trim())) e.uan = 'UAN is 12 digits';
  if (filled('esicNumber') && !/^\d{10,17}$/.test(f.esicNumber!.trim())) e.esicNumber = 'ESIC number is 10 to 17 digits';
  if (filled('ifsc') && !ifscValid(f.ifsc!)) e.ifsc = 'IFSC looks like SBIN0001234';
  if (filled('accountNumber')) {
    if (!accountValid(f.accountNumber!)) e.accountNumber = 'Account number is 9 to 18 digits';
    else if ((f.accountNumberConfirm ?? '').replace(/\s/g, '') !== f.accountNumber!.replace(/\s/g, ''))
      e.accountNumberConfirm = 'The two account numbers do not match';
  }
  return e;
}
