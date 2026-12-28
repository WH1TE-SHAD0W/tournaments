import { describe, expect, it } from 'vitest';
import { licenceDate } from '../sstz-date.js';
import { parseSstzList, sstzToken } from '../sstz-page.js';
import { cardHtml, emptyHtml, listHtml, sessionPage, type TestCard } from './sstz-pages.test-util.js';

const jan: TestCard = { name: 'Vlček Ján', number: '900001' };
const many = (n: number) => Array.from({ length: n }, (_, i): TestCard => ({ name: `Hruška Jozef${i}`, number: String(800000 + i) }));

describe('reading an answer of the SSTZ register', () => {
  it('DET-009 AC3: a card gives the number, name, birth year, current club and licence date, and nothing else', () => {
    expect(parseSstzList(listHtml([jan, { name: 'Kováčová Mária', number: '900002', year: '1996', licence: '1.7.2024', club: 'ŠKST &amp; Priatelia' }]))).toEqual({
      foundCount: 2,
      listedCount: 2,
      people: [
        { number: '900001', name: 'Vlček Ján', birthYear: 1990, club: 'STK Vzorový', licenceUntil: '2027-06-30' },
        { number: '900002', name: 'Kováčová Mária', birthYear: 1996, club: 'ŠKST & Priatelia', licenceUntil: '2024-07-01' },
      ],
    });
  });

  it('DET-005 AC2: the parts are told apart by their labels, so another order, wrappers or comments do not matter', () => {
    const html = `<h3><b>Hráči</b><span class='badge'> 1 </span></h3><!-- <div class="plrs-card"> --><script>var a = '<h2>x</h2>';</script>
      <DIV CLASS="plrs-card"><div class="plrs-card__body"><h2><a href="/hraci/900001">Vlček
        J&aacute;n</a></h2>
      <div class="plrs-card__licence"><p><span class="plrs-card__label">Licencia do:</span><span><b>30.06.2027</b></span></p></div>
      <div class="plrs-card__year"><span>Rok narodenia</span><span>1990</span></div>
      <div class="plrs-card__year"><span>Reg. &#269;&#xED;slo</span><span>&nbsp;900001 </span></div></div></DIV>`.replace('J&aacute;n', 'J&#225;n');
    expect(parseSstzList(html)?.people).toEqual([{ number: '900001', name: 'Vlček Ján', birthYear: 1990, club: null, licenceUntil: '2027-06-30' }]);
  });

  it('DET-004 AC6: a missing or unreadable licence date, year or club is null and the rest goes on', () => {
    const answer = parseSstzList(listHtml([{ ...jan, licence: 'neuvedené', year: '-', club: '' }, { name: 'Novák Peter', number: '900003', licence: null, year: null, club: null }, { ...jan, number: '900004' }]));
    expect(answer?.people.map((p) => [p.birthYear, p.club, p.licenceUntil])).toEqual([[null, null, null], [null, null, null], [1990, 'STK Vzorový', '2027-06-30']]);
    expect(['30.06.2027', '1. 7. 2024', ' 29.2.2028 '].map(licenceDate)).toEqual(['2027-06-30', '2024-07-01', '2028-02-29']);
    for (const wrong of ['', '2027-06-30', '31.02.2027', '29.2.2027', '1.13.2027', '30.06.27', '30/06/2027']) expect(licenceDate(wrong)).toBeNull();
  });

  it('DET-002 AC4: the total is the number of the register, also when fewer people are listed', () => {
    expect(parseSstzList(listHtml(many(240), '1&nbsp;075'))).toMatchObject({ foundCount: 1075, listedCount: 240 });
    expect(parseSstzList(listHtml(many(240)))).toMatchObject({ foundCount: 240, listedCount: 240 });
  });

  it('DET-002 AC4: a person listed twice is kept once, with the later licence', () => {
    const twice = [{ ...jan, licence: '30.06.2025' }, { ...jan, licence: '30.06.2027' }, { ...jan, licence: '30.06.2026' }];
    const answer = parseSstzList(listHtml(twice));
    expect(answer).toMatchObject({ foundCount: 3, listedCount: 3 });
    expect(answer?.people.map((p) => p.licenceUntil)).toEqual(['2027-06-30']);
  });

  it('DET-005 AC2: "nobody" is only what the register says itself, without a trace of a person', () => {
    const nobody = { foundCount: 0, listedCount: 0, people: [] };
    expect(parseSstzList(emptyHtml())).toEqual(nobody);
    expect(parseSstzList(emptyHtml('vlcek jan'))).toEqual(nobody);
    expect(parseSstzList(`<h3>Hráči <span class="badge">0</span></h3>${emptyHtml()}`)).toEqual(nobody);
    expect(parseSstzList(emptyHtml().replace('href="#"', 'href="/hraci/?clear=1"'))).toEqual(nobody);
    // Anything else is a changed page, never "nobody": blank, an error, too long, or a list we cannot read.
    for (const other of ['', ' \n ', '<div>Služba je dočasne nedostupná</div>', listHtml([]), emptyHtml().replace('Žiadny hráči', ''), emptyHtml() + '<p>text</p>'.repeat(200)]) {
      expect(parseSstzList(other), other.slice(0, 60)).toBeNull();
    }
    for (const trace of ['<h2>Vlček Ján</h2>', '<div class="plrs-item"></div>', '<h3>Hráči <span class="badge">3</span></h3>', '<a href="/hraci/900001">x</a>', '<a href="/hraci/vlcek-jan-900001">x</a>', 'Reg. &ccaron;íslo', 'Rok narodenia', 'Licencia do']) {
      expect(parseSstzList(emptyHtml() + trace), trace).toBeNull();
    }
    const renamed = listHtml([jan]).replaceAll('plrs-card', 'player');
    expect(parseSstzList(renamed)).toBeNull();
    expect(parseSstzList(`<h3>Filter <span class="badge">0</span></h3>${renamed.replace(/<h3>.*?<\/h3>/, '')}`)).toBeNull();
  });

  it('DET-005 AC2: a block that only some cards have, such as a hosting club, is ignored', () => {
    const hosting = '<div class="plrs-card__club_hosting mb-2"><span>Hosťujúci oddiel - klub</span><span>STK Iný</span></div></div></div></div>';
    const html = listHtml([jan]).replace(/<\/div>\s*<\/div>\s*<\/div><\/div><\/div>$/, `${hosting}</div></div>`);
    expect(html).toContain('Hosťujúci');
    expect(parseSstzList(html)).toEqual(parseSstzList(listHtml([jan])));
  });

  it('DET-005 AC2: what stands after a card or its block is never taken for a part of the person', () => {
    const list = listHtml([jan, { name: 'Novák Peter', number: '900003', club: null }]);
    const people = parseSstzList(list)!.people;
    expect(people[1]).toMatchObject({ name: 'Novák Peter', club: null });
    expect(parseSstzList(`${list}<h2>Partneri</h2><span>Ďalšia strana</span><div class="plrs-footer"><span>Licencia do</span><span>01.01.2030</span></div>`)!.people).toEqual(people);
    // Inside a card a second name or a second value is something we do not understand.
    expect(parseSstzList(list.replace('Novák Peter</h2>', 'Novák Peter</h2><h2>STK Iný</h2>'))).toBeNull();
    expect(parseSstzList(list.replace('Novák Peter</h2>', 'Novák Peter</h2><div class="plrs-card__year"><span>Reg. číslo</span><span>900009</span></div>'))).toBeNull();
    // A heading that is not closed where it should be would swallow what follows into the name.
    expect(parseSstzList(list.replace('Novák Peter</h2>', 'Novák Peter<h2>STK Iný</h2></h2>'))).toBeNull();
    expect(parseSstzList(list.replace('Novák Peter</h2>', 'Novák Peter'))).toBeNull();
    expect(parseSstzList(list.replace('Novák Peter', 'Novák '.repeat(50)))).toBeNull();
    // A mark inside a value is not a part of it.
    expect(parseSstzList(listHtml([{ ...jan, licence: '30.06.2027 <span class="badge">aktívna</span>' }]))!.people[0]!.licenceUntil).toBe('2027-06-30');
  });

  it('DET-005 AC2: one number with two names, or two different totals, is a changed page', () => {
    expect(parseSstzList(listHtml([jan, { ...jan, name: 'Novák Peter' }]))).toBeNull();
    expect(parseSstzList(`<h3>Filter <span class="badge">0</span></h3>${listHtml([jan])}`)).toBeNull();
    expect(parseSstzList(`${listHtml([jan])}${'<div>'.repeat(300)}`)).toBeNull();
  });

  it('DET-009 AC7: a name holds no control character or half a character, which Postgres would refuse', () => {
    expect(parseSstzList(listHtml([{ ...jan, name: 'Vlček<br>Ján\u0000&#xD800;&#7;' }]))!.people[0]!.name).toBe('Vlček Ján');
  });

  it('DET-005 AC2: a list without its total, shorter or longer than it, or without a name or number is a changed page', () => {
    const list = listHtml([jan, { name: 'Novák Peter', number: '900003' }]);
    expect(parseSstzList(list)).not.toBeNull();
    for (const broken of [
      list.replace('badge badge-primary', 'count'),
      listHtml([jan], 'veľa'),
      listHtml([jan], 3),
      listHtml(many(24), 90), // the page size was ignored
      listHtml([jan, jan], 1),
      listHtml([jan], 0),
      list.replace('>Vlček Ján</h2>', '></h2>'),
      list.replaceAll('h2', 'h4'),
      list.replaceAll('Reg. číslo', 'Číslo hráča'),
      listHtml([{ ...jan, number: 'A-12' }]),
    ]) {
      expect(parseSstzList(broken)).toBeNull();
    }
  });

  it('DET-005 AC2: a label that nobody in a longer list has was renamed; in a short list the value may just be missing', () => {
    expect(parseSstzList(listHtml(many(5)).replaceAll('Licencia do', 'Platnosť do'))).toBeNull();
    expect(parseSstzList(listHtml(many(5)).replaceAll('Rok narodenia', 'Narodený'))).toBeNull();
    expect(parseSstzList(listHtml(many(4)).replaceAll('Licencia do', 'Platnosť do'))?.people).toHaveLength(4);
    expect(parseSstzList(listHtml(many(5)).replaceAll('Aktuálny oddiel - klub', 'Klub'))?.people).toHaveLength(5);
  });

  it('DET-003 AC7: a broken page of 2 MB is read in a moment', { timeout: 60_000 }, () => {
    for (const piece of ['<a ', '<a "', '<!--', '<div class="plrs-card"', '&#1', '<script', '<', '<h3>', '</div>', '<br>', '<b></b>', '<b></i>', '<a class="', `<a '>`]) {
      const started = performance.now();
      parseSstzList(piece.repeat(Math.floor((2 * 1024 * 1024) / piece.length)));
      expect(performance.now() - started, piece).toBeLessThan(2000);
    }
    // Known parts nested in each other, just below the depth limit, before 2 MB of small tags.
    const nested = [
      '<h3>'.repeat(95) + '<b class=badge>'.repeat(95),
      '<h3><b class=badge>'.repeat(95),
      '<h3>'.repeat(190),
      `<h3><i class=badge>1</i></h3><div class="plrs-card">${'<div class=plrs-card__y>'.repeat(190)}`,
      `<h3><i class=badge>1</i></h3><div class="plrs-card">${'<h2>'.repeat(190)}`,
      `<h3><i class=badge>1</i></h3><div class="plrs-card"><div class=plrs-card__y>${'<span>'.repeat(190)}`,
      '<div class="plrs-card">'.repeat(190),
    ];
    for (const start of nested) {
      const started = performance.now();
      expect(parseSstzList(start + '<br>'.repeat(500_000))).toBeNull();
      expect(performance.now() - started, start.slice(0, 60)).toBeLessThan(3000);
    }
    // A long run of accents, which is slow to normalise.
    const accents = '\u0301\u0316'.repeat(500_000);
    for (const text of [`<h2>a${accents}</h2>`, `<h2>Vlček Ján</h2><div class=plrs-card__y><span>a${accents}</span><span>a${accents}</span></div>`]) {
      const started = performance.now();
      expect(parseSstzList(`<h3><i class=badge>1</i></h3><div class="plrs-card">${text}</div>`)).toBeNull();
      expect(performance.now() - started).toBeLessThan(3000);
    }
    expect(parseSstzList(`${cardHtml(jan)}<div class="`)).toBeNull();
  });

  it('DET-003 AC2: the token is read from the page, and a page without one gives none', () => {
    expect(sstzToken(sessionPage('abc123'))).toBe('abc123');
    expect(sstzToken('<META content="x&amp;y" NAME="csrf-token">')).toBe('x&y');
    for (const unusable of [null, 'a&#10;b', 'ž', '']) expect(sstzToken(sessionPage(unusable))).toBeNull();
    expect(sstzToken('<meta name="csrf-token" content="">')).toBeNull();
  });
});
