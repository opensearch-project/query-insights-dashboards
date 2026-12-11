/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { ApiResponse, errors } from '@opensearch-project/opensearch';
import { Client as LegacyClient, errors as LegacyErrors } from 'elasticsearch';
import { IRouter, Logger } from '../../../../src/core/server';
import { createDataSourceError } from '../../../../src/plugins/data_source/server/lib/error';
import { QueryInsightsPlugin } from '../clusters/queryInsightsPlugin';
import {
  QUERY_INSIGHTS_ACCESS_DENIED_TITLE,
  QUERY_INSIGHTS_CANCEL_DENIED_MESSAGE,
  QUERY_INSIGHTS_REQUEST_FAILED_MESSAGE,
  QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE,
  QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE,
} from '../../common/constants';
import { defineRoutes } from './index';

// createDataSourceError needs only these core helpers, and loading all of core needs TextEncoder.
jest.mock('../../../../src/core/server', () =>
  jest.requireActual('../../../../src/core/server/saved_objects/service/lib/errors')
);

type Handler = (context: any, request: any, response: any) => Promise<any>;

const registerSecurityHealthRoute = (dataSourceEnabled: boolean) => {
  const handlers: Record<string, Handler> = {};
  const register = (method: string) => (config: any, handler: Handler) => {
    handlers[`${method} ${config.path}`] = handler;
  };
  const router = {
    get: jest.fn(register('GET')),
    put: jest.fn(register('PUT')),
    post: jest.fn(register('POST')),
    delete: jest.fn(register('DELETE')),
  } as any;

  defineRoutes(router, dataSourceEnabled, {} as any);
  return handlers['GET /api/_plugins/_security/health'];
};

const makeContext = () => {
  const localCall = jest.fn();
  const dataSourceCall = jest.fn();
  const getClient = jest.fn(() => ({ callAPI: dataSourceCall }));
  const context = {
    queryInsights_plugin: {
      queryInsightsClient: {
        asScoped: jest.fn(() => ({ callAsCurrentUser: localCall })),
      },
    },
    dataSource: {
      opensearch: {
        legacy: { getClient },
      },
    },
  };
  return { context, localCall, dataSourceCall, getClient };
};

const makeResponse = () => ({
  ok: jest.fn((value) => value),
});

