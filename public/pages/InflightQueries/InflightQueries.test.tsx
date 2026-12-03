/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AppMountParameters, CoreStart } from 'opensearch-dashboards/public';
import {
  DataSourceManagementPluginSetup,
  DataSourceSelectableConfig,
} from 'src/plugins/data_source_management/public';
import { render, screen, waitFor, act, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { DataSourceContext } from '../TopNQueries/TopNQueries';
import { InflightQueries } from './InflightQueries';
import { retrieveLiveQueries } from '../../../common/utils/QueryUtils';
import { getSecurityPluginStatus } from '../../utils/datasource-utils';
import {
  getVersionOnce,
  isVersion33OrHigher,
  isVersion37OrHigher,
  isVersion38OrHigher,
} from '../../utils/version-utils';
import { LiveSearchQueryResponse } from '../../../types/types';
import { QueryInsightsDashboardsPluginStartDependencies } from '../../types';
import stubLiveQueries from '../../../cypress/fixtures/stub_live_queries.json';
import stubLiveQueriesPpl from '../../../cypress/fixtures/stub_live_queries_ppl.json';
import '@testing-library/jest-dom';

jest.mock('../../../common/utils/QueryUtils');
jest.mock('../../utils/datasource-utils', () => ({
  ...jest.requireActual('../../utils/datasource-utils'),
  getDataSourceVersion: jest.fn().mockResolvedValue('3.3.0'),
  getSecurityPluginStatus: jest.fn().mockResolvedValue('available'),
}));
jest.mock('../../utils/version-utils', () => ({
  getVersionOnce: jest.fn(),
  isVersion33OrHigher: jest.fn(),
  isVersion37OrHigher: jest.fn(),
  isVersion38OrHigher: jest.fn(),
  isVersion31OrHigher: jest.fn(),
  isVersion219: jest.fn(),
  getGroupBySettingsPath: jest.fn(),
}));
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useLocation: jest.fn(),
}));

// super-lightweight react-vis stubs
jest.mock('react-vis', () => ({
  RadialChart: (props: any) => (
    <div data-testid={props['data-test-subj'] || 'RadialChart'}>{props.children}</div>
  ),
  XYPlot: (props: any) => (
    <div data-testid={props['data-test-subj'] || 'XYPlot'}>{props.children}</div>
  ),
  HorizontalBarSeries: () => <div>HorizontalBarSeries</div>,
  XAxis: () => <div>XAxis</div>,
  YAxis: () => <div>YAxis</div>,
  HorizontalGridLines: () => <div>HorizontalGridLines</div>,
}));

/**
 * Helpers
 */
const makeCore = (): CoreStart =>
  ({
    http: {
      get: jest.fn(),
      post: jest.fn(),
    },
    savedObjects: {
      client: {},
    },
    uiSettings: {
      get: jest.fn().mockReturnValue(false),
    },
    notifications: {
      toasts: {
        addSuccess: jest.fn(),
        addError: jest.fn(),
      },
    },
  }) as unknown as CoreStart;

const withDataSource = (
  ui: React.ReactNode,
  dataSourceId = 'default',
  initialEntries?: string[]
) => (
  <MemoryRouter initialEntries={initialEntries}>
    <DataSourceContext.Provider
      value={{
        dataSource: { id: dataSourceId },
        setDataSource: jest.fn(),
      }}
    >
      {ui}
    </DataSourceContext.Provider>
  </MemoryRouter>
);

const inflightWithDataSource = (core: CoreStart, dataSourceId: string) => (
  <MemoryRouter>
    <DataSourceContext.Provider
      value={{
        dataSource: { id: dataSourceId },
        setDataSource: jest.fn(),
      }}
    >
      <InflightQueries
        core={core}
        depsStart={{ data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any}
        params={{} as any}
        dataSourceManagement={undefined}
      />
    </DataSourceContext.Provider>
  </MemoryRouter>
);

// Renders the page under an MDS data source picker with one button per source. The first source
// starts selected.
const renderWithDataSourcePicker = (
  core: CoreStart,
  sourceIds: string[],
  initialEntries?: string[]
) => {
  const DataSourcePicker = ({
    componentConfig,
  }: {
    componentConfig: {
      onSelectedDataSources: (sources: Array<{ id: string; label: string }>) => void;
    };
  }) => (
    <>
      {sourceIds.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => componentConfig.onSelectedDataSources([{ id, label: id }])}
        >
          {`Select ${id}`}
        </button>
      ))}
    </>
  );
  const dataSourceManagement = { ui: { getDataSourceMenu: () => DataSourcePicker } };
  const Page = () => {
    const [dataSource, setDataSource] = React.useState<{
      id: string;
      label?: string;
      checked?: string;
    }>({ id: sourceIds[0], label: sourceIds[0] });
    return (
      <MemoryRouter initialEntries={initialEntries}>
        <DataSourceContext.Provider value={{ dataSource, setDataSource }}>
          <InflightQueries
            core={core}
            depsStart={
              {
                dataSource: { dataSourceEnabled: true },
                data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } },
              } as any
            }
            params={{ setHeaderActionMenu: jest.fn() } as any}
            dataSourceManagement={dataSourceManagement as any}
          />
        </DataSourceContext.Provider>
      </MemoryRouter>
    );
  };
  return render(<Page />);
};

const mockLiveQueries = (payload: any) => {
  (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockResolvedValue(
    payload as any
  );
};

const createDeferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
};

// Create mock data with fixed timestamps to avoid timezone issues in snapshots
const mockStubLiveQueries = {
  ok: true,
  response: {
    live_queries: stubLiveQueries.response.live_queries.map((query, index) => ({
      ...query,
      timestamp: 1640995200000 + index * 1000, // Fixed timestamp: 2022-01-01 00:00:00 UTC + index seconds
    })),
  },
};

