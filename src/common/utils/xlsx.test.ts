import ExcelJS from 'exceljs';
import { buildWorkbook, type XlsxExport } from './xlsx';

async function readBack(buf: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb;
}

describe('buildWorkbook', () => {
  it('writes one sheet per descriptor entry with a bold, frozen header row', async () => {
    const x: XlsxExport = {
      filename: 'x.xlsx',
      sheets: [{ name: 'Products', headers: ['Name', 'Qty'], rows: [['Coffee', 3]] }],
    };
    const wb = await readBack(await buildWorkbook(x));
    const ws = wb.getWorksheet('Products')!;
    expect(ws.getRow(1).values).toEqual([undefined, 'Name', 'Qty']); // exceljs pads index 0
    expect(ws.getRow(1).font?.bold).toBe(true);
    expect(ws.getRow(2).values).toEqual([undefined, 'Coffee', 3]);
  });

  it('renders a bigint cell as a string, never a lossy number', async () => {
    const x: XlsxExport = { filename: 'x.xlsx', sheets: [{ name: 'S', headers: ['id'], rows: [[9_007_199_254_740_993n]] }] };
    const wb = await readBack(await buildWorkbook(x));
    const cell = wb.getWorksheet('S')!.getRow(2).getCell(1);
    expect(cell.value).toBe('9007199254740993');
    expect(typeof cell.value).toBe('string');
  });

  it('writes a single default sheet when given none, so Excel can still open the file', async () => {
    const wb = await readBack(await buildWorkbook({ filename: 'x.xlsx', sheets: [] }));
    expect(wb.worksheets).toHaveLength(1);
  });

  it('sanitizes a sheet name to fit Excel\'s rules (<=31 chars, no [] : * ? / \\)', async () => {
    const longName = 'A'.repeat(40) + '[bad]:name*?/\\';
    const wb = await readBack(await buildWorkbook({ filename: 'x.xlsx', sheets: [{ name: longName, headers: [], rows: [] }] }));
    const name = wb.worksheets[0]!.name;
    expect(name.length).toBeLessThanOrEqual(31);
    expect(name).not.toMatch(/[[\]:*?/\\]/);
  });

  it('applies a per-column numFmt only to the columns listed', async () => {
    const x: XlsxExport = {
      filename: 'x.xlsx',
      sheets: [
        {
          name: 'Money',
          headers: ['Product', 'LAK', 'USD'],
          rows: [['Coffee', 12_000, 0.6]],
          numFmts: { 1: '#,##0', 2: '#,##0.00' },
        },
      ],
    };
    const wb = await readBack(await buildWorkbook(x));
    const row = wb.getWorksheet('Money')!.getRow(2);
    expect(row.getCell(1).numFmt).toBeUndefined(); // Product column: untouched
    expect(row.getCell(2).numFmt).toBe('#,##0');
    expect(row.getCell(3).numFmt).toBe('#,##0.00');
  });

  it('leaves every row exactly as before when numFmts is omitted', async () => {
    const x: XlsxExport = { filename: 'x.xlsx', sheets: [{ name: 'S', headers: ['a'], rows: [[1], [2]] }] };
    const wb = await readBack(await buildWorkbook(x));
    const ws = wb.getWorksheet('S')!;
    expect(ws.getRow(2).getCell(1).numFmt).toBeUndefined();
    expect(ws.getRow(3).getCell(1).numFmt).toBeUndefined();
  });
});
