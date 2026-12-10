/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import QueryDetails from './QueryDetails';
import { MockQueries } from '../../../test/testUtils';
import '@testing-library/jest-dom';
import { Route, Router } from 'react-router-dom';
import { createMemoryHistory, MemoryHistory } from 'history';
import hash from 'object-hash';
import { retrieveQueryById } from '../../../common/utils/QueryUtils';
import { DataSourceContext } from '../TopNQueries/TopNQueries';

jest.mock('echarts-for-react', () => () => <div data-testid="echarts-mock" />);

jest.mock('../../../common/utils/QueryUtils', () => ({
  // Keep the real getOpaqueId so the mock can't drift from production precedence;
  // only retrieveQueryById needs stubbing.
  ...jest.requireActual('../../../common/utils/QueryUtils'),
  retrieveQueryById: jest.fn(),
}));

jest.mock('../../utils/version-utils', () => ({
  getVersionOnce: jest.fn().mockResolvedValue('3.6.0'),
  isVersion33OrHigher: jest.fn().mockReturnValue(true),
  isVersion35OrHigher: jest.fn().mockReturnValue(true),
  isVersion36OrHigher: jest.fn().mockReturnValue(true),
}));

const mockCoreStart = {
  chrome: {
    setBreadcrumbs: jest.fn(),
  },
  uiSettings: {
    get: jest.fn().mockReturnValue(false),
  },
};

const dataSourceMenuMock = jest.fn(() => <div>Mock DataSourceMenu</div>);

const dataSourceManagementMock = {
  ui: {
    getDataSourceMenu: jest.fn().mockReturnValue(dataSourceMenuMock),
  },
};
const mockDataSourceContext = {
  dataSource: { id: 'test', label: 'Test' },
  setDataSource: jest.fn(),
};

const mockQuery = MockQueries()[0];
const queryDetailsPath = (id: string) =>
  `/query-details/?id=${id}&from=2025-01-21T22:30:33.347Z&to=2025-01-22T22:30:33.347Z&verbose=true`;

const accessDeniedTitle = "You don't have permission to view Query Insights data.";