describe('GET /api/_plugins/_security/health', () => {
  it('uses the local client when MDS is enabled but no data source is selected', async () => {
    const handler = registerSecurityHealthRoute(true);
    const { context, localCall, dataSourceCall, getClient } = makeContext();
    const response = makeResponse();
    const health = { message: null, mode: 'strict', status: 'UP' };
    localCall.mockResolvedValue(health);

    await handler(context, { query: {} }, response);

    expect(localCall).toHaveBeenCalledWith('queryInsights.getSecurityHealth');
    expect(dataSourceCall).not.toHaveBeenCalled();
    expect(getClient).not.toHaveBeenCalled();
    expect(response.ok).toHaveBeenCalledWith({
      body: { ok: true, available: true, response: health },
    });
  });

  it('uses the selected MDS client when data sources are enabled', async () => {
    const handler = registerSecurityHealthRoute(true);
    const { context, localCall, dataSourceCall, getClient } = makeContext();
    const response = makeResponse();
    dataSourceCall.mockResolvedValue({ mode: 'strict', status: 'UP' });

    await handler(context, { query: { dataSourceId: 'ds-1' } }, response);

    expect(getClient).toHaveBeenCalledWith('ds-1');
    expect(dataSourceCall).toHaveBeenCalledWith('queryInsights.getSecurityHealth', {});
    expect(localCall).not.toHaveBeenCalled();
    expect(response.ok.mock.calls[0][0].body.available).toBe(true);
  });

  it.each([[{ mode: 'disabled', status: 'DOWN' }], [{ mode: 'strict', status: 'DOWN' }], [{}]])(
    'reports an inactive or unrecognized health body as unavailable',
    async (health) => {
      const handler = registerSecurityHealthRoute(false);
      const { context, localCall } = makeContext();
      const response = makeResponse();
      localCall.mockResolvedValue(health);

      await handler(context, { query: {} }, response);

      expect(response.ok.mock.calls[0][0].body).toEqual({
        ok: true,
        available: false,
        response: health,
      });
    }
  );

  it.each([401, 403])(
    'treats a %s response as evidence that Security is active',
    async (status) => {
      const handler = registerSecurityHealthRoute(false);
      const { context, localCall } = makeContext();
      const response = makeResponse();
      localCall.mockRejectedValue({ meta: { statusCode: status } });

      await handler(context, { query: {} }, response);

      expect(response.ok).toHaveBeenCalledWith({
        body: { ok: true, available: true },
      });
    }
  );

  it.each([400, 404, 503])('reports a %s response as unavailable', async (status) => {
    const handler = registerSecurityHealthRoute(false);
    const { context, localCall } = makeContext();
    const response = makeResponse();
    localCall.mockRejectedValue({ meta: { statusCode: status } });

    await handler(context, { query: {} }, response);

    expect(response.ok).toHaveBeenCalledWith({
      body: { ok: true, available: false },
    });
  });

  it('classifies a recognizable health body carried by an error', async () => {
    const handler = registerSecurityHealthRoute(false);
    const { context, localCall } = makeContext();
    const response = makeResponse();
    const health = { mode: 'strict', status: 'UP' };
    localCall.mockRejectedValue({ meta: { body: health } });

    await handler(context, { query: {} }, response);

    expect(response.ok).toHaveBeenCalledWith({
      body: { ok: true, available: true, response: health },
    });
  });

  it('keeps unexpected errors inconclusive, including generic error bodies', async () => {
    const handler = registerSecurityHealthRoute(false);
    const { context, localCall } = makeContext();
    const response = makeResponse();
    localCall.mockRejectedValue({
      message: 'upstream failed',
      meta: { statusCode: 500, body: { error: 'unexpected' } },
    });

    await handler(context, { query: {} }, response);

    expect(response.ok).toHaveBeenCalledWith({
      body: { ok: false, error: 'upstream failed' },
    });
  });
});

const logger = { error: jest.fn() };
const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
const dataSourceId = 'data-source-id';
const user = 'User [name=alice, backend_roles=[analyst], requestedTenant=null]';

const callRoute = async (
  route: string,
  context: unknown,
  dataSourceEnabled: boolean,
  query: Record<string, unknown> = {}
) => {
  const handlers: Record<string, Handler> = {};
  const register = (method: string) => (config: { path: string }, handler: Handler) => {
    handlers[`${method} ${config.path}`] = handler;
  };
  const router = {
    get: register('GET'),
    put: register('PUT'),
    post: register('POST'),
    delete: register('DELETE'),
  };
  defineRoutes(router as unknown as IRouter, dataSourceEnabled, logger as unknown as Logger);
  const response = { ok: jest.fn(), customError: jest.fn() };
  await handlers[route](context, { query }, response);
  return response;
};

// `local` also serves the core client. A data source has a legacy and a new client.
const createContext = (local: jest.Mock, dataSource = jest.fn(), newClient = jest.fn()) => ({
  core: { opensearch: { client: { asCurrentUser: { info: local } } } },
  queryInsights_plugin: { queryInsightsClient: { asScoped: () => ({ callAsCurrentUser: local }) } },
  dataSource: {
    opensearch: {
      getClient: async () => ({ transport: { request: newClient } }),
      legacy: { getClient: jest.fn(() => ({ callAPI: dataSource })) },
    },
  },
});

// Every client rejects with the error, so a test covers whichever one the route calls.
const rejectWith = (error: unknown) => {
  const call = jest.fn().mockRejectedValue(error);
  return createContext(call, call, call);
};

const createErrorBody = (type: string, reason: string, status: number) => ({
  error: { root_cause: [{ type, reason }], type, reason },
  status,
});

const deniedReason = `no permissions for [cluster:monitor/state] and ${user}`;
const securityBody = createErrorBody('security_exception', deniedReason, 403);

