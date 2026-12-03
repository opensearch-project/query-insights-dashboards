/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { ApiResponse, errors } from '@opensearch-project/opensearch';
import { errors as LegacyErrors } from 'elasticsearch';
import { IRouter, Logger } from '../../../../src/core/server';
import { createDataSourceError } from '../../../../src/plugins/data_source/server/lib/error';
import {
  QUERY_INSIGHTS_ACCESS_DENIED_TITLE,
  QUERY_INSIGHTS_REQUEST_FAILED_MESSAGE,
  QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE,
  QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE,
} from '../../common/constants';
import { defineRoutes } from './index';

// createDataSourceError needs only the saved object error helpers from OSD core. Loading all of
// core is slow and needs TextEncoder, which jsdom does not provide.
jest.mock('../../../../src/core/server', () =>
  jest.requireActual('../../../../src/core/server/saved_objects/service/lib/errors')
);

type Handler = (...args: unknown[]) => Promise<unknown>;

const createRouter = () => {
  const handlers: Record<string, Handler> = {};
  const register = (method: string) =>
    jest.fn((config: { path: string }, handler: Handler) => {
      handlers[`${method} ${config.path}`] = handler;
    });

  return {
    handlers,
    router: {
      get: register('GET'),
      put: register('PUT'),
      post: register('POST'),
      delete: register('DELETE'),
    } as unknown as IRouter,
  };
};

const createResponse = () => ({
  ok: jest.fn(),
  custom: jest.fn(),
  customError: jest.fn(),
});

const createContext = (localCall: jest.Mock, dataSourceCall: jest.Mock) => ({
  queryInsights_plugin: {
    queryInsightsClient: {
      asScoped: jest.fn(() => ({ callAsCurrentUser: localCall })),
    },
  },
  dataSource: {
    opensearch: {
      getClient: jest.fn().mockResolvedValue({
        transport: {
          request: dataSourceCall,
        },
      }),
      legacy: {
        getClient: jest.fn(() => ({
          callAPI: dataSourceCall,
        })),
      },
    },
  },
});

const createErrorBody = (type: string, reason: string, status: number) => ({
  error: {
    root_cause: [{ type, reason }],
    type,
    reason,
  },
  status,
});

// What the opensearch-js client rejects with for an error response.
const createResponseError = (statusCode: number, body: unknown, headers = {}) =>
  new errors.ResponseError({
    body: body as ApiResponse['body'],
    statusCode,
    headers,
    warnings: null,
    meta: {} as ApiResponse['meta'],
  });

const LegacyStatusErrors = LegacyErrors as unknown as Record<
  number,
  new (error: unknown, metadata: { statusCode: number; response?: string }) => Error
>;

