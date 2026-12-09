import { describe, expect, it } from 'vitest';
import {
  filterChoices,
  hasScrubber,
  isSearchableChoice,
  normalizeNumber,
  scrubPixelsPerStep,
  scrubValue,
  wildcardMatch,
} from '../apps/editor/src/properties/property-types';

describe('choice search', () => {
  it('turns on above eight options', () => {
    expect(isSearchableChoice(8)).toBe(false);
    expect(isSearchableChoice(9)).toBe(true);
  });

  it('matches plain text anywhere, ignoring case', () => {
    expect(wildcardMatch('red', 'Dark Red')).toBe(true);
    expect(wildcardMatch('RED', 'redwood')).toBe(true);
    expect(wildcardMatch('blue', 'Dark Red')).toBe(false);
    expect(wildcardMatch('   ', 'anything')).toBe(true);
  });

  it('supports * and ? wildcards', () => {
    expect(wildcardMatch('re*d', 'Red and gold')).toBe(true);
    expect(wildcardMatch('l?yer', 'Layer 3')).toBe(true);
    expect(wildcardMatch('l?yer', 'Lyer')).toBe(false);
    expect(wildcardMatch('a*z', 'abc')).toBe(false);
  });

  it('treats regex characters as literal text', () => {
    expect(wildcardMatch('(1)', 'Scene (1)')).toBe(true);
    expect(wildcardMatch('a.b', 'axb')).toBe(false);
    expect(wildcardMatch('[x]', 'Layer [x]')).toBe(true);
  });

  it('filters options by label', () => {
    const options = ['Arial', 'Comic', 'Courier New', 'Georgia'].map((label) => ({ value: label, label }));
    expect(filterChoices(options, 'co*').map((o) => o.value)).toEqual(['Comic', 'Courier New']);
    expect(filterChoices(options, 'new').map((o) => o.value)).toEqual(['Courier New']);
  });
});

describe('number limits', () => {
  it('clamps, rounds integers and trims step noise', () => {
    expect(normalizeNumber(12, { min: 0, max: 10 })).toBe(10);
    expect(normalizeNumber(-3, { min: 0, max: 10 })).toBe(0);
    expect(normalizeNumber(2.6, { int: true })).toBe(3);
    expect(normalizeNumber(0.1 + 0.2, { step: 0.1 })).toBe(0.3);
    expect(normalizeNumber(Number.NaN, { min: 4 })).toBe(4);
    expect(Object.is(normalizeNumber(-0.2, { int: true }), 0)).toBe(true);
  });

  it('offers a scrubber only with both limits', () => {
    expect(hasScrubber(0, 100)).toBe(true);
    expect(hasScrubber(0, undefined)).toBe(false);
    expect(hasScrubber(undefined, 5)).toBe(false);
    expect(hasScrubber(5, 5)).toBe(false);
  });

  it('scrubs by step, ten steps with Shift and a tenth with Alt', () => {
    const limits = { min: 0, max: 100, step: 1 };
    expect(scrubValue(50, 3, limits)).toBe(53);
    expect(scrubValue(50, -2, limits, 'coarse')).toBe(30);
    expect(scrubValue(50, 1, limits, 'fine')).toBe(50.1);
    expect(scrubValue(99, 5, limits)).toBe(100);
    expect(scrubValue(5, 1, { ...limits, int: true }, 'fine')).toBe(6);
  });

  it('keeps a full sweep near 300 px within sensible bounds', () => {
    expect(scrubPixelsPerStep({ min: 0, max: 100 })).toBe(3);
    expect(scrubPixelsPerStep({ min: 0, max: 12 })).toBe(8);
    expect(scrubPixelsPerStep({ min: 1, max: 100000 })).toBe(0.25);
  });
});