// What the opensearch-js client rejects with for an error response.
const createResponseError = (statusCode: number, body: unknown) =>
  new errors.ResponseError({
    body: body as ApiResponse['body'],
    statusCode,
    headers: {},
    warnings: null,
    meta: {} as ApiResponse['meta'],
  });

const LegacyStatusErrors = LegacyErrors as unknown as Record<
  number,
  new (error: unknown, metadata: { statusCode: number; response?: string }) => Error
>;

// What the legacy client rejects with: a '[type] reason' message, the raw response and its body.
const createLegacyError = (statusCode: number, body: unknown) =>
  Object.assign(
    new LegacyStatusErrors[statusCode]((body as { error?: unknown } | undefined)?.error, {
      statusCode,
      response: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { body, status: statusCode }
  );

// The data source plugin wraps legacy errors and turns a 401 into a 400 (OSD#2591).
const createLegacyDataSourceError = (statusCode: number, body: unknown) =>
  createDataSourceError(createLegacyError(statusCode, body));

// Logged errors are serialized with their message and stack, which JSON.stringify skips.
const expectNoUser = (response: { ok: jest.Mock; customError: jest.Mock }) => {
  const calls = [response.ok, response.customError, logger.error, consoleError].map(
    (mock) => mock.mock.calls
  );
  const serialized = JSON.stringify(calls, (_key, value) =>
    value instanceof Error ? { ...value, message: value.message, stack: value.stack } : value
  );
  expect(serialized).not.toContain('alice');
};

describe('Query Insights route permission errors', () => {
  it.each([
    ['GET /api/top_queries', QUERY_INSIGHTS_ACCESS_DENIED_TITLE, 'Unable to get top queries'],
    ['GET /api/live_queries', QUERY_INSIGHTS_ACCESS_DENIED_TITLE, 'Unable to get live queries'],
    [
      'GET /api/settings',
      QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE,
      'Unable to get Query Insights settings',
    ],
    [
      'PUT /api/update_settings',
      QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE,
      'Unable to update Query Insights settings',
    ],
  ])('sanitizes a denial from %s and logs only its actions', async (route, message, operation) => {
    const local = jest.fn().mockRejectedValue(createLegacyError(403, securityBody));
    const response = await callRoute(route, createContext(local), false);

    expect(response.customError).toHaveBeenCalledWith({ statusCode: 403, body: { message } });
    expect(logger.error).toHaveBeenCalledWith(
      `${operation}: security request failed with status 403 (missing permissions [cluster:monitor/state])`
    );
    expectNoUser(response);
  });

  it('logs only the status when the error names no action', async () => {
    const error = { statusCode: 403, message: `[security_exception] no permissions and ${user}` };
    const context = createContext(jest.fn().mockRejectedValue(error));
    await callRoute('GET /api/live_queries', context, false);

    expect(logger.error).toHaveBeenCalledWith(
      'Unable to get live queries: security request failed with status 403'
    );
  });

  it.each([400, 401])(
    'preserves an explicit %i security status without exposing details',
    async (statusCode) => {
      const error = { statusCode, message: `[security_exception] login failed for ${user}` };
      const context = createContext(jest.fn().mockRejectedValue(error));
      const response = await callRoute('GET /api/top_queries', context, false);

      expect(response.customError).toHaveBeenCalledWith({
        statusCode,
        body: { message: QUERY_INSIGHTS_REQUEST_FAILED_MESSAGE },
      });
      expectNoUser(response);
    }
  );

  it.each([
    ['GET /api/top_queries/latency', QUERY_INSIGHTS_ACCESS_DENIED_TITLE],
    ['GET /api/live_queries', QUERY_INSIGHTS_ACCESS_DENIED_TITLE],
    ['GET /api/settings', QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE],
    ['PUT /api/update_settings', QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE],
  ])('sanitizes a resolved data source failure from %s', async (route, message) => {
    const dataSource = jest.fn().mockResolvedValue({
      ok: false,
      response: `Data Source Error: [security_exception] no permissions and ${user}`,
    });
    const context = createContext(jest.fn(), dataSource);
    const response = await callRoute(route, context, true, { dataSourceId });

    expect(response.customError).toHaveBeenCalledWith({ statusCode: 403, body: { message } });
    expectNoUser(response);
  });
});

describe('data source top queries errors', () => {
  const metricQuery = { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' };
  const idQuery = { ...metricQuery, id: 'query-id', verbose: true };
  const topQueriesRoutes: Array<[string, Record<string, unknown>]> = [
    ['GET /api/top_queries', {}],
    ['GET /api/top_queries/latency', metricQuery],
    ['GET /api/top_queries/cpu', metricQuery],
    ['GET /api/top_queries/memory', idQuery],
  ];
  // Both data source clients reject as the real ones would for the same remote response.
  const rejectRemotely = (statusCode: number, body: unknown) =>
    createContext(
      jest.fn(),
      jest.fn().mockRejectedValue(createLegacyDataSourceError(statusCode, body)),
      jest.fn().mockRejectedValue(createResponseError(statusCode, body))
    );

  it.each([
    ['queryInsights.getTopNQueries', 'GET /api/top_queries', {}],
    ['queryInsights.getTopNQueriesLatency', 'GET /api/top_queries/latency', metricQuery],
    ['queryInsights.getTopNQueriesLatencyForId', 'GET /api/top_queries/latency', idQuery],
    ['queryInsights.getTopNQueriesCpu', 'GET /api/top_queries/cpu', metricQuery],
    ['queryInsights.getTopNQueriesMemoryForId', 'GET /api/top_queries/memory', idQuery],
  ])('calls %s on the data source legacy client for %s', async (endpoint, route, query) => {
    const dataSource = jest.fn().mockResolvedValue({ top_queries: [] });
    const context = createContext(jest.fn(), dataSource);
    const response = await callRoute(route, context, true, { ...query, dataSourceId });

    expect(context.dataSource.opensearch.legacy.getClient).toHaveBeenCalledWith(dataSourceId);
    expect(dataSource).toHaveBeenCalledWith(endpoint, query);
    expect(response.ok).toHaveBeenCalledWith({ body: { ok: true, response: { top_queries: [] } } });
  });

  it.each(topQueriesRoutes)('maps a remote 401 from %s to a 400', async (route, query) => {
    const context = rejectRemotely(401, 'Unauthorized');
    const response = await callRoute(route, context, true, { ...query, dataSourceId });

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 400,
      body: { message: 'Data Source Error: Authentication Exception' },
    });
  });

  it('maps a remote 401 security exception to a sanitized 400', async () => {
    const body = createErrorBody('security_exception', 'Authentication finally failed', 401);
    const context = rejectRemotely(401, body);
    const response = await callRoute('GET /api/top_queries', context, true, { dataSourceId });

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 400,
      body: { message: QUERY_INSIGHTS_REQUEST_FAILED_MESSAGE },
    });
  });

  it.each(topQueriesRoutes)(
    'keeps a remote 403 security exception from %s as a sanitized 403',
    async (route, query) => {
      const context = rejectRemotely(403, securityBody);
      const response = await callRoute(route, context, true, { ...query, dataSourceId });

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 403,
        body: { message: QUERY_INSIGHTS_ACCESS_DENIED_TITLE },
      });
      expectNoUser(response);
    }
  );

  it.each(topQueriesRoutes)('keeps a local-cluster 401 from %s as a 401', async (route, query) => {
    const local = jest.fn().mockRejectedValue(createLegacyError(401, 'Unauthorized'));
    const response = await callRoute(route, createContext(local), true, query);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 401,
      body: { message: 'Authentication Exception' },
    });
  });
});

