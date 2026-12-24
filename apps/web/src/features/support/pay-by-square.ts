import { CurrencyCode, PaymentOptions, encode } from 'bysquare/pay';

/** The longest payment note the code carries (SPN-011 Default). */
export const MAX_NOTE_LENGTH = 140;

export interface PayDetails {
  /** Without spaces, upper case (as stored). */
  iban: string;
  recipient: string;
  note: string;
}

/**
 * SPN-011 item 6: the PAY by square text of a payment order in EUR with no amount; the person enters it in their bank
 * app. Made in the browser: the details go to no other service. The library writes the name and the note without
 * diacritics, which some banking apps cannot read (SPN-011 Default).
 */
export function payBySquare({ iban, recipient, note }: PayDetails): string {
  return encode({
    payments: [
      {
        type: PaymentOptions.PaymentOrder,
        currencyCode: CurrencyCode.EUR,
        paymentNote: [...note].slice(0, MAX_NOTE_LENGTH).join(''),
        bankAccounts: [{ iban }],
        beneficiary: { name: recipient },
      },
    ],
  });
}
