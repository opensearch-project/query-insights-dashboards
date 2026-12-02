/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

export const QueryInsightsPlugin = function (Client, config, components) {
  const ca = components.clientAction.factory;
  Client.prototype.queryInsights = components.clientAction.namespaceFactory();
  const queryInsights = Client.prototype.queryInsights.prototype;

  // All top_queries params (type/from/to/id/verbose) are passed as query-string params
  // rather than baked into the `fmt`. The legacy client appends `spec.params` after a `?`;
  // if `fmt` already contained a query string this would produce a malformed `...?a=b?c=d`.
  // Keeping `fmt` a bare path lets the client build one clean query string and, crucially,
  // omit optional params (e.g. `verbose`, unsupported before OpenSearch 3.1) entirely when
  // they are not provided.
  const topQueriesParams = {
    type: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    id: { type: 'string' },
    verbose: { type: 'boolean' },
  };

  queryInsights.getTopNQueries = ca({
    url: {
      fmt: `/_insights/top_queries`,
    },
    method: 'GET',
  });

  queryInsights.getTopNQueriesLatency = ca({
    url: {
      fmt: `/_insights/top_queries`,
    },
    params: topQueriesParams,
    method: 'GET',
  });

  queryInsights.getTopNQueriesCpu = ca({
    url: {
      fmt: `/_insights/top_queries`,
    },
    params: topQueriesParams,
    method: 'GET',
  });

  queryInsights.getTopNQueriesMemory = ca({
    url: {
      fmt: `/_insights/top_queries`,
    },
    params: topQueriesParams,
    method: 'GET',
  });

  queryInsights.getTopNQueriesLatencyForId = ca({
    url: {
      fmt: `/_insights/top_queries`,
    },
    params: topQueriesParams,
    method: 'GET',
  });

  queryInsights.getTopNQueriesCpuForId = ca({
    url: {
      fmt: `/_insights/top_queries`,
    },
    params: topQueriesParams,
    method: 'GET',
  });

  queryInsights.getTopNQueriesMemoryForId = ca({
    url: {
      fmt: `/_insights/top_queries`,
    },
    params: topQueriesParams,
    method: 'GET',
  });

  queryInsights.getSettings = ca({
    url: {
      fmt: `/_cluster/settings`,
      params: {
        include_defaults: {
          type: 'boolean',
        },
      },
    },
    method: 'GET',
  });

  queryInsights.setSettings = ca({
    url: {
      fmt: `/_cluster/settings`,
    },
    method: 'PUT',
    needBody: true,
  });

  queryInsights.getLiveQueries = ca({
    url: {
      fmt: `/_insights/live_queries`,
      params: {
        verbose: { type: 'boolean' },
        use_finished_cache: { type: 'boolean' },
      },
    },
    method: 'GET',
  });

  queryInsights.getLiveQueriesWLMGroup = ca({
    url: {
      fmt: `/_insights/live_queries?wlmGroupId=<%=wlmGroupId%>`,
      req: {
        wlmGroupId: { type: 'string', required: true },
      },
      params: {
        verbose: { type: 'boolean' },
        use_finished_cache: { type: 'boolean' },
      },
    },
    method: 'GET',
  });

  queryInsights.cancelTask = ca({
    url: {
      fmt: `/_tasks/<%=taskId%>/_cancel`,
      req: {
        taskId: {
          type: 'string',
          required: true,
        },
      },
    },
    method: 'POST',
  });

  queryInsights.createSnapshotRepository = ca({
    url: {
      fmt: `/_snapshot/<%=repository%>`,
      req: {
        repository: {
          type: 'string',
          required: true,
        },
      },
    },
    method: 'PUT',
    needBody: true,
  });

  queryInsights.getSnapshotRepositories = ca({
    url: {
      fmt: `/_snapshot/_all`,
    },
    method: 'GET',
  });

  queryInsights.deleteSnapshotRepository = ca({
    url: {
      fmt: `/_snapshot/<%=repository%>`,
      req: {
        repository: {
          type: 'string',
          required: true,
        },
      },
    },
    method: 'DELETE',
  });

  queryInsights.getCatPlugins = ca({
    url: {
      fmt: `/_cat/plugins?format=json`,
    },
    method: 'GET',
  });

  queryInsights.getSecurityHealth = ca({
    url: {
      fmt: `/_plugins/_security/health`,
    },
    method: 'GET',
  });
};
