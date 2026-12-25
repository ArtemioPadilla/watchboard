import { describe, expect, it } from 'vitest';
import { plainDescription } from './plain-description';

describe('what a topic is about', () => {
  it('starts with the topic', () => {
    expect(plainDescription('Intelligence dashboard tracking the 2011 Fukushima disaster.')).toBe('The 2011 Fukushima disaster.');
    expect(plainDescription("Comprehensive intelligence dashboard tracing Argentina's history")).toBe("Argentina's history");
    expect(plainDescription('Hub tracker for BTS: from debut')).toBe('BTS: from debut');
    expect(plainDescription('mRNA vaccines and beyond')).toBe('mRNA vaccines and beyond');
  });
});
