import { describe, expect, it } from 'vitest';
import { translationRules } from '../translate/prompt';
import { rejectReason } from '../translate/string-table';
import { ENGLISH_STYLE, houseEnglish, houseQuotes, houseSpanish, isTitleCase, NAMES, SPANISH_STYLE, withoutOutletTail, withoutSpanishTail } from './house-style';

describe('Spanish: one form per name', () => {
  it.each([
    ['Zelenskyy dijo que habló con Trump', 'Zelenski dijo que habló con Trump'],
    ['El presidente Volodymyr Zelensky viajó', 'El presidente Volodímir Zelenski viajó'],
    ['FPNUL (UNIFIL) — fuerza interina', 'FINUL — fuerza interina'],
    ['Hamas aprobó el plan de Qatar', 'Hamás aprobó el plan de Catar'],
    ['La IRGC advirtió', 'La Guardia Revolucionaria advirtió'],
    ['ataques del IRGC y del IDF', 'ataques de la Guardia Revolucionaria y del ejército israelí'],
    ['La Guardia Revolucionaria Islámica (IRGC) de Irán dijo', 'La Guardia Revolucionaria Islámica de Irán dijo'],
    ['La secretaria de DHS, Mullin, fija el plazo', 'El secretario de DHS, Mullin, fija el plazo'],
    ['ataques contra Kyiv', 'ataques contra Kiev'],
  ])('%s', (was, now) => expect(houseSpanish(was)).toBe(now));

  it('leaves the names of others alone', () => {
    for (const s of ['informó Kyiv Independent', 'Qatar Airways vuela a Doha', 'según Pravda NATO', 'Sanaa al-Najjar, de 6 años', 'fuentes: https://www.kyiv.com/Hamas', 'el Donald Mullin y la secretaria Rosa']) expect(houseSpanish(s)).toBe(s);
  });
  it('letters that mean two things need the English', () => {
    expect(houseSpanish('El asedio de las FAR a El Obeid', 'The RSF siege of El Obeid')).toBe('El asedio de las RSF a El Obeid');
    expect(houseSpanish('Las FAR de Cuba desfilan', "Cuba's armed forces parade")).toBe('Las FAR de Cuba desfilan');
  });
  it('no form it writes is one it corrects', () => {
    for (const n of NAMES) expect(houseSpanish(n.es, n.en), n.en).toBe(n.es);
  });
});

describe('Spanish: grammar, dates, figures and quotation marks', () => {
  it.each([
    ['Ataques rusos matan a dos e hieren a 18', 'Ataques rusos matan a dos y hieren a 18'],
    ['Israel e Irán, y hizo falta', 'Israel e Irán, e hizo falta'],
    ['agua y hielo, y hierro', 'agua y hielo, y hierro'],
    ['primer alza desde 2022', 'primera alza desde 2022'],
    ['mientras el El Niño que se intensifica', 'mientras El Niño que se intensifica'],
    ['El Los Angeles Times informó', 'Los Angeles Times informó'],
    ['sube la tasa de política a 1.5 %', 'sube la tasa de referencia a 1.5%'],
    ['la tasa de política monetaria', 'la tasa de política monetaria'],
    ['El tracker sigue la guerra', 'El tema sigue la guerra'],
    ['Actualización del tracker del conflicto en Libia — 17 de dic de 2026', 'Actualización del conflicto en Libia — 17 de diciembre de 2026'],
    ['del 18 de dic. (datos hasta el 17 de dic.)', 'del 18 de diciembre (datos hasta el 17 de diciembre)'],
    ['El 20 de dic. Israel atacó.', 'El 20 de diciembre Israel atacó.'],
    ['Lo dijo Reuters el 20 de dic. Israel no respondió.', 'Lo dijo Reuters el 20 de diciembre. Israel no respondió.'],
    ['las elecciones de EE. UU. del 3 de nov. El TSX cerró al alza.', 'las elecciones de EE. UU. del 3 de noviembre. El TSX cerró al alza.'],
    ['Contraofensivas (sept.–nov. 2022)', 'Contraofensivas (sep–nov 2022)'],
    ['en el mar. Tres barcos', 'en el mar. Tres barcos'],
    ['desde 2026-04-26', 'desde el 26 de abril de 2026'],
  ])('%s', (was, now) => expect(houseSpanish(was)).toBe(now));

  it('one kind of quotation mark, and an apostrophe is not one', () => {
    expect(houseQuotes(`'Love Is Blind', "sin límites" y «excelente»`)).toBe('“Love Is Blind”, “sin límites” y “excelente”');
    expect(houseQuotes(`dijo: "lo llamó 'un error' ayer"`)).toBe('dijo: “lo llamó ‘un error’ ayer”');
    expect(houseQuotes(`Be'eri, Abu 'Elba y la 'línea'`)).toBe(`Be'eri, Abu 'Elba y la “línea”`);
    for (const s of ['un " suelto', '<a href="x">y</a>', "'90s"]) expect(houseQuotes(s)).toBe(s);
  });

  it('"debe" gives way to the future only when nobody is obliged', () => {
    expect(houseSpanish('Los aranceles deben subir a 50%', 'Tariffs are due to rise to 50%')).toBe('Los aranceles subirán a 50%');
    expect(houseSpanish('Debe empezar el veto', 'The ban is set to begin')).toBe('Empezará el veto');
    expect(houseSpanish('El Consejo debe decidir antes de marzo', 'The Council must decide by March')).toBe('El Consejo debe decidir antes de marzo');
  });
  it('a title ends without a stop when its English does, but an abbreviation keeps its own', () => {
    expect(houseSpanish('Muere un bebé en Gaza.', 'A baby dies in Gaza')).toBe('Muere un bebé en Gaza');
    expect(houseSpanish('Lula viaja a EE. UU.', 'Lula travels to the US')).toBe('Lula viaja a EE. UU.');
  });
  it('is stable, and what it writes is accepted', () => {
    const [en, es] = ['"Two die", Reuters said on Dec 18', '«Mueren dos», dijo Reuters el 18 de dic.'];
    const once = houseSpanish(es, en);
    expect(houseSpanish(once, en)).toBe(once);
    expect(rejectReason(en, once, 'es')).toBeNull();
  });
});

