// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { decode } from 'bysquare/pay';
import { PayQr } from '../PayQr';
import { MAX_NOTE_LENGTH, payBySquare } from '../pay-by-square';
import { decodeQrSvg } from './decode-qr';

// A published example IBAN and an invented recipient, never a real account.
const IBAN = 'SK3112000000198742637541';

afterEach(cleanup);

describe('PayQr (SPN-011 item 6)', () => {
  it('SPN-011 AC6: the drawn code decodes to a PAY by square payment order in EUR with the IBAN, name and note, and no amount', () => {
    render(<PayQr iban={IBAN} recipient="Klub Sever" note="Podpora: Turnaj 2026" size={240} label="QR" />);
    const text = decodeQrSvg(screen.getByTestId('pay-qr'));
    expect(text).not.toBeNull();
    const [payment] = decode(text!).payments;
    expect(payment).toMatchObject({
      currencyCode: 'EUR',
      paymentNote: 'Podpora: Turnaj 2026',
      beneficiary: { name: 'Klub Sever' },
      bankAccounts: [{ iban: IBAN }],
    });
    expect(payment!.amount).toBeUndefined();
    expect(payment!.type).toBe(1);
  });

  it('SPN-011 AC6: the name and the note are written without diacritics, which some banking apps cannot read (Default)', () => {
    const [payment] = decode(payBySquare({ iban: IBAN, recipient: 'Klub Príklad', note: 'Podpora: Žilinský pohár' })).payments;
    expect(payment!.beneficiary.name).toBe('Klub Priklad');
    expect(payment!.paymentNote).toBe('Podpora: Zilinsky pohar');
  });

  it('SPN-011 AC6: a long note is cut to 140 characters', () => {
    const [payment] = decode(payBySquare({ iban: IBAN, recipient: 'Klub Sever', note: 'a'.repeat(200) })).payments;
    expect(payment!.paymentNote).toHaveLength(MAX_NOTE_LENGTH);
  });

  it('SPN-012 AC2: the code is dark on a white field with its quiet margin', () => {
    render(<PayQr iban={IBAN} recipient="Klub Sever" note="x" size={240} label="QR na platbu" />);
    const svg = screen.getByRole('img', { name: 'QR na platbu' });
    const fills = [...svg.querySelectorAll('path')].map((path) => path.getAttribute('fill'));
    expect(fills).toEqual(['#FFFFFF', '#0B0B10']);
    // The first dark module sits 4 modules in: the quiet margin.
    expect([...svg.querySelectorAll('path')].at(-1)!.getAttribute('d')).toMatch(/^M4[ ,]4/);
  });
});
