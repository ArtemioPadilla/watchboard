import { describe, expect, it } from 'vitest';
import { clockLabel } from './clock-label';

describe('clockLabel', () => {
  it('writes a city as a name', () => {
    expect(clockLabel('TEHRAN')).toBe('Tehran');
    expect(clockLabel('BRASÍLIA')).toBe('Brasília');
    expect(clockLabel('NEW DELHI')).toBe('New Delhi');
    expect(clockLabel('PORT-AU-PRINCE')).toBe('Port-au-Prince');
    expect(clockLabel('JAKARTA (WIB)')).toBe('Jakarta (WIB)');
    expect(clockLabel('FLORES (WITA)')).toBe('Flores (WITA)');
  });

  it('leaves codes alone, and what is already a name', () => {
    for (const label of ['UTC', 'EST/EDT', 'TLV', 'CDMX', 'NOAA/EST', 'DC', 'Mexico City']) expect(clockLabel(label)).toBe(label);
  });
});
