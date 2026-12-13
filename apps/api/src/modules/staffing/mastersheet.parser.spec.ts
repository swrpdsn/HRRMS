import {
  assignCodes, levenshtein, parseDate, parseMastersheet, parseMoney, parsePhones, parseStatus,
} from './mastersheet.parser';

// Shaped like a real client mastersheet, with its real kinds of mess.
// Names, numbers and emails are made up.
const HEADER = ['Sr No', 'Emp Code', 'Full name', 'Location ', 'Designation', 'DOJ', 'Status', 'Phone', 'Emergency No', 'Email', 'CTC', 'KYC', 'Reason for Exit', 'LWD'];
const synopsis = [
  HEADER,
  ['1', 'KD32', 'Ravi Kumar', 'Bangalore - LuLu', 'Robot Operator-Supervisior', '02/09/2026', 'Active', '9686200001', '9448100001', 'ravi@example.com', '22,000'],
  ['2', 'KD33', 'Suresh  Reddy', 'Bangalore - Mall of Asia', 'Robot Operator', '02/09/2026', 'Active', '9164200001 / 9739600001', '', 'suresh@example.com', '20,000'],
  ['3', 'KD16', 'Amit Tiwari ', 'LuLu Mall, Lucknow', 'Robot operator ', '03/04/2026', 'Left', '80046 00001', '', 'amit@example.com', '25,000', '', 'Took another job', '20/09/2026'],
  ['4', 'KD06', 'Nikhil', 'Delhi - Tagore Garden', 'Robot Opretor', '17/04/2026', 'Break', '8076000001', '', 'nikhil@example.com', '20000'],
  ['5', 'KD50', 'Ganesh Meena', 'Jaipur Pacific', 'Robot oprater ', '13/10/2026', 'Left', '9928600001', '', 'ganesh@example.com', '18,000', '', 'Abscond', '07/11/2026'],
  ['6', 'KD63', 'Richard S', 'Kochi', 'Robot operator', '14/10/2026', 'Notice Period', '8281700001', '', 'richard@example.com', '20000', '', 'Resigned', '15/12/2026'],
  ['7', 'KD88', 'Hari', 'MALL OF FARIDABAD ', 'Robot operator ', '15/11/2026', 'Active', '9902700001', '', 'hari@example.com', '20,000'],
  ['8', 'KD07', 'Bipin Nair', 'Trivandrum', 'Robot Operator', 'Left', 'Left', 'Left', 'Left', 'bipin@example.com', '24,000'],
  ['9', 'KD74', 'Priya T', 'WFH', 'HR Intern ', '30/10/2026', 'Active', '9415500001', '', 'priya@example.com', '6,000'],
  ['10', 'KD96'],
  ['11', 'KD115', '', 'Spectrum Mall -Noida', 'Robot operator ', '21/11/2026', 'Active', '9266500001'],
  ['12', '', 'Davood K', 'Kozhikode ', 'Robotic Operator ', '01/12/2026', 'Active', '8943100001', '', 'davood@example.com', '20,000'],
  ['13', '', 'Sathish R', 'Amanora Mall, Pune', 'Robot Operator', '01/12.2026', 'Active', '8983300001', '', 'sathish@example.com', '21,000'],
  ['14', '', 'Mallik M', 'Bangalore - Mall of Asia', 'Robot Operator', '26/11/2026', 'Active', '8722000001', '', 'mallik@gmel', '20K'],
  ['15', 'KD32', 'Twin Code', 'Ranchi', 'Robot Operator', '14/09/2026', 'Active', '7258900001'],
  ['16', 'KD140', 'Odd Status', 'Ranchi', 'Robot Operator', '14/09/2026', 'Maybe'],
];
const locationMap = [
  ['Sheet Location', 'City', 'Mall Name'],
  ['Bangalore - LuLu', 'Bangalore', 'LuLu Mall'],
  ['Bangalore - Mall of Asia', 'Bangalore', 'Phoenix Mall of Asia'],
  ['LuLu Mall, Lucknow', 'Lucknow', 'LuLu Mall'],
  ['Delhi - Tagore Garden', 'Delhi', 'Pacific Mall, Tagore Garden'],
  ['Jaipur Pacific', 'Jaipur', 'Pacific Mall'],
  ['Kochi - LuLu Mall', 'Kochi', 'LuLu Mall'],
  ['The Mall of Faridabad', 'Faridabad', 'The Mall of Faridabad'],
  ['Spectrum Mall -Noida', 'Noida', 'Spectrum Mall'],
  ['Kozhikode - LuLu Mall', 'Kozhikode', 'LuLu Mall'],
  ['Kozhikode - Hilite', 'Kozhikode', 'HiLITE Mall'],
  ['Amanora Mall, Pune', 'Pune', 'Amanora Mall'],
  ['Ranchi', 'Ranchi', 'The Mall of Ranchi'],
];
const dashboard = [
  ['', 'Location', 'Required', 'Selected', 'YTJ', 'Active', 'Pending', 'Status'],
  ['', 'Trivandrum', '5', '0', '0', '0', '5', 'On Hold By Client'],
  ['', 'Bangalore - LuLu', '5', '5', '0', '4', '1', '4 working'],
  ['', 'Jaipur Pacific', '17', '17', '7', '13', '4', ''],
  ['', 'Kochi - Hilite', '3', '4', '0', '0', '3'],
  [],
  ['', 'Total', '30'],
];