describe('settings update cluster blocks', () => {
  const route = 'PUT /api/update_settings';
  const blockReason = 'blocked by: [FORBIDDEN/6/cluster read-only (api)];';
  const blockBody = createErrorBody('cluster_block_exception', blockReason, 403);
  const query = { metric: 'latency', enabled: true, top_n_size: '10', dataSourceId };

  it.each([
    ['the local cluster', false, createLegacyError, ''],
    ['a data source', true, createLegacyDataSourceError, 'Data Source Error: '],
  ])(
    'passes a block from %s through with its 403 status',
    async (_source, dataSourceEnabled, createError, prefix) => {
      const context = rejectWith(createError(403, blockBody));
      const response = await callRoute(route, context, dataSourceEnabled, query);
      const message = `${prefix}[cluster_block_exception] ${blockReason}`;

      expect(response.customError).toHaveBeenCalledWith({ statusCode: 403, body: { message } });
      expect(logger.error).toHaveBeenCalledWith(
        `Unable to update Query Insights settings: ${message}`
      );
    }
  );
});

describe('settings update body', () => {
  const route = 'PUT /api/update_settings';
  const writtenSettings = (call: jest.Mock) => call.mock.calls[0][1].body.persistent;

  // Runs the query through the route's own validation, so an omitted flag is checked as the
  // handler really receives it. toStrictEqual fails if an omitted flag is written as false.
  it.each([
    [
      'omits enabled and remote_enabled',
      { metric: 'latency', top_n_size: '7' },
      { 'search.insights.top_queries.latency.top_n_size': '7' },
    ],
    [
      'sends enabled as false',
      { metric: 'latency', enabled: 'false' },
      { 'search.insights.top_queries.latency.enabled': false },
    ],
  ])('writes only what the validated query carries when it %s', async (_case, raw, written) => {
    const { config, handler } = registerRoutes()[route];
    const { context, localCall } = makeContext();
    localCall.mockResolvedValue({ acknowledged: true });

    await handler(context, { query: config.validate.query.validate(raw) }, makeErrorResponse());

    expect(writtenSettings(localCall)).toStrictEqual(written);
  });

  it.each([
    ['the local cluster', false],
    ['a data source', true],
  ])('writes only the settings the request carries to %s', async (_source, dataSourceEnabled) => {
    const local = jest.fn().mockResolvedValue({ acknowledged: true });
    const dataSource = jest.fn().mockResolvedValue({ acknowledged: true });
    await callRoute(route, createContext(local, dataSource), dataSourceEnabled, {
      metric: 'latency',
      top_n_size: '11',
      dataSourceId,
    });

    const [written, unused] = dataSourceEnabled ? [dataSource, local] : [local, dataSource];
    expect(written).toHaveBeenCalledWith('queryInsights.setSettings', {
      body: { persistent: { 'search.insights.top_queries.latency.top_n_size': '11' } },
    });
    expect(unused).not.toHaveBeenCalled();
  });

  it.each([
    [{ enabled: false }, { 'search.insights.top_queries.latency.enabled': false }],
    [{ enabled: true }, { 'search.insights.top_queries.latency.enabled': true }],
    [{ top_n_size: '11' }, { 'search.insights.top_queries.latency.top_n_size': '11' }],
    [{ window_size: '2h' }, { 'search.insights.top_queries.latency.window_size': '2h' }],
    [{ group_by: 'similarity' }, { 'search.insights.top_queries.grouping.group_by': 'similarity' }],
    [
      { delete_after_days: '30' },
      { 'search.insights.top_queries.exporter.delete_after_days': '30' },
    ],
    [
      { exporterType: 'local_index' },
      { 'search.insights.top_queries.exporter.type': 'local_index' },
    ],
    [{ exporterType: 'none' }, { 'search.insights.top_queries.exporter.type': 'none' }],
    [{ remote_enabled: false }, { 'search.insights.top_queries.exporter.remote.enabled': false }],
    [
      { remote_repository: 'repo' },
      { 'search.insights.top_queries.exporter.remote.repository': 'repo' },
    ],
    [{ remote_path: 'path' }, { 'search.insights.top_queries.exporter.remote.path': 'path' }],
    // A cleared path resets to the default path.
    [{ remote_path: '' }, { 'search.insights.top_queries.exporter.remote.path': null }],
  ])('writes %j as only its setting', async (sent, written) => {
    const call = jest.fn().mockResolvedValue({ acknowledged: true });
    await callRoute(route, createContext(call), false, { metric: 'latency', ...sent });

    expect(writtenSettings(call)).toEqual(written);
  });
});

