import { describe, expect, it } from 'vitest';
import { parseReleaseNotes } from './release-notes';

describe('parseReleaseNotes', () => {
  it('groups bullets under headings, joins wrapped lines and drops inline markup', () => {
    const md = [
      '### Novità',
      '- **Stella**: sceglie il fornitore',
      '  proposto per primo in `riordino`.',
      '- Vedi [la guida](https://example.test).',
      '',
      '### Correzioni',
      '- Allegati.',
    ].join('\r\n');
    expect(parseReleaseNotes(md)).toEqual([
      { title: 'Novità', items: ['Stella: sceglie il fornitore proposto per primo in riordino.', 'Vedi la guida.'] },
      { title: 'Correzioni', items: ['Allegati.'] },
    ]);
  });

  it('keeps bullets without a heading and skips empty sections and prose', () => {
    expect(parseReleaseNotes('Introduzione\n- Uno\ntesto\n  non continua\n### Vuota\n')).toEqual([
      { title: '', items: ['Uno'] },
    ]);
  });

  it('returns nothing for missing notes or HTML', () => {
    expect(parseReleaseNotes(null)).toEqual([]);
    expect(parseReleaseNotes('<h3>Titolo</h3><ul><li>Uno</li></ul>')).toEqual([]);
  });
});
