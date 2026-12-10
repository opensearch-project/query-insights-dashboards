/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { schema } from '@osd/config-schema';
import { IRouter, Logger, OpenSearchDashboardsResponseFactory } from '../../../../src/core/server';
import {
  EXPORTER_TYPE,
  QUERY_INSIGHTS_ACCESS_DENIED_TITLE,
  QUERY_INSIGHTS_CANCEL_DENIED_MESSAGE,
  QUERY_INSIGHTS_CANCEL_FAILED_MESSAGE,
  QUERY_INSIGHTS_REQUEST_FAILED_MESSAGE,
  QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE,
  QUERY_INSIGHTS_SETTINGS_REQUEST_FAILED_MESSAGE,
  QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE,
  QUERY_INSIGHTS_SETTINGS_UPDATE_FAILED_MESSAGE,
} from '../../common/constants';
import {
  getErrorMessage,
  getErrorStatusCode,
  getMissingPermissions,
  isFailedResponse,
  isForbiddenError,
  isSecurityExceptionError,
} from '../../common/utils/ErrorUtils';
import { getTaskCancelFailure } from './taskCancelUtils';

const queryInsightsErrorResponse = (
  response: OpenSearchDashboardsResponseFactory,
  logger: Logger,
  operation: string,
  error: unknown,
  accessDeniedMessage = QUERY_INSIGHTS_ACCESS_DENIED_TITLE,
  requestFailedMessage = QUERY_INSIGHTS_REQUEST_FAILED_MESSAGE
) => {
  const statusCode = getErrorStatusCode(error);
  const forbidden = isForbiddenError(error);
  const securityException = isSecurityExceptionError(error);
  const responseStatusCode = forbidden ? 403 : (statusCode ?? 500);
  const errorMessage = getErrorMessage(error);
  const missingPermissions = getMissingPermissions(error);

  logger.error(
    forbidden || securityException
      ? `${operation}: security request failed with status ${responseStatusCode}${
          missingPermissions ? ` (missing permissions [${missingPermissions}])` : ''
        }`
      : `${operation}: ${errorMessage ?? 'Unknown error'}`
  );

  return response.customError({
    statusCode: responseStatusCode,
    body: {
      message: forbidden
        ? accessDeniedMessage
        : securityException
          ? requestFailedMessage
          : (errorMessage ?? 'Internal server error'),
    },
  });
};

const queryInsightsResponse = (
  response: OpenSearchDashboardsResponseFactory,
  logger: Logger,
  operation: string,
  result: unknown,
  accessDeniedMessage = QUERY_INSIGHTS_ACCESS_DENIED_TITLE,
  requestFailedMessage = QUERY_INSIGHTS_REQUEST_FAILED_MESSAGE
) =>
  isFailedResponse(result)
    ? queryInsightsErrorResponse(
        response,
        logger,
        operation,
        result,
        accessDeniedMessage,
        requestFailedMessage
      )
    : response.ok({
        body: {
          ok: true,
          response: result,
        },
      });