describe('probe and helper route errors', () => {
  const unavailableBody = createErrorBody(
    'cluster_manager_not_discovered_exception',
    'no cluster manager',
    503
  );
  const routes: Array<[string, boolean, (statusCode: number, body: unknown) => unknown]> = [
    ['GET /api/cat/plugins', false, createLegacyError],
    ['GET /api/cat/plugins', true, createLegacyDataSourceError],
    ['GET /api/snapshot/repositories', false, createLegacyError],
    ['GET /api/snapshot/repositories', true, createLegacyDataSourceError],
    ['GET /api/cluster/version', false, createResponseError],
  ];

  it.each(routes)(
    'sanitizes a security exception from %s (data source enabled: %s)',
    async (route, dataSourceEnabled, createError) => {
      const context = rejectWith(createError(403, securityBody));
      const response = await callRoute(route, context, dataSourceEnabled, { dataSourceId });

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 403,
        body: { message: QUERY_INSIGHTS_ACCESS_DENIED_TITLE },
      });
      expectNoUser(response);
    }
  );

  it.each(routes)(
    'keeps the status of other errors from %s (data source enabled: %s)',
    async (route, dataSourceEnabled, createError) => {
      const context = rejectWith(createError(503, unavailableBody));
      const response = await callRoute(route, context, dataSourceEnabled, { dataSourceId });

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 503,
        body: { message: expect.stringContaining('no cluster manager') },
      });
    }
  );

  it('sanitizes an inconclusive security health failure', async () => {
    const context = rejectWith(createLegacyError(500, { ...securityBody, status: 500 }));
    const response = await callRoute('GET /api/_plugins/_security/health', context, false);

    expect(response.ok).toHaveBeenCalledWith({
      body: { ok: false, error: QUERY_INSIGHTS_REQUEST_FAILED_MESSAGE },
    });
  });
});