const parse = (aliases?: Record<string, string>) =>
  parseMastersheet({ synopsis: synopsis.map((r) => r.map(String)), locationMap, dashboard, aliases });

describe('field parsers', () => {
  it('reads Indian dates, including slips', () => {
    expect(parseDate('02/09/2026')).toBe('2026-09-02');
    expect(parseDate('01/12.2026')).toBe('2026-12-01');
    expect(parseDate('Left')).toBeNull();
    expect(parseDate('31/02/2026')).toBeNull();
  });

  it('reads phones, spaces and two numbers in one cell', () => {
    expect(parsePhones('80046 78356')).toEqual({ numbers: ['8004678356'], bad: false });
    expect(parsePhones('9164242198 / 9739696392').numbers).toHaveLength(2);
    expect(parsePhones('+91 98200 12345').numbers).toEqual(['9820012345']);
    expect(parsePhones('81087 5401').bad).toBe(true);
  });

  it('reads salaries however they are typed', () => {
    expect(parseMoney('22,000')).toBe(22000);
    expect(parseMoney('20K')).toBe(20000);
    expect(parseMoney('₹25,161.00')).toBe(25161);
    expect(parseMoney('25 Inhand')).toBe(25000);
    expect(parseMoney('abc')).toBeNull();
  });

  it('maps the sheet statuses', () => {
    expect(parseStatus('Active')).toBe('ACTIVE');
    expect(parseStatus('Left')).toBe('EXITED');
    expect(parseStatus('Break')).toBe('ON_LEAVE');
    expect(parseStatus('Notice Period')).toBe('NOTICE_PERIOD');
    expect(parseStatus('YTJ')).toBe('PRE_JOINING');
    expect(parseStatus('Maybe')).toBeNull();
  });

  it('edit distance', () => {
    expect(levenshtein('robot operator', 'robot opretor')).toBe(2);
  });
});

