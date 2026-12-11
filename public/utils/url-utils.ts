/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Removes one parameter from a query string, such as a location's search. The other parameters
 * are kept as they were written.
 */
export const withoutSearchParam = (search: string, name: string): string => {
  const kept = search
    .replace(/^\?/, '')
    .split('&')
    .filter((pair) => pair !== '' && !new URLSearchParams(pair).has(name));
  return kept.length > 0 ? `?${kept.join('&')}` : '';
};
