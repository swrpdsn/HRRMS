import { aadhaarValid, checkForm, ifscValid, panValid, verhoeffValid } from './onboarding.rules';
import { nextEmployeeCode } from './onboarding.service';
import { decryptField, encryptField, encryptionReady } from '../../common/crypto/field-crypto';
import { redact, redactPath } from '../../common/redact';

// Builds a number with a correct Verhoeff check digit, so tests use no real Aadhaar.
function withCheckDigit(body: string): string {
  for (let d = 0; d <= 9; d++) if (verhoeffValid(body + d)) return body + d;
  throw new Error('unreachable');
}

describe('identity checks', () => {
  const good = withCheckDigit('23456789012');

  it('accepts a well-formed Aadhaar number, with spaces too', () => {
    expect(aadhaarValid(good)).toBe(true);
    expect(aadhaarValid(`${good.slice(0, 4)} ${good.slice(4, 8)} ${good.slice(8)}`)).toBe(true);
  });

  it('catches a one-digit typo and a swap of neighbours', () => {
    const typo = good.slice(0, 5) + ((+good[5] + 1) % 10) + good.slice(6);
    const swap = good.slice(0, 3) + good[4] + good[3] + good.slice(5);
    expect(aadhaarValid(typo)).toBe(false);
    if (good[3] !== good[4]) expect(aadhaarValid(swap)).toBe(false);
  });

  it('refuses Aadhaar starting with 0 or 1, or the wrong length', () => {
    expect(aadhaarValid(withCheckDigit('12345678901'))).toBe(false);
    expect(aadhaarValid('2345')).toBe(false);
  });

  it('PAN and IFSC shapes', () => {
    expect(panValid('abcde1234f')).toBe(true);
    expect(panValid('ABCD1234F')).toBe(false);
    expect(ifscValid('SBIN0001234')).toBe(true);
    expect(ifscValid('SBIN1001234')).toBe(false);
  });
});

describe('checkForm', () => {
  const today = '2026-12-13';
  const full = {
    fullName: 'Rahul Kumar', fatherName: 'Suresh Kumar', dateOfBirth: '2000-05-01', gender: 'MALE' as const,
    currentAddress: 'Room 4, Nalasopara', permanentAddress: 'Village X, Bihar', emergencyName: 'Suresh Kumar',
    emergencyMobile: '9876500001', aadhaarNumber: withCheckDigit('23456789012'), bankHolderName: 'Rahul Kumar',
    ifsc: 'SBIN0001234', accountNumber: '123456789012', accountNumberConfirm: '123456789012',
  };

  it('a complete form passes', () => {
    expect(checkForm(full, true, today)).toEqual({});
  });

  it('a draft only checks what is typed', () => {
    expect(checkForm({ fullName: 'Rahul' }, false, today)).toEqual({});
    expect(checkForm({ fullName: 'Rahul' }, true, today).ifsc).toBe('Required');
  });

  it('account numbers must match', () => {
    expect(checkForm({ ...full, accountNumberConfirm: '123456789013' }, true, today).accountNumberConfirm).toMatch(/do not match/);
  });

  it('under 18 is refused', () => {
    expect(checkForm({ ...full, dateOfBirth: '2010-01-01' }, true, today).dateOfBirth).toBe('Must be 18 or older');
  });

  it('bad mobile, email, UAN', () => {
    const e = checkForm({ ...full, emergencyMobile: '12345', email: 'x@y', uan: '123' }, true, today);
    expect(Object.keys(e).sort()).toEqual(['email', 'emergencyMobile', 'uan']);
  });
});

describe('field encryption', () => {
  const prev = process.env.FIELD_ENCRYPTION_KEY;
  afterAll(() => {
    process.env.FIELD_ENCRYPTION_KEY = prev;
  });

  it('round-trips, with a different ciphertext each time', () => {
    process.env.FIELD_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const a = encryptField('123456789012');
    const b = encryptField('123456789012');
    expect(a).not.toBe(b);
    expect(a).not.toContain('123456789012');
    expect(decryptField(a)).toBe('123456789012');
  });

  it('refuses tampering and a wrong key', () => {
    process.env.FIELD_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const a = encryptField('123456789012');
    const parts = a.split(':');
    parts[3] = Buffer.from('999999999999').toString('base64');
    expect(() => decryptField(parts.join(':'))).toThrow();
    process.env.FIELD_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString('base64');
    expect(() => decryptField(a)).toThrow();
  });

  it('is not ready without a key', () => {
    delete process.env.FIELD_ENCRYPTION_KEY;
    expect(encryptionReady()).toBe(false);
  });
});

describe('codes and redaction', () => {
  it('continues the main series', () => {
    expect(nextEmployeeCode(['KD32', 'KD136', 'KD5', 'DM-0004'])).toBe('KD137');
    expect(nextEmployeeCode([])).toBe('EMP1');
  });

  it('keeps tokens and sensitive fields out of logs', () => {
    expect(redactPath('/api/v1/public/join/abcDEF123_-xyz/form?x=1')).toBe('/api/v1/public/join/[token]/form?x=1');
    expect(redact({ form: { accountNumber: '1', accountNumberConfirm: '1', ifsc: 'X', fullName: 'R' } })).toEqual({
      form: { accountNumber: '[redacted]', accountNumberConfirm: '[redacted]', ifsc: '[redacted]', fullName: 'R' },
    });
  });
});