// What the legacy client rejects with for an error response. Its message is built from the
// error object in the response body, as in '[type] reason'. The client also keeps the raw
// response text in `response` and the parsed response in `body`.
const createLegacyError = (statusCode: number, body: unknown) =>
  Object.assign(
    new LegacyStatusErrors[statusCode]((body as { error?: unknown } | undefined)?.error, {
      statusCode,
      response: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { body, status: statusCode }
  );

// The data source plugin passes legacy client errors through createDataSourceError, which
// turns a 401 into a 400 because the security plugin logs the user out on any 401
// (OpenSearch-Dashboards#2591).
const createLegacyDataSourceError = (statusCode: number, body: unknown) =>
  createDataSourceError(createLegacyError(statusCode, body));

describe('top queries route errors', () => {
  const loggerError = jest.fn();
  const logger = { error: loggerError } as unknown as Logger;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns a sanitized 403 for a local-cluster security exception', async () => {
    const { handlers, router } = createRouter();
    const localCall = jest.fn().mockRejectedValue({
      statusCode: 403,
      message:
        '[security_exception] no permissions for top queries and User [name=arn:aws:iam::123456789012:role/example]',
    });
    const dataSourceCall = jest.fn();
    const context = createContext(localCall, dataSourceCall);
    const response = createResponse();
    defineRoutes(router, false, logger);

    await handlers['GET /api/top_queries'](context, { query: {} }, response);

    expect(response.ok).not.toHaveBeenCalled();
    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: {
        message: QUERY_INSIGHTS_ACCESS_DENIED_TITLE,
      },
    });
    expect(JSON.stringify(response.customError.mock.calls[0][0])).not.toContain('arn:aws:iam');
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain('arn:aws:iam');
  });

  it('returns a sanitized 403 for a data-source security exception', async () => {
    const { handlers, router } = createRouter();
    const localCall = jest.fn();
    const dataSourceCall = jest.fn().mockRejectedValue({
      statusCode: 403,
      message:
        'Data Source Error: [security_exception] no permissions for top queries and User [name=arn:aws:iam::123456789012:role/example]',
      body: {
        error: {
          type: 'security_exception',
        },
      },
    });
    const context = createContext(localCall, dataSourceCall);
    const response = createResponse();
    defineRoutes(router, true, logger);

    await handlers['GET /api/top_queries/latency'](
      context,
      {
        query: {
          dataSourceId: 'data-source-id',
          from: '',
          to: '',
          id: '',
          verbose: false,
        },
      },
      response
    );

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: {
        message: QUERY_INSIGHTS_ACCESS_DENIED_TITLE,
      },
    });
    expect(JSON.stringify(response.customError.mock.calls[0][0])).not.toContain('arn:aws:iam');
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain('arn:aws:iam');
    expect(context.dataSource.opensearch.legacy.getClient).toHaveBeenCalledWith('data-source-id');
    expect(dataSourceCall).toHaveBeenCalledWith('queryInsights.getTopNQueriesLatencyForId', {
      from: '',
      to: '',
      id: '',
      verbose: false,
    });
  });

  it('normalizes and sanitizes a resolved data-source security failure', async () => {
    const { handlers, router } = createRouter();
    const localCall = jest.fn();
    const dataSourceCall = jest.fn().mockResolvedValue({
      ok: false,
      response:
        'Data Source Error: [security_exception] no permissions for top queries and User [name=arn:aws:iam::123456789012:role/example]',
    });
    const context = createContext(localCall, dataSourceCall);
    const response = createResponse();
    defineRoutes(router, true, logger);

    await handlers['GET /api/top_queries/latency'](
      context,
      {
        query: {
          dataSourceId: 'data-source-id',
          from: '',
          to: '',
          id: '',
          verbose: false,
        },
      },
      response
    );

    expect(response.ok).not.toHaveBeenCalled();
    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: {
        message: QUERY_INSIGHTS_ACCESS_DENIED_TITLE,
      },
    });
    expect(JSON.stringify(response.customError.mock.calls)).not.toContain('arn:aws:iam');
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain('arn:aws:iam');
  });

  it.each([400, 401])(
    'preserves an explicit %i security status without exposing details',
    async (statusCode) => {
      const { handlers, router } = createRouter();
      const localCall = jest.fn().mockRejectedValue({
        statusCode,
        message:
          '[security_exception] authentication failed for User [name=arn:aws:iam::123456789012:role/example]',
        body: {
          error: {
            type: 'security_exception',
          },
        },
      });
      const context = createContext(localCall, jest.fn());
      const response = createResponse();
      defineRoutes(router, false, logger);

      await handlers['GET /api/top_queries'](context, { query: {} }, response);

      expect(response.customError).toHaveBeenCalledWith({
        statusCode,
        body: {
          message: QUERY_INSIGHTS_REQUEST_FAILED_MESSAGE,
        },
      });
      expect(JSON.stringify(response.customError.mock.calls)).not.toContain('arn:aws:iam');
      expect(JSON.stringify(loggerError.mock.calls)).not.toContain('arn:aws:iam');
    }
  );

  it('extracts a nested data-source status and preserves non-authorization errors', async () => {
    const { handlers, router } = createRouter();
    const localCall = jest.fn();
    const dataSourceCall = jest.fn().mockRejectedValue({
      meta: {
        statusCode: 503,
      },
      message: 'Service unavailable',
    });
    const context = createContext(localCall, dataSourceCall);
    const response = createResponse();
    defineRoutes(router, true, logger);

    await handlers['GET /api/top_queries/latency'](
      context,
      {
        query: {
          dataSourceId: 'data-source-id',
          from: '',
          to: '',
          id: '',
          verbose: false,
        },
      },
      response
    );

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 503,
      body: {
        message: 'Service unavailable',
      },
    });
  });

  it.each([
    ['GET /api/live_queries', QUERY_INSIGHTS_ACCESS_DENIED_TITLE],
    ['GET /api/settings', QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE],
    ['PUT /api/update_settings', QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE],
  ])('sanitizes forbidden responses from %s', async (route, expectedMessage) => {
    const { handlers, router } = createRouter();
    const localCall = jest.fn().mockRejectedValue({
      statusCode: 403,
      message:
        '[security_exception] no permissions and User [name=arn:aws:iam::123456789012:role/example]',
    });
    const context = createContext(localCall, jest.fn());
    const response = createResponse();
    defineRoutes(router, false, logger);

    await handlers[route](context, { query: {} }, response);

    expect(response.ok).not.toHaveBeenCalled();
    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: {
        message: expectedMessage,
      },
    });
    expect(JSON.stringify(response.customError.mock.calls)).not.toContain('arn:aws:iam');
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain('arn:aws:iam');
  });

  it('sanitizes a resolved live-query security failure', async () => {
    const { handlers, router } = createRouter();
    const localCall = jest.fn().mockResolvedValue({
      ok: false,
      error:
        '[security_exception] no permissions and User [name=arn:aws:iam::123456789012:role/example]',
    });
    const context = createContext(localCall, jest.fn());
    const response = createResponse();
    defineRoutes(router, false, logger);

    await handlers['GET /api/live_queries'](context, { query: {} }, response);

    expect(response.ok).not.toHaveBeenCalled();
    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: {
        message: QUERY_INSIGHTS_ACCESS_DENIED_TITLE,
      },
    });
    expect(JSON.stringify(response.customError.mock.calls)).not.toContain('arn:aws:iam');
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain('arn:aws:iam');
  });

  it.each([
    ['GET /api/live_queries', QUERY_INSIGHTS_ACCESS_DENIED_TITLE],
    ['GET /api/settings', QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE],
    ['PUT /api/update_settings', QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE],
  ])('sanitizes resolved data-source failures from %s', async (route, expectedMessage) => {
    const { handlers, router } = createRouter();
    const dataSourceCall = jest.fn().mockResolvedValue({
      ok: false,
      response:
        'Data Source Error: [security_exception] no permissions and User [name=arn:aws:iam::123456789012:role/example]',
    });
    const context = createContext(jest.fn(), dataSourceCall);
    const response = createResponse();
    defineRoutes(router, true, logger);

    await handlers[route](
      context,
      {
        query: {
          dataSourceId: 'data-source-id',
        },
      },
      response
    );

    expect(response.ok).not.toHaveBeenCalled();
    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: {
        message: expectedMessage,
      },
    });
    expect(JSON.stringify(response.customError.mock.calls)).not.toContain('arn:aws:iam');
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain('arn:aws:iam');
  });
});

