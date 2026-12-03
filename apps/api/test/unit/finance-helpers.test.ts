import { describe, expect, it } from 'vitest';
import { creditNoteSplit, fiscalYearOf, invoiceNumber, invoiceSplit, parseCsv, readSettlementCsv, receivableBucketOf, vatInclusive } from '@yatrahyve/shared';

describe('parseCsv', () => {
  it('handles quotes, doubled quotes, CRLF, BOM and blank lines', () => {
    const t = '﻿a,b,c\r\n"x, y","he said ""hi""",3\r\n\r\n,,\nlast,row,\n';
    expect(parseCsv(t)).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'he said "hi"', '3'],
      ['last', 'row', ''],
    ]);
  });
  it('keeps a final row without a newline', () => {
    expect(parseCsv('a\n1')).toEqual([['a'], ['1']]);
  });
});

describe('readSettlementCsv', () => {
  it('maps column aliases, strips separators and currency, keeps refunds negative', () => {
    const { rows, errors } = readSettlementCsv('Transaction_UUID,Ref ID,Total Amount,Commission\nYH-1,G1,"1,234.50",-12.5\nYH-2,,NPR 500,\n,G3,-200,0');
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      { rowNumber: 2, merchantReference: 'YH-1', gatewayReference: 'G1', amount: 1234.5, fee: 12.5 },
      { rowNumber: 3, merchantReference: 'YH-2', gatewayReference: null, amount: 500, fee: 0 },
      { rowNumber: 4, merchantReference: null, gatewayReference: 'G3', amount: -200, fee: 0 },
    ]);
  });
  it('reports missing columns', () => {
    expect(readSettlementCsv('foo,bar\n1,2').errors).toHaveLength(2);
    expect(readSettlementCsv('amount').errors).toEqual(['The file has no data rows']);
  });
  it('reports bad rows and keeps the good ones', () => {
    const { rows, errors } = readSettlementCsv('merchant_reference,amount\nA,12x\nB,0\n,10\nC,10.5');
    expect(rows.map((r) => r.merchantReference)).toEqual(['C']);
    expect(errors).toEqual(['Row 2: amount "12x" is not a number', 'Row 3: amount is 0', 'Row 4: no reference']);
  });
  it('limits the row count', () => {
    expect(readSettlementCsv('reference,amount\nA,1\nB,2\nC,3', 2).errors).toEqual(['At most 2 rows per file']);
  });
});

describe('VAT and invoice splits', () => {
  it('splits a VAT-inclusive amount to the paisa', () => {
    expect(vatInclusive(113, 13)).toEqual({ taxable: 100, vat: 13 });
    expect(vatInclusive(250, 13)).toEqual({ taxable: 221.24, vat: 28.76 });
    expect(vatInclusive(250, 0)).toEqual({ taxable: 250, vat: 0 });
  });
  it('puts the net fare on the supplier line and VAT on our charges', () => {
    const s = invoiceSplit({ total: 5113, netFare: 5000 }, 13);
    expect(s).toEqual({ supplierAmount: 5000, serviceAmount: 113, taxableAmount: 100, vatAmount: 13, total: 5113 });
    expect(s.supplierAmount + s.serviceAmount).toBe(s.total);
    // A net fare above the total (a discount) caps the supplier line at the total.
    expect(invoiceSplit({ total: 900, netFare: 1000 }, 13).serviceAmount).toBe(0);
  });
  it('refunds the supplier part first, then our charges, never more than invoiced', () => {
    const inv = { supplierAmount: 5000, serviceAmount: 113 };
    expect(creditNoteSplit(inv, 3000, 13)).toMatchObject({ supplierAmount: 3000, serviceAmount: 0, vatAmount: 0, total: 3000 });
    expect(creditNoteSplit(inv, 5113, 13)).toMatchObject({ supplierAmount: 5000, serviceAmount: 113, vatAmount: 13 });
    expect(creditNoteSplit(inv, 9999, 13).total).toBe(5113);
  });
});

describe('fiscal year and numbering', () => {
  it('turns over on the configured start day', () => {
    expect(fiscalYearOf('2026-07-15')).toBe('2025-26');
    expect(fiscalYearOf('2026-07-16')).toBe('2026-27');
    expect(fiscalYearOf('2026-07-16', '07-17')).toBe('2025-26');
    expect(fiscalYearOf('2099-12-31')).toBe('2099-00');
  });
  it('numbers invoices and credit notes in separate series', () => {
    expect(invoiceNumber('INVOICE', '2026-27', 42)).toBe('YH/2026-27/000042');
    expect(invoiceNumber('CREDIT_NOTE', '2026-27', 1)).toBe('YH-CN/2026-27/000001');
  });
  it('buckets receivables by days owing', () => {
    expect([0, 15, 16, 30, 31, 60, 61, 400].map(receivableBucketOf)).toEqual(['0-15', '0-15', '16-30', '16-30', '31-60', '31-60', '61+', '61+']);
  });
});
