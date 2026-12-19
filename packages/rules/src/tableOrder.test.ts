import { describe, expect, it } from 'vitest';
import { compareTableLabels, sortTablesByLabel } from './tableOrder.js';

const rows = (labels: string[]) =>
  labels.map((label, i) => ({ id: `t${String(i).padStart(2, '0')}`, label }));

describe('table order (#1094)', () => {
  it('#1094 AC1: labels "1".."12" are listed 1, 2, … 12', () => {
    const shuffled = ['10', '3', '1', '12', '2', '11', '7', '4', '9', '5', '8', '6'];
    expect(sortTablesByLabel(rows(shuffled)).map((r) => r.label)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
      '11',
      '12',
    ]);
  });

  it('#1094 AC2: labels with text sort in numeric order too', () => {
    expect(sortTablesByLabel(rows(['Stôl 10', 'Stôl 2', 'Stôl 1'])).map((r) => r.label)).toEqual([
      'Stôl 1',
      'Stôl 2',
      'Stôl 10',
    ]);
    expect(compareTableLabels('Stôl 9', 'Stôl 10')).toBeLessThan(0);
  });

  it('#1094: the id breaks a tie and the input is not changed', () => {
    const input = [
      { id: 'b', label: '1' },
      { id: 'a', label: '1' },
    ];
    expect(sortTablesByLabel(input).map((r) => r.id)).toEqual(['a', 'b']);
    expect(input.map((r) => r.id)).toEqual(['b', 'a']);
  });
});