describe('parseMastersheet', () => {
  const out = parse();
  const person = (first: string) => out.people.find((p) => p.firstName === first)!;
  const msgs = out.problems.map((p) => p.message).join('\n');

  it('builds sites from the map and the dashboard', () => {
    const tvm = out.sites.find((s) => s.name === 'Trivandrum')!;
    expect(tvm.required).toBe(5);
    expect(tvm.statusNote).toBe('On Hold By Client');
    expect(out.sites.find((s) => s.name === 'Bangalore - LuLu')!.mallName).toBe('LuLu Mall');
    expect(out.sites.some((s) => s.name === 'Total')).toBe(false);
  });

  it('matches loosely written site names when only one site fits', () => {
    expect(person('Hari').siteKey).toBe('the mall of faridabad');
    // "Kochi" fits Kochi - LuLu Mall and the dashboard's Kochi - Hilite: no guess.
    expect(person('Richard').siteKey).toBeNull();
    expect(msgs).toContain('"Kochi" could be any of: Kochi - LuLu Mall, Kochi - Hilite');
  });

  it('refuses to guess when a name fits several sites', () => {
    expect(person('Davood').siteKey).toBeNull();
    expect(msgs).toContain('"Kozhikode" could be any of: Kozhikode - LuLu Mall, Kozhikode - Hilite');
  });

  it('takes the user\'s fix for a site name', () => {
    expect(parse({ Kozhikode: 'Kozhikode - Hilite' }).people.find((p) => p.firstName === 'Davood')!.siteKey).toBe(
      'kozhikode hilite',
    );
  });

  it('WFH is no site, not an error', () => {
    expect(person('Priya').siteKey).toBeNull();
    expect(msgs).not.toContain('"WFH"');
  });

  it('maps statuses, exits and absconding', () => {
    expect(person('Amit').status).toBe('EXITED');
    expect(person('Amit').dateOfLeaving).toBe('2026-09-20');
    expect(person('Ganesh').absconded).toBe(true);
    expect(person('Nikhil').status).toBe('ON_LEAVE');
    expect(person('Richard').status).toBe('NOTICE_PERIOD');
  });

  it('cleans names, phones, emails and salaries', () => {
    const s = person('Suresh');
    expect([s.firstName, s.lastName]).toEqual(['Suresh', 'Reddy']);
    expect([s.mobile, s.altMobile]).toEqual(['9164200001', '9739600001']);
    expect(person('Mallik').email).toBeNull();
    expect(person('Mallik').monthlyCtc).toBe(20000);
    expect(msgs).toContain('Mallik M: email "mallik@gmel" looks wrong');
  });

  it('merges designation spelling slips', () => {
    expect(person('Nikhil').designation).toBe('Robot Operator');
    expect(person('Ganesh').designation).toBe('Robot Operator');
    expect(person('Ravi').designation).toBe('Robot Operator-Supervisior');
  });

  it('skips empty, nameless, duplicate and unreadable rows, and says so', () => {
    expect(msgs).toContain('KD96: empty row, skipped');
    expect(msgs).toContain('KD115: no name, skipped');
    expect(msgs).toContain('Twin Code: code KD32 already used on row 2, skipped');
    expect(msgs).toContain('Odd Status: status "Maybe" not understood, skipped');
    expect(out.people.some((p) => p.firstName === 'Twin')).toBe(false);
  });

  it('flags joining dates it cannot read', () => {
    expect(person('Sathish').dateOfJoining).toBe('2026-12-01');
    expect(msgs).not.toContain('Sathish R: joining date');
  });

  it('compares the dashboard with the people listed', () => {
    expect(msgs).toContain('Bangalore - LuLu: dashboard says 4 active, synopsis lists 1');
    expect(msgs).toContain('Jaipur Pacific: dashboard says 7 yet to join, synopsis lists 0');
  });
});

describe('assignCodes', () => {
  it('continues the sheet\'s numbering and reuses known people', () => {
    const out = parse({ Kozhikode: 'Kozhikode - Hilite' });
    assignCodes(out.people, [{ code: 'KD150', mobile: '8983300001', email: null }], out.problems);
    expect(out.people.find((p) => p.firstName === 'Sathish')!.code).toBe('KD150');
    const davood = out.people.find((p) => p.firstName === 'Davood')!;
    expect(davood.code).toBe('KD151');
    expect(davood.codeGenerated).toBe(true);
  });
});
