/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppMountParameters, CoreStart } from 'opensearch-dashboards/public';
import {
  DataSourceManagementPluginSetup,
  DataSourceViewConfig,
} from 'src/plugins/data_source_management/public';
import '@testing-library/jest-dom';
import { retrieveLiveQueries } from '../../../common/utils/QueryUtils';
import { LiveSearchQueryResponse } from '../../../types/types';
import { QueryInsightsDashboardsPluginStartDependencies } from '../../types';
import { DataSourceContext } from '../TopNQueries/TopNQueries';
import { getDataSourceFromUrl } from '../../utils/datasource-utils';
import TaskDetail from './TaskDetail';

jest.mock('../../../common/utils/QueryUtils', () => ({
  retrieveLiveQueries: jest.fn(),
}));

const QUERY_INSIGHTS_DENIED = "You don't have permission to view Query Insights data.";
const FINISHED_QUERIES_DENIED = "You don't have permission to view finished queries.";

const makeCore = (): CoreStart =>
  ({
    chrome: { setBreadcrumbs: jest.fn() },
    http: { post: jest.fn() },
    savedObjects: { client: {} },
    uiSettings: { get: jest.fn().mockReturnValue(false) },
  }) as unknown as CoreStart;

const liveTask = {
  id: 'live-task:1',
  status: 'running',
  start_time: 1640995200000,
  total_latency_millis: 500,
  total_cpu_nanos: 1000000,
  total_memory_bytes: 2048,
  coordinator_task: {
    task_id: 'live-task:1',
    node_id: 'node-a',
    description: 'source[{"query":{"match_all":{}}}]',
    cpu_nanos: 1000000,
    memory_bytes: 2048,
  },
  shard_tasks: [],
};

const finishedTask = {
  id: 'finished-task:1',
  timestamp: 1640995200000,
  measurements: {
    cpu: { number: 1000000 },
    memory: { number: 2048 },
  },
  total_shards: 1,
  node_id: 'node-a',
  search_type: 'query_then_fetch',
  indices: ['test-index'],
  task_resource_usages: [],
  status: 'completed',
  top_n_id: 'top-n-query:1',
};

const liveTaskResponse = {
  ok: true,
  response: { live_queries: [liveTask], finished_queries: [] },
} as unknown as LiveSearchQueryResponse;

interface DataSourceMenuProps {
  componentConfig: DataSourceViewConfig;
}

// Renders the page of `taskId`. A given `DataSourceMenu` stands in for the MDS picker.
const taskDetailWithDataSource = (
  core: CoreStart,
  dataSourceId: string,
  taskId: string,
  DataSourceMenu?: React.ComponentType<DataSourceMenuProps>
) => (
  <MemoryRouter initialEntries={[`/task-detail?taskId=${encodeURIComponent(taskId)}`]}>
    <DataSourceContext.Provider
      value={{
        dataSource: { id: dataSourceId, label: dataSourceId },
        setDataSource: jest.fn(),
      }}
    >
      <TaskDetail
        core={core}
        depsStart={
          {
            dataSource: { dataSourceEnabled: !!DataSourceMenu },
          } as unknown as QueryInsightsDashboardsPluginStartDependencies
        }
        params={{ setHeaderActionMenu: jest.fn() } as unknown as AppMountParameters}
        dataSourceManagement={
          DataSourceMenu &&
          ({
            ui: { getDataSourceMenu: () => DataSourceMenu },
          } as unknown as DataSourceManagementPluginSetup)
        }
      />
    </DataSourceContext.Provider>
  </MemoryRouter>
);

const createDeferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
};

// Applies a change, such as settling a pending request, and flushes the resulting updates.
const settle = async (change: () => void) => {
  await act(async () => {
    change();
    await Promise.resolve();
  });
};

const finishedQueriesFlags = () =>
  (retrieveLiveQueries as jest.Mock).mock.calls.map(([, , , useFinishedCache]) => useFinishedCache);