export function defineRoutes(router: IRouter, dataSourceEnabled: boolean, logger: Logger) {
  router.get(
    {
      path: '/api/top_queries',
      validate: {
        query: schema.object({
          dataSourceId: schema.maybe(schema.string()),
        }),
      },
    },
    async (context, request, response) => {
      try {
        if (!dataSourceEnabled || !request.query?.dataSourceId) {
          const client =
            context.queryInsights_plugin.queryInsightsClient.asScoped(request).callAsCurrentUser;
          const res = await client('queryInsights.getTopNQueries');
          return queryInsightsResponse(response, logger, 'Unable to get top queries', res);
        } else {
          const client = context.dataSource.opensearch.legacy.getClient(
            request.query?.dataSourceId
          );
          const res = await client.callAPI('queryInsights.getTopNQueries', {});
          return queryInsightsResponse(response, logger, 'Unable to get top queries', res);
        }
      } catch (error) {
        return queryInsightsErrorResponse(response, logger, 'Unable to get top queries', error);
      }
    }
  );

  router.get(
    {
      path: '/api/top_queries/latency',
      validate: {
        query: schema.object({
          from: schema.maybe(schema.string({ defaultValue: '' })),
          to: schema.maybe(schema.string({ defaultValue: '' })),
          id: schema.maybe(schema.string({ defaultValue: '' })),
          dataSourceId: schema.maybe(schema.string()),
          verbose: schema.boolean({ defaultValue: true }),
        }),
      },
    },
    async (context, request, response) => {
      try {
        const { from, to, id, verbose } = request.query;
        const params = { from, to, id, verbose };
        if (!dataSourceEnabled || !request.query?.dataSourceId) {
          const client =
            context.queryInsights_plugin.queryInsightsClient.asScoped(request).callAsCurrentUser;
          const res =
            id != null
              ? await client('queryInsights.getTopNQueriesLatencyForId', params)
              : await client('queryInsights.getTopNQueriesLatency', params);
          return queryInsightsResponse(
            response,
            logger,
            'Unable to get top queries (latency)',
            res
          );
        } else {
          const client = context.dataSource.opensearch.legacy.getClient(
            request.query?.dataSourceId
          );
          const res =
            id != null
              ? await client.callAPI('queryInsights.getTopNQueriesLatencyForId', params)
              : await client.callAPI('queryInsights.getTopNQueriesLatency', params);
          return queryInsightsResponse(
            response,
            logger,
            'Unable to get top queries (latency)',
            res
          );
        }
      } catch (error) {
        return queryInsightsErrorResponse(
          response,
          logger,
          'Unable to get top queries (latency)',
          error
        );
      }
    }
  );

  router.get(
    {
      path: '/api/top_queries/cpu',
      validate: {
        query: schema.object({
          from: schema.maybe(schema.string({ defaultValue: '' })),
          to: schema.maybe(schema.string({ defaultValue: '' })),
          id: schema.maybe(schema.string({ defaultValue: '' })),
          dataSourceId: schema.maybe(schema.string()),
          verbose: schema.boolean({ defaultValue: true }),
        }),
      },
    },
    async (context, request, response) => {
      try {
        const { from, to, id, verbose } = request.query;
        const params = { from, to, id, verbose };

        if (!dataSourceEnabled || !request.query?.dataSourceId) {
          const client =
            context.queryInsights_plugin.queryInsightsClient.asScoped(request).callAsCurrentUser;
          const res =
            id != null
              ? await client('queryInsights.getTopNQueriesCpuForId', params)
              : await client('queryInsights.getTopNQueriesCpu', params);
          return queryInsightsResponse(response, logger, 'Unable to get top queries (cpu)', res);
        } else {
          const client = context.dataSource.opensearch.legacy.getClient(
            request.query?.dataSourceId
          );
          const res =
            id != null
              ? await client.callAPI('queryInsights.getTopNQueriesCpuForId', params)
              : await client.callAPI('queryInsights.getTopNQueriesCpu', params);
          return queryInsightsResponse(response, logger, 'Unable to get top queries (cpu)', res);
        }
      } catch (error) {
        return queryInsightsErrorResponse(
          response,
          logger,
          'Unable to get top queries (cpu)',
          error
        );
      }
    }
  );

  router.get(
    {
      path: '/api/top_queries/memory',
      validate: {
        query: schema.object({
          from: schema.maybe(schema.string({ defaultValue: '' })),
          to: schema.maybe(schema.string({ defaultValue: '' })),
          id: schema.maybe(schema.string({ defaultValue: '' })),
          dataSourceId: schema.maybe(schema.string()),
          verbose: schema.boolean({ defaultValue: true }),
        }),
      },
    },
    async (context, request, response) => {
      try {
        const { from, to, id, verbose } = request.query;
        const params = { from, to, id, verbose };
        if (!dataSourceEnabled || !request.query?.dataSourceId) {
          const client =
            context.queryInsights_plugin.queryInsightsClient.asScoped(request).callAsCurrentUser;
          const res =
            id != null
              ? await client('queryInsights.getTopNQueriesMemoryForId', params)
              : await client('queryInsights.getTopNQueriesMemory', params);
          return queryInsightsResponse(response, logger, 'Unable to get top queries (memory)', res);
        } else {
          const client = context.dataSource.opensearch.legacy.getClient(
            request.query?.dataSourceId
          );
          const res =
            id != null
              ? await client.callAPI('queryInsights.getTopNQueriesMemoryForId', params)
              : await client.callAPI('queryInsights.getTopNQueriesMemory', params);
          return queryInsightsResponse(response, logger, 'Unable to get top queries (memory)', res);
        }
      } catch (error) {
        return queryInsightsErrorResponse(
          response,
          logger,
          'Unable to get top queries (memory)',
          error
        );
      }
    }
  );

  router.get(
    {
      path: '/api/settings',
      validate: {
        query: schema.object({
          dataSourceId: schema.maybe(schema.string()),
        }),
      },
    },
    async (context, request, response) => {
      try {
        if (!dataSourceEnabled || !request.query?.dataSourceId) {
          const client =
            context.queryInsights_plugin.queryInsightsClient.asScoped(request).callAsCurrentUser;
          const res = await client('queryInsights.getSettings', { include_defaults: true });
          return queryInsightsResponse(
            response,
            logger,
            'Unable to get Query Insights settings',
            res,
            QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE,
            QUERY_INSIGHTS_SETTINGS_REQUEST_FAILED_MESSAGE
          );
        } else {
          const client = context.dataSource.opensearch.legacy.getClient(
            request.query?.dataSourceId
          );
          const res = await client.callAPI('queryInsights.getSettings', { include_defaults: true });
          return queryInsightsResponse(
            response,
            logger,
            'Unable to get Query Insights settings',
            res,
            QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE,
            QUERY_INSIGHTS_SETTINGS_REQUEST_FAILED_MESSAGE
          );
        }
      } catch (error) {
        return queryInsightsErrorResponse(
          response,
          logger,
          'Unable to get Query Insights settings',
          error,
          QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE,
          QUERY_INSIGHTS_SETTINGS_REQUEST_FAILED_MESSAGE
        );
      }
    }
  );

  router.put(
    {
      path: '/api/update_settings',
      validate: {
        query: schema.object({
          metric: schema.maybe(schema.string({ defaultValue: '' })),
          enabled: schema.maybe(schema.boolean({ defaultValue: false })),
          top_n_size: schema.maybe(schema.string({ defaultValue: '' })),
          window_size: schema.maybe(schema.string({ defaultValue: '' })),
          exporterType: schema.maybe(schema.string({ defaultValue: '' })),
          group_by: schema.maybe(schema.string({ defaultValue: '' })),
          dataSourceId: schema.maybe(schema.string()),
          delete_after_days: schema.maybe(schema.string({ defaultValue: '' })),
          remote_enabled: schema.maybe(schema.boolean({ defaultValue: false })),
          remote_repository: schema.maybe(schema.string({ defaultValue: '' })),
          remote_path: schema.maybe(schema.string({ defaultValue: '' })),
        }),
      },
    },
    async (context, request, response) => {
      try {
        const query = request.query;
        // Write only the settings the request carries. A cluster rejects the whole update when
        // one key is unknown to it, so a setting the user did not change must not be sent.
        // Older clusters, for example, do not have the remote exporter settings.
        const persistent: Record<string, string | boolean | null> = {};
        if (query.metric) {
          const metricPrefix = `search.insights.top_queries.${query.metric}`;
          if (query.enabled !== undefined) {
            persistent[`${metricPrefix}.enabled`] = query.enabled;
          }
          if (query.top_n_size) {
            persistent[`${metricPrefix}.top_n_size`] = query.top_n_size;
          }
          if (query.window_size) {
            persistent[`${metricPrefix}.window_size`] = query.window_size;
          }
        }
        if (query.group_by) {
          persistent['search.insights.top_queries.grouping.group_by'] = query.group_by;
        }
        if (query.delete_after_days) {
          persistent['search.insights.top_queries.exporter.delete_after_days'] =
            query.delete_after_days;
        }
        if (query.exporterType) {
          persistent['search.insights.top_queries.exporter.type'] =
            query.exporterType === EXPORTER_TYPE.localIndex
              ? query.exporterType
              : EXPORTER_TYPE.none;
        }
        if (query.remote_enabled !== undefined) {
          persistent['search.insights.top_queries.exporter.remote.enabled'] = query.remote_enabled;
        }
        if (query.remote_repository) {
          persistent['search.insights.top_queries.exporter.remote.repository'] =
            query.remote_repository;
        }
        if (query.remote_path !== undefined) {
          // A cleared path resets to the default path, which the field shows as its placeholder.
          persistent['search.insights.top_queries.exporter.remote.path'] =
            query.remote_path || null;
        }
        const params = { body: { persistent } };
        if (!dataSourceEnabled || !request.query?.dataSourceId) {
          const client =
            context.queryInsights_plugin.queryInsightsClient.asScoped(request).callAsCurrentUser;
          const res = await client('queryInsights.setSettings', params);
          return queryInsightsResponse(
            response,
            logger,
            'Unable to update Query Insights settings',
            res,
            QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE,
            QUERY_INSIGHTS_SETTINGS_UPDATE_FAILED_MESSAGE
          );
        } else {
          const client = context.dataSource.opensearch.legacy.getClient(
            request.query?.dataSourceId
          );
          const res = await client.callAPI('queryInsights.setSettings', params);
          return queryInsightsResponse(
            response,
            logger,
            'Unable to update Query Insights settings',
            res,
            QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE,
            QUERY_INSIGHTS_SETTINGS_UPDATE_FAILED_MESSAGE
          );
        }
      } catch (error) {
        return queryInsightsErrorResponse(
          response,
          logger,
          'Unable to update Query Insights settings',
          error,
          QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE,
          QUERY_INSIGHTS_SETTINGS_UPDATE_FAILED_MESSAGE
        );
      }
    }
  );
  router.get(
    {
      path: '/api/live_queries',
      validate: {
        query: schema.object({
          dataSourceId: schema.maybe(schema.string()),
          wlmGroupId: schema.maybe(schema.string()),
          use_finished_cache: schema.maybe(schema.boolean()),
        }),
      },
    },
    async (context, request, response) => {
      try {
        const {
          dataSourceId,
          wlmGroupId: wlmGroup,
          use_finished_cache: useFinishedCache,
        } = request.query as {
          dataSourceId?: string;
          wlmGroupId?: string;
          use_finished_cache?: boolean;
        };

        const hasGroup = typeof wlmGroup === 'string' && wlmGroup.trim().length > 0;
        const params: Record<string, any> = { verbose: true };
        if (useFinishedCache) params.use_finished_cache = true;
        if (hasGroup) params.wlmGroupId = wlmGroup;
        let res;

        if (!dataSourceEnabled || !dataSourceId) {
          const client =
            context.queryInsights_plugin.queryInsightsClient.asScoped(request).callAsCurrentUser;
          res = hasGroup
            ? await client('queryInsights.getLiveQueriesWLMGroup', {
                wlmGroupId: wlmGroup,
                ...params,
              })
            : await client('queryInsights.getLiveQueries', params);
        } else {
          const client = context.dataSource.opensearch.legacy.getClient(dataSourceId);
          res = hasGroup
            ? await client.callAPI('queryInsights.getLiveQueriesWLMGroup', {
                wlmGroupId: wlmGroup,
                ...params,
              })
            : await client.callAPI('queryInsights.getLiveQueries', params);
        }

        if (!res) {
          throw new Error('Query Insights service returned an error');
        }

        return queryInsightsResponse(response, logger, 'Unable to get live queries', res);
      } catch (error) {
        return queryInsightsErrorResponse(response, logger, 'Unable to get live queries', error);
      }
    }
  );

  router.post(
    {
      path: '/api/tasks/{taskId}/cancel',
      validate: {
        params: schema.object({
          taskId: schema.string(),
        }),
      },
    },
    async (context, request, response) => {
      try {
        const esClient = context.core.opensearch.client.asCurrentUser;
        const { taskId } = request.params;

        const res = await esClient.transport.request({
          method: 'POST',
          path: `/_tasks/${taskId}/_cancel`,
        });

        if (!res) {
          throw new Error('failed');
        }

        const failure = getTaskCancelFailure(res.body);
        if (failure) {
          return response.customError({
            statusCode: failure.statusCode,
            body: { message: `Failed to cancel task ${taskId}: ${failure.reason}` },
          });
        }

        return response.ok({ body: { ok: true } });
      } catch (error) {
        // Live Queries and Task details show this message. A security exception names the user.
        return queryInsightsErrorResponse(
          response,
          logger,
          'Unable to cancel task',
          error,
          QUERY_INSIGHTS_CANCEL_DENIED_MESSAGE,
          QUERY_INSIGHTS_CANCEL_FAILED_MESSAGE
        );
      }
    }
  );

  router.get(
    {
      path: '/api/cluster/version',
      validate: {},
    },
    async (context, request, response) => {
      try {
        const esClient = context.core.opensearch.client.asCurrentUser;
        const res = await esClient.info();
        const version = res.body?.version?.number;

        return response.ok({
          body: {
            ok: true,
            version,
          },
        });
      } catch (error) {
        return queryInsightsErrorResponse(response, logger, 'Unable to get cluster version', error);
      }
    }
  );

  router.post(
    {
      path: '/api/profiler-proxy',
      validate: {
        body: schema.object({
          method: schema.string({ defaultValue: 'GET' }),
          path: schema.string({ defaultValue: '_search' }),
          body: schema.maybe(schema.string()),
          dataSourceId: schema.maybe(schema.string()),
        }),
      },
    },
    async (context, request, response) => {
      try {
        const { method, path, body, dataSourceId } = request.body;

        const ALLOWED_METHODS = ['GET', 'POST'];
        const normalizedMethod = (method || 'GET').toUpperCase();
        if (!ALLOWED_METHODS.includes(normalizedMethod)) {
          return response.badRequest({ body: 'Invalid HTTP method' });
        }
        if (!path || path.includes('..') || !path.split('?')[0].endsWith('_search')) {
          return response.badRequest({ body: 'Only _search paths are allowed' });
        }

        let parsedBody;
        if (body) {
          try {
            parsedBody = JSON.parse(body);
          } catch (e) {
            return response.badRequest({ body: `Invalid JSON body: ${e}` });
          }
        }

        // OpenSearch supports POST for _search; use POST when body is present to avoid GET-with-body errors
        const effectiveMethod = parsedBody !== undefined ? 'POST' : normalizedMethod;
        const effectivePath = path.startsWith('/') ? path : `/${path}`;

        let result;

        if (!dataSourceEnabled || !dataSourceId) {
          const esClient = context.core.opensearch.client.asCurrentUser;
          const res = await esClient.transport.request({
            method: effectiveMethod,
            path: effectivePath,
            body: parsedBody,
          });
          result = res.body;
        } else {
          const client = context.dataSource.opensearch.legacy.getClient(dataSourceId);
          result = await client.callAPI('transport.request', {
            method: effectiveMethod,
            path: effectivePath,
            body: parsedBody ? JSON.stringify(parsedBody) : undefined,
          });
        }

        return response.ok({ body: JSON.stringify(result, null, 2) });
      } catch (error) {
        logger.error(`Profiler proxy error: ${error.message}`);
        // Extract meaningful message from OpenSearch/DataSource error
        const cause = error.body || error.meta?.body;
        const osError = cause?.error;
        const message = osError
          ? `[${osError.type}] ${osError.reason}`
          : error.message || 'An error occurred while processing the request';
        return response.customError({
          statusCode: error.statusCode || 500,
          body: { message },
        });
      }
    }
  );

  router.get(
    {
      path: '/api/snapshot/repositories',
      validate: {
        query: schema.object({
          dataSourceId: schema.maybe(schema.string()),
        }),
      },
    },
    async (context, request, response) => {
      try {
        if (!dataSourceEnabled || !request.query?.dataSourceId) {
          const client =
            context.queryInsights_plugin.queryInsightsClient.asScoped(request).callAsCurrentUser;
          const res = await client('queryInsights.getSnapshotRepositories');
          return response.ok({ body: { ok: true, response: res } });
        } else {
          const client = context.dataSource.opensearch.legacy.getClient(
            request.query?.dataSourceId
          );
          const res = await client.callAPI('queryInsights.getSnapshotRepositories', {});
          return response.ok({ body: { ok: true, response: res } });
        }
      } catch (error) {
        return queryInsightsErrorResponse(
          response,
          logger,
          'Unable to get snapshot repositories',
          error
        );
      }
    }
  );

  router.get(
    {
      path: '/api/cat/plugins',
      validate: {
        query: schema.object({
          dataSourceId: schema.maybe(schema.string()),
        }),
      },
    },
    async (context, request, response) => {
      try {
        if (!dataSourceEnabled || !request.query?.dataSourceId) {
          const client =
            context.queryInsights_plugin.queryInsightsClient.asScoped(request).callAsCurrentUser;
          const res = await client('queryInsights.getCatPlugins');
          return response.ok({ body: { ok: true, response: res } });
        } else {
          const client = context.dataSource.opensearch.legacy.getClient(
            request.query?.dataSourceId
          );
          const res = await client.callAPI('queryInsights.getCatPlugins', {});
          return response.ok({ body: { ok: true, response: res } });
        }
      } catch (error) {
        return queryInsightsErrorResponse(response, logger, 'Unable to get cat plugins', error);
      }
    }
  );

  router.get(
    {
      path: '/api/_plugins/_security/health',
      validate: {
        query: schema.object({
          dataSourceId: schema.maybe(schema.string()),
        }),
      },
    },
    async (context, request, response) => {
      // The /_plugins/_security/health response shape:
      //   { message: string|null, mode: 'strict'|'disabled'|..., status: 'UP'|'DOWN' }
      // The plugin is "available" only when we have positive evidence:
      //   - explicit status UP, or
      //   - status absent but mode is a non-disabled string
      // Empty / non-object responses (proxy returns 200 with no JSON, etc.) are
      // treated as unavailable to avoid masking misconfigurations.
      const isHealthBodyAvailable = (body: any): boolean => {
        if (!body || typeof body !== 'object') return false;
        const mode = typeof body.mode === 'string' ? body.mode.toLowerCase() : undefined;
        const status = typeof body.status === 'string' ? body.status.toUpperCase() : undefined;
        if (mode === 'disabled') return false;
        if (status === 'UP') return true;
        if (status) return false;
        return mode !== undefined;
      };

      try {
        let res: any;
        if (!dataSourceEnabled || !request.query?.dataSourceId) {
          const client =
            context.queryInsights_plugin.queryInsightsClient.asScoped(request).callAsCurrentUser;
          res = await client('queryInsights.getSecurityHealth');
        } else {
          const client = context.dataSource.opensearch.legacy.getClient(
            request.query?.dataSourceId
          );
          res = await client.callAPI('queryInsights.getSecurityHealth', {});
        }
        return response.ok({
          body: { ok: true, available: isHealthBodyAvailable(res), response: res },
        });
      } catch (error) {
        // 401/403 indicates the Security plugin is intercepting the request, so it is active.
        // 400/404 means OpenSearch has no handler registered for this URI — the plugin is
        // not installed or disabled. 503 typically means the plugin is installed but
        // hasn't initialized (e.g. strict mode without securityconfig loaded).
        const statusCode = error?.meta?.statusCode ?? error?.statusCode ?? error?.status;
        if (statusCode === 401 || statusCode === 403) {
          return response.ok({ body: { ok: true, available: true } });
        }
        if (statusCode === 400 || statusCode === 404 || statusCode === 503) {
          return response.ok({ body: { ok: true, available: false } });
        }
        // Some upstream errors carry the plugin's health body even on non-2xx; if so,
        // classify based on body contents rather than only the status code.
        const errorBody = error?.body ?? error?.meta?.body;
        const hasHealthFields =
          errorBody &&
          typeof errorBody === 'object' &&
          (typeof errorBody.mode === 'string' || typeof errorBody.status === 'string');
        if (hasHealthFields) {
          return response.ok({
            body: { ok: true, available: isHealthBodyAvailable(errorBody), response: errorBody },
          });
        }
        return response.ok({
          body: {
            ok: false,
            error: isSecurityExceptionError(error)
              ? QUERY_INSIGHTS_REQUEST_FAILED_MESSAGE
              : (error?.message ?? String(error)),
          },
        });
      }
    }
  );

  router.delete(
    {
      path: '/api/snapshot/repository/{repository}',
      validate: {
        params: schema.object({
          repository: schema.string(),
        }),
        query: schema.object({
          dataSourceId: schema.maybe(schema.string()),
        }),
      },
    },
    async (context, request, response) => {
      try {
        const params = { repository: request.params.repository };
        if (!dataSourceEnabled || !request.query?.dataSourceId) {
          const client =
            context.queryInsights_plugin.queryInsightsClient.asScoped(request).callAsCurrentUser;
          const res = await client('queryInsights.deleteSnapshotRepository', params);
          return response.ok({ body: { ok: true, response: res } });
        } else {
          const client = context.dataSource.opensearch.legacy.getClient(
            request.query?.dataSourceId
          );
          const res = await client.callAPI('queryInsights.deleteSnapshotRepository', params);
          return response.ok({ body: { ok: true, response: res } });
        }
      } catch (error) {
        console.error('Unable to delete snapshot repository: ', error?.message);
        return response.customError({
          statusCode: error.statusCode ?? 500,
          body: { message: error.message || 'Internal server error' },
        });
      }
    }
  );

  router.put(
    {
      path: '/api/snapshot/repository',
      validate: {
        query: schema.object({
          dataSourceId: schema.maybe(schema.string()),
        }),
        body: schema.object({
          repository: schema.string(),
          type: schema.string(),
          settings: schema.object({}, { unknowns: 'allow' }),
        }),
      },
    },
    async (context, request, response) => {
      try {
        const { repository, type, settings } = request.body;
        const params = {
          repository,
          body: { type, settings },
        };
        if (!dataSourceEnabled || !request.query?.dataSourceId) {
          const client =
            context.queryInsights_plugin.queryInsightsClient.asScoped(request).callAsCurrentUser;
          const res = await client('queryInsights.createSnapshotRepository', params);
          return response.ok({ body: { ok: true, response: res } });
        } else {
          const client = context.dataSource.opensearch.legacy.getClient(
            request.query?.dataSourceId
          );
          const res = await client.callAPI('queryInsights.createSnapshotRepository', params);
          return response.ok({ body: { ok: true, response: res } });
        }
      } catch (error) {
        console.error('Unable to create snapshot repository: ', error?.message);
        const errorBody = error.body || error.meta?.body;
        return response.customError({
          statusCode: error.statusCode ?? 500,
          body: {
            message: errorBody
              ? JSON.stringify(errorBody)
              : error.message || 'Internal server error',
          },
        });
      }
    }
  );
}
