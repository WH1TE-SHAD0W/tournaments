/** Invented answers in the shape of the SSTZ register (#1658). Never put a saved real answer here (DET-009). */
export interface TestCard {
  name: string;
  number: string;
  year?: string | null;
  licence?: string | null;
  club?: string | null;
}

const block = (kind: string, label: string, value: string | null | undefined) =>
  value === null || value === undefined
    ? ''
    : `<div class="plrs-card__${kind} mb-2"><span class="plr-lbl">${label}</span> <span class="fs fw-bold">${value}</span></div>`;

export const cardHtml = ({ name, number, year = '1990', licence = '30.06.2027', club = 'STK Vzorový' }: TestCard) => `
  <div class="card card-hover shadow-sm plrs-card h-100 cursor-pointer" onclick="location.href = '/hraci/${number}'" role="button">
    <h2 class="h5 fs fw-bold">${name}</h2>
    <div class="plrs-card__sides">
      <div class="plrs-card__sides__left"><img class="img-fluid rounded" src="/img/hrac.png" alt=""></div>
      <div class="plrs-card__sides__right">
        ${block('year', 'Reg. číslo', number)}
        ${block('year', 'Rok narodenia', year)}
        ${block('licence', 'Licencia do', licence)}
        ${block('club_current', 'Aktuálny oddiel - klub', club)}
        ${block('club_parent', 'Materský oddiel - klub', 'STO Materský')}
      </div>
    </div>
  </div>`;

export const listHtml = (cards: TestCard[], total: number | string = cards.length) =>
  `<div class="players"><h3>Hráči <span class="badge badge-primary">${total}</span></h3><div class="row">${cards.map(cardHtml).join('')}</div></div>`;

/** Nobody found: the register repeats the searched word in its filter. */
export const emptyHtml = (term = 'xqzvkw') =>
  `<div class="card card-hover"><div class="card-body d-flex"><label>Filter:</label><div class="active-filter"><a href="#">Fulltext: ${term}</a></div></div></div><div>Žiadny hráči</div>`;

export const sessionPage = (token: string | null) =>
  `<!DOCTYPE html><html><head><meta charset="utf-8">${token ? `<meta name="csrf-token" content="${token}">` : ''}</head><body><form></form></body></html>`;
