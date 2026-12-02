/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  buildTopQueriesParams,
  callWithParamFallback,
  parseUnrecognizedParams,
  parseUnrecognizedSettings,
  resetUnsupportedParamsCache,
  setSettingsWithFallback,
} from './version_compat';

const unrecognizedParamError = (param: string) => ({
  body: {
    error: {
      type: 'illegal_argument_exception',
      reason: `request [/_insights/top_queries] contains unrecognized parameter: [${param}]`,
    },
  },
});

const unrecognizedSettingError = (key: string) => ({
  body: {
    error: {
      type: 'illegal_argument_exception',
      reason: `persistent setting [${key}], not recognized`,
    },
  },
});

describe('version_compat', () => {
  beforeEach(() => resetUnsupportedParamsCache());

  describe('parseUnrecognizedParams', () => {
    it('extracts the rejected parameter name', () => {
      expect(parseUnrecognizedParams(unrecognizedParamError('verbose'))).toEqual(['verbose']);
    });

    it('reads the reason from meta.body for the new client', () => {
      expect(parseUnrecognizedParams({ meta: unrecognizedParamError('verbose') })).toEqual([
        'verbose',
      ]);
    });

    it('returns [] for unrelated errors', () => {
      expect(parseUnrecognizedParams(new Error('connection refused'))).toEqual([]);
      expect(parseUnrecognizedParams(undefined)).toEqual([]);
    });
  });

  describe('parseUnrecognizedSettings', () => {
    it('extracts the rejected setting key', () => {
      expect(parseUnrecognizedSettings(unrecognizedSettingError('a.b.c'))).toEqual(['a.b.c']);
    });

    it('returns [] for unrelated errors', () => {
      expect(parseUnrecognizedSettings(new Error('boom'))).toEqual([]);
    });
  });

  describe('buildTopQueriesParams', () => {
    it('omits empty id and undefined verbose', () => {
      expect(buildTopQueriesParams('latency', { from: 'f', to: 't', id: '' })).toEqual({
        type: 'latency',
        from: 'f',
        to: 't',
      });
    });

    it('includes id and verbose when provided', () => {
      expect(
        buildTopQueriesParams('cpu', { from: 'f', to: 't', id: 'q1', verbose: false })
      ).toEqual({ type: 'cpu', from: 'f', to: 't', id: 'q1', verbose: false });
    });
  });

  describe('callWithParamFallback', () => {
    it('passes params through when the cluster accepts them', async () => {
      const callFn = jest.fn().mockResolvedValue('ok');
      await expect(
        callWithParamFallback(callFn, 'action', { from: 'f', verbose: true }, 'ds1')
      ).resolves.toBe('ok');
      expect(callFn).toHaveBeenCalledTimes(1);
      expect(callFn).toHaveBeenCalledWith('action', { from: 'f', verbose: true });
    });

    it('drops a rejected version-gated param, retries, and remembers it per source', async () => {
      const callFn = jest
        .fn()
        .mockRejectedValueOnce(unrecognizedParamError('verbose'))
        .mockResolvedValue('ok');

      await expect(
        callWithParamFallback(callFn, 'action', { from: 'f', verbose: true }, 'old-ds')
      ).resolves.toBe('ok');
      expect(callFn).toHaveBeenLastCalledWith('action', { from: 'f' });

      // Later calls to the same data source skip the param up front.
      callFn.mockClear();
      await callWithParamFallback(callFn, 'action', { from: 'f', verbose: true }, 'old-ds');
      expect(callFn).toHaveBeenCalledTimes(1);
      expect(callFn).toHaveBeenCalledWith('action', { from: 'f' });

      // Other data sources are unaffected.
      callFn.mockClear();
      await callWithParamFallback(callFn, 'action', { from: 'f', verbose: true }, 'new-ds');
      expect(callFn).toHaveBeenCalledWith('action', { from: 'f', verbose: true });
    });

    it('rethrows when the rejected param is not version-gated', async () => {
      const error = unrecognizedParamError('typo');
      const callFn = jest.fn().mockRejectedValue(error);
      await expect(callWithParamFallback(callFn, 'action', { typo: 1 })).rejects.toBe(error);
      expect(callFn).toHaveBeenCalledTimes(1);
    });

    it('rethrows unrelated errors without retrying', async () => {
      const error = new Error('boom');
      const callFn = jest.fn().mockRejectedValue(error);
      await expect(callWithParamFallback(callFn, 'action', { verbose: true })).rejects.toBe(error);
      expect(callFn).toHaveBeenCalledTimes(1);
    });
  });

  describe('setSettingsWithFallback', () => {
    const NEW_GROUP_BY = 'search.insights.top_queries.grouping.group_by';
    const OLD_GROUP_BY = 'search.insights.top_queries.group_by';

    it('remaps a rejected key to its older equivalent and keeps the value', async () => {
      const callFn = jest
        .fn()
        .mockRejectedValueOnce(unrecognizedSettingError(NEW_GROUP_BY))
        .mockResolvedValue('ok');
      const params = { body: { persistent: { [NEW_GROUP_BY]: 'similarity', other: 1 } } };

      await expect(setSettingsWithFallback(callFn, 'setSettings', params)).resolves.toBe('ok');
      expect(callFn).toHaveBeenLastCalledWith('setSettings', {
        body: { persistent: { [OLD_GROUP_BY]: 'similarity', other: 1 } },
      });
      // The caller's object is not mutated.
      expect(params.body.persistent).toEqual({ [NEW_GROUP_BY]: 'similarity', other: 1 });
    });

    it('drops a rejected key that has no older equivalent', async () => {
      const callFn = jest
        .fn()
        .mockRejectedValueOnce(unrecognizedSettingError('new.only'))
        .mockResolvedValue('ok');

      await setSettingsWithFallback(callFn, 'setSettings', {
        body: { persistent: { 'new.only': true, kept: 1 } },
      });
      expect(callFn).toHaveBeenLastCalledWith('setSettings', { body: { persistent: { kept: 1 } } });
    });

    it('rethrows unrelated errors', async () => {
      const error = new Error('forbidden');
      const callFn = jest.fn().mockRejectedValue(error);
      await expect(
        setSettingsWithFallback(callFn, 'setSettings', { body: { persistent: { a: 1 } } })
      ).rejects.toBe(error);
      expect(callFn).toHaveBeenCalledTimes(1);
    });

    it('gives up after a bounded number of retries', async () => {
      const callFn = jest.fn((_action: string, p: any) => {
        const [key] = Object.keys(p.body.persistent);
        return Promise.reject(unrecognizedSettingError(key ?? 'none'));
      });
      await expect(
        setSettingsWithFallback(callFn, 'setSettings', { body: { persistent: { a: 1, b: 2 } } })
      ).rejects.toBeDefined();
      expect(callFn.mock.calls.length).toBeLessThanOrEqual(3);
    });
  });
});