describe('data source top queries authentication errors', () => {
  const loggerError = jest.fn();
  const logger = { error: loggerError } as unknown as Logger;
  const metricQuery = {
    from: '2026-01-01T00:00:00.000Z',
    to: '2026-01-02T00:00:00.000Z',
    verbose: false,
  };
  const topQueriesRoutes: Array<[string, Record<string, unknown>]> = [
    ['GET /api/top_queries', {}],
    ['GET /api/top_queries/latency', metricQuery],
    ['GET /api/top_queries/cpu', metricQuery],
    ['GET /api/top_queries/memory', { ...metricQuery, id: 'query-id', verbose: true }],
  ];
  // Model both data source clients so a route that calls either one sees what the real client
  // would reject with for the same remote response.
  const createRemoteErrorContext = (statusCode: number, body: unknown, headers = {}) => {
    const context = createContext(
      jest.fn(),
      jest.fn().mockRejectedValue(createLegacyDataSourceError(statusCode, body))
    );
    context.dataSource.opensearch.getClient.mockResolvedValue({
      transport: {
        request: jest.fn().mockRejectedValue(createResponseError(statusCode, body, headers)),
      },
    });
    return context;
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    ['GET /api/top_queries', {}, 'queryInsights.getTopNQueries', {}],
    [
      'GET /api/top_queries/latency',
      metricQuery,
      'queryInsights.getTopNQueriesLatency',
      metricQuery,
    ],
    ['GET /api/top_queries/cpu', metricQuery, 'queryInsights.getTopNQueriesCpu', metricQuery],
    [
      'GET /api/top_queries/memory',
      { ...metricQuery, id: 'query-id', verbose: true },
      'queryInsights.getTopNQueriesMemoryForId',
      { ...metricQuery, id: 'query-id', verbose: true },
    ],
  ])('calls the data source legacy client for %s', async (route, query, endpoint, params) => {
    const { handlers, router } = createRouter();
    const dataSourceCall = jest.fn().mockResolvedValue({ top_queries: [] });
    const context = createContext(jest.fn(), dataSourceCall);
    const response = createResponse();
    defineRoutes(router, true, logger);

    await handlers[route](
      context,
      { query: { ...query, dataSourceId: 'data-source-id' } },
      response
    );

    expect(context.dataSource.opensearch.legacy.getClient).toHaveBeenCalledWith('data-source-id');
    expect(dataSourceCall).toHaveBeenCalledWith(endpoint, params);
    expect(response.ok).toHaveBeenCalledWith({
      body: { ok: true, response: { top_queries: [] } },
    });
  });

  it.each(topQueriesRoutes)('maps a remote 401 from %s to a 400', async (route, query) => {
    const { handlers, router } = createRouter();
    const context = createRemoteErrorContext(401, 'Unauthorized', {
      'www-authenticate': 'Basic realm="OpenSearch Security"',
    });
    const response = createResponse();
    defineRoutes(router, true, logger);

    await handlers[route](
      context,
      { query: { ...query, dataSourceId: 'data-source-id' } },
      response
    );

    expect(response.ok).not.toHaveBeenCalled();
    expect(response.customError).toHaveBeenCalledTimes(1);
    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 400,
      body: {
        message: 'Data Source Error: Authentication Exception',
      },
    });
    expect(response.customError).not.toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 401 })
    );
  });

  it('maps a remote 401 security exception to a sanitized 400', async () => {
    const { handlers, router } = createRouter();
    const context = createRemoteErrorContext(
      401,
      createErrorBody('security_exception', 'Authentication finally failed', 401)
    );
    const response = createResponse();
    defineRoutes(router, true, logger);

    await handlers['GET /api/top_queries/latency'](
      context,
      { query: { ...metricQuery, dataSourceId: 'data-source-id' } },
      response
    );

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 400,
      body: {
        message: QUERY_INSIGHTS_REQUEST_FAILED_MESSAGE,
      },
    });
  });

  it.each(topQueriesRoutes)(
    'keeps a remote 403 security exception from %s as a sanitized 403',
    async (route, query) => {
      const { handlers, router } = createRouter();
      const context = createRemoteErrorContext(
        403,
        createErrorBody(
          'security_exception',
          'no permissions for [cluster:admin/opensearch/insights/top_queries] and User [name=alice, backend_roles=[analyst], requestedTenant=null]',
          403
        )
      );
      const response = createResponse();
      defineRoutes(router, true, logger);

      await handlers[route](
        context,
        { query: { ...query, dataSourceId: 'data-source-id' } },
        response
      );

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 403,
        body: {
          message: QUERY_INSIGHTS_ACCESS_DENIED_TITLE,
        },
      });
      expect(JSON.stringify(response.customError.mock.calls)).not.toContain('alice');
      expect(JSON.stringify(loggerError.mock.calls)).not.toContain('alice');
    }
  );

  it.each(topQueriesRoutes)('keeps a local-cluster 401 from %s as a 401', async (route, query) => {
    const { handlers, router } = createRouter();
    const localCall = jest.fn().mockRejectedValue(createLegacyError(401, 'Unauthorized'));
    const context = createContext(localCall, jest.fn());
    const response = createResponse();
    defineRoutes(router, true, logger);

    await handlers[route](context, { query }, response);

    expect(context.dataSource.opensearch.getClient).not.toHaveBeenCalled();
    expect(context.dataSource.opensearch.legacy.getClient).not.toHaveBeenCalled();
    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 401,
      body: {
        message: 'Authentication Exception',
      },
    });
  });
});

