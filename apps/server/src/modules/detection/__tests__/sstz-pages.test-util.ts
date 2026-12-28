/** Invented answers in the shape of the SSTZ register (#1658). Never put a saved real answer here (DET-009). */
export interface TestCard {
  name: string;
  number: string;
  year?: string | null;
  licence?: string | null;
  club?: string | null;
}

const block = (kind: string, label: string, value: string | null | undefined) =>
  value === null || value === undefined ? '' : `<div class="plrs-card__${kind}"><span>${label}</span> <span>${value}</span></div>`;

export const cardHtml = ({ name, number, year = '1990', licence = '30.06.2027', club = 'STK Vzorový' }: TestCard) => `
  <div class="col-md-4 plrs-card" onclick="location.href = '/hraci/${number}'">
    <div class="plrs-card__photo"><img src="/img/hrac.png" alt=""></div>
    <h2>${name}</h2>
    ${block('year', 'Reg. číslo', number)}
    ${block('year', 'Rok narodenia', year)}
    ${block('licence', 'Licencia do', licence)}
    ${block('club_current', 'Aktuálny oddiel - klub', club)}
    ${block('club_parent', 'Materský oddiel - klub', 'STO Materský')}
  </div>`;

export const listHtml = (cards: TestCard[], total: number | string = cards.length) =>
  `<div class="players"><h3>Hráči <span class="badge badge-primary">${total}</span></h3><div class="row">${cards.map(cardHtml).join('')}</div></div>`;

export const EMPTY_HTML = '<div class="players"><p>Nenašli sa žiadne záznamy.</p></div>';

export const sessionPage = (token: string | null) =>
  `<!DOCTYPE html><html><head><meta charset="utf-8">${token ? `<meta name="csrf-token" content="${token}">` : ''}</head><body><form></form></body></html>`;
