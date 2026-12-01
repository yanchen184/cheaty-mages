import { describe, expect, it } from 'vitest';
import { FIGHTERS, JUDGES, SPELLS, spellDeckIds } from '../src/shared/cards';

describe('card set', () => {
  it('has 72 spells, 10 fighters and 8 judges', () => {
    expect(spellDeckIds()).toHaveLength(72);
    expect(FIGHTERS).toHaveLength(10);
    expect(JUDGES).toHaveLength(8);
  });
  it('uses unique ids and unique fighter base power', () => {
    expect(new Set(SPELLS.map((s) => s.id)).size).toBe(SPELLS.length);
    expect(new Set(FIGHTERS.map((f) => f.power)).size).toBe(FIGHTERS.length);
  });
});