const registerRoutes = (dataSourceEnabled = false) => {
  const routes: Record<string, { config: any; handler: Handler }> = {};
  const register = (method: string) => (config: any, handler: Handler) => {
    routes[`${method} ${config.path}`] = { config, handler };
  };
  const router = {
    get: jest.fn(register('GET')),
    put: jest.fn(register('PUT')),
    post: jest.fn(register('POST')),
    delete: jest.fn(register('DELETE')),
  } as any;
  defineRoutes(router, dataSourceEnabled, { error: jest.fn() } as any);
  return routes;
};

const makeErrorResponse = () => ({
  ok: jest.fn((value) => value),
  customError: jest.fn((value) => value),
});

describe('POST /api/tasks/{taskId}/cancel', () => {
  const makeCancelContext = (request: jest.Mock) => ({
    core: { opensearch: { client: { asCurrentUser: { transport: { request } } } } },
  });

  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns ok when the task was cancelled', async () => {
    const { handler } = registerRoutes()['POST /api/tasks/{taskId}/cancel'];
    const request = jest.fn().mockResolvedValue({ body: { nodes: { n1: { tasks: {} } } } });
    const response = makeErrorResponse();

    await handler(makeCancelContext(request), { params: { taskId: 'n1:5' } }, response);

    expect(request).toHaveBeenCalledWith({ method: 'POST', path: '/_tasks/n1:5/_cancel' });
    expect(response.ok).toHaveBeenCalledWith({ body: { ok: true } });
    expect(response.customError).not.toHaveBeenCalled();
  });

  it('returns 404 when OpenSearch reports the task as not found', async () => {
    const { handler } = registerRoutes()['POST /api/tasks/{taskId}/cancel'];
    const request = jest.fn().mockResolvedValue({
      body: {
        node_failures: [
          {
            type: 'failed_node_exception',
            reason: 'Failed node [n1]',
            node_id: 'n1',
            caused_by: {
              type: 'resource_not_found_exception',
              reason: 'task [n1:99] is not found',
            },
          },
        ],
      },
    });
    const response = makeErrorResponse();

    await handler(makeCancelContext(request), { params: { taskId: 'n1:99' } }, response);

    expect(response.ok).not.toHaveBeenCalled();
    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 404,
      body: { message: 'Failed to cancel task n1:99: task [n1:99] is not found' },
    });
  });

  it('passes the OpenSearch status through when the request fails', async () => {
    const { handler } = registerRoutes()['POST /api/tasks/{taskId}/cancel'];
    const request = jest
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('forbidden'), { statusCode: 403, meta: { statusCode: 403 } })
      );
    const response = makeErrorResponse();

    await handler(makeCancelContext(request), { params: { taskId: 'n1:5' } }, response);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: { message: QUERY_INSIGHTS_CANCEL_DENIED_MESSAGE },
    });
  });

  it('hides the user of a denied cancel', async () => {
    const { handler } = registerRoutes()['POST /api/tasks/{taskId}/cancel'];
    const request = jest.fn().mockRejectedValue(createResponseError(403, securityBody));
    const response = makeErrorResponse();

    await handler(makeCancelContext(request), { params: { taskId: 'n1:5' } }, response);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: { message: QUERY_INSIGHTS_CANCEL_DENIED_MESSAGE },
    });
    expect(JSON.stringify(response.customError.mock.calls)).not.toContain('User [');
  });
});

