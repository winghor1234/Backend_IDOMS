import { csvField, serializeCsv, type CsvExport } from './csv';

describe('csvField', () => {
  it('renders a plain field unquoted', () => {
    expect(csvField('cash')).toBe('cash');
    expect(csvField(42)).toBe('42');
    expect(csvField(42n)).toBe('42'); // no trailing `n` suffix
  });

  it('quotes and escapes a field holding a comma, quote, or newline', () => {
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('line1\nline2')).toBe('"line1\nline2"');
  });

  it('renders null/undefined as an empty field', () => {
    expect(csvField(null)).toBe('');
    expect(csvField(undefined)).toBe('');
  });
});

describe('serializeCsv — default byte-stable behavior (bom/neutralizeFormulas both off)', () => {
  it('joins headers and rows with commas and CRLF, with no BOM', () => {
    const csv: CsvExport = { filename: 'x.csv', headers: ['a', 'b'], rows: [[1, 'two']] };
    expect(serializeCsv(csv)).toBe('a,b\r\n1,two');
    expect(serializeCsv(csv).charCodeAt(0)).not.toBe(0xfeff);
  });

  it('leaves a leading =/+/-/@ untouched when neutralizeFormulas is not set', () => {
    const csv: CsvExport = { filename: 'x.csv', headers: ['reason'], rows: [['=cmd|/c calc']] };
    expect(serializeCsv(csv)).toBe('reason\r\n=cmd|/c calc');
  });
});

describe('serializeCsv — bom', () => {
  it('prepends a UTF-8 BOM when requested', () => {
    const csv: CsvExport = { filename: 'x.csv', headers: ['name'], rows: [['ດອກຈຳປາ']], bom: true };
    const out = serializeCsv(csv);
    expect(out.charCodeAt(0)).toBe(0xfeff);
    expect(out.slice(1)).toBe('name\r\nດອກຈຳປາ');
  });
});

describe('serializeCsv — neutralizeFormulas', () => {
  it('prefixes a string cell starting with =, +, -, @, tab, or CR with an apostrophe', () => {
    const csv: CsvExport = {
      filename: 'x.csv',
      headers: ['reason'],
      rows: [['=1+1'], ['+1'], ['-1'], ['@SUM(A1)'], ['\ttab'], ['\rcr'], ['normal text']],
      neutralizeFormulas: true,
    };
    const lines = serializeCsv(csv).split('\r\n').slice(1);
    expect(lines[0]).toBe("'=1+1");
    expect(lines[1]).toBe("'+1");
    expect(lines[2]).toBe("'-1");
    expect(lines[3]).toBe("'@SUM(A1)");
    expect(lines[6]).toBe('normal text');
  });

  it('never touches a number or bigint cell — a negative amount is not a formula', () => {
    const csv: CsvExport = { filename: 'x.csv', headers: ['amount'], rows: [[-500], [500n]], neutralizeFormulas: true };
    const lines = serializeCsv(csv).split('\r\n').slice(1);
    expect(lines[0]).toBe('-500');
    expect(lines[1]).toBe('500');
  });

  it('composes with bom', () => {
    const csv: CsvExport = { filename: 'x.csv', headers: ['r'], rows: [['=evil']], bom: true, neutralizeFormulas: true };
    const out = serializeCsv(csv);
    expect(out.charCodeAt(0)).toBe(0xfeff);
    expect(out.slice(1)).toBe("r\r\n'=evil");
  });
});

describe('serializeCsv — preamble', () => {
  it('writes the report-info rows, one blank line, then the table', () => {
    const csv: CsvExport = {
      filename: 'x.csv',
      preamble: [['Report', 'Stock on hand'], ['Notes', 'a, b']],
      headers: ['name', 'qty'],
      rows: [['Rice', 3]],
    };
    expect(serializeCsv(csv)).toBe('Report,Stock on hand\r\nNotes,"a, b"\r\n\r\nname,qty\r\nRice,3');
  });

  it('is byte-identical to no preamble when it is absent or empty', () => {
    const base: CsvExport = { filename: 'x.csv', headers: ['a'], rows: [['1']] };
    expect(serializeCsv({ ...base, preamble: [] })).toBe(serializeCsv(base));
  });

  it('neutralizes formula openers in the preamble too, and composes with bom', () => {
    const csv: CsvExport = { filename: 'x.csv', preamble: [['Filter', '=HYPERLINK("x")']], headers: ['h'], rows: [], bom: true, neutralizeFormulas: true };
    const out = serializeCsv(csv);
    expect(out.charCodeAt(0)).toBe(0xfeff);
    expect(out.slice(1)).toBe('Filter,"\'=HYPERLINK(""x"")"\r\n\r\nh');
  });
});