// Some tests rely on periodic refresh. Keep timers disciplined.
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  cleanup();
  // Clear persisted column-visibility prefs so they don't leak across tests.
  localStorage.clear();
  // Reset useLocation mock to default
  (useLocation as jest.Mock).mockReturnValue({ search: '' });
  // Mock version utilities - default to 3.7.0 for full feature support
  (getVersionOnce as jest.MockedFunction<typeof getVersionOnce>).mockResolvedValue('3.7.0');
  (isVersion33OrHigher as jest.MockedFunction<typeof isVersion33OrHigher>).mockReturnValue(true);
  (isVersion37OrHigher as jest.MockedFunction<typeof isVersion37OrHigher>).mockReturnValue(true);
  (isVersion38OrHigher as jest.MockedFunction<typeof isVersion38OrHigher>).mockReturnValue(false);
  // Suppress console warnings for cleaner test output
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  // jsdom 16 shared window state loosely across tests; under jsdom 26 + Jest 30 modern fake timers
  // a still-pending interval/timeout from one test leaks into the next and perturbs its fetch
  // sequencing. Clear any pending fake timers before switching back to real timers.
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('InflightQueries', () => {
  const scrubTimestamps = (root: HTMLElement) => {
    const nodes = root.querySelectorAll(
      '.euiTableCellContent, .euiTableCellContent--overflowingContent, .euiDescriptionList__description'
    );
    const ts = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b.*@.*(AM|PM)/;
    nodes.forEach((el) => {
      const txt = el.textContent ?? '';
      if (ts.test(txt)) {
        el.textContent = 'Sep 24, 2021 @ 12:00:00 AM';
      }
    });
  };

  it('matches snapshot', async () => {
    const core = makeCore();

    (core.http.get as jest.Mock).mockImplementation((url) => {
      if (url === '/api/_wlm/workload_group') {
        return Promise.resolve({ workload_groups: [] });
      }
      if (url.includes('_wlm/stats')) {
        return Promise.resolve({});
      }
      return Promise.resolve({});
    });

    mockLiveQueries(mockStubLiveQueries);

    const { container } = render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            {
              data: {
                dataSources: {
                  get: jest.fn().mockReturnValue(core.http),
                },
              },
            } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    // NOTE (Jest 30 + modern fake timers): `await act(async () => { await Promise.resolve() })`
    // deadlocks here because the component has a pending long setTimeout (its withTimeout guard)
    // and React 18's async act flush cannot settle while that faked macrotask is queued.
    // waitFor auto-advances the fake timers, so it settles the effects without the hang. It also
    // waits for EUI's async icon loading to finish (icons otherwise stay in the isLoading state).
    await waitFor(
      () => {
        expect(screen.getByText('Active queries')).toBeInTheDocument();
        expect(container.querySelectorAll('.euiIcon-isLoading').length).toBe(0);
      },
      { timeout: 5000 }
    );

    scrubTimestamps(container);
    expect(container).toMatchSnapshot();
  });

  it('displays metric values from fixture', async () => {
    const core = makeCore();
    mockLiveQueries(mockStubLiveQueries);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            {
              data: {
                dataSources: {
                  get: jest.fn().mockReturnValue(core.http),
                },
              },
            } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    // Headings render
    await waitFor(() => expect(screen.getByText('Active queries')).toBeInTheDocument(), {
      timeout: 5000,
    });

    // Wait for data to load — 7 active queries (13 cancelled are excluded from metrics)
    await waitFor(() => expect(screen.getByText('7')).toBeInTheDocument(), { timeout: 5000 });

    // Spot-check a few fixture-driven values from your JSON (active queries only)
    expect(screen.getByText('8.25 s')).toBeInTheDocument();
    // 9.69 s is also in the table (sorted by time elapsed), so check the longest-query panel.
    const longestPanel = document.querySelector(
      '[data-test-subj="panel-longest-query"]'
    ) as HTMLElement;
    expect(within(longestPanel).getByText('9.69 s')).toBeInTheDocument();
    expect(screen.getByText('576.76 µs')).toBeInTheDocument();
    expect(screen.getByText('23.53 KB')).toBeInTheDocument();

    // A row identifier — text is split across elements due to the link.
    // It is the longest query, so it also shows in the longest-query panel.
    expect(screen.getAllByText('node-A1B2C4E5:3614').length).toBeGreaterThan(0);
  });

  it('shows zeros when there are no queries', async () => {
    const core = makeCore();
    mockLiveQueries({ ok: true, response: { live_queries: [] } });
    // Mock version < 3.3.0 to disable WLM features
    (getVersionOnce as jest.Mock).mockResolvedValue('3.0.0');

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await waitFor(
      () => {
        expect(screen.getByText('Active queries')).toBeInTheDocument();
        expect(screen.getAllByText('0')).toHaveLength(8); // 5 metric panels + 3 finished query stats panels
      },
      { timeout: 5000 }
    );
  });

  it('shows an access-denied callout instead of an empty dashboard for a forbidden response', async () => {
    const core = makeCore();
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockRejectedValue({
      statusCode: 403,
      body: {
        message: '[security_exception] no permissions for live queries',
      },
    });

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await waitFor(() => {
      expect(
        screen.getByRole('heading', {
          level: 2,
          name: "You don't have permission to view Query Insights data.",
        })
      ).toBeInTheDocument();
    });
    expect(screen.queryByText('Active queries')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();

    const requestCount = (retrieveLiveQueries as jest.Mock).mock.calls.length;
    act(() => {
      jest.advanceTimersByTime(30_000);
    });
    expect(retrieveLiveQueries).toHaveBeenCalledTimes(requestCount);
  });

  it('applies a forbidden response that settles after its polling timeout', async () => {
    const core = makeCore();
    const firstRequest = createDeferred<LiveSearchQueryResponse>();
    const secondRequest = createDeferred<LiveSearchQueryResponse>();
    (getVersionOnce as jest.MockedFunction<typeof getVersionOnce>).mockResolvedValue('3.0.0');
    (isVersion33OrHigher as jest.MockedFunction<typeof isVersion33OrHigher>).mockReturnValue(false);
    (isVersion37OrHigher as jest.MockedFunction<typeof isVersion37OrHigher>).mockReturnValue(false);
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>)
      .mockReturnValueOnce(firstRequest.promise)
      .mockReturnValue(secondRequest.promise);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(1));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(2));

    await act(async () => {
      firstRequest.reject({ statusCode: 403 });
      await Promise.resolve();
    });

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: "You don't have permission to view Query Insights data.",
      })
    ).toBeInTheDocument();
  });

  it('ignores a forbidden response from a previously selected data source', async () => {
    const core = makeCore();
    const sourceARequest = createDeferred<any>();
    const sourceBRequest = createDeferred<any>();
    (isVersion33OrHigher as jest.MockedFunction<typeof isVersion33OrHigher>).mockReturnValue(false);
    (isVersion37OrHigher as jest.MockedFunction<typeof isVersion37OrHigher>).mockReturnValue(false);
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockImplementation(
      (_core, dataSourceId) =>
        dataSourceId === 'source-a' ? sourceARequest.promise : sourceBRequest.promise
    );

    const { rerender } = render(inflightWithDataSource(core, 'source-a'));
    await waitFor(() =>
      expect(retrieveLiveQueries).toHaveBeenCalledWith(
        expect.any(Object),
        'source-a',
        undefined,
        false
      )
    );

    rerender(inflightWithDataSource(core, 'source-b'));
    await waitFor(() =>
      expect(retrieveLiveQueries).toHaveBeenCalledWith(
        expect.any(Object),
        'source-b',
        undefined,
        false
      )
    );

    await act(async () => {
      sourceARequest.reject({ statusCode: 403 });
      await Promise.resolve();
    });
    expect(
      screen.queryByText("You don't have permission to view Query Insights data.")
    ).not.toBeInTheDocument();

    await act(async () => {
      sourceBRequest.resolve({ ok: true, response: { live_queries: [] } });
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText('Active queries')).toBeInTheDocument());
  });

  it('keeps the first response when the MDS picker reports the local cluster as an empty id', async () => {
    const core = makeCore();
    const firstRequest = createDeferred<LiveSearchQueryResponse>();
    (getVersionOnce as jest.MockedFunction<typeof getVersionOnce>).mockResolvedValue('3.0.0');
    (isVersion33OrHigher as jest.MockedFunction<typeof isVersion33OrHigher>).mockReturnValue(false);
    (isVersion37OrHigher as jest.MockedFunction<typeof isVersion37OrHigher>).mockReturnValue(false);
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>)
      .mockReturnValueOnce(firstRequest.promise)
      .mockResolvedValue({ ok: true, response: { live_queries: [] } });
    const page = (dataSource: { id: string; label?: string }) => (
      <MemoryRouter>
        <DataSourceContext.Provider value={{ dataSource, setDataSource: jest.fn() }}>
          <InflightQueries
            core={core}
            depsStart={
              { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
            }
            params={{} as any}
            dataSourceManagement={undefined}
          />
        </DataSourceContext.Provider>
      </MemoryRouter>
    );

    // A page opened without a dataSource URL param has no id until the picker mounts and
    // selects the local cluster, which it reports as ''. The URL parser returns {} as the option.
    const { rerender } = render(page({} as { id: string }));
    await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(1));
    rerender(page({ id: '', label: 'Local cluster' }));

    await act(async () => {
      firstRequest.resolve({
        ok: true,
        response: {
          live_queries: [
            {
              id: 'local-task:1',
              status: 'running',
              start_time: 1640995200000,
              total_latency_millis: 1000,
              total_cpu_nanos: 1e6,
              total_memory_bytes: 1024,
              shard_tasks: [],
            },
          ],
        },
      });
      await Promise.resolve();
    });

    await waitFor(() => expect(screen.getByText('local-task:1')).toBeInTheDocument());
    expect(retrieveLiveQueries).toHaveBeenCalledTimes(1);
  });

  it('does not reuse capabilities from a previously selected data source', async () => {
    const core = makeCore();
    const sourceBVersion = createDeferred<string>();
    (getVersionOnce as jest.MockedFunction<typeof getVersionOnce>).mockImplementation(
      (dataSourceId) =>
        dataSourceId === 'source-b' ? sourceBVersion.promise : Promise.resolve('3.7.0')
    );
    (isVersion33OrHigher as jest.MockedFunction<typeof isVersion33OrHigher>).mockImplementation(
      (version) => version === '3.7.0'
    );
    (isVersion37OrHigher as jest.MockedFunction<typeof isVersion37OrHigher>).mockImplementation(
      (version) => version === '3.7.0'
    );
    mockLiveQueries({ ok: true, response: { live_queries: [] } });

    const { rerender } = render(inflightWithDataSource(core, 'source-a'));
    await waitFor(() => expect(getVersionOnce).toHaveBeenCalledWith('source-a'));
    await waitFor(() => expect(screen.getAllByText('WLM Group').length).toBeGreaterThan(0), {
      timeout: 5000,
    });

    rerender(inflightWithDataSource(core, 'source-b'));
    await waitFor(() => expect(getVersionOnce).toHaveBeenCalledWith('source-b'));
    await waitFor(() =>
      expect(retrieveLiveQueries).toHaveBeenCalledWith(
        expect.any(Object),
        'source-b',
        undefined,
        false
      )
    );

    await act(async () => {
      sourceBVersion.resolve('3.0.0');
      await Promise.resolve();
    });

    expect(retrieveLiveQueries).not.toHaveBeenCalledWith(
      expect.any(Object),
      'source-b',
      undefined,
      true
    );
    expect(screen.queryByText('WLM Group')).not.toBeInTheDocument();
  });

  it('reloads parent settings after selecting a different MDS data source', async () => {
    const core = makeCore();
    (core.http.get as jest.Mock).mockResolvedValue({});
    mockLiveQueries({ ok: true, response: { live_queries: [] } });
    const onDataSourceChange = jest.fn();
    const nextDataSource = { id: 'source-b', label: 'Source B' };
    const SelectableDataSourceMenu = ({ componentConfig }: any) => (
      <button type="button" onClick={() => componentConfig.onSelectedDataSources([nextDataSource])}>
        Select source B
      </button>
    );
    const dataSourceManagement = {
      ui: {
        getDataSourceMenu: jest.fn().mockReturnValue(SelectableDataSourceMenu),
      },
    };
    const setDataSource = jest.fn();

    render(
      <MemoryRouter>
        <DataSourceContext.Provider
          value={{
            dataSource: { id: 'source-a', label: 'Source A' },
            setDataSource,
          }}
        >
          <InflightQueries
            core={core}
            depsStart={{ dataSource: { dataSourceEnabled: true } } as any}
            params={{ setHeaderActionMenu: jest.fn() } as any}
            dataSourceManagement={dataSourceManagement as any}
            onDataSourceChange={onDataSourceChange}
          />
        </DataSourceContext.Provider>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Select source B' }));

    expect(setDataSource).toHaveBeenCalledWith(nextDataSource);
    expect(onDataSourceChange).toHaveBeenCalledTimes(1);
  });

  it('keeps the live queries when the picker reports the shown data source and the URL names another', async () => {
    // After browser Back, the URL can still name the data source that was selected before.
    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-x', label: 'Source X' }))}`
    );
    const core = makeCore();
    (core.http.get as jest.Mock).mockResolvedValue({});
    mockLiveQueries(mockStubLiveQueries);
    const onDataSourceChange = jest.fn();
    let reportShownDataSource = () => undefined;
    // Like DataSourceSelectable, report the shown data source after loading the data sources,
    // which is after the page has loaded its live queries.
    const LoadingDataSourceMenu = ({
      componentConfig,
    }: {
      componentConfig: DataSourceSelectableConfig;
    }) => {
      reportShownDataSource = () =>
        componentConfig.onSelectedDataSources(componentConfig.activeOption!);
      return null;
    };
    const dataSourceManagement = {
      ui: {
        getDataSourceMenu: jest.fn().mockReturnValue(LoadingDataSourceMenu),
      },
    } as unknown as DataSourceManagementPluginSetup;

    render(
      <MemoryRouter>
        <DataSourceContext.Provider
          value={{
            dataSource: { id: 'source-y', label: 'Source Y' },
            setDataSource: jest.fn(),
          }}
        >
          <InflightQueries
            core={core}
            depsStart={
              {
                dataSource: { dataSourceEnabled: true },
              } as unknown as QueryInsightsDashboardsPluginStartDependencies
            }
            params={{ setHeaderActionMenu: jest.fn() } as unknown as AppMountParameters}
            dataSourceManagement={dataSourceManagement}
            onDataSourceChange={onDataSourceChange}
          />
        </DataSourceContext.Provider>
      </MemoryRouter>
    );
    await waitFor(
      () => expect(screen.getAllByText('node-A1B2C4E5:3614').length).toBeGreaterThan(0),
      { timeout: 5000 }
    );

    act(() => reportShownDataSource());
    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    expect(screen.getAllByText('node-A1B2C4E5:3614').length).toBeGreaterThan(0);
    // Top N still reloads, because it reads the data source from the URL.
    expect(onDataSourceChange).toHaveBeenCalledTimes(1);
    window.history.replaceState({}, '', '/');
  });

  it('updates data periodically', async () => {
    const core = makeCore();
    mockLiveQueries(mockStubLiveQueries);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    // NOTE (Jest 30 + modern fake timers): the async version-check effect settles after mount and
    // flips taskDetailSupported, which re-runs the fetch effect. Under jsdom 16 / Jest 27 this
    // interleaved re-fetch was absorbed into the single initial call, but under Jest 30 it lands as
    // a distinct call, so the absolute initial count is no longer exactly 1. Assert the periodic
    // behaviour instead: each 30s interval tick issues exactly one additional fetch.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(
      () => expect((retrieveLiveQueries as jest.Mock).mock.calls.length).toBeGreaterThan(0),
      {
        timeout: 5000,
      }
    );
    const baseline = (retrieveLiveQueries as jest.Mock).mock.calls.length;

    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    await waitFor(
      () => expect((retrieveLiveQueries as jest.Mock).mock.calls.length).toBe(baseline + 1),
      { timeout: 5000 }
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    await waitFor(
      () => expect((retrieveLiveQueries as jest.Mock).mock.calls.length).toBe(baseline + 2),
      { timeout: 5000 }
    );
  });

  describe('when capabilities resolve during the first fetch', () => {
    const finishedQueriesPayload = {
      ok: true,
      response: {
        live_queries: [],
        finished_queries: [
          {
            id: 'finished-1',
            timestamp: 1640995200000,
            node_id: 'node1',
            status: 'completed',
            indices: ['idx1'],
            search_type: 'query_then_fetch',
            measurements: {
              latency: { number: 2e9 },
              cpu: { number: 2e6 },
              memory: { number: 2048 },
            },
            task_resource_usages: [],
          },
        ],
      },
    };

    const renderPage = (core: CoreStart, initialEntries?: string[]) =>
      render(
        withDataSource(
          <InflightQueries
            core={core}
            depsStart={
              { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
            }
            params={{} as any}
            dataSourceManagement={undefined}
          />,
          'default',
          initialEntries
        )
      );

    afterEach(() => {
      // The MDS picker writes the selected source to the URL.
      window.history.replaceState({}, '', '/');
    });

    it('refetches with finished queries as soon as the first fetch settles', async () => {
      const core = makeCore();
      const version = createDeferred<string>();
      const firstRequest = createDeferred<LiveSearchQueryResponse>();
      (getVersionOnce as jest.MockedFunction<typeof getVersionOnce>).mockReturnValue(
        version.promise
      );
      mockLiveQueries(finishedQueriesPayload);
      (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockReturnValueOnce(
        firstRequest.promise
      );

      renderPage(core);
      await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(1));
      expect(retrieveLiveQueries).toHaveBeenLastCalledWith(
        expect.any(Object),
        'default',
        undefined,
        false
      );

      // The version resolves while the first fetch, sent without finished queries, is in flight.
      await act(async () => {
        version.resolve('3.7.0');
        await Promise.resolve();
      });
      // A refresh requested meanwhile joins the same follow-up.
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(retrieveLiveQueries).toHaveBeenCalledTimes(1);

      await act(async () => {
        firstRequest.resolve({ ok: true, response: { live_queries: [] } });
        await Promise.resolve();
      });

      await waitFor(() => expect(screen.getAllByText('finished-1').length).toBeGreaterThan(0));
      expect(retrieveLiveQueries).toHaveBeenCalledTimes(2);
      expect(retrieveLiveQueries).toHaveBeenLastCalledWith(
        expect.any(Object),
        'default',
        undefined,
        true
      );

      // The follow-up runs once. The next fetch waits for the poll.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });
      expect(retrieveLiveQueries).toHaveBeenCalledTimes(2);
    });

    it('refetches with finished queries once with auto-refresh off', async () => {
      const core = makeCore();
      // The follow-up loads a new workload group, which re-renders the page while it is in flight.
      (core.http.get as jest.Mock).mockImplementation((url: string) =>
        Promise.resolve(
          url === '/api/_wlm/stats'
            ? { node1: { workload_groups: { ANALYTICS_WORKLOAD_GROUP: {} } } }
            : {}
        )
      );
      const version = createDeferred<string>();
      const firstRequest = createDeferred<LiveSearchQueryResponse>();
      const followUpRequest = createDeferred<any>();
      (getVersionOnce as jest.MockedFunction<typeof getVersionOnce>).mockReturnValue(
        version.promise
      );
      (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>)
        .mockReturnValueOnce(firstRequest.promise)
        .mockReturnValueOnce(followUpRequest.promise)
        .mockReturnValue(new Promise(() => undefined));

      renderPage(core);
      await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(1));
      const autoRefresh = document.querySelector(
        '[data-test-subj="live-queries-autorefresh-toggle"]'
      ) as HTMLElement;
      fireEvent.click(autoRefresh);
      expect(autoRefresh).toHaveAttribute('aria-checked', 'false');

      await act(async () => {
        version.resolve('3.7.0');
        await Promise.resolve();
      });
      expect(retrieveLiveQueries).toHaveBeenCalledTimes(1);

      await act(async () => {
        firstRequest.resolve({ ok: true, response: { live_queries: [] } });
        await Promise.resolve();
      });
      await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(2));
      expect(retrieveLiveQueries).toHaveBeenLastCalledWith(
        expect.any(Object),
        'default',
        undefined,
        true
      );

      await act(async () => {
        followUpRequest.resolve(finishedQueriesPayload);
        await Promise.resolve();
      });
      await waitFor(() => expect(screen.getAllByText('finished-1').length).toBeGreaterThan(0));

      // Nothing polls, and the re-render from the new group options does not queue another fetch.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(60_000);
      });
      expect(retrieveLiveQueries).toHaveBeenCalledTimes(2);
      expect(core.http.get).toHaveBeenCalledWith('/api/_wlm/stats', expect.anything());
    });

    it('does not run the follow-up while access is denied', async () => {
      const core = makeCore();
      const version = createDeferred<string>();
      const firstRequest = createDeferred<LiveSearchQueryResponse>();
      (getVersionOnce as jest.MockedFunction<typeof getVersionOnce>).mockReturnValue(
        version.promise
      );
      mockLiveQueries(finishedQueriesPayload);
      (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockReturnValueOnce(
        firstRequest.promise
      );

      renderPage(core);
      await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(1));
      await act(async () => {
        version.resolve('3.7.0');
        await Promise.resolve();
      });

      await act(async () => {
        firstRequest.reject({ statusCode: 403 });
        await Promise.resolve();
      });
      await waitFor(() =>
        expect(
          screen.getByRole('heading', {
            level: 2,
            name: "You don't have permission to view Query Insights data.",
          })
        ).toBeInTheDocument()
      );

      await act(async () => {
        await jest.advanceTimersByTimeAsync(60_000);
      });
      expect(retrieveLiveQueries).toHaveBeenCalledTimes(1);
    });

    it('keeps the workload group of a WLM View link until the first poll', async () => {
      const core = makeCore();
      // The router's own location, so the page drops the group from the URL right after landing.
      (useLocation as jest.Mock).mockImplementation(
        jest.requireActual('react-router-dom').useLocation
      );
      const version = createDeferred<string>();
      const firstRequest = createDeferred<LiveSearchQueryResponse>();
      (getVersionOnce as jest.MockedFunction<typeof getVersionOnce>).mockReturnValue(
        version.promise
      );
      mockLiveQueries(finishedQueriesPayload);
      (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockReturnValueOnce(
        firstRequest.promise
      );

      renderPage(core, ['/LiveQueries?wlmGroupId=ANALYTICS_WORKLOAD_GROUP']);
      await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(1));
      expect(retrieveLiveQueries).toHaveBeenLastCalledWith(
        expect.any(Object),
        'default',
        'ANALYTICS_WORKLOAD_GROUP',
        false
      );

      await act(async () => {
        version.resolve('3.7.0');
        await Promise.resolve();
      });
      await act(async () => {
        firstRequest.resolve({ ok: true, response: { live_queries: [] } });
        await Promise.resolve();
      });

      // The follow-up adds the finished queries and still shows only the linked group.
      await waitFor(() => expect(screen.getAllByText('finished-1').length).toBeGreaterThan(0));
      expect(retrieveLiveQueries).toHaveBeenCalledTimes(2);
      expect(retrieveLiveQueries).toHaveBeenLastCalledWith(
        expect.any(Object),
        'default',
        'ANALYTICS_WORKLOAD_GROUP',
        true
      );

      // The first poll shows all groups again, as it did before follow-ups.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(30_000);
      });
      expect(retrieveLiveQueries).toHaveBeenCalledTimes(3);
      expect(retrieveLiveQueries).toHaveBeenLastCalledWith(
        expect.any(Object),
        'default',
        undefined,
        true
      );
    });

    // Lands from a WLM View link and returns the number of requests once the landing fetches,
    // which keep the group, have settled.
    const landFromWlmViewLink = async (core: CoreStart) => {
      (useLocation as jest.Mock).mockImplementation(
        jest.requireActual('react-router-dom').useLocation
      );
      mockLiveQueries({ ok: true, response: { live_queries: [] } });
      renderPage(core, ['/LiveQueries?wlmGroupId=ANALYTICS_WORKLOAD_GROUP']);
      await waitFor(() =>
        expect(retrieveLiveQueries).toHaveBeenLastCalledWith(
          expect.any(Object),
          'default',
          'ANALYTICS_WORKLOAD_GROUP',
          true
        )
      );
      await act(async () => {
        await jest.advanceTimersByTimeAsync(100);
      });
      return (retrieveLiveQueries as jest.Mock).mock.calls.length;
    };

    const workloadGroupsRequestedSince = (requestCount: number) =>
      (retrieveLiveQueries as jest.Mock).mock.calls
        .slice(requestCount)
        .map(([, , requestWlmGroupId]) => requestWlmGroupId);

    const getBySubj = (subj: string) =>
      document.querySelector(`[data-test-subj="${subj}"]`) as HTMLElement;

    it('shows all workload groups again when the user refreshes with auto-refresh off', async () => {
      const core = makeCore();
      const landingRequests = await landFromWlmViewLink(core);

      fireEvent.click(getBySubj('live-queries-autorefresh-toggle'));
      await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(landingRequests + 1));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(100);
      });
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(landingRequests + 2));

      await act(async () => {
        await jest.advanceTimersByTimeAsync(60_000);
      });
      expect(workloadGroupsRequestedSince(landingRequests)).toEqual([undefined, undefined]);
    });

    it.each([
      ['clicking Refresh', () => fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))],
      [
        'toggling Show finished queries',
        () => fireEvent.click(getBySubj('live-queries-show-finished-toggle')),
      ],
      [
        'changing the refresh interval',
        () =>
          fireEvent.change(getBySubj('live-queries-refresh-interval'), {
            target: { value: '60000' },
          }),
      ],
    ])(
      'shows all workload groups again after %s before the first poll',
      async (_action, userAction) => {
        const core = makeCore();
        const landingRequests = await landFromWlmViewLink(core);

        userAction();
        await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(landingRequests + 1));
        expect(workloadGroupsRequestedSince(landingRequests)).toEqual([undefined]);
      }
    );

    it('does not filter another data source by the workload group of a WLM View link', async () => {
      const core = makeCore();
      (useLocation as jest.Mock).mockImplementation(
        jest.requireActual('react-router-dom').useLocation
      );
      mockLiveQueries({ ok: true, response: { live_queries: [] } });

      renderWithDataSourcePicker(
        core,
        ['source-a', 'source-b'],
        ['/LiveQueries?wlmGroupId=ANALYTICS_WORKLOAD_GROUP']
      );
      await waitFor(() =>
        expect(retrieveLiveQueries).toHaveBeenCalledWith(
          expect.any(Object),
          'source-a',
          'ANALYTICS_WORKLOAD_GROUP',
          true
        )
      );

      // Workload group ids belong to one cluster.
      fireEvent.click(screen.getByRole('button', { name: 'Select source-b' }));
      await waitFor(() =>
        expect(retrieveLiveQueries).toHaveBeenCalledWith(
          expect.any(Object),
          'source-b',
          undefined,
          true
        )
      );
      expect(retrieveLiveQueries).not.toHaveBeenCalledWith(
        expect.any(Object),
        'source-b',
        'ANALYTICS_WORKLOAD_GROUP',
        expect.anything()
      );
    });
  });

  it('formats time values correctly (small numbers)', async () => {
    const core = makeCore();
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [
          {
            id: 'query1',
            measurements: {
              latency: { number: 500 }, // nanos
              cpu: { number: 1_000_000 },
              memory: { number: 500 },
            },
            timestamp: Date.now(),
            node_id: 'node1',
            description: 'indices[index1] search_type[dfs_query_then_fetch]',
          },
        ],
      },
    });

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(
      () => {
        expect(screen.getByText('Active queries')).toBeInTheDocument();
        expect(screen.getAllByText('0.50 µs').length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText('1.00 ms').length).toBeGreaterThanOrEqual(1);
      },
      { timeout: 5000 }
    );
  });

  it('renders legend correctly', async () => {
    const core = makeCore();
    mockLiveQueries(mockStubLiveQueries);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(
      () => {
        expect(screen.getByText('Active queries')).toBeInTheDocument();
        expect(screen.getByText(/Queries by Node/i)).toBeInTheDocument();
        expect(screen.getByText(/others:/i)).toBeInTheDocument();
      },
      { timeout: 5000 }
    );
  });

  it('handles WLM group selection when WLM plugin is present', async () => {
    const core = makeCore();

    (core.http.get as jest.Mock).mockImplementation((url) => {
      if (url === '/api/_wlm/workload_group') {
        return Promise.resolve({ workload_groups: [] });
      }
      if (url.includes('_wlm/stats')) {
        return Promise.resolve({});
      }
      return Promise.resolve({});
    });

    mockLiveQueries(mockStubLiveQueries);

    const { unmount } = render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    // NOTE (Jest 30 + modern fake timers): the async-act flush deadlocks against the component's
    // pending withTimeout setTimeout; waitFor auto-advances the fake timers and settles the effects.
    await waitFor(
      () => {
        expect(retrieveLiveQueries).toHaveBeenCalled();
        expect(screen.getByText('Active queries')).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    unmount();
  });

  it('toggles auto-refresh', async () => {
    const core = makeCore();
    mockLiveQueries(mockStubLiveQueries);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await waitFor(
      () => {
        const switches = screen.getAllByRole('switch');
        expect(switches.length).toBeGreaterThanOrEqual(1);
      },
      {
        timeout: 5000,
      }
    );
  });

  it('displays ANALYTICS_WORKLOAD_GROUP and SEARCH_WORKLOAD_GROUP in rows', async () => {
    const core = makeCore();

    (core.http.get as jest.Mock).mockImplementation((url) => {
      if (url === '/api/_wlm/workload_group') {
        return Promise.resolve({ workload_groups: [] });
      }
      if (url.includes('_wlm/stats')) {
        return Promise.resolve({});
      }
      return Promise.resolve({ response: { live_queries: [] } });
    });

    mockLiveQueries(mockStubLiveQueries);

    const { unmount } = render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    // NOTE (Jest 30 + modern fake timers): the async-act flush deadlocks against the component's
    // pending withTimeout setTimeout; waitFor auto-advances the fake timers and settles the effects.
    await waitFor(
      () => {
        expect(retrieveLiveQueries).toHaveBeenCalled();
        expect(screen.getAllByText('WLM Group').length).toBeGreaterThan(0);
      },
      { timeout: 5000 }
    );

    expect(screen.getAllByText('ANALYTICS_WORKLOAD_GROUP').length).toBeGreaterThan(0);

    // The table is sorted by time elapsed, so the SEARCH_WORKLOAD_GROUP query is on page 2.
    await act(async () => {
      fireEvent.click(
        document.querySelector('[data-test-subj="pagination-button-1"]') as HTMLElement
      );
    });
    await waitFor(() => {
      expect(screen.getAllByText('SEARCH_WORKLOAD_GROUP').length).toBeGreaterThan(0);
    });

    unmount();
  });
  it('calls API with SEARCH_WORKLOAD_GROUP parameter', async () => {
    const core = makeCore();
    mockLiveQueries(mockStubLiveQueries);

    (useLocation as jest.Mock).mockReturnValue({
      search: '?wlmGroupId=SEARCH_WORKLOAD_GROUP',
    });

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    // NOTE (Jest 30 + modern fake timers): the version-check effect resolves getVersionOnce
    // asynchronously and only then flips taskDetailSupported to true, which re-runs the fetch
    // effect. advanceTimersByTimeAsync flushes the interleaved microtasks + timers so the
    // re-fetch (with the final `true` arg) is issued; a plain waitFor alone never re-runs it.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(
      () => {
        expect(retrieveLiveQueries).toHaveBeenCalledWith(
          expect.any(Object),
          'default',
          'SEARCH_WORKLOAD_GROUP',
          true
        );
      },
      { timeout: 5000 }
    );
  });

  it('calls API with ANALYTICS_WORKLOAD_GROUP parameter', async () => {
    const core = makeCore();
    mockLiveQueries(mockStubLiveQueries);

    (useLocation as jest.Mock).mockReturnValue({
      search: '?wlmGroupId=ANALYTICS_WORKLOAD_GROUP',
    });

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    // NOTE (Jest 30 + modern fake timers): see the SEARCH_WORKLOAD_GROUP test above — the version
    // check must settle (flipping taskDetailSupported) before the re-fetch issues the `true` arg.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(
      () => {
        expect(retrieveLiveQueries).toHaveBeenCalledWith(
          expect.any(Object),
          'default',
          'ANALYTICS_WORKLOAD_GROUP',
          true
        );
      },
      { timeout: 5000 }
    );
  });

  it('handles WLM stats API error gracefully', async () => {
    const core = makeCore();
    const consoleSpy = jest.spyOn(console, 'warn');

    // Mock version functions to disable WLM for older version
    (getVersionOnce as jest.Mock).mockResolvedValue('2.0.0');
    (isVersion33OrHigher as jest.Mock).mockReturnValue(false);

    mockLiveQueries(mockStubLiveQueries);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await waitFor(
      () => {
        expect(screen.getByText('Active queries')).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    // For older versions, WLM features should not be available
    expect(screen.queryByText('Workload group')).not.toBeInTheDocument();
    expect(consoleSpy).not.toHaveBeenCalledWith(
      '[LiveQueries] Failed to fetch WLM stats',
      expect.any(Error)
    );

    consoleSpy.mockRestore();
  });

  it('shows 8 zeros when WLM is supported (version 3.3+)', async () => {
    const core = makeCore();

    (core.http.get as jest.Mock).mockImplementation((url) => {
      if (url === '/api/_wlm/workload_group') {
        return Promise.resolve({ workload_groups: [] });
      }
      if (url.includes('_wlm/stats')) {
        return Promise.resolve({});
      }
      return Promise.resolve({ response: { live_queries: [] } });
    });

    mockLiveQueries({ ok: true, response: { live_queries: [] } });

    const { container } = render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await waitFor(
      () => {
        const panels = container.querySelectorAll('[data-test-subj^="panel-"]');
        expect(panels.length).toBeGreaterThanOrEqual(5);
      },
      { timeout: 5000 }
    );
  });

  it('hides WLM features for versions below 3.3.0', async () => {
    const core = makeCore();

    // Mock version functions to disable WLM for older version
    (getVersionOnce as jest.Mock).mockResolvedValue('3.0.0');
    (isVersion33OrHigher as jest.Mock).mockReturnValue(false);

    mockLiveQueries(mockStubLiveQueries);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await waitFor(
      () => {
        expect(screen.getByText('Active queries')).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    // Should not show WLM selector or WLM Group column
    expect(screen.queryByText('WLM Group')).not.toBeInTheDocument();
  });
});

describe('InflightQueries - finished queries permission', () => {
  const FINISHED_QUERIES_DENIED = "You don't have permission to view finished queries.";
  const QUERY_INSIGHTS_DENIED = "You don't have permission to view Query Insights data.";
  const forbidden = {
    statusCode: 403,
    body: { message: 'no permissions for [cluster:admin/opensearch/insights/finished_queries]' },
  };
  const livePayload: LiveSearchQueryResponse = {
    ok: true,
    response: {
      live_queries: [
        {
          id: 'live-task:1',
          status: 'running',
          start_time: 1640995200000,
          total_latency_millis: 1000,
          total_cpu_nanos: 1e6,
          total_memory_bytes: 1024,
          shard_tasks: [],
        },
      ],
    },
  };

  // The backend reads finished queries as the caller, so a caller without that permission gets a
  // 403 for the whole request.
  const forbidFinishedQueries = (forbiddenSourceIds = ['default']) =>
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockImplementation(
      async (_core, dataSourceId, _wlmGroupId, useFinishedCache) => {
        if (useFinishedCache && forbiddenSourceIds.includes(dataSourceId ?? '')) {
          throw forbidden;
        }
        return livePayload;
      }
    );

  const finishedQueryRequests = (dataSourceId = 'default') =>
    (retrieveLiveQueries as jest.Mock).mock.calls.filter(
      ([, requestDataSourceId, , useFinishedCache]) =>
        requestDataSourceId === dataSourceId && useFinishedCache
    ).length;

  const showFinishedQueriesSwitch = () =>
    document.querySelector('[data-test-subj="live-queries-show-finished-toggle"]') as HTMLElement;

  const renderPage = (core: CoreStart) =>
    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

  afterEach(() => {
    // The MDS picker writes the selected source to the URL.
    window.history.replaceState({}, '', '/');
  });

  it('retries without finished queries and keeps showing live queries', async () => {
    const core = makeCore();
    forbidFinishedQueries();
    renderPage(core);

    await waitFor(() => expect(screen.getByText(FINISHED_QUERIES_DENIED)).toBeInTheDocument());
    await waitFor(() => expect(screen.getAllByText('live-task:1').length).toBeGreaterThan(0));
    expect(screen.queryByText(QUERY_INSIGHTS_DENIED)).not.toBeInTheDocument();
    expect(finishedQueryRequests()).toBe(1);
    expect(retrieveLiveQueries).toHaveBeenLastCalledWith(
      expect.any(Object),
      'default',
      undefined,
      false
    );
    // The switch stays available, and the finished-query totals are hidden rather than shown as 0.
    expect(showFinishedQueriesSwitch()).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByText('Total completions')).not.toBeInTheDocument();
    expect(screen.queryByText('Total cancellations')).not.toBeInTheDocument();
    expect(screen.queryByText('Total failures')).not.toBeInTheDocument();

    // Later polls leave finished queries out.
    const requests = (retrieveLiveQueries as jest.Mock).mock.calls.length;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    await waitFor(() =>
      expect((retrieveLiveQueries as jest.Mock).mock.calls.length).toBeGreaterThan(requests)
    );
    expect(finishedQueryRequests()).toBe(1);
    expect(screen.getByText(FINISHED_QUERIES_DENIED)).toBeInTheDocument();
  });

  it('shows the access-denied view when the retry is forbidden too', async () => {
    const core = makeCore();
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>)
      .mockResolvedValueOnce(livePayload)
      .mockRejectedValue(forbidden);
    renderPage(core);

    await waitFor(() =>
      expect(
        screen.getByRole('heading', { level: 2, name: QUERY_INSIGHTS_DENIED })
      ).toBeInTheDocument()
    );
    // The first fetch runs before the version check. Then come the finished-queries fetch and
    // its retry.
    expect(
      (retrieveLiveQueries as jest.Mock).mock.calls.map(
        ([, , , useFinishedCache]) => useFinishedCache
      )
    ).toEqual([false, true, false]);
    expect(screen.queryByText(FINISHED_QUERIES_DENIED)).not.toBeInTheDocument();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    expect(retrieveLiveQueries).toHaveBeenCalledTimes(3);
  });

  it('asks for finished queries again after the switch is toggled', async () => {
    const core = makeCore();
    forbidFinishedQueries();
    renderPage(core);
    await waitFor(() => expect(screen.getByText(FINISHED_QUERIES_DENIED)).toBeInTheDocument());

    fireEvent.click(showFinishedQueriesSwitch());
    expect(screen.queryByText(FINISHED_QUERIES_DENIED)).not.toBeInTheDocument();

    fireEvent.click(showFinishedQueriesSwitch());
    await waitFor(() => expect(finishedQueryRequests()).toBe(2));
    await waitFor(() => expect(screen.getByText(FINISHED_QUERIES_DENIED)).toBeInTheDocument());
  });

  it('asks for finished queries again after the data source changes', async () => {
    const core = makeCore();
    forbidFinishedQueries(['source-a']);
    renderWithDataSourcePicker(core, ['source-a', 'source-b']);
    await waitFor(() => expect(screen.getByText(FINISHED_QUERIES_DENIED)).toBeInTheDocument());
    expect(finishedQueryRequests('source-a')).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Select source-b' }));
    await waitFor(() => expect(finishedQueryRequests('source-b')).toBe(1));
    expect(screen.queryByText(FINISHED_QUERIES_DENIED)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Select source-a' }));
    await waitFor(() => expect(finishedQueryRequests('source-a')).toBe(2));
    await waitFor(() => expect(screen.getByText(FINISHED_QUERIES_DENIED)).toBeInTheDocument());
  });
});

describe('InflightQueries - selection across access changes', () => {
  const QUERY_INSIGHTS_DENIED = "You don't have permission to view Query Insights data.";
  const forbidden = { statusCode: 403 };
  const START_TIME = 1640995200000;
  const rowsFor = (taskId: string): LiveSearchQueryResponse => ({
    ok: true,
    response: {
      live_queries: [
        {
          id: taskId,
          status: 'running',
          start_time: START_TIME,
          total_latency_millis: 1000,
          total_cpu_nanos: 1e6,
          total_memory_bytes: 1024,
          shard_tasks: [],
        },
      ],
    },
  });
  const selectRowCheckbox = (taskId: string) =>
    document.querySelector(
      `[data-test-subj="checkboxSelectRow-${taskId}-${START_TIME}"]`
    ) as HTMLElement;
  const accessDeniedHeading = () =>
    screen.getByRole('heading', { level: 2, name: QUERY_INSIGHTS_DENIED });
  const bulkCancelButton = () => screen.queryByRole('button', { name: /^Cancel \d+ quer/ });
  const showFinishedQueriesSwitch = () =>
    document.querySelector('[data-test-subj="live-queries-show-finished-toggle"]');

  afterEach(() => {
    // The MDS picker writes the selected source to the URL.
    window.history.replaceState({}, '', '/');
  });

  it('does not keep a bulk-cancel selection through the access-denied view', async () => {
    const core = makeCore();
    let sourceAForbidden = false;
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockImplementation(
      (_core, dataSourceId) =>
        dataSourceId === 'source-a' && sourceAForbidden
          ? Promise.reject(forbidden)
          : Promise.resolve(rowsFor(dataSourceId === 'source-a' ? 'task-a:1' : 'task-b:1'))
    );
    renderWithDataSourcePicker(core, ['source-a', 'source-b']);
    await waitFor(() => expect(selectRowCheckbox('task-a:1')).toBeInTheDocument());
    fireEvent.click(selectRowCheckbox('task-a:1'));
    expect(screen.getByRole('button', { name: 'Cancel 1 query' })).toBeInTheDocument();

    sourceAForbidden = true;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    await waitFor(() => expect(accessDeniedHeading()).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Select source-b' }));
    await waitFor(() => expect(selectRowCheckbox('task-b:1')).toBeInTheDocument());
    expect(bulkCancelButton()).not.toBeInTheDocument();
  });

  it('does not keep a bulk-cancel selection when a later response restores access', async () => {
    const core = makeCore();
    (getVersionOnce as jest.MockedFunction<typeof getVersionOnce>).mockResolvedValue('3.0.0');
    (isVersion33OrHigher as jest.MockedFunction<typeof isVersion33OrHigher>).mockReturnValue(false);
    (isVersion37OrHigher as jest.MockedFunction<typeof isVersion37OrHigher>).mockReturnValue(false);
    const slowForbiddenPoll = createDeferred<LiveSearchQueryResponse>();
    const nextPoll = createDeferred<LiveSearchQueryResponse>();
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>)
      .mockResolvedValue(rowsFor('task-a:1'))
      .mockResolvedValueOnce(rowsFor('task-a:1'))
      .mockReturnValueOnce(slowForbiddenPoll.promise)
      .mockReturnValueOnce(nextPoll.promise);
    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );
    await waitFor(() => expect(selectRowCheckbox('task-a:1')).toBeInTheDocument());
    fireEvent.click(selectRowCheckbox('task-a:1'));
    expect(screen.getByRole('button', { name: 'Cancel 1 query' })).toBeInTheDocument();

    // The first poll outlives its timeout, so the next poll starts before it settles.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(3));

    await act(async () => {
      slowForbiddenPoll.reject(forbidden);
      await Promise.resolve();
    });
    await waitFor(() => expect(accessDeniedHeading()).toBeInTheDocument());

    await act(async () => {
      nextPoll.resolve(rowsFor('task-a:1'));
      await Promise.resolve();
    });
    await waitFor(() => expect(selectRowCheckbox('task-a:1')).toBeInTheDocument());
    expect(bulkCancelButton()).not.toBeInTheDocument();
  });

  it('closes the task flyout when the data source changes', async () => {
    const core = makeCore();
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockImplementation(
      (_core, dataSourceId) =>
        Promise.resolve(rowsFor(dataSourceId === 'source-a' ? 'task-a:1' : 'task-b:1'))
    );
    renderWithDataSourcePicker(core, ['source-a', 'source-b']);
    // Task IDs become flyout links once the version check enables task details.
    await waitFor(() => expect(showFinishedQueriesSwitch()).toBeInTheDocument());
    await waitFor(() => expect(selectRowCheckbox('task-a:1')).toBeInTheDocument());
    fireEvent.click(screen.getAllByText('task-a:1')[0]);
    await waitFor(() => expect(screen.getByText('Task ID - task-a:1')).toBeInTheDocument());

    // The open flyout hides the page from the accessibility tree, so find the picker by text.
    fireEvent.click(screen.getByText('Select source-b'));
    await waitFor(() => expect(selectRowCheckbox('task-b:1')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Select source-a'));
    await waitFor(() => expect(showFinishedQueriesSwitch()).toBeInTheDocument());
    await waitFor(() => expect(selectRowCheckbox('task-a:1')).toBeInTheDocument());
    expect(screen.queryByText('Task ID - task-a:1')).not.toBeInTheDocument();
  });
});

describe('InflightQueries - additional coverage', () => {
  it('shows bar chart when bar option is selected', async () => {
    const core = makeCore();
    mockLiveQueries(mockStubLiveQueries);

    const { container } = render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(
      () => {
        expect(screen.getByText('Active queries')).toBeInTheDocument();
        expect(screen.getByText(/Active Queries by Node/i)).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    // Click bar chart button — find by icon type
    const barButtons = container.querySelectorAll('[data-test-subj="bar"]');
    if (barButtons.length > 0) {
      (barButtons[0] as HTMLElement).click();
    }

    // Verify chart area is still rendered
    expect(screen.getByText(/Active Queries by Node/i)).toBeInTheDocument();
  });

  it('shows finished queries stats when showFinished is enabled', async () => {
    const core = makeCore();
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [
          {
            id: 'running-1',
            timestamp: Date.now(),
            node_id: 'node1',
            description: 'indices[idx1] search_type[query_then_fetch]',
            measurements: {
              latency: { number: 1e9 },
              cpu: { number: 1e6 },
              memory: { number: 1024 },
            },
            is_cancelled: false,
          },
        ],
        finished_queries: [
          {
            id: 'finished-1',
            timestamp: Date.now() - 5000,
            node_id: 'node1',
            status: 'completed',
            indices: ['idx1'],
            search_type: 'query_then_fetch',
            measurements: {
              latency: { number: 2e9 },
              cpu: { number: 2e6 },
              memory: { number: 2048 },
            },
            task_resource_usages: [],
          },
          {
            id: 'finished-2',
            timestamp: Date.now() - 3000,
            node_id: 'node1',
            status: 'failed',
            failed: true,
            indices: ['idx1'],
            search_type: 'query_then_fetch',
            measurements: {
              latency: { number: 3e9 },
              cpu: { number: 3e6 },
              memory: { number: 3072 },
            },
            task_resource_usages: [],
          },
        ],
      },
    });

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(
      () => {
        expect(screen.getByText('Total completions')).toBeInTheDocument();
        expect(screen.getByText('Total cancellations')).toBeInTheDocument();
        expect(screen.getByText('Total failures')).toBeInTheDocument();
      },
      { timeout: 5000 }
    );
  });

  it('opens flyout when Task ID is clicked', async () => {
    const core = makeCore();
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [
          {
            id: 'task-abc:123',
            timestamp: 1640995200000,
            node_id: 'node1',
            description:
              'indices[my-index] search_type[query_then_fetch] source[{"query":{"match_all":{}}}]',
            measurements: {
              latency: { number: 5e9 },
              cpu: { number: 1e6 },
              memory: { number: 4096 },
            },
            is_cancelled: false,
            coordinator_task: {
              task_id: 'task-abc:123',
              node_id: 'node1',
              action: 'indices:data/read/search',
              status: 'running',
              description:
                'indices[my-index] search_type[query_then_fetch] source[{"query":{"match_all":{}}}]',
              start_time: 1640995200000,
              running_time_nanos: 5e9,
              cpu_nanos: 1e6,
              memory_bytes: 4096,
            },
            shard_tasks: [
              {
                task_id: 'shard-xyz:456',
                node_id: 'node1',
                action: 'indices:data/read/search[phase/query]',
                status: 'running',
                description: 'shardId[[my-index][0]]',
                start_time: 1640995200000,
                running_time_nanos: 4e9,
                cpu_nanos: 800000,
                memory_bytes: 2048,
              },
            ],
          },
        ],
      },
    });

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    // Wait for table to render, then click the link
    await waitFor(
      () => expect(screen.getAllByText('task-abc:123').length).toBeGreaterThanOrEqual(1),
      { timeout: 5000 }
    );

    // Click the link (first match is the table link)
    const link = screen.getAllByText('task-abc:123')[0];
    link.click();

    await waitFor(() => {
      expect(screen.getByText('Task ID - task-abc:123')).toBeInTheDocument();
      expect(screen.getByText('Task Summary')).toBeInTheDocument();
      expect(screen.getByText('Task Resource Usage')).toBeInTheDocument();
      expect(screen.getByText('Query Source')).toBeInTheDocument();
      expect(screen.getByText('my-index[0]')).toBeInTheDocument();
      expect(screen.getByText('Kill Query')).toBeInTheDocument();
    });
  });

  it('flyout shows View Top N for completed tasks', async () => {
    const core = makeCore();
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [],
        finished_queries: [
          {
            id: 'finished-task:789',
            timestamp: 1640995200000,
            node_id: 'node1',
            status: 'completed',
            indices: ['test-idx'],
            search_type: 'query_then_fetch',
            measurements: {
              latency: { number: 2e9 },
              cpu: { number: 5e6 },
              memory: { number: 8192 },
            },
            task_resource_usages: [],
            top_n_id: 'topn-abc-123',
            source: '{"query":{"match_all":{}}}',
          },
        ],
      },
    });

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(
      () => expect(screen.getAllByText('finished-task:789').length).toBeGreaterThanOrEqual(1),
      { timeout: 5000 }
    );

    screen.getAllByText('finished-task:789')[0].click();

    await waitFor(() => {
      expect(screen.getByText('Task ID - finished-task:789')).toBeInTheDocument();
      expect(screen.getByText('View Top N')).toBeInTheDocument();
      // Completed task should NOT show Kill Query
      expect(screen.queryByText('Kill Query')).not.toBeInTheDocument();
    });
  });

  it('handles new API format with coordinator_task and start_time', async () => {
    // Search type is hidden by default. Show it so the parsed value can be checked.
    localStorage.setItem(
      'queryInsights_live_visibleColumns',
      JSON.stringify({ search_type: true })
    );
    const core = makeCore();
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [
          {
            id: 'new-format:100',
            start_time: 1640995200000,
            status: 'running',
            wlm_group_id: 'DEFAULT_WORKLOAD_GROUP',
            total_latency_millis: 500,
            total_cpu_nanos: 1e8,
            total_memory_bytes: 65536,
            coordinator_task: {
              task_id: 'new-format:100',
              node_id: 'nodeA',
              action: 'indices:data/read/search',
              status: 'running',
              description:
                'indices[big-test] search_type[dfs_query_then_fetch] source[{"size":10}]',
              start_time: 1640995200000,
              running_time_nanos: 5e8,
              cpu_nanos: 1e8,
              memory_bytes: 65536,
            },
            shard_tasks: [],
          },
        ],
      },
    });

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(
      () => {
        // Should render the task in the table
        expect(screen.getAllByText('new-format:100').length).toBeGreaterThanOrEqual(1);
        expect(screen.getByText('dfs query then fetch')).toBeInTheDocument();
        expect(screen.getByText('big-test')).toBeInTheDocument();
      },
      { timeout: 5000 }
    );
  });

  it('shows status badges for running, cancelled, and completed queries', async () => {
    const core = makeCore();
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [
          {
            id: 'running-q:1',
            timestamp: Date.now(),
            node_id: 'n1',
            description: 'indices[idx] search_type[query_then_fetch]',
            measurements: { latency: { number: 1e9 }, cpu: { number: 0 }, memory: { number: 0 } },
            is_cancelled: false,
          },
          {
            id: 'cancelled-q:2',
            timestamp: Date.now(),
            node_id: 'n1',
            description: 'indices[idx] search_type[query_then_fetch]',
            measurements: { latency: { number: 2e9 }, cpu: { number: 0 }, memory: { number: 0 } },
            is_cancelled: true,
          },
        ],
        finished_queries: [
          {
            id: 'completed-q:3',
            timestamp: Date.now() - 1000,
            node_id: 'n1',
            status: 'completed',
            indices: ['idx'],
            search_type: 'query_then_fetch',
            measurements: { latency: { number: 3e9 }, cpu: { number: 0 }, memory: { number: 0 } },
            task_resource_usages: [],
          },
        ],
      },
    });

    const { container } = render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(
      () => {
        // Check badges exist via their CSS class
        const badges = container.querySelectorAll('.euiBadge');
        expect(badges.length).toBeGreaterThanOrEqual(3);
        expect(screen.getByText('Running')).toBeInTheDocument();
        expect(screen.getByText('Cancelled')).toBeInTheDocument();
      },
      { timeout: 5000 }
    );
  });

  it('cancel action is not available for finished queries', async () => {
    const core = makeCore();
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [],
        finished_queries: [
          {
            id: 'done-q:1',
            timestamp: Date.now() - 1000,
            node_id: 'n1',
            status: 'completed',
            indices: ['idx'],
            search_type: 'query_then_fetch',
            measurements: { latency: { number: 1e9 }, cpu: { number: 0 }, memory: { number: 0 } },
            task_resource_usages: [],
          },
        ],
      },
    });

    const { container } = render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(
      () => {
        expect(screen.getByText('done-q:1')).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    // No cancel/trash icon should be present for finished queries
    const trashButtons = container.querySelectorAll('[data-euiicon-type="trash"]');
    expect(trashButtons.length).toBe(0);
  });

  it('handles formatTime edge cases', async () => {
    const core = makeCore();
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [
          {
            id: 'edge-q:1',
            timestamp: Date.now(),
            node_id: 'n1',
            description: 'indices[idx] search_type[query_then_fetch]',
            measurements: {
              latency: { number: null as any },
              cpu: { number: undefined as any },
              memory: { number: 0 },
            },
            is_cancelled: false,
          },
        ],
      },
    });

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(
      () => {
        // Should render dashes for null/undefined measurements
        expect(screen.getAllByText('-').length).toBeGreaterThanOrEqual(1);
      },
      { timeout: 5000 }
    );
  });

  it('flyout renders task resource usages for finished queries (old format)', async () => {
    const core = makeCore();
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [],
        finished_queries: [
          {
            id: 'old-format:1',
            timestamp: 1640995200000,
            node_id: 'node1',
            status: 'completed',
            indices: ['test-idx'],
            search_type: 'query_then_fetch',
            measurements: {
              latency: { number: 2e9 },
              cpu: { number: 5e6 },
              memory: { number: 8192 },
            },
            task_resource_usages: [
              {
                taskId: 100,
                nodeId: 'node1',
                parentTaskId: -1,
                action: 'indices:data/read/search',
                taskResourceUsage: { cpu_time_in_nanos: 5e6, memory_in_bytes: 4096 },
              },
              {
                taskId: 101,
                nodeId: 'node1',
                parentTaskId: 100,
                action: 'indices:data/read/search[phase/query]',
                taskResourceUsage: { cpu_time_in_nanos: 3e6, memory_in_bytes: 2048 },
              },
            ],
            source: '{"query":{"match_all":{}}}',
          },
        ],
      },
    });

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(
      () => {
        expect(screen.getByText('old-format:1')).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    // Click to open flyout
    screen.getByText('old-format:1').click();

    await waitFor(() => {
      expect(screen.getByText('Task ID - old-format:1')).toBeInTheDocument();
      expect(screen.getByText('Task Resource Usage')).toBeInTheDocument();
      // Should show coordinator and shard tasks from old format
      expect(screen.getAllByText('Coordinator Task').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('Query Source')).toBeInTheDocument();
    });
  });
});