describe('settings update cluster blocks', () => {
  const loggerError = jest.fn();
  const logger = { error: loggerError } as unknown as Logger;
  const blockReason = 'blocked by: [FORBIDDEN/6/cluster read-only (api)];';
  const clusterBlockBody = createErrorBody('cluster_block_exception', blockReason, 403);
  const updateQuery = { metric: 'latency', enabled: true, top_n_size: '10', window_size: '5m' };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('passes a local-cluster block through with its 403 status', async () => {
    const { handlers, router } = createRouter();
    const localCall = jest.fn().mockRejectedValue(createLegacyError(403, clusterBlockBody));
    const context = createContext(localCall, jest.fn());
    const response = createResponse();
    defineRoutes(router, false, logger);

    await handlers['PUT /api/update_settings'](context, { query: updateQuery }, response);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: {
        message: `[cluster_block_exception] ${blockReason}`,
      },
    });
    expect(loggerError).toHaveBeenCalledWith(
      `Unable to update Query Insights settings: [cluster_block_exception] ${blockReason}`
    );
  });

  it('passes a data-source block through with its 403 status', async () => {
    const { handlers, router } = createRouter();
    const dataSourceCall = jest
      .fn()
      .mockRejectedValue(createLegacyDataSourceError(403, clusterBlockBody));
    const context = createContext(jest.fn(), dataSourceCall);
    const response = createResponse();
    defineRoutes(router, true, logger);

    await handlers['PUT /api/update_settings'](
      context,
      { query: { ...updateQuery, dataSourceId: 'data-source-id' } },
      response
    );

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: {
        message: `Data Source Error: [cluster_block_exception] ${blockReason}`,
      },
    });
  });

  it('still reports a missing settings permission as access denied', async () => {
    const { handlers, router } = createRouter();
    const localCall = jest
      .fn()
      .mockRejectedValue(
        createLegacyError(
          403,
          createErrorBody(
            'security_exception',
            'no permissions for [cluster:admin/settings/update] and User [name=alice, backend_roles=[], requestedTenant=null]',
            403
          )
        )
      );
    const context = createContext(localCall, jest.fn());
    const response = createResponse();
    defineRoutes(router, false, logger);

    await handlers['PUT /api/update_settings'](context, { query: updateQuery }, response);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: {
        message: QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE,
      },
    });
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain('alice');
  });
});