describe('English titles', () => {
  it('the outlet under the title is not in it', () => {
    expect(withoutOutletTail('Israeli drone strike on a car kills three in Gaza City, Al Jazeera reports', ['Al Jazeera'])).toBe('Israeli drone strike on a car kills three in Gaza City');
    expect(withoutOutletTail('US and China extend trade truce six months, AP reports', ['Associated Press'])).not.toContain('AP reports');
  });
  it('stays when the claim rests on it, when nobody else is under the title, or when it is unverified', () => {
    for (const [t, s, u] of [
      ['US plans to remove Canadian military from exercises, NYT reports', ['New York Times'], false],
      ['Tanker attacked in the Gulf of Oman today, UKMTO reports', ['Reuters'], false],
      ['Four killed in a drone attack in Kachin State, Myanmar Now reports', ['Myanmar Now'], true],
    ] as const) expect(withoutOutletTail(t, s, u)).toBe(t);
  });
  it('its Spanish loses the same words', () => {
    expect(withoutSpanishTail('Fuerzas israelíes matan a 11 en Gaza, según Al Jazeera')).toBe('Fuerzas israelíes matan a 11 en Gaza');
    expect(withoutSpanishTail('Tanques avanzan y matan a tres, dice la defensa civil de Gaza')).toBe('Tanques avanzan y matan a tres, dice la defensa civil de Gaza');
  });
  it('Mexican law in words an English reader knows', () => {
    expect(houseEnglish("a control judge formally linked Alexis Medina, alias 'El Brilloso' — arrested in Zapopan — to trial for homicide")).toBe("a pretrial judge ordered Alexis Medina, alias 'El Brilloso' — arrested in Zapopan — to stand trial for homicide");
    expect(houseEnglish('Iran has linked the campaign to the nuclear track')).toBe('Iran has linked the campaign to the nuclear track');
  });
  it('knows Title Case from a line of names', () => {
    expect(isTitleCase('Fed Hikes to 4% as Congress Averts Shutdown and Clears FISA Renewal')).toBe(true);
    expect(isTitleCase('Eisenkot meets Trump as Israel’s new government faces violent protests')).toBe(false);
  });
});

it('the sessions that write read the same book', () => {
  expect(translationRules('es')).toContain(SPANISH_STYLE);
  expect(translationRules('fr')).not.toContain('HOUSE STYLE');
  expect(SPANISH_STYLE).toContain('| Zelensky | Zelenski |');
  expect(ENGLISH_STYLE).toContain('ordered to stand trial');
});
