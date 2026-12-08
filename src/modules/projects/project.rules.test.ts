import {
  alignPayMethod,
  isEditable,
  missingRequired,
  sectionsOf,
  type SectionInput,
} from '@/modules/projects/project.rules';

const complete: SectionInput = {
  company: { name: 'ບໍລິສັດ ແສງດາວ ຈຳກັດ', tin: '0100-123456' },
  project: { sector: 'ENERGY', province: 'ນະຄອນຫຼວງວຽງຈັນ', district: 'ໄຊເສດຖາ' },
  contact: { full_name: 'ທ້າວ ບຸນມີ', phone: '020 5551 2345' },
  licenses: [{ type: 'BUSINESS_LICENSE', issued_date: new Date('2024-01-01'), expiry_date: new Date('2026-11-20') }],
  documentCount: 0,
};

describe('registration sections (prototype RSEC rules)', () => {
  it('a complete registration has no missing required section', () => {
    const s = sectionsOf(complete);
    expect(missingRequired(s)).toEqual([]);
    expect(s.documents).toBe(false); // optional
  });

  it('reports each missing required section', () => {
    const s = sectionsOf({
      ...complete,
      project: { sector: 'ENERGY', province: 'ນະຄອນຫຼວງວຽງຈັນ', district: null },
      contact: null,
      licenses: [],
    });
    expect(missingRequired(s)).toEqual(['location', 'contact', 'legal']);
  });

  it('section 4 needs a BUSINESS license with both start and expiry dates', () => {
    const only = (l: SectionInput['licenses']) => sectionsOf({ ...complete, licenses: l }).legal;
    expect(only([{ type: 'ECC', issued_date: new Date(), expiry_date: new Date() }])).toBe(false);
    expect(only([{ type: 'BUSINESS_LICENSE', issued_date: new Date(), expiry_date: null }])).toBe(false);
    expect(only([{ type: 'BUSINESS_LICENSE', issued_date: new Date(), expiry_date: new Date() }])).toBe(true);
  });

  it('section 3 needs a contact name and phone', () => {
    expect(sectionsOf({ ...complete, contact: { full_name: 'x', phone: null } }).contact).toBe(false);
  });

  it('counts attached documents', () => {
    expect(sectionsOf({ ...complete, documentCount: 2 }).documents).toBe(true);
  });
});

describe('payment method (section 5 → section 7)', () => {
  it('a bank transfer is always paid online, whatever section 7 says', () => {
    expect(alignPayMethod({ pay_channel: 'BANK_TRANSFER', pay_method: 'CASH' }).pay_method).toBe('ONLINE');
    expect(alignPayMethod({ pay_channel: 'BANK_TRANSFER' }).pay_method).toBe('ONLINE');
  });

  it('cash is always paid in cash, with no bank', () => {
    expect(alignPayMethod({ pay_channel: 'CASH', pay_method: 'ONLINE', bank: 'BCEL' })).toEqual({
      pay_channel: 'CASH',
      pay_method: 'CASH',
      bank: null,
    });
  });

  it('TaxRIS leaves the method free', () => {
    expect(alignPayMethod({ pay_channel: 'TAXRIS', pay_method: 'ONLINE' }).pay_method).toBe('ONLINE');
    expect(alignPayMethod({ pay_channel: 'TAXRIS', pay_method: 'CASH' }).pay_method).toBe('CASH');
  });
});

describe('project status', () => {
  it('stays editable after submission and approval; only CLOSED is frozen', () => {
    expect(isEditable('DRAFT')).toBe(true);
    expect(isEditable('RETURNED')).toBe(true);
    expect(isEditable('PENDING_REVIEW')).toBe(true);
    expect(isEditable('ACTIVE')).toBe(true);
    expect(isEditable('SUSPENDED')).toBe(true);
    expect(isEditable('CLOSED')).toBe(false);
  });
});
