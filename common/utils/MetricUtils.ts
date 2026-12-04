/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { filesize } from 'filesize';
import { DEFAULT_TIME_UNIT, DEFAULT_WINDOW_SIZE, TIME_UNIT_ABBREVIATION } from '../constants';
import { MetricSettingsResponse } from '../../types/types';

export function calculateMetric(
  value?: number,
  count?: number,
  unit: string = '',
  factor: number = 1,
  defaultMsg: string = 'N/A'
): string {
  if (value !== undefined && count !== undefined) {
    return `${calculateMetricNumber(value, count, factor).toFixed(2)} ${unit}`;
  }
  return defaultMsg;
}

/**
 * A memory measurement in bytes, averaged over count, in binary units such as "40.11 GB", the way
 * Live Queries shows memory.
 */
export function calculateMemory(
  value?: number,
  count?: number,
  defaultMsg: string = 'N/A'
): string {
  if (value !== undefined && count !== undefined) {
    return filesize(calculateMetricNumber(value, count), { base: 2, standard: 'jedec' }) as string;
  }
  return defaultMsg;
}

/** Bytes in each unit, in steps of 1,024, as calculateMemory and Live Queries show memory. */
const BYTES_PER_UNIT: Record<string, number> = {
  '': 1,
  k: 1024,
  m: 1024 ** 2,
  g: 1024 ** 3,
  t: 1024 ** 4,
  p: 1024 ** 5,
};

/**
 * A memory amount typed in a filter, in bytes. It can have a unit, as the memory columns show it:
 * B, KB, MB, GB, TB or PB, in any case and in steps of 1,024, such as "40GB" or "1.5 mb", or the
 * same without the B, as OpenSearch writes byte sizes ("512k"). A bare number is bytes. NaN if the
 * value is neither.
 */
export function parseBytes(value: string): number {
  const text = value.trim();
  if (text !== '' && !isNaN(Number(text))) {
    return Number(text);
  }
  const match = /^(\d+(?:\.\d+)?|\.\d+)\s*([kmgtp]?)b?$/i.exec(text);
  return match ? parseFloat(match[1]) * BYTES_PER_UNIT[match[2].toLowerCase()] : NaN;
}

export function calculateMetricNumber(value?: number, count?: number, factor: number = 1): number {
  if (value !== undefined && count !== undefined && count !== 0 && factor !== 0) {
    return value / count / factor;
  }
  return 0;
}

export function getTimeUnitFromAbbreviation(timeUnit: string): string {
  for (const [key, value] of Object.entries(TIME_UNIT_ABBREVIATION)) {
    if (value === timeUnit) {
      return key;
    }
  }
  return DEFAULT_TIME_UNIT; // Return default time unit if no match is found
}

export function getTimeAndUnitFromString(time: string | undefined | null): string[] {
  const defaultWindowSize = [DEFAULT_WINDOW_SIZE, TIME_UNIT_ABBREVIATION.MINUTES];
  if (!time) {
    return defaultWindowSize;
  }
  const timeAndUnit = time.match(/\D+|\d+/g);
  if (!timeAndUnit || timeAndUnit.length !== 2) {
    return defaultWindowSize;
  }
  return [timeAndUnit[0], getTimeUnitFromAbbreviation(timeAndUnit[1])];
}

// Helper to get merged settings with transient overwriting persistent
export function getMergedMetricSettings(
  persistent: MetricSettingsResponse | undefined,
  transient: MetricSettingsResponse | undefined
): MetricSettingsResponse {
  if (transient !== undefined) {
    return transient;
  }
  return {
    ...persistent,
  };
}

export function getMergedStringSettings(
  persistent: string | undefined,
  transient: string | undefined,
  defaultVal: string
): string {
  return transient ?? persistent ?? defaultVal;
}
