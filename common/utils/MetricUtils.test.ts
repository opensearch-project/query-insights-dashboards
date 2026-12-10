/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { calculateMemory, getTimeAndUnitFromString, parseBytes } from './MetricUtils';

describe('calculateMemory', () => {
  it('shows bytes in binary units', () => {
    expect(calculateMemory(43068654040, 1)).toBe('40.11 GB');
    expect(calculateMemory(16528, 1)).toBe('16.14 KB');
    expect(calculateMemory(512, 1)).toBe('512 B');
  });

  it('averages over the count', () => {
    expect(calculateMemory(4096, 2)).toBe('2 KB');
  });

  it('shows the default message without a measurement', () => {
    expect(calculateMemory(undefined, undefined)).toBe('N/A');
    expect(calculateMemory(undefined, 1, '-')).toBe('-');
  });
});

describe('parseBytes', () => {
  it('reads a bare number as bytes', () => {
    expect(parseBytes('40')).toBe(40);
    expect(parseBytes(' 1536 ')).toBe(1536);
    expect(parseBytes('2.5')).toBe(2.5);
  });

  it('reads the units the memory columns show, in steps of 1,024', () => {
    expect(parseBytes('512 B')).toBe(512);
    expect(parseBytes('512KB')).toBe(512 * 1024);
    expect(parseBytes('1.5 MB')).toBe(1.5 * 1024 ** 2);
    expect(parseBytes('40GB')).toBe(40 * 1024 ** 3);
    expect(parseBytes('2TB')).toBe(2 * 1024 ** 4);
    expect(parseBytes('1PB')).toBe(1024 ** 5);
  });

  it('reads a value copied from a memory column back to about its bytes', () => {
    expect(parseBytes(calculateMemory(43068654040, 1))).toBeCloseTo(43068654040, -8);
  });

  it('reads units in any case, and without the B as OpenSearch writes them', () => {
    expect(parseBytes('40gb')).toBe(40 * 1024 ** 3);
    expect(parseBytes('40Gb')).toBe(40 * 1024 ** 3);
    expect(parseBytes('512k')).toBe(512 * 1024);
    expect(parseBytes('3m')).toBe(3 * 1024 ** 2);
  });

  it('reads anything else as no number', () => {
    expect(parseBytes('')).toBeNaN();
    expect(parseBytes('GB')).toBeNaN();
    expect(parseBytes('40 bytes')).toBeNaN();
    expect(parseBytes('40XB')).toBeNaN();
    expect(parseBytes('40GB extra')).toBeNaN();
  });
});

describe('getTimeAndUnitFromString', () => {
  it('reads the window size and its unit', () => {
    expect(getTimeAndUnitFromString('10m')).toEqual(['10', 'MINUTES']);
    expect(getTimeAndUnitFromString('2h')).toEqual(['2', 'HOURS']);
  });

  it('gives the default window in the same unit form when none is set', () => {
    expect(getTimeAndUnitFromString(undefined)).toEqual(['5', 'MINUTES']);
    expect(getTimeAndUnitFromString('bad')).toEqual(['5', 'MINUTES']);
  });
});