describe('probe and helper route permission errors', () => {
  const loggerError = jest.fn();
  const logger = { error: loggerError } as unknown as Logger;
  const securityBody = createErrorBody(
    'security_exception',
    'no permissions for [cluster:monitor/state] and User [name=alice, backend_roles=[analyst], requestedTenant=__user__]',
    403
  );
  const unavailableBody = createErrorBody(
    'cluster_manager_not_discovered_exception',
    'no cluster manager',
    503
  );
  let consoleError: jest.SpyInstance;

  // Include the message, stack, and properties of logged errors.
  const serializeCalls = (calls: unknown[][]) =>
    JSON.stringify(calls, (_key, value) =>
      value instanceof Error ? { ...value, message: value.message, stack: value.stack } : value
    );

  // Every client rejects with the given error, so the test covers whichever one the route calls.
  const createRejectingContext = (error: unknown) => ({
    ...createContext(jest.fn().mockRejectedValue(error), jest.fn().mockRejectedValue(error)),
    core: {
      opensearch: {
        client: {
          asCurrentUser: {
            info: jest.fn().mockRejectedValue(error),
          },
        },
      },
    },
  });

  const routes: Array<
    [string, boolean, Record<string, string>, (status: number, body: unknown) => unknown]
  > = [
    ['GET /api/cat/plugins', false, {}, createLegacyError],
    ['GET /api/cat/plugins', true, { dataSourceId: 'data-source-id' }, createLegacyDataSourceError],
    ['GET /api/snapshot/repositories', false, {}, createLegacyError],
    [
      'GET /api/snapshot/repositories',
      true,
      { dataSourceId: 'data-source-id' },
      createLegacyDataSourceError,
    ],
    ['GET /api/cluster/version', false, {}, createResponseError],
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it.each(routes)(
    'sanitizes a security exception from %s (data source enabled: %s)',
    async (route, dataSourceEnabled, query, createError) => {
      const { handlers, router } = createRouter();
      const context = createRejectingContext(createError(403, securityBody));
      const response = createResponse();
      defineRoutes(router, dataSourceEnabled, logger);

      await handlers[route](context, { query }, response);

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 403,
        body: {
          message: QUERY_INSIGHTS_ACCESS_DENIED_TITLE,
        },
      });
      expect(JSON.stringify(response.customError.mock.calls)).not.toContain('alice');
      expect(serializeCalls(loggerError.mock.calls)).not.toContain('alice');
      expect(serializeCalls(consoleError.mock.calls)).not.toContain('alice');
    }
  );

  it.each(routes)(
    'keeps the status of other errors from %s (data source enabled: %s)',
    async (route, dataSourceEnabled, query, createError) => {
      const { handlers, router } = createRouter();
      const error = createError(503, unavailableBody) as Error;
      const context = createRejectingContext(error);
      const response = createResponse();
      defineRoutes(router, dataSourceEnabled, logger);

      await handlers[route](context, { query }, response);

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 503,
        body: {
          message: expect.stringContaining('no cluster manager'),
        },
      });
    }
  );

  it('sanitizes an inconclusive security health failure', async () => {
    const { handlers, router } = createRouter();
    const context = createRejectingContext(
      createLegacyError(500, { ...securityBody, status: 500 })
    );
    const response = createResponse();
    defineRoutes(router, false, logger);

    await handlers['GET /api/_plugins/_security/health'](context, { query: {} }, response);

    expect(response.ok).toHaveBeenCalledWith({
      body: { ok: false, error: QUERY_INSIGHTS_REQUEST_FAILED_MESSAGE },
    });
  });
});

