import { describe, it, expect } from 'vitest';
import { checkImportText, decodeImportBytes, importCounts, IMPORT_MAX_CHARACTERS } from '../import-model';
import type { ImportPreviewRow } from '../import-api';

const bytes = (text: string, encoding: 'utf8' | 'cp1250' = 'utf8') =>
  encoding === 'utf8' ? new TextEncoder().encode(text) : Uint8Array.from(text.split('').map((ch) => CP1250_CODES.get(ch) ?? ch.charCodeAt(0)));
// Windows-1250 codes of the Slovak letters used here (the bytes Excel in Slovak saves).
const CP1250_CODES = new Map([
  ['Á', 0xc1], ['á', 0xe1], ['Č', 0xc8], ['č', 0xe8], ['Ľ', 0xbc], ['ľ', 0xbe], ['Š', 0x8a], ['š', 0x9a], ['Ť', 0x8d], ['ť', 0x9d], ['Ž', 0x8e], ['ž', 0x9e], ['ó', 0xf3], ['ô', 0xf4],
]);

describe('REG-007 AC2: the file is read as text', () => {
  it('REG-007 AC2: reads UTF-8 with and without a byte-order mark, without the mark', () => {
    const plain = decodeImportBytes(bytes('Mária Kováčová;34;F\r\n'));
    const withBom = decodeImportBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes('Mária Kováčová;34;F\r\n')]));
    expect(plain).toEqual({ ok: true, text: 'Mária Kováčová;34;F\r\n' });
    expect(withBom).toEqual({ ok: true, text: 'Mária Kováčová;34;F\r\n' });
  });

  it('REG-007 AC2: reads Windows-1250 (Excel in Slovak) when the bytes are not valid UTF-8', () => {
    const decoded = decodeImportBytes(bytes('Jozef Horváth;30;M\nZuzana Balážová;12;F', 'cp1250'));
    expect(decoded).toEqual({ ok: true, text: 'Jozef Horváth;30;M\nZuzana Balážová;12;F' });
  });

  it('REG-007 AC2: an empty file is refused', () => {
    expect(decodeImportBytes(new Uint8Array([]))).toEqual({ ok: false, failure: 'empty' });
    expect(decodeImportBytes(bytes('  \r\n'))).toEqual({ ok: false, failure: 'empty' });
  });

  it('REG-007 AC2: a file over 100,000 characters is refused', () => {
    const big = 'a'.repeat(IMPORT_MAX_CHARACTERS + 1);
    expect(decodeImportBytes(bytes(big))).toEqual({ ok: false, failure: 'tooLarge' });
    expect(checkImportText(big)).toBe('tooLarge');
    expect(checkImportText('a'.repeat(IMPORT_MAX_CHARACTERS))).toBeNull();
  });

  it('REG-007 AC2: a file that is not text (NUL or control bytes) is refused', () => {
    expect(decodeImportBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x01, 0x02]))).toEqual({ ok: false, failure: 'binary' });
  });

  it('REG-007 AC2: tabs and line breaks are normal in a list', () => {
    expect(decodeImportBytes(bytes('Lucia\tSzabová\t30\tF\r\n'))).toEqual({ ok: true, text: 'Lucia\tSzabová\t30\tF\r\n' });
  });
});

describe('REG-007 AC2: the counts of a preview', () => {
  const row = (rowNumber: number, status: ImportPreviewRow['status'], age: number | null = 30, reason?: string): ImportPreviewRow => ({
    rowNumber,
    name: 'Lucia Szabová',
    age,
    sex: 'F',
    status,
    ...(reason ? { reason } : {}),
  });

  it('REG-007 AC2: possible duplicates are importable; invalid rows are not; rows under 16 are counted', () => {
    const counts = importCounts([row(1, 'valid'), row(2, 'possible_duplicate'), row(3, 'invalid', 12, 'PARENT_CONFIRMATION_REQUIRED'), row(4, 'invalid', null, 'AGE_INVALID')]);
    expect(counts).toEqual({ total: 4, valid: 1, duplicate: 1, invalid: 2, importable: 2, underSixteen: 1 });
  });
});
