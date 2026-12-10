import {
  alignPayMethod,
  canReactivate,
  canSuspend,
  isEditable,
  SUBMITTABLE,
  missingRequired,
  sectionsOf,
  type SectionInput,
} from '@/modules/projects/project.rules';

const lic = (type: string, expiry: Date | null = null) => ({ type, issued_date: null, expiry_date: expiry });

const complete: SectionInput = {
  company: { name: 'ບໍລິສັດ ແສງດາວ ຈຳກັດ', tin: '0100-123456' },
  project: { sector: 'ENERGY', province_id: 1n, district_id: 2n, village_id: null, village: 'ບ້ານ ໂພນສະອາດ' },
  contact: { full_name: 'ທ້າວ ບຸນມີ', phone: '020 5551 2345', email: 'bounmy@example.com' },
  licenses: [lic('CA_MOU'), lic('ECC'), lic('BUSINESS_LICENSE', new Date('2027-01-20'))],
  documentCount: 0,
  schedule: { amount: 8_500_000n, settings: {} },
};

describe('registration sections (design Biz form)', () => {
  it('a complete registration has no missing required section; 6 and 7 are optional', () => {
    const s = sectionsOf(complete);
    expect(missingRequired(s)).toEqual([]);
    expect(s.notify).toBe(false);
    expect(s.documents).toBe(false);
  });

  it('reports each missing required section in order', () => {
    const s = sectionsOf({ ...complete, contact: null, licenses: [], schedule: null });
    expect(missingRequired(s)).toEqual(['contact', 'legal', 'payment']);
  });

  it('section 2 needs province, district and a village (picked or typed)', () => {
    const at = (p: Partial<SectionInput['project']>) =>
      sectionsOf({ ...complete, project: { ...complete.project, ...p } }).location;
    expect(at({ village: null })).toBe(false);
    expect(at({ village: null, village_id: 9n })).toBe(true);
    expect(at({ district_id: null })).toBe(false);
  });

  it('section 3 needs a name, phone and email', () => {
    const c = complete.contact!;
    expect(sectionsOf({ ...complete, contact: { ...c, email: null } }).contact).toBe(false);
    expect(sectionsOf({ ...complete, contact: { ...c, phone: null } }).contact).toBe(false);
  });

  it('section 4 needs CA/MOU, ECC and a business-license expiry', () => {
    const only = (l: SectionInput['licenses']) => sectionsOf({ ...complete, licenses: l }).legal;
    expect(only([lic('CA_MOU'), lic('ECC'), lic('BUSINESS_LICENSE')])).toBe(false);
    expect(only([lic('ECC'), lic('BUSINESS_LICENSE', new Date())])).toBe(false);
    expect(only(complete.licenses)).toBe(true);
  });

  it('section 5 needs a monthly amount; 6 needs a channel; 7 a document', () => {
    expect(sectionsOf({ ...complete, schedule: { amount: 0n, settings: {} } }).payment).toBe(false);
    expect(sectionsOf({ ...complete, schedule: { amount: 1n, settings: { notify_channels: ['SMS'] } } }).notify).toBe(true);
    expect(sectionsOf({ ...complete, documentCount: 2 }).documents).toBe(true);
  });
});

describe('payment method follows the channel', () => {
  it('bank transfer → online; TaxRIS → online, no bank; cash → cash, no bank', () => {
    expect(alignPayMethod({ pay_channel: 'BANK_TRANSFER', pay_method: 'CASH', bank: 'BCEL' })).toMatchObject({ pay_method: 'ONLINE', bank: 'BCEL' });
    expect(alignPayMethod({ pay_channel: 'TAXRIS', bank: 'BCEL' })).toMatchObject({ pay_method: 'ONLINE', bank: null });
    expect(alignPayMethod({ pay_channel: 'CASH', pay_method: 'ONLINE', bank: 'BCEL' })).toMatchObject({ pay_method: 'CASH', bank: null });
  });
});

describe('project status', () => {
  it('is locked while waiting for approval and once closed; editable otherwise', () => {
    for (const s of ['DRAFT', 'RETURNED', 'ACTIVE', 'SUSPENDED'] as const) expect(isEditable(s)).toBe(true);
    expect(isEditable('PENDING_REVIEW')).toBe(false);
    expect(isEditable('CLOSED')).toBe(false);
  });

  it('submits a draft or a returned registration only', () => {
    expect(SUBMITTABLE).toEqual(['DRAFT', 'RETURNED']);
  });

  it('only an active project is switched off, only a switched-off one back on', () => {
    expect(canSuspend('ACTIVE')).toBe(true);
    expect(canSuspend('DRAFT')).toBe(false);
    expect(canReactivate('SUSPENDED')).toBe(true);
    expect(canReactivate('ACTIVE')).toBe(false);
  });
});