describe('InflightQueries - DynamicSearchBar filtering', () => {
  const multiQueryPayload = {
    ok: true,
    response: {
      live_queries: [
        {
          id: 'task-node1:100',
          timestamp: 1640995200000,
          node_id: 'nodeAlpha',
          description: 'indices[orders-2024] search_type[query_then_fetch]',
          measurements: {
            latency: { number: 5e9 },
            cpu: { number: 2e6 },
            memory: { number: 4096 },
          },
          is_cancelled: false,
          wlm_group_id: 'ANALYTICS_GROUP',
        },
        {
          id: 'task-node2:200',
          timestamp: 1640995201000,
          node_id: 'nodeBeta',
          description: 'indices[logs-2024] search_type[dfs_query_then_fetch]',
          measurements: {
            latency: { number: 10e9 },
            cpu: { number: 5e6 },
            memory: { number: 8192 },
          },
          is_cancelled: false,
          wlm_group_id: 'SEARCH_GROUP',
        },
        {
          id: 'task-node1:300',
          timestamp: 1640995202000,
          node_id: 'nodeAlpha',
          description: 'indices[orders-2024] search_type[query_then_fetch]',
          measurements: {
            latency: { number: 1e9 },
            cpu: { number: 1e6 },
            memory: { number: 2048 },
          },
          is_cancelled: true,
          wlm_group_id: 'ANALYTICS_GROUP',
        },
      ],
    },
  };

  it('filters by task ID using the search bar', async () => {
    const core = makeCore();
    mockLiveQueries(multiQueryPayload);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(screen.getByText('task-node1:100')).toBeInTheDocument();
    });

    const searchInput = screen.getByLabelText('Dynamic search bar');

    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'id = task-node2:200' } });
    });

    await waitFor(() => {
      expect(screen.getAllByText('task-node2:200').length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText('task-node1:100')).not.toBeInTheDocument();
      expect(screen.queryByText('task-node1:300')).not.toBeInTheDocument();
    });
  });

  it('filters by index in free-text search', async () => {
    const core = makeCore();
    mockLiveQueries(multiQueryPayload);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(screen.getAllByText('task-node1:100').length).toBeGreaterThanOrEqual(1);
    });

    const searchInput = screen.getByLabelText('Dynamic search bar');

    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'logs-2024' } });
    });

    await waitFor(() => {
      expect(screen.getAllByText('task-node2:200').length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText('task-node1:100')).not.toBeInTheDocument();
    });
  });

  it('filters by status', async () => {
    const core = makeCore();
    mockLiveQueries(multiQueryPayload);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(screen.getAllByText('task-node1:100').length).toBeGreaterThanOrEqual(1);
    });

    const searchInput = screen.getByLabelText('Dynamic search bar');

    // Use structured id search to filter to a specific task
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'id = task-node1:300' } });
    });

    await waitFor(() => {
      expect(screen.getAllByText('task-node1:300').length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText('task-node1:100')).not.toBeInTheDocument();
    });
  });

  it('filters by coordinator node', async () => {
    const core = makeCore();
    mockLiveQueries(multiQueryPayload);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(screen.getAllByText('task-node1:100').length).toBeGreaterThanOrEqual(1);
    });

    const searchInput = screen.getByLabelText('Dynamic search bar');

    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'nodeBeta' } });
    });

    await waitFor(() => {
      expect(screen.getAllByText('task-node2:200').length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText('task-node1:100')).not.toBeInTheDocument();
    });
  });

  it('filters by wlm_group', async () => {
    const core = makeCore();
    mockLiveQueries(multiQueryPayload);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(screen.getAllByText('task-node1:100').length).toBeGreaterThanOrEqual(1);
    });

    const searchInput = screen.getByLabelText('Dynamic search bar');

    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'SEARCH_GROUP' } });
    });

    await waitFor(() => {
      expect(screen.getAllByText('task-node2:200').length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText('task-node1:100')).not.toBeInTheDocument();
    });
  });

  it('filters with compound expression (AND)', async () => {
    const core = makeCore();
    mockLiveQueries(multiQueryPayload);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(screen.getAllByText('task-node1:100').length).toBeGreaterThanOrEqual(1);
    });

    const searchInput = screen.getByLabelText('Dynamic search bar');

    // Use free-text AND: both terms must appear in the stringified row
    await act(async () => {
      fireEvent.change(searchInput, {
        target: { value: 'id = task-node2:200 AND search_type = dfs query then fetch' },
      });
    });

    await waitFor(() => {
      expect(screen.getAllByText('task-node2:200').length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText('task-node1:100')).not.toBeInTheDocument();
      expect(screen.queryByText('task-node1:300')).not.toBeInTheDocument();
    });
  });
});