describe('top queries routes', () => {
  it.each(['latency', 'cpu', 'memory'])(
    'default verbose to true for /api/top_queries/%s like the OpenSearch API',
    (metric) => {
      const { config } = registerRoutes()[`GET /api/top_queries/${metric}`];
      expect(config.validate.query.validate({ from: 'a', to: 'b' }).verbose).toBe(true);
      expect(config.validate.query.validate({ from: 'a', to: 'b', verbose: 'false' }).verbose).toBe(
        false
      );
    }
  );

  it('builds the request with verbose when the caller omits it', async () => {
    const { config, handler } = registerRoutes()['GET /api/top_queries/latency'];
    const { context, localCall } = makeContext();
    localCall.mockResolvedValue({ top_queries: [] });
    const query = config.validate.query.validate({ from: 'a', to: 'b' });

    await handler(context, { query }, makeErrorResponse());

    expect(localCall).toHaveBeenCalledWith(
      'queryInsights.getTopNQueriesLatency',
      expect.objectContaining({ from: 'a', to: 'b', verbose: true })
    );
  });
});

describe('GET /api/live_queries request to OpenSearch', () => {
  // The group comes from the page URL, so it can hold any character.
  const wlmGroupId = 'search group & co?/#1+=%';
  // The URL of each request, as OpenSearch receives it.
  const requestUrls: string[] = [];
  let server: Server;
  let client: any;

  beforeAll(async () => {
    server = createServer((req, res) => {
      requestUrls.push(req.url ?? '');
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ live_queries: [] }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    // The legacy client the local and data source paths use, with this plugin's actions.
    client = new LegacyClient({
      host: `http://127.0.0.1:${port}`,
      plugins: [QueryInsightsPlugin],
      keepAlive: false,
    });
  });

  afterAll(async () => {
    client.close();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    requestUrls.length = 0;
  });

  // Calls an action by its name, as both legacy clients do.
  const callAPI = (endpoint: string, params: Record<string, unknown>) => {
    const [namespace, action] = endpoint.split('.');
    return client[namespace][action](params);
  };

  it.each([
    ['the local cluster', false, {}],
    ['a data source', true, { dataSourceId }],
  ])(
    'sends the workload group as its own parameter to %s',
    async (_target, dataSourceEnabled, query) => {
      const context = createContext(jest.fn(callAPI), jest.fn(callAPI));
      const response = await callRoute('GET /api/live_queries', context, dataSourceEnabled, {
        ...query,
        wlmGroupId,
        use_finished_cache: true,
      });

      expect(requestUrls).toHaveLength(1);
      const url = new URL(requestUrls[0], 'http://127.0.0.1');
      expect(url.pathname).toBe('/_insights/live_queries');
      expect([...url.searchParams.entries()].sort()).toEqual([
        ['use_finished_cache', 'true'],
        ['verbose', 'true'],
        ['wlmGroupId', wlmGroupId],
      ]);
      expect(response.ok).toHaveBeenCalledWith({
        body: { ok: true, response: { live_queries: [] } },
      });
    }
  );
});