describe('permission error logging', () => {
  const loggerError = jest.fn();
  const logger = { error: loggerError } as unknown as Logger;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('logs the denied actions without the user', async () => {
    const { handlers, router } = createRouter();
    const localCall = jest
      .fn()
      .mockRejectedValue(
        createLegacyError(
          403,
          createErrorBody(
            'security_exception',
            'no permissions for [cluster:admin/opensearch/insights/top_queries] and User [name=alice, backend_roles=[analyst], requestedTenant=null]',
            403
          )
        )
      );
    const context = createContext(localCall, jest.fn());
    const response = createResponse();
    defineRoutes(router, false, logger);

    await handlers['GET /api/top_queries'](context, { query: {} }, response);

    expect(loggerError).toHaveBeenCalledWith(
      'Unable to get top queries: security request failed with status 403 (missing permissions [cluster:admin/opensearch/insights/top_queries])'
    );
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain('alice');
  });

  it('logs only the status when the error names no action', async () => {
    const { handlers, router } = createRouter();
    const localCall = jest.fn().mockRejectedValue({
      statusCode: 403,
      message: '[security_exception] no permissions for live queries and User [name=alice]',
    });
    const context = createContext(localCall, jest.fn());
    const response = createResponse();
    defineRoutes(router, false, logger);

    await handlers['GET /api/live_queries'](context, { query: {} }, response);

    expect(loggerError).toHaveBeenCalledWith(
      'Unable to get live queries: security request failed with status 403'
    );
  });
});

const registerSecurityHealthRoute = (dataSourceEnabled: boolean) => {
  const { handlers, router } = createRouter();
  defineRoutes(router, dataSourceEnabled, {} as Logger);
  return handlers['GET /api/_plugins/_security/health'];
};

const createSecurityHealthContext = () => {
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

describe('GET /api/_plugins/_security/health', () => {
  it('uses the local client when MDS is enabled but no data source is selected', async () => {
    const handler = registerSecurityHealthRoute(true);
    const { context, localCall, dataSourceCall, getClient } = createSecurityHealthContext();
    const response = createResponse();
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
    const { context, localCall, dataSourceCall, getClient } = createSecurityHealthContext();
    const response = createResponse();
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
      const { context, localCall } = createSecurityHealthContext();
      const response = createResponse();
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
      const { context, localCall } = createSecurityHealthContext();
      const response = createResponse();
      localCall.mockRejectedValue({ meta: { statusCode: status } });

      await handler(context, { query: {} }, response);

      expect(response.ok).toHaveBeenCalledWith({
        body: { ok: true, available: true },
      });
    }
  );

  it.each([400, 404, 503])('reports a %s response as unavailable', async (status) => {
    const handler = registerSecurityHealthRoute(false);
    const { context, localCall } = createSecurityHealthContext();
    const response = createResponse();
    localCall.mockRejectedValue({ meta: { statusCode: status } });

    await handler(context, { query: {} }, response);

    expect(response.ok).toHaveBeenCalledWith({
      body: { ok: true, available: false },
    });
  });

  it('classifies a recognizable health body carried by an error', async () => {
    const handler = registerSecurityHealthRoute(false);
    const { context, localCall } = createSecurityHealthContext();
    const response = createResponse();
    const health = { mode: 'strict', status: 'UP' };
    localCall.mockRejectedValue({ meta: { body: health } });

    await handler(context, { query: {} }, response);

    expect(response.ok).toHaveBeenCalledWith({
      body: { ok: true, available: true, response: health },
    });
  });

  it('keeps unexpected errors inconclusive, including generic error bodies', async () => {
    const handler = registerSecurityHealthRoute(false);
    const { context, localCall } = createSecurityHealthContext();
    const response = createResponse();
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