describe('QueryDetails component', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (retrieveQueryById as jest.Mock).mockResolvedValue(mockQuery);
  });

  const renderQueryDetails = (
    history: MemoryHistory = createMemoryHistory({
      initialEntries: [queryDetailsPath(hash(mockQuery.id))],
    })
  ) => {
    return render(
      <Router history={history}>
        <DataSourceContext.Provider value={mockDataSourceContext}>
          <Route path="/query-details">
            <QueryDetails
              core={mockCoreStart}
              depsStart={{ navigation: {} }}
              params={{} as any}
              dataSourceManagement={dataSourceManagementMock}
            />
          </Route>
        </DataSourceContext.Provider>
      </Router>
    );
  };

  it('renders the main components', async () => {
    renderQueryDetails();

    await waitFor(() => {
      expect(screen.getByText('Query details')).toBeInTheDocument();
      expect(screen.getByText('Query')).toBeInTheDocument();
      expect(screen.getByText('Latency')).toBeInTheDocument();
    });
  });

  const getByTestSubj = (container: HTMLElement, id: string) =>
    container.querySelector(`[data-test-subj="${id}"]`);

  it('fetches and displays query data', async () => {
    const { container } = renderQueryDetails();

    await waitFor(() => {
      expect(retrieveQueryById).toHaveBeenCalled();
    });

    const sourceSection = getByTestSubj(container, 'query-details-source-section');
    const latencyChart = getByTestSubj(container, 'query-details-latency-chart');

    expect(sourceSection).toBeInTheDocument();
    expect(latencyChart).toBeInTheDocument();
  });

  it('shows an access-denied message instead of query details for a forbidden response', async () => {
    (retrieveQueryById as jest.Mock).mockRejectedValue({
      statusCode: 403,
      body: { message: '[security_exception] no permissions for top queries' },
    });

    const { container } = renderQueryDetails();

    expect(
      await screen.findByRole('heading', { level: 2, name: accessDeniedTitle })
    ).toBeInTheDocument();
    expect(getByTestSubj(container, 'query-details-source-section')).not.toBeInTheDocument();
  });

  it('ignores a stale forbidden response after navigating to another query', async () => {
    let rejectQueryA: (error: unknown) => void = () => undefined;
    const queryA = new Promise((_resolve, reject) => {
      rejectQueryA = reject;
    });
    (retrieveQueryById as jest.Mock).mockImplementation((_core, _dataSourceId, _from, _to, id) =>
      id === 'query-a' ? queryA : Promise.resolve({ ...mockQuery, id })
    );
    const history = createMemoryHistory({ initialEntries: [queryDetailsPath('query-a')] });
    renderQueryDetails(history);

    await act(async () => history.push(queryDetailsPath('query-b')));
    await act(async () => rejectQueryA({ statusCode: 403 }));

    expect((retrieveQueryById as jest.Mock).mock.calls.map((call) => call[4])).toEqual([
      'query-a',
      'query-b',
    ]);
    expect(screen.queryByText(accessDeniedTitle)).not.toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: 'Latency' }).length).toBeGreaterThan(0);
  });

  it('renders the ECharts latency chart', async () => {
    renderQueryDetails();

    await waitFor(() => {
      expect(screen.getByTestId('echarts-mock')).toBeInTheDocument();
    });
  });

  it('sets breadcrumbs correctly', async () => {
    renderQueryDetails();

    await waitFor(() => {
      expect(mockCoreStart.chrome.setBreadcrumbs).toHaveBeenCalled();
      const breadcrumbs = mockCoreStart.chrome.setBreadcrumbs.mock.calls[0][0];
      expect(breadcrumbs[0].text).toBe('Query insights');
      expect(breadcrumbs[1].text).toContain('Query details:');
    });
  });

  it('shows a PPL query as written, without the profiler', async () => {
    const pplQuery = {
      ...mockQuery,
      query_source: 'PPL',
      query_text: 'source=logs | where status = 500 | stats count() by host',
      source: undefined,
      indices: undefined,
      search_type: undefined,
      total_shards: undefined,
      task_resource_usages: undefined,
      phase_latency_map: undefined,
    };
    (retrieveQueryById as jest.Mock).mockResolvedValue(pplQuery);

    const { container } = renderQueryDetails();

    expect(
      await screen.findByText('source=logs | where status = 500 | stats count() by host')
    ).toBeInTheDocument();
    expect(screen.queryByText('Open in Profiler')).not.toBeInTheDocument();
    // The latency chart shows a search's phases, which a PPL query hasn't got.
    expect(getByTestSubj(container, 'query-details-latency-chart')).not.toBeInTheDocument();
  });

  it('lists the searches a PPL query ran', async () => {
    const search = (timestamp: number, index: string, latencyMillis: number, failed = false) => ({
      timestamp,
      indices: [index],
      total_shards: 1,
      latency_millis: latencyMillis,
      cpu_nanos: 2e6,
      memory_bytes: 1024,
      failed,
    });
    (retrieveQueryById as jest.Mock).mockResolvedValue({
      ...mockQuery,
      query_source: 'PPL',
      query_text: 'source=logs | join left=a right=b ON a.k = b.k [ source=hosts ]',
      source: undefined,
      indices: undefined,
      task_resource_usages: undefined,
      child_searches: {
        count: 2,
        searches: [search(1000, 'logs', 12), search(2000, 'hosts', 345, true)],
      },
    });

    renderQueryDetails();

    const title = await screen.findByText('Searches (2)');
    const panel = title.closest('[data-test-subj="query-details-searches"]') as HTMLElement;
    expect(panel).not.toBeNull();
    expect(within(panel).queryByText(/are listed/)).not.toBeInTheDocument();
    const rows = within(panel).getAllByRole('row').slice(1);
    // Slowest first.
    expect(within(rows[0]).getByText('hosts')).toBeInTheDocument();
    expect(within(rows[0]).getByText('345.00 ms')).toBeInTheDocument();
    expect(within(rows[0]).getByText('2.00 ms')).toBeInTheDocument();
    expect(within(rows[0]).getByText('1 KB')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Failed')).toBeInTheDocument();
    expect(within(rows[1]).getByText('logs')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Completed')).toBeInTheDocument();
  });

  it('says when a PPL query ran more searches than its record lists', async () => {
    (retrieveQueryById as jest.Mock).mockResolvedValue({
      ...mockQuery,
      query_source: 'PPL',
      query_text: 'source=logs | head 5',
      source: undefined,
      indices: undefined,
      task_resource_usages: undefined,
      child_searches: {
        count: 250,
        searches: [
          {
            timestamp: 1000,
            indices: ['logs'],
            total_shards: 1,
            latency_millis: 12,
            cpu_nanos: 2e6,
            memory_bytes: 1024,
            failed: false,
          },
        ],
      },
    });

    renderQueryDetails();

    const title = await screen.findByText('Searches (250)');
    const panel = title.closest('[data-test-subj="query-details-searches"]') as HTMLElement;
    expect(within(panel).getByText(/The first 1 are listed\./)).toBeInTheDocument();
    expect(within(panel).getAllByRole('row').slice(1)).toHaveLength(1);
  });

  it('shows a PPL query that ran no searches', async () => {
    (retrieveQueryById as jest.Mock).mockResolvedValue({
      ...mockQuery,
      query_source: 'PPL',
      query_text: 'source=missing | head 5',
      source: undefined,
      indices: undefined,
      task_resource_usages: undefined,
    });

    renderQueryDetails();

    expect(await screen.findByText('Searches (0)')).toBeInTheDocument();
    expect(screen.getByText('No searches were recorded for this query.')).toBeInTheDocument();
  });

  it('shows no Searches table for a search', async () => {
    const { container } = renderQueryDetails();
    await screen.findByText('Open in Profiler');
    expect(container.querySelector('[data-test-subj="query-details-searches"]')).toBeNull();
  });

  it('shows the coordinator task of a search whose parent is not listed', async () => {
    const [shard, coordinator] = mockQuery.task_resource_usages;
    // A search a PPL query ran while it wasn't recorded is a child of the query's own task.
    (retrieveQueryById as jest.Mock).mockResolvedValue({
      ...mockQuery,
      task_resource_usages: [shard, { ...coordinator, parentTaskId: 4242 }],
    });

    const { container } = renderQueryDetails();

    await screen.findByText('Coordinator Task');
    const panel = container.querySelector(
      '[data-test-subj="query-details-task-resource-usages"]'
    ) as HTMLElement;
    const shardRows = within(panel).getAllByRole('row').slice(1);
    expect(shardRows).toHaveLength(1);
    expect(within(shardRows[0]).getByText(String(shard.taskId))).toBeInTheDocument();
    expect(within(panel).getByText(String(coordinator.taskId))).toBeInTheDocument();
  });

  it('offers the profiler for a search', async () => {
    renderQueryDetails();
    expect(await screen.findByText('Open in Profiler')).toBeInTheDocument();
  });

  it('offers no profiler for a search source cut to the max source length', async () => {
    const cut = '{"query":{"match":{"title":"abc';
    (retrieveQueryById as jest.Mock).mockResolvedValue({
      ...mockQuery,
      source: cut,
      source_truncated: true,
    });

    const { container } = renderQueryDetails();

    await waitFor(() => {
      const code = getByTestSubj(container, 'query-details-source-section')?.querySelector('code');
      expect(code?.textContent).toBe(cut + '\n...');
    });
    expect(screen.queryByText('Open in Profiler')).not.toBeInTheDocument();
  });

  it('shows no source, and no profiler, for a search sent without a body', async () => {
    // As Query Insights 3.0 to 3.4 records it.
    (retrieveQueryById as jest.Mock).mockResolvedValue({ ...mockQuery, source: null });

    const { container } = renderQueryDetails();

    await screen.findByText('Coordinator Task');
    const code = getByTestSubj(container, 'query-details-source-section')?.querySelector('code');
    expect(code?.textContent).toBe('');
    expect(screen.queryByText('Open in Profiler')).not.toBeInTheDocument();
  });

  it('matches snapshot', async () => {
    const { container } = renderQueryDetails();

    await waitFor(() => {
      expect(retrieveQueryById).toHaveBeenCalled();
    });

    const dateElements = container.getElementsByClassName('euiDescriptionList__description');
    Array.from(dateElements).forEach((element) => {
      if (element.textContent?.includes('@')) {
        element.textContent = 'Sep 24, 2021 @ 12:00:00 AM';
      }
    });

    expect(container).toMatchSnapshot();
  });
});