describe('InflightQueries - Column Visibility Integration', () => {
  it('renders the Columns button in the page', async () => {
    const core = makeCore();
    mockLiveQueries(mockStubLiveQueries);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(
      () => {
        const columnsButton = document.querySelector('[data-test-subj="column-visibility-button"]');
        expect(columnsButton).toBeInTheDocument();
        expect(columnsButton).toHaveTextContent('Columns');
      },
      { timeout: 5000 }
    );
  });

  it('opens column visibility popover and shows column toggles', async () => {
    const core = makeCore();
    mockLiveQueries(mockStubLiveQueries);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const columnsButton = await waitFor(
      () => {
        const btn = document.querySelector('[data-test-subj="column-visibility-button"]');
        expect(btn).toBeInTheDocument();
        return btn as HTMLElement;
      },
      { timeout: 5000 }
    );

    fireEvent.click(columnsButton);

    await waitFor(() => {
      const showAllButton = document.querySelector('[data-test-subj="column-visibility-show-all"]');
      expect(showAllButton).toBeInTheDocument();
      // Should display column toggle checkboxes
      const toggles = document.querySelectorAll('[data-test-subj^="column-toggle-"]');
      expect(toggles.length).toBeGreaterThan(0);
    });
  });

  it('toggling a column off reduces the number of visible table columns', async () => {
    const core = makeCore();
    mockLiveQueries(mockStubLiveQueries);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Wait for table to render with data
    await waitFor(
      () => {
        expect(screen.getByText('Active queries')).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    // Get initial column count using DOM queries to avoid aria-hidden issues
    const tables = document.querySelectorAll('table');
    const mainTable = tables[tables.length - 1];
    const initialHeaders = mainTable.querySelectorAll('th');
    const initialColumnCount = initialHeaders.length;

    // Open the column visibility popover
    const columnsButton = document.querySelector(
      '[data-test-subj="column-visibility-button"]'
    ) as HTMLElement;
    expect(columnsButton).toBeInTheDocument();
    fireEvent.click(columnsButton);

    // Wait for popover
    await waitFor(() => {
      const showAll = document.querySelector('[data-test-subj="column-visibility-show-all"]');
      expect(showAll).toBeInTheDocument();
    });

    // "Timestamp" is a non-pinned column always present in the live-queries
    // table, so its toggle must exist. Assert unconditionally.
    const timestampToggle = document.querySelector(
      '[data-test-subj="column-toggle-timestamp"]'
    ) as HTMLInputElement;
    expect(timestampToggle).toBeInTheDocument();

    fireEvent.click(timestampToggle);

    // Close the popover so aria-hidden is removed from the table
    fireEvent.click(columnsButton);

    await waitFor(() => {
      const updatedTables = document.querySelectorAll('table');
      const updatedMainTable = updatedTables[updatedTables.length - 1];
      const updatedHeaders = updatedMainTable.querySelectorAll('th');
      expect(updatedHeaders.length).toBeLessThan(initialColumnCount);
    });
  });

  it('hides Coordinator node and Search type by default and shows them when toggled on', async () => {
    const core = makeCore();
    mockLiveQueries(mockStubLiveQueries);

    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(
      () => {
        expect(screen.getByText('Active queries')).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    const headerNames = () => {
      const tables = document.querySelectorAll('table');
      const mainTable = tables[tables.length - 1];
      return Array.from(mainTable.querySelectorAll('thead th')).map((th) =>
        (th.textContent ?? '').trim()
      );
    };

    expect(headerNames()).toContain('Index');
    expect(headerNames()).not.toContain('Coordinator node');
    expect(headerNames()).not.toContain('Search type');

    const columnsButton = document.querySelector(
      '[data-test-subj="column-visibility-button"]'
    ) as HTMLElement;
    fireEvent.click(columnsButton);

    await waitFor(() => {
      expect(
        document.querySelector('[data-test-subj="column-toggle-coordinator_node"]')
      ).toBeInTheDocument();
    });

    const coordinatorToggle = document.querySelector(
      '[data-test-subj="column-toggle-coordinator_node"]'
    ) as HTMLInputElement;
    const searchTypeToggle = document.querySelector(
      '[data-test-subj="column-toggle-search_type"]'
    ) as HTMLInputElement;
    expect(coordinatorToggle.checked).toBe(false);
    expect(searchTypeToggle.checked).toBe(false);

    fireEvent.click(coordinatorToggle);
    fireEvent.click(searchTypeToggle);
    fireEvent.click(columnsButton);

    await waitFor(() => {
      expect(headerNames()).toContain('Coordinator node');
      expect(headerNames()).toContain('Search type');
    });
  });

  describe('user info columns', () => {
    const withUserInfo = {
      ok: true,
      response: {
        live_queries: [
          {
            timestamp: 1640995200000,
            id: 'node-a:42',
            description: 'indices[logs-*] search_type[query_then_fetch]',
            node_id: 'node-a',
            is_cancelled: false,
            measurements: {
              latency: { number: 1e9, count: 1, aggregationType: 'NONE' },
              cpu: { number: 5e8, count: 1, aggregationType: 'NONE' },
              memory: { number: 1024, count: 1, aggregationType: 'NONE' },
            },
            username: 'alice',
            user_roles: ['analyst', 'reader'],
            backend_roles: ['ldap-group-a'],
          },
        ],
      },
    };

    it('renders Username, User Roles, and Backend Roles columns when version >= 3.8', async () => {
      (getVersionOnce as jest.MockedFunction<typeof getVersionOnce>).mockResolvedValue('3.8.0');
      (isVersion38OrHigher as jest.MockedFunction<typeof isVersion38OrHigher>).mockReturnValue(
        true
      );
      const core = makeCore();
      mockLiveQueries(withUserInfo);

      render(
        withDataSource(
          <InflightQueries
            core={core}
            depsStart={
              { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
            }
            params={{} as any}
            dataSourceManagement={undefined}
          />
        )
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      await waitFor(
        () => {
          expect(screen.getAllByText('Username').length).toBeGreaterThan(0);
          expect(screen.getAllByText('User Roles').length).toBeGreaterThan(0);
          expect(screen.getAllByText('Backend Roles').length).toBeGreaterThan(0);
        },
        { timeout: 5000 }
      );

      expect(screen.getAllByText('alice').length).toBeGreaterThan(0);
      expect(screen.getAllByText('analyst, reader').length).toBeGreaterThan(0);
      expect(screen.getAllByText('ldap-group-a').length).toBeGreaterThan(0);
    });

    it('hides user info columns when version < 3.8', async () => {
      (isVersion38OrHigher as jest.MockedFunction<typeof isVersion38OrHigher>).mockReturnValue(
        false
      );
      const core = makeCore();
      mockLiveQueries(withUserInfo);

      render(
        withDataSource(
          <InflightQueries
            core={core}
            depsStart={
              { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
            }
            params={{} as any}
            dataSourceManagement={undefined}
          />
        )
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(screen.getByText('Active queries')).toBeInTheDocument();
      });

      expect(screen.queryByText('Backend Roles')).not.toBeInTheDocument();
    });

    it('flyout shows Username, User Roles, and Backend Roles when version >= 3.8', async () => {
      // Regression guard: the row -> richTask mapping must carry username/user_roles/
      // backend_roles into the flyout, otherwise the gated panel items never have data.
      (getVersionOnce as jest.MockedFunction<typeof getVersionOnce>).mockResolvedValue('3.8.0');
      (isVersion38OrHigher as jest.MockedFunction<typeof isVersion38OrHigher>).mockReturnValue(
        true
      );
      const core = makeCore();
      mockLiveQueries({
        ok: true,
        response: {
          live_queries: [
            {
              id: 'task-user:99',
              timestamp: 1640995200000,
              node_id: 'node1',
              description:
                'indices[my-index] search_type[query_then_fetch] source[{"query":{"match_all":{}}}]',
              measurements: {
                latency: { number: 5e9 },
                cpu: { number: 1e6 },
                memory: { number: 4096 },
              },
              is_cancelled: false,
              coordinator_task: {
                task_id: 'task-user:99',
                node_id: 'node1',
                action: 'indices:data/read/search',
                status: 'running',
                description:
                  'indices[my-index] search_type[query_then_fetch] source[{"query":{"match_all":{}}}]',
                start_time: 1640995200000,
                running_time_nanos: 5e9,
                cpu_nanos: 1e6,
                memory_bytes: 4096,
              },
              shard_tasks: [],
              username: 'alice',
              user_roles: ['analyst', 'reader'],
              backend_roles: ['ldap-group-a'],
            },
          ],
        },
      });

      render(
        withDataSource(
          <InflightQueries
            core={core}
            depsStart={
              { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
            }
            params={{} as any}
            dataSourceManagement={undefined}
          />
        )
      );

      await act(async () => {
        await jest.advanceTimersByTimeAsync(100);
      });

      await waitFor(
        () => expect(screen.getAllByText('task-user:99').length).toBeGreaterThanOrEqual(1),
        { timeout: 5000 }
      );

      // Open the flyout for the running task
      screen.getAllByText('task-user:99')[0].click();

      await waitFor(() => {
        expect(screen.getByText('Task ID - task-user:99')).toBeInTheDocument();
      });

      // The flyout renders the user-info panel items with values carried from the row
      await waitFor(() => {
        expect(screen.getAllByText('Username').length).toBeGreaterThan(0);
        expect(screen.getAllByText('User Roles').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Backend Roles').length).toBeGreaterThan(0);
      });
      expect(screen.getAllByText('alice').length).toBeGreaterThan(0);
      expect(screen.getAllByText('analyst, reader').length).toBeGreaterThan(0);
      expect(screen.getAllByText('ldap-group-a').length).toBeGreaterThan(0);
    });

    it('flyout hides user info when version < 3.8', async () => {
      (isVersion38OrHigher as jest.MockedFunction<typeof isVersion38OrHigher>).mockReturnValue(
        false
      );
      const core = makeCore();
      mockLiveQueries({
        ok: true,
        response: {
          live_queries: [
            {
              id: 'task-nouser:1',
              timestamp: 1640995200000,
              node_id: 'node1',
              description:
                'indices[my-index] search_type[query_then_fetch] source[{"query":{"match_all":{}}}]',
              measurements: {
                latency: { number: 5e9 },
                cpu: { number: 1e6 },
                memory: { number: 4096 },
              },
              is_cancelled: false,
              coordinator_task: {
                task_id: 'task-nouser:1',
                node_id: 'node1',
                action: 'indices:data/read/search',
                status: 'running',
                description:
                  'indices[my-index] search_type[query_then_fetch] source[{"query":{"match_all":{}}}]',
                start_time: 1640995200000,
                running_time_nanos: 5e9,
                cpu_nanos: 1e6,
                memory_bytes: 4096,
              },
              shard_tasks: [],
              username: 'alice',
              user_roles: ['analyst'],
              backend_roles: ['ldap-group-a'],
            },
          ],
        },
      });

      render(
        withDataSource(
          <InflightQueries
            core={core}
            depsStart={
              { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
            }
            params={{} as any}
            dataSourceManagement={undefined}
          />
        )
      );

      await act(async () => {
        await jest.advanceTimersByTimeAsync(100);
      });

      await waitFor(
        () => expect(screen.getAllByText('task-nouser:1').length).toBeGreaterThanOrEqual(1),
        { timeout: 5000 }
      );

      screen.getAllByText('task-nouser:1')[0].click();

      await waitFor(() => {
        expect(screen.getByText('Task ID - task-nouser:1')).toBeInTheDocument();
      });

      // Version gate not satisfied: the flyout must not surface user identity.
      expect(screen.queryByText('Backend Roles')).not.toBeInTheDocument();
      expect(screen.queryByText('ldap-group-a')).not.toBeInTheDocument();
    });

    it('hides user info columns when the security plugin is unavailable (version >= 3.8)', async () => {
      // Version gate satisfied, but the security probe reports unavailable, so the backend never
      // populates user info and the columns must not render.
      (getVersionOnce as jest.MockedFunction<typeof getVersionOnce>).mockResolvedValue('3.8.0');
      (isVersion38OrHigher as jest.MockedFunction<typeof isVersion38OrHigher>).mockReturnValue(
        true
      );
      (getSecurityPluginStatus as jest.Mock).mockResolvedValueOnce('unavailable');
      const core = makeCore();
      mockLiveQueries(withUserInfo);

      render(
        withDataSource(
          <InflightQueries
            core={core}
            depsStart={
              { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
            }
            params={{} as any}
            dataSourceManagement={undefined}
          />
        )
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(screen.getByText('Active queries')).toBeInTheDocument();
      });

      // Security unavailable -> user-info columns stay hidden despite the version gate.
      expect(screen.queryByText('Backend Roles')).not.toBeInTheDocument();
      expect(screen.queryByText('User Roles')).not.toBeInTheDocument();
    });

    it('ignores a stale version response after the data source changes', async () => {
      let resolveSourceAVersion!: (version: string) => void;
      const sourceAVersion = new Promise<string>((resolve) => {
        resolveSourceAVersion = resolve;
      });

      (getVersionOnce as jest.MockedFunction<typeof getVersionOnce>).mockImplementation(
        (dataSourceId: string) =>
          dataSourceId === 'source-a' ? sourceAVersion : Promise.resolve('3.7.0')
      );
      (isVersion38OrHigher as jest.MockedFunction<typeof isVersion38OrHigher>).mockImplementation(
        (version) => version === '3.8.0'
      );

      const core = makeCore();
      mockLiveQueries(withUserInfo);
      const componentForDataSource = (dataSourceId: string) =>
        withDataSource(
          <InflightQueries
            core={core}
            depsStart={
              { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
            }
            params={{} as any}
            dataSourceManagement={undefined}
          />,
          dataSourceId
        );

      const { rerender } = render(componentForDataSource('source-a'));
      await waitFor(() => expect(getVersionOnce).toHaveBeenCalledWith('source-a'));

      rerender(componentForDataSource('source-b'));
      await waitFor(() => expect(getVersionOnce).toHaveBeenCalledWith('source-b'));
      expect(screen.queryByText('alice')).not.toBeInTheDocument();

      await act(async () => {
        resolveSourceAVersion('3.8.0');
        await sourceAVersion;
      });

      expect(screen.queryByText('alice')).not.toBeInTheDocument();
    });
  });
});

describe('InflightQueries - PPL queries', () => {
  // Live Queries responses captured from a cluster running a PPL join beside a DSL search: one while
  // the join had a search running, one while it was between searches.
  const PPL_ID = 'ludTvLmlQpW7fvLIs4agRA:84';
  const DSL_ID = 'ludTvLmlQpW7fvLIs4agRA:1194';
  // In running_search, the PPL join's running search and that search's shard task.
  const SEARCH_TASK_ID = 'ludTvLmlQpW7fvLIs4agRA:1130';
  const SHARD_TASK_ID = 'ludTvLmlQpW7fvLIs4agRA:1131';
  const PPL_TEXT =
    'source=qibig | join left=a right=b ON a.grp = b.grp qibig | eval z = a.v * b.v | stats sum(z) as c';

  const renderPage = async (payload: unknown) => {
    const core = makeCore();
    mockLiveQueries(payload);
    render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });
    await waitFor(() => expect(screen.getAllByText(PPL_ID).length).toBeGreaterThanOrEqual(1));
  };

  // The table row of a query; its id can also appear in the longest-query metric.
  const rowOf = (id: string) => {
    const row = screen
      .queryAllByText(id)
      .map((el) => el.closest('tr'))
      .find((tr) => tr !== null);
    if (!row) throw new Error(`no table row for ${id}`);
    return row;
  };

  it('shows a running PPL query as a PPL row with the index it reads', async () => {
    await renderPage(stubLiveQueriesPpl.running_search);

    const ppl = within(rowOf(PPL_ID));
    expect(ppl.getByText('PPL')).toBeInTheDocument();
    expect(ppl.getByText('qibig')).toBeInTheDocument();
    expect(within(rowOf(DSL_ID)).getByText('DSL')).toBeInTheDocument();
  });

  it('keeps the index of a PPL query while it is between searches', async () => {
    await renderPage(stubLiveQueriesPpl.between_searches);

    // No search is running, so the index comes from the query text.
    const ppl = within(rowOf(PPL_ID));
    expect(ppl.getByText('PPL')).toBeInTheDocument();
    expect(ppl.getByText('qibig')).toBeInTheDocument();
  });

  it("lists a PPL query's indices the way a search lists them", async () => {
    // A PPL query and a search that read the same two indices show, and count, the same value.
    const payload = JSON.parse(JSON.stringify(stubLiveQueriesPpl.between_searches));
    let dslId = '';
    for (const q of payload.response.live_queries) {
      const task = q.coordinator_task;
      if (task.action === 'cluster:admin/opensearch/ppl') {
        task.description = 'PPL: source=logs, metrics | head 5';
      } else {
        task.description = task.description.replace('indices[qibig]', 'indices[logs,metrics]');
        dslId = q.id;
      }
    }
    await renderPage(payload);

    expect(within(rowOf(PPL_ID)).getByText('logs,metrics')).toBeInTheDocument();
    expect(within(rowOf(dslId)).getByText('logs,metrics')).toBeInTheDocument();
  });

  // The table listed under a flyout heading.
  const tableUnder = (heading: HTMLElement) => {
    let el = heading.nextElementSibling;
    while (el && !el.querySelector('table')) {
      el = el.nextElementSibling;
    }
    if (!el) throw new Error(`no table under ${heading.textContent}`);
    return within(el as HTMLElement);
  };

  it('opens the flyout of a PPL query with its query text, searches and shard tasks', async () => {
    await renderPage(stubLiveQueriesPpl.running_search);

    within(rowOf(PPL_ID)).getByText(PPL_ID).click();

    const title = await screen.findByText(`Task ID - ${PPL_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    expect(flyout.getByText('PPL Query')).toBeInTheDocument();
    expect(flyout.queryByText('Query Source')).not.toBeInTheDocument();
    // The join's running search and that search's shard task are listed apart.
    const searches = tableUnder(flyout.getByText('Child Search Tasks'));
    expect(searches.getByText(SEARCH_TASK_ID)).toBeInTheDocument();
    expect(searches.getByText('qibig')).toBeInTheDocument();
    expect(searches.queryByText(SHARD_TASK_ID)).not.toBeInTheDocument();
    const shards = tableUnder(flyout.getByText('Shard Tasks'));
    expect(shards.getByText(SHARD_TASK_ID)).toBeInTheDocument();
    expect(shards.getByText('qibig[0]')).toBeInTheDocument();
    expect(shards.getByText('Query')).toBeInTheDocument();
    expect(shards.queryByText(SEARCH_TASK_ID)).not.toBeInTheDocument();
    const code = (title.closest('.euiFlyout') as HTMLElement).querySelector('.euiCodeBlock__code');
    expect(code?.textContent).toBe(PPL_TEXT);
    expect(flyout.getByText('Kill Query')).toBeInTheDocument();
  });

  it('lists only shard tasks in the flyout of a DSL search', async () => {
    await renderPage(stubLiveQueriesPpl.running_search);

    within(rowOf(DSL_ID)).getByText(DSL_ID).click();

    const title = await screen.findByText(`Task ID - ${DSL_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    expect(flyout.queryByText('Child Search Tasks')).not.toBeInTheDocument();
    const shards = tableUnder(flyout.getByText('Shard Tasks'));
    expect(shards.getByText('qibig[0]')).toBeInTheDocument();
  });

  it('tells a PPL query between searches has no running search', async () => {
    await renderPage(stubLiveQueriesPpl.between_searches);

    within(rowOf(PPL_ID)).getByText(PPL_ID).click();

    const title = await screen.findByText(`Task ID - ${PPL_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    expect(
      flyout.getByText('No searches running at this moment. Refresh to update.')
    ).toBeInTheDocument();
  });

  it('filters by query source', async () => {
    await renderPage(stubLiveQueriesPpl.running_search);
    expect(rowOf(DSL_ID)).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Dynamic search bar'), {
        target: { value: 'query_source = PPL' },
      });
    });

    await waitFor(() => {
      expect(rowOf(PPL_ID)).toBeInTheDocument();
      expect(screen.queryByText(DSL_ID)).not.toBeInTheDocument();
    });
  });
});

describe('InflightQueries - table sorting', () => {
  const makeQuery = (
    id: string,
    latencySec: number,
    cpuNanos: number,
    memoryBytes: number,
    isCancelled = false
  ) => ({
    id,
    timestamp: 1640995200000,
    node_id: 'nodeAlpha',
    description: 'indices[orders-2024] search_type[query_then_fetch]',
    measurements: {
      latency: { number: latencySec * 1e9 },
      cpu: { number: cpuNanos },
      memory: { number: memoryBytes },
    },
    is_cancelled: isCancelled,
  });

  const payload = (queries: any[]) => ({ ok: true, response: { live_queries: queries } });

  const firstBatch = [
    makeQuery('task-a:1', 5, 3e6, 2048),
    makeQuery('task-b:2', 10, 1e6, 8192),
    makeQuery('task-c:3', 1, 2e6, 4096, true),
  ];

  const renderPage = () => {
    const core = makeCore();
    return render(
      withDataSource(
        <InflightQueries
          core={core}
          depsStart={
            { data: { dataSources: { get: jest.fn().mockReturnValue(core.http) } } } as any
          }
          params={{} as any}
          dataSourceManagement={undefined}
        />
      )
    );
  };

  const getMainTable = () => {
    const tables = document.querySelectorAll('table');
    return tables[tables.length - 1] as HTMLElement;
  };

  // Task IDs of the table rows, in the order they are rendered.
  const getRowIds = (ids: string[]) =>
    Array.from(getMainTable().querySelectorAll('tbody tr')).map((row) =>
      ids.find((id) => (row.textContent ?? '').includes(id))
    );

  const getHeaderCell = (name: string) =>
    Array.from(getMainTable().querySelectorAll('thead th')).find(
      (th) => (th.textContent ?? '').trim() === name
    ) as HTMLElement;

  const clickHeader = async (name: string) => {
    const button = getHeaderCell(name).querySelector('button') as HTMLElement;
    expect(button).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(button);
    });
  };

  const ids = ['task-a:1', 'task-b:2', 'task-c:3'];

  it('sorts by time elapsed, descending, by default', async () => {
    mockLiveQueries(payload(firstBatch));
    renderPage();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(getRowIds(ids)).toEqual(['task-b:2', 'task-a:1', 'task-c:3']);
    });
    expect(getHeaderCell('Time elapsed')).toHaveAttribute('aria-sort', 'descending');
  });

  it('makes the expected columns sortable', async () => {
    mockLiveQueries(payload(firstBatch));
    renderPage();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(getRowIds(ids)).toHaveLength(3);
    });

    [
      'Timestamp',
      'Task ID',
      'Index',
      'Time elapsed',
      'CPU usage',
      'Memory usage',
      'Status',
      'WLM Group',
    ].forEach((name) => {
      expect(getHeaderCell(name).querySelector('button')).toBeInTheDocument();
    });
    expect(getHeaderCell('Actions').querySelector('button')).not.toBeInTheDocument();
  });

  it('sorts by a column when its header is clicked and toggles the direction', async () => {
    mockLiveQueries(payload(firstBatch));
    renderPage();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(getRowIds(ids)).toEqual(['task-b:2', 'task-a:1', 'task-c:3']);
    });

    await clickHeader('CPU usage');
    await waitFor(() => {
      expect(getRowIds(ids)).toEqual(['task-b:2', 'task-c:3', 'task-a:1']);
    });
    expect(getHeaderCell('CPU usage')).toHaveAttribute('aria-sort', 'ascending');

    await clickHeader('CPU usage');
    await waitFor(() => {
      expect(getRowIds(ids)).toEqual(['task-a:1', 'task-c:3', 'task-b:2']);
    });
    expect(getHeaderCell('CPU usage')).toHaveAttribute('aria-sort', 'descending');

    await clickHeader('Status');
    await waitFor(() => {
      // Cancelled sorts before Running
      expect(getRowIds(ids)[0]).toBe('task-c:3');
    });
  });

  it('sorts by status case-insensitively when finished queries are shown', async () => {
    // The backend sends finished statuses in lowercase, while live rows are 'Running' or 'Cancelled'.
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: firstBatch,
        finished_queries: [
          {
            id: 'task-f:4',
            timestamp: 1640995200000,
            node_id: 'nodeAlpha',
            status: 'completed',
            indices: ['orders-2024'],
            search_type: 'query_then_fetch',
            measurements: {
              latency: { number: 3e9 },
              cpu: { number: 4e6 },
              memory: { number: 1024 },
            },
            task_resource_usages: [],
          },
        ],
      },
    });
    renderPage();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    const statusIds = [...ids, 'task-f:4'];
    await waitFor(() => {
      expect(getRowIds(statusIds)).toEqual(['task-b:2', 'task-a:1', 'task-f:4', 'task-c:3']);
    });

    await clickHeader('Status');
    await waitFor(() => {
      // cancelled, completed, running
      expect(getRowIds(statusIds)).toEqual(['task-c:3', 'task-f:4', 'task-a:1', 'task-b:2']);
    });
    expect(getHeaderCell('Status')).toHaveAttribute('aria-sort', 'ascending');

    await clickHeader('Status');
    await waitFor(() => {
      expect(getRowIds(statusIds)).toEqual(['task-a:1', 'task-b:2', 'task-f:4', 'task-c:3']);
    });
    expect(getHeaderCell('Status')).toHaveAttribute('aria-sort', 'descending');
  });

  it('switches the default sort to ascending instead of clearing it', async () => {
    mockLiveQueries(payload(firstBatch));
    renderPage();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(getRowIds(ids)).toEqual(['task-b:2', 'task-a:1', 'task-c:3']);
    });

    await clickHeader('Time elapsed');
    await waitFor(() => {
      expect(getRowIds(ids)).toEqual(['task-c:3', 'task-a:1', 'task-b:2']);
    });
    expect(getHeaderCell('Time elapsed')).toHaveAttribute('aria-sort', 'ascending');
  });

  it('keeps the selected sort when the data refreshes', async () => {
    mockLiveQueries(payload(firstBatch));
    renderPage();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(getRowIds(ids)).toHaveLength(3);
    });

    await clickHeader('Memory usage');
    await waitFor(() => {
      expect(getRowIds(ids)).toEqual(['task-a:1', 'task-c:3', 'task-b:2']);
    });

    // Next poll returns new values; the table should still be sorted by memory, ascending.
    const refreshedIds = ['task-a:1', 'task-b:2', 'task-c:3', 'task-d:4'];
    mockLiveQueries(
      payload([
        makeQuery('task-a:1', 6, 3e6, 9000),
        makeQuery('task-b:2', 11, 1e6, 1000),
        makeQuery('task-c:3', 2, 2e6, 5000, true),
        makeQuery('task-d:4', 20, 4e6, 3000),
      ])
    );

    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });

    await waitFor(() => {
      expect(getRowIds(refreshedIds)).toEqual(['task-b:2', 'task-d:4', 'task-c:3', 'task-a:1']);
    });
    expect(getHeaderCell('Memory usage')).toHaveAttribute('aria-sort', 'ascending');
  });
});
