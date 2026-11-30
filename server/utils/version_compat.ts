/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/*
 * Helpers that let the Query Insights routes work against older OpenSearch clusters
 * (for example when a remote data source runs an earlier version than the plugin).
 */

// Optional query params that older OpenSearch clusters don't recognize (e.g. `verbose`,
// added in 3.1). If a cluster rejects one with an illegal_argument_exception, we strip it
// and retry once, then remember the rejection per data source so later requests skip it.
const VERSION_GATED_PARAMS = ['verbose'];

// Per-data-source memory of which optional params a cluster has rejected.
const unsupportedParamsCache = new Map<string, Set<string>>();

/** Visible for testing. */
export const resetUnsupportedParamsCache = () => unsupportedParamsCache.clear();

const paramCacheKey = (dataSourceId?: string) => dataSourceId || '__local__';

// Extract the param names an "unrecognized parameter" error complains about.
// Returns [] for any other error so callers know not to treat it as a version gap.
export const parseUnrecognizedParams = (error: any): string[] => {
  const reason: string =
    error?.body?.error?.reason ?? error?.meta?.body?.error?.reason ?? error?.message ?? '';
  if (typeof reason !== 'string' || !reason.includes('unrecognized parameter')) {
    return [];
  }
  return [...reason.matchAll(/unrecognized parameter[s]?: \[([^\]]+)\]/g)].map((m) => m[1].trim());
};

// Invoke an OpenSearch action, transparently dropping optional params the target cluster
// doesn't support. `callFn` abstracts the local vs. data-source client call styles.
export async function callWithParamFallback(
  callFn: (action: string, params: Record<string, any>) => Promise<any>,
  action: string,
  params: Record<string, any>,
  dataSourceId?: string
) {
  const key = paramCacheKey(dataSourceId);
  const stripUnsupported = (p: Record<string, any>) => {
    const known = unsupportedParamsCache.get(key);
    if (!known || known.size === 0) return p;
    const copy = { ...p };
    known.forEach((name) => delete copy[name]);
    return copy;
  };

  try {
    return await callFn(action, stripUnsupported(params));
  } catch (error) {
    const offending = parseUnrecognizedParams(error);
    // Only retry when every rejected param is one we've marked optional; anything else
    // (a typo, a genuinely invalid param) is a real error and must surface unchanged.
    if (offending.length === 0 || !offending.every((p) => VERSION_GATED_PARAMS.includes(p))) {
      throw error;
    }
    const known = new Set(unsupportedParamsCache.get(key) ?? []);
    offending.forEach((p) => known.add(p));
    unsupportedParamsCache.set(key, known);
    return await callFn(action, stripUnsupported(params));
  }
}

// Extract the persistent setting keys a "setting [...], not recognized" error complains about.
// Older clusters reject settings introduced in newer versions (e.g. the 3.1 `grouping.group_by`
// path). Returns [] for any other error so callers don't treat it as a version gap.
export const parseUnrecognizedSettings = (error: any): string[] => {
  const reason: string =
    error?.body?.error?.reason ?? error?.meta?.body?.error?.reason ?? error?.message ?? '';
  if (typeof reason !== 'string' || !reason.includes('not recognized')) {
    return [];
  }
  return [...reason.matchAll(/(?:persistent|transient) setting \[([^\]]+)\]/g)].map((m) =>
    m[1].trim()
  );
};

// Older-cluster equivalents for persistent setting keys whose path changed across versions.
// When a cluster rejects the newer key, we re-send the same value under the older key instead
// of dropping the setting. Example: `grouping.group_by` (3.1+) was the flat `group_by` in 2.x,
// so query grouping still works on older clusters instead of being silently lost.
export const SETTINGS_KEY_FALLBACKS: Record<string, string> = {
  'search.insights.top_queries.grouping.group_by': 'search.insights.top_queries.group_by',
};

// Apply a `_cluster/settings` update, adapting to clusters that don't recognize a newer key.
// The write is atomic, so a single unknown key would otherwise reject the entire update. For a
// rejected key we either remap it to a known older-version equivalent (preserving the value) or,
// if there is none, drop it — then retry so the remaining settings still apply. Retries are
// bounded by the key count since OpenSearch reports unrecognized settings one at a time.
export async function setSettingsWithFallback(
  callFn: (action: string, params: any) => Promise<any>,
  action: string,
  params: { body: { persistent: Record<string, any> } }
) {
  const maxAttempts = Object.keys(params.body.persistent).length + 1;
  let attempt = 0;
  // Clone so we never mutate the caller's object across retries.
  let persistent: Record<string, any> = { ...params.body.persistent };
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      return await callFn(action, { body: { persistent } });
    } catch (error) {
      const offending = parseUnrecognizedSettings(error).filter((k) => k in persistent);
      if (offending.length === 0 || ++attempt >= maxAttempts) {
        throw error;
      }
      persistent = { ...persistent };
      offending.forEach((key) => {
        const fallbackKey = SETTINGS_KEY_FALLBACKS[key];
        // Remap to the older key if we know one and it isn't already present; otherwise drop.
        if (fallbackKey && !(fallbackKey in persistent)) {
          persistent[fallbackKey] = persistent[key];
        }
        delete persistent[key];
      });
    }
  }
}

// Build the query params for a top_queries call. `type`/`from`/`to` are always sent;
// `id` and `verbose` are included only when meaningful so we never emit empty/undefined
// query-string values (the client would otherwise send `&id=` or reject `verbose` on old clusters).
export const buildTopQueriesParams = (
  type: string,
  { from, to, id, verbose }: { from?: string; to?: string; id?: string; verbose?: boolean }
) => {
  const params: Record<string, any> = { type, from, to };
  if (id != null && id !== '') params.id = id;
  if (verbose != null) params.verbose = verbose;
  return params;
};