describe('TaskDetail', () => {
  // The MDS picker writes the reported data source to the URL.
  afterEach(() => window.history.replaceState({}, '', '/'));

  it.each([
    [
      'a live task',
      liveTask.id,
      { live_queries: [liveTask] },
      'Task Summary',
      'Kill Query',
      'View Top N',
    ],
    [
      'a completed task',
      finishedTask.id,
      { live_queries: [], finished_queries: [finishedTask] },
      'Task Summary (Completed)',
      'View Top N',
      'Kill Query',
    ],
  ])(
    'renders %s when the user has permission',
    async (_case, taskId, response, heading, action, otherAction) => {
      (retrieveLiveQueries as jest.Mock).mockResolvedValue({ ok: true, response });

      render(taskDetailWithDataSource(makeCore(), 'source-a', taskId));

      expect(await screen.findByRole('heading', { level: 2, name: heading })).toBeInTheDocument();
      expect(screen.getByText(action)).toBeInTheDocument();
      expect(screen.queryByText(otherAction)).not.toBeInTheDocument();
      expect(screen.queryByText('Task not found')).not.toBeInTheDocument();
    }
  );

  it('preserves the not-found state for an authorized empty response', async () => {
    (retrieveLiveQueries as jest.Mock).mockResolvedValue({
      ok: true,
      response: { live_queries: [], finished_queries: [] },
    });

    render(taskDetailWithDataSource(makeCore(), 'source-a', 'missing-task'));

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Task not found' })
    ).toBeInTheDocument();
    expect(screen.queryByText(QUERY_INSIGHTS_DENIED)).not.toBeInTheDocument();
  });

  it('shows an access-denied message instead of task not found for a forbidden response', async () => {
    (retrieveLiveQueries as jest.Mock).mockRejectedValue({ statusCode: 403 });

    render(taskDetailWithDataSource(makeCore(), 'source-a', 'restricted-task'));

    expect(
      await screen.findByRole('heading', { level: 2, name: QUERY_INSIGHTS_DENIED })
    ).toBeInTheDocument();
    expect(screen.queryByText('Task not found')).not.toBeInTheDocument();
    // The request without finished queries was forbidden too.
    expect(finishedQueriesFlags()).toEqual([true, false]);
    expect(screen.queryByText(FINISHED_QUERIES_DENIED)).not.toBeInTheDocument();
  });

  it('shows a live task when only finished queries are forbidden', async () => {
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockImplementation(
      (_core, _dataSourceId, _wlmGroupId, useFinishedCache) =>
        useFinishedCache ? Promise.reject({ statusCode: 403 }) : Promise.resolve(liveTaskResponse)
    );

    render(taskDetailWithDataSource(makeCore(), 'source-a', liveTask.id));

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Task Summary' })
    ).toBeInTheDocument();
    expect(screen.getByText(FINISHED_QUERIES_DENIED)).toBeInTheDocument();
    expect(screen.queryByText(QUERY_INSIGHTS_DENIED)).not.toBeInTheDocument();
    expect(finishedQueriesFlags()).toEqual([true, false]);
  });

  it('ignores a forbidden response from a previously selected data source', async () => {
    const sourceARequest = createDeferred<LiveSearchQueryResponse>();
    const sourceBRequest = createDeferred<LiveSearchQueryResponse>();
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockImplementation(
      (_core, dataSourceId) =>
        dataSourceId === 'source-a' ? sourceARequest.promise : sourceBRequest.promise
    );

    const core = makeCore();
    const { rerender } = render(taskDetailWithDataSource(core, 'source-a', liveTask.id));
    await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(1));
    rerender(taskDetailWithDataSource(core, 'source-b', liveTask.id));
    await waitFor(() =>
      expect(retrieveLiveQueries).toHaveBeenCalledWith(core, 'source-b', undefined, true)
    );

    await settle(() => sourceARequest.reject({ statusCode: 403 }));
    expect(screen.queryByText(QUERY_INSIGHTS_DENIED)).not.toBeInTheDocument();
    expect(retrieveLiveQueries).not.toHaveBeenCalledWith(core, 'source-a', undefined, false);

    await settle(() => sourceBRequest.resolve(liveTaskResponse));
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Task Summary' })
    ).toBeInTheDocument();
  });

  it.each([
    ['as it initializes', '/'],
    // After browser Back, the URL can still name the data source that was selected before.
    [
      'while the URL names another',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-x', label: 'Source X' }))}`,
    ],
  ])(
    'keeps the task request when the picker reports the shown data source %s',
    async (_case, url) => {
      window.history.replaceState({}, '', url);
      const taskRequest = createDeferred<LiveSearchQueryResponse>();
      (retrieveLiveQueries as jest.Mock).mockReturnValue(taskRequest.promise);
      let reportShownDataSource = () => undefined;
      // Like DataSourceView, report the shown data source after the page has requested the task.
      const LoadingDataSourceView = ({ componentConfig }: DataSourceMenuProps) => {
        reportShownDataSource = () =>
          componentConfig.onSelectedDataSources?.(componentConfig.activeOption);
        return null;
      };
      const core = makeCore();

      render(taskDetailWithDataSource(core, 'source-y', liveTask.id, LoadingDataSourceView));
      await waitFor(() =>
        expect(retrieveLiveQueries).toHaveBeenCalledWith(core, 'source-y', undefined, true)
      );
      act(() => reportShownDataSource());
      await settle(() => taskRequest.resolve(liveTaskResponse));

      expect(
        await screen.findByRole('heading', { level: 2, name: 'Task Summary' })
      ).toBeInTheDocument();
      expect(retrieveLiveQueries).toHaveBeenCalledTimes(1);
      expect(getDataSourceFromUrl().id).toBe('source-y');
    }
  );
});
