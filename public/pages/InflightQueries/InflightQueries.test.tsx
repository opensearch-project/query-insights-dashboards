/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { CoreStart } from 'opensearch-dashboards/public';
import { render, screen, waitFor, act, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Route, useLocation } from 'react-router-dom';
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
import stubLiveQueries from '../../../cypress/fixtures/stub_live_queries.json';
import stubLiveQueriesPpl from '../../../cypress/fixtures/stub_live_queries_ppl.json';
import { DEFAULT_REFRESH_INTERVAL } from '../../../common/constants';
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
        addWarning: jest.fn(),
        addDanger: jest.fn(),
      },
    },
  }) as unknown as CoreStart;

const withDataSource = (ui: React.ReactNode, dataSourceId = 'default') => (
  <MemoryRouter>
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

// The query string of the route, as the page last left it.
const routerLocation = { search: '' };
const LocationProbe = () => (
  <Route
    render={({ location }) => {
      routerLocation.search = location.search;
      return null;
    }}
  />
);

const inflightPage = (
  core: CoreStart,
  dataSource: { id: string; label?: string } = { id: 'default' },
  initialEntries?: string[]
) => (
  <MemoryRouter initialEntries={initialEntries}>
    <LocationProbe />
    <DataSourceContext.Provider value={{ dataSource, setDataSource: jest.fn() }}>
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
  {
    initialEntries,
    onDataSourceChange,
  }: { initialEntries?: string[]; onDataSourceChange?: () => void } = {}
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
        <LocationProbe />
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
            onDataSourceChange={onDataSourceChange}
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

const QUERY_INSIGHTS_DENIED = "You don't have permission to view Query Insights data.";
const FINISHED_QUERIES_DENIED = "You don't have permission to view finished queries.";
const accessDeniedHeading = () =>
  screen.getByRole('heading', { level: 2, name: QUERY_INSIGHTS_DENIED });

const getBySubj = (subj: string) =>
  document.querySelector(`[data-test-subj="${subj}"]`) as HTMLElement;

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

// The data source, workload group and finished-queries flag of each live queries request.
const liveQueryRequests = () =>
  (retrieveLiveQueries as jest.Mock).mock.calls.map(([, ...request]) => request);

// Applies a change, such as settling a pending request, and flushes the resulting updates.
const settle = async (change: () => void) => {
  await act(async () => {
    change();
    await Promise.resolve();
  });
};

const advanceTimers = async (ms: number) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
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
  routerLocation.search = '';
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

// The MDS picker writes the selected data source to the URL.
afterEach(() => window.history.replaceState({}, '', '/'));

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
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockRejectedValue({
      statusCode: 403,
      body: { message: '[security_exception] no permissions for live queries' },
    });
    render(inflightPage(makeCore()));

    await waitFor(() => expect(accessDeniedHeading()).toBeInTheDocument());
    expect(screen.queryByText('Active queries')).not.toBeInTheDocument();
    // Polling stops while access is denied.
    await advanceTimers(30_000);
    expect(retrieveLiveQueries).toHaveBeenCalledTimes(1);
  });

  it('ignores a forbidden response from a previously selected data source', async () => {
    const core = makeCore();
    const sourceARequest = createDeferred<LiveSearchQueryResponse>();
    const sourceBRequest = createDeferred<LiveSearchQueryResponse>();
    (isVersion33OrHigher as jest.MockedFunction<typeof isVersion33OrHigher>).mockReturnValue(false);
    (isVersion37OrHigher as jest.MockedFunction<typeof isVersion37OrHigher>).mockReturnValue(false);
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockImplementation(
      (_core, dataSourceId) =>
        dataSourceId === 'source-a' ? sourceARequest.promise : sourceBRequest.promise
    );

    const { rerender } = render(inflightPage(core, { id: 'source-a' }));
    await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(1));
    rerender(inflightPage(core, { id: 'source-b' }));
    await waitFor(() => expect(liveQueryRequests()).toContainEqual(['source-b', undefined, false]));

    await settle(() => sourceARequest.reject({ statusCode: 403 }));
    expect(screen.queryByText(QUERY_INSIGHTS_DENIED)).not.toBeInTheDocument();
    await settle(() => sourceBRequest.resolve({ ok: true, response: { live_queries: [] } }));
    await waitFor(() => expect(screen.getByText('Active queries')).toBeInTheDocument());
  });

  it('keeps the first response when the MDS picker reports the local cluster as an empty id', async () => {
    const core = makeCore();
    const firstRequest = createDeferred<LiveSearchQueryResponse>();
    (isVersion33OrHigher as jest.MockedFunction<typeof isVersion33OrHigher>).mockReturnValue(false);
    (isVersion37OrHigher as jest.MockedFunction<typeof isVersion37OrHigher>).mockReturnValue(false);
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>)
      .mockReturnValueOnce(firstRequest.promise)
      .mockResolvedValue({ ok: true, response: { live_queries: [] } });

    // Without a dataSource URL param the id is unset until the picker reports the local cluster.
    const { rerender } = render(inflightPage(core, {} as { id: string }));
    await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(1));
    rerender(inflightPage(core, { id: '', label: 'Local cluster' }));
    await settle(() => firstRequest.resolve(rowsFor('local-task:1')));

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
    (isVersion33OrHigher as jest.Mock).mockImplementation((version) => version === '3.7.0');
    (isVersion37OrHigher as jest.Mock).mockImplementation((version) => version === '3.7.0');
    mockLiveQueries({ ok: true, response: { live_queries: [] } });

    const { rerender } = render(inflightPage(core, { id: 'source-a' }));
    await waitFor(() => expect(getVersionOnce).toHaveBeenCalledWith('source-a'));
    await waitFor(() => expect(screen.getAllByText('WLM Group').length).toBeGreaterThan(0));
    rerender(inflightPage(core, { id: 'source-b' }));
    await waitFor(() => expect(liveQueryRequests()).toContainEqual(['source-b', undefined, false]));
    await settle(() => sourceBVersion.resolve('3.0.0'));

    expect(liveQueryRequests()).not.toContainEqual(['source-b', undefined, true]);
    expect(screen.queryByText('WLM Group')).not.toBeInTheDocument();
  });

  it('reloads parent settings after selecting a different MDS data source', async () => {
    const onDataSourceChange = jest.fn();
    renderWithDataSourcePicker(makeCore(), ['source-a', 'source-b'], { onDataSourceChange });

    fireEvent.click(screen.getByRole('button', { name: 'Select source-b' }));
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
    renderWithDataSourcePicker(core, ['source-y'], { onDataSourceChange });
    await waitFor(() =>
      expect(screen.getAllByText('node-A1B2C4E5:3614').length).toBeGreaterThan(0)
    );

    fireEvent.click(screen.getByRole('button', { name: 'Select source-y' }));
    await advanceTimers(100);

    expect(screen.getAllByText('node-A1B2C4E5:3614').length).toBeGreaterThan(0);
    // Top N still reloads, because it reads the data source from the URL.
    expect(onDataSourceChange).toHaveBeenCalledTimes(1);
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
              latency: { number: 2000 },
              cpu: { number: 2e6 },
              memory: { number: 2048 },
            },
            task_resource_usages: [],
          },
        ],
      },
    };
    const WLM_VIEW_LINK = '/LiveQueries?wlmGroupId=ANALYTICS_WORKLOAD_GROUP';

    // Renders the page while its version check and its first request are pending.
    const renderWithPendingVersion = async (core: CoreStart, initialEntries?: string[]) => {
      const version = createDeferred<string>();
      const firstRequest = createDeferred<LiveSearchQueryResponse>();
      (getVersionOnce as jest.Mock).mockReturnValue(version.promise);
      (retrieveLiveQueries as jest.Mock).mockReturnValueOnce(firstRequest.promise);
      render(inflightPage(core, undefined, initialEntries));
      await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(1));
      return { version, firstRequest };
    };

    // Uses the router's own location, so the page sees the route changes it makes.
    const followRouterLocation = () =>
      (useLocation as jest.Mock).mockImplementation(
        jest.requireActual('react-router-dom').useLocation
      );

    it('refetches with finished queries as soon as the first fetch settles', async () => {
      mockLiveQueries(finishedQueriesPayload);
      const { version, firstRequest } = await renderWithPendingVersion(makeCore());

      await settle(() => version.resolve('3.7.0'));
      // A refresh requested meanwhile joins the same follow-up.
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(retrieveLiveQueries).toHaveBeenCalledTimes(1);
      await settle(() => firstRequest.resolve({ ok: true, response: { live_queries: [] } }));

      await waitFor(() => expect(screen.getAllByText('finished-1').length).toBeGreaterThan(0));
      expect(liveQueryRequests()).toEqual([
        ['default', undefined, false],
        ['default', undefined, true],
      ]);
      // The follow-up runs once. The next fetch waits for the poll.
      await advanceTimers(10_000);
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
      (retrieveLiveQueries as jest.Mock).mockReturnValue(new Promise(() => undefined));
      const { version, firstRequest } = await renderWithPendingVersion(core);
      const followUpRequest = createDeferred<any>();
      (retrieveLiveQueries as jest.Mock).mockReturnValueOnce(followUpRequest.promise);
      fireEvent.click(getBySubj('live-queries-autorefresh-toggle'));

      await settle(() => version.resolve('3.7.0'));
      expect(retrieveLiveQueries).toHaveBeenCalledTimes(1);
      await settle(() => firstRequest.resolve({ ok: true, response: { live_queries: [] } }));
      await waitFor(() =>
        expect(liveQueryRequests()).toEqual([
          ['default', undefined, false],
          ['default', undefined, true],
        ])
      );
      await settle(() => followUpRequest.resolve(finishedQueriesPayload));
      await waitFor(() => expect(screen.getAllByText('finished-1').length).toBeGreaterThan(0));

      // Nothing polls, and the re-render from the new group options does not queue another fetch.
      await advanceTimers(60_000);
      expect(retrieveLiveQueries).toHaveBeenCalledTimes(2);
      expect(core.http.get).toHaveBeenCalledWith('/api/_wlm/stats', expect.anything());
    });

    it('does not run the follow-up while access is denied', async () => {
      const { version, firstRequest } = await renderWithPendingVersion(makeCore());
      await settle(() => version.resolve('3.7.0'));
      await settle(() => firstRequest.reject({ statusCode: 403 }));
      await waitFor(() => expect(accessDeniedHeading()).toBeInTheDocument());

      await advanceTimers(60_000);
      expect(retrieveLiveQueries).toHaveBeenCalledTimes(1);
    });

    it('keeps the workload group of a WLM View link across polls', async () => {
      followRouterLocation();
      mockLiveQueries({
        ok: true,
        response: {
          live_queries: [],
          finished_queries: [
            {
              ...finishedQueriesPayload.response.finished_queries[0],
              wlm_group_id: 'ANALYTICS_WORKLOAD_GROUP',
            },
          ],
        },
      });
      const { version, firstRequest } = await renderWithPendingVersion(makeCore(), [WLM_VIEW_LINK]);
      await settle(() => version.resolve('3.7.0'));
      await settle(() => firstRequest.resolve({ ok: true, response: { live_queries: [] } }));
      await waitFor(() => expect(screen.getAllByText('finished-1').length).toBeGreaterThan(0));

      // The follow-up and the polls keep the group, which stays in the URL.
      await advanceTimers(DEFAULT_REFRESH_INTERVAL + 100);
      await advanceTimers(DEFAULT_REFRESH_INTERVAL);
      expect(liveQueryRequests()).toEqual([
        ['default', 'ANALYTICS_WORKLOAD_GROUP', false],
        ['default', 'ANALYTICS_WORKLOAD_GROUP', true],
        ['default', 'ANALYTICS_WORKLOAD_GROUP', true],
        ['default', 'ANALYTICS_WORKLOAD_GROUP', true],
      ]);
      expect(routerLocation.search).toBe('?wlmGroupId=ANALYTICS_WORKLOAD_GROUP');
    });

    it.each([
      ['clicking Refresh', () => fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))],
      [
        'toggling Auto-refresh',
        () => fireEvent.click(getBySubj('live-queries-autorefresh-toggle')),
      ],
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
    ])('keeps the workload group of a WLM View link after %s', async (_action, userAction) => {
      followRouterLocation();
      mockLiveQueries({ ok: true, response: { live_queries: [] } });
      render(inflightPage(makeCore(), undefined, [WLM_VIEW_LINK]));
      // The landing fetches keep the group.
      await waitFor(() =>
        expect(liveQueryRequests().pop()).toEqual(['default', 'ANALYTICS_WORKLOAD_GROUP', true])
      );
      await advanceTimers(100);
      const landingRequests = liveQueryRequests().length;

      userAction();
      await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(landingRequests + 1));
      expect(liveQueryRequests()[landingRequests][1]).toBe('ANALYTICS_WORKLOAD_GROUP');
    });

    // The View links of the WLM page name the data source too.
    const WLM_VIEW_LINK_WITH_SOURCE = `${WLM_VIEW_LINK}&dataSourceId=source-a`;

    it('removes only the workload group from the URL when its filter is removed', async () => {
      followRouterLocation();
      mockLiveQueries({ ok: true, response: { live_queries: [] } });
      render(inflightPage(makeCore(), { id: 'source-a' }, [WLM_VIEW_LINK_WITH_SOURCE]));
      await waitFor(() =>
        expect(liveQueryRequests().pop()).toEqual(['source-a', 'ANALYTICS_WORKLOAD_GROUP', true])
      );
      // Group names have not loaded, so the filter shows the group id.
      expect(getBySubj('live-queries-wlm-group-filter')).toHaveTextContent(
        'WLM group: ANALYTICS_WORKLOAD_GROUP'
      );

      fireEvent.click(screen.getByRole('button', { name: 'Remove WLM group filter' }));
      await waitFor(() => expect(liveQueryRequests().pop()).toEqual(['source-a', undefined, true]));
      expect(routerLocation.search).toBe('?dataSourceId=source-a');
      expect(getBySubj('live-queries-wlm-group-filter')).toBeNull();
    });

    it('clears the workload group of a WLM View link when the data source changes', async () => {
      followRouterLocation();
      mockLiveQueries({ ok: true, response: { live_queries: [] } });
      renderWithDataSourcePicker(makeCore(), ['source-a', 'source-b'], {
        initialEntries: [WLM_VIEW_LINK_WITH_SOURCE],
      });
      await waitFor(() =>
        expect(liveQueryRequests()).toContainEqual(['source-a', 'ANALYTICS_WORKLOAD_GROUP', true])
      );
      expect(getBySubj('live-queries-wlm-group-filter')).not.toBeNull();

      // Workload group ids belong to one cluster.
      fireEvent.click(screen.getByRole('button', { name: 'Select source-b' }));
      await waitFor(() =>
        expect(liveQueryRequests()).toContainEqual(['source-b', undefined, true])
      );
      expect(liveQueryRequests()).not.toContainEqual([
        'source-b',
        'ANALYTICS_WORKLOAD_GROUP',
        expect.anything(),
      ]);
      expect(routerLocation.search).toBe('?dataSourceId=source-a');
      expect(getBySubj('live-queries-wlm-group-filter')).toBeNull();
    });

    it('ignores the workload group of a WLM View link that names another data source', async () => {
      // Browser Back can return to the link after the data source was switched on another page.
      followRouterLocation();
      mockLiveQueries({ ok: true, response: { live_queries: [] } });
      render(inflightPage(makeCore(), { id: 'source-b' }, [WLM_VIEW_LINK_WITH_SOURCE]));
      await waitFor(() =>
        expect(liveQueryRequests()).toContainEqual(['source-b', undefined, true])
      );
      expect(liveQueryRequests().map(([, groupId]) => groupId)).not.toContain(
        'ANALYTICS_WORKLOAD_GROUP'
      );
      expect(getBySubj('live-queries-wlm-group-filter')).toBeNull();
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

  it('shows workload group names in the WLM Group column and the group filter as soon as they load', async () => {
    const core = makeCore();
    const navigateToApp = jest.fn();
    Object.assign(core, { application: { navigateToApp } });
    let workloadGroupCalls = 0;
    (core.http.get as jest.Mock).mockImplementation((url: string) => {
      if (url === '/api/_wlm/workload_group') {
        workloadGroupCalls += 1;
        return Promise.resolve({ workload_groups: [{ _id: 'group-id-1', name: 'analytics' }] });
      }
      if (url === '/api/_wlm/stats') {
        return Promise.resolve({ node1: { workload_groups: { 'group-id-1': {} } } });
      }
      return Promise.resolve({});
    });
    const [liveQuery] = rowsFor('live-task:1').response!.live_queries;
    const payload = {
      ok: true,
      response: { live_queries: [{ ...liveQuery, wlm_group_id: 'group-id-1' }] },
    };
    // The first group call detects WLM and the second loads the names. Only the fetch that loads
    // the names fills the rows, and later requests stay open, as the next poll is 30 s away.
    let namesFetched = false;
    (retrieveLiveQueries as jest.Mock).mockImplementation(() => {
      if (workloadGroupCalls < 2) return Promise.resolve(payload);
      if (namesFetched) return new Promise(() => undefined);
      namesFetched = true;
      return Promise.resolve(payload);
    });
    // The page is opened from a View link of the WLM page.
    (useLocation as jest.Mock).mockReturnValue({ search: '?wlmGroupId=group-id-1' });
    render(inflightPage(core));

    await screen.findByRole('button', { name: 'analytics' });
    expect(screen.queryByText('group-id-1')).not.toBeInTheDocument();
    expect(getBySubj('live-queries-wlm-group-filter')).toHaveTextContent('WLM group: analytics');
    // The rows carry the name too, so the search bar finds it before the next poll.
    fireEvent.change(screen.getByLabelText('Dynamic search bar'), {
      target: { value: 'wlm_group = analytics' },
    });
    const table = within(screen.getByRole('table'));
    await waitFor(() => expect(table.getByText('live-task:1')).toBeInTheDocument());

    // The WLM details page looks the group up by its name.
    fireEvent.click(table.getByRole('button', { name: 'analytics' }));
    expect(navigateToApp).toHaveBeenCalledWith('workloadManagement', {
      path: '#/wlm-details?name=analytics&dataSourceId=default',
    });
  });

  it('shows workload group names when WLM is detected during a fetch', async () => {
    const core = makeCore();
    const detection = createDeferred<unknown>();
    let workloadGroupCalls = 0;
    (core.http.get as jest.Mock).mockImplementation((url: string) => {
      if (url === '/api/_wlm/workload_group') {
        // The first call detects WLM, and later ones load the group names.
        workloadGroupCalls += 1;
        return workloadGroupCalls === 1
          ? detection.promise
          : Promise.resolve({ workload_groups: [{ _id: 'group-id-1', name: 'analytics' }] });
      }
      if (url === '/api/_wlm/stats') {
        return Promise.resolve({ node1: { workload_groups: { 'group-id-1': {} } } });
      }
      return Promise.resolve({});
    });
    const [liveQuery] = rowsFor('live-task:1').response!.live_queries;
    const payload: LiveSearchQueryResponse = {
      ok: true,
      response: { live_queries: [{ ...liveQuery, wlm_group_id: 'group-id-1' }] },
    };
    mockLiveQueries(payload);
    const versionFetch = createDeferred<LiveSearchQueryResponse>();
    (retrieveLiveQueries as jest.Mock)
      .mockResolvedValueOnce(payload)
      .mockReturnValueOnce(versionFetch.promise);
    render(inflightPage(core));
    // The fetch that follows the version check is still running when WLM is detected.
    await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(2));
    await settle(() => detection.resolve({ workload_groups: [] }));
    await settle(() => versionFetch.resolve(payload));

    // The names load without waiting for the next poll.
    await screen.findByRole('button', { name: 'analytics' });
    expect(screen.queryByText('group-id-1')).not.toBeInTheDocument();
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
  const forbidden = {
    statusCode: 403,
    body: { message: 'no permissions for [cluster:admin/opensearch/insights/finished_queries]' },
  };

  // The backend reads finished queries as the caller, so a caller without that permission gets a
  // 403 for the whole request.
  const forbidFinishedQueries = (forbiddenSourceIds = ['default']) =>
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockImplementation(
      async (_core, dataSourceId, _wlmGroupId, useFinishedCache) => {
        if (useFinishedCache && forbiddenSourceIds.includes(dataSourceId ?? '')) {
          throw forbidden;
        }
        return rowsFor('live-task:1');
      }
    );

  const finishedQueryRequests = (dataSourceId = 'default') =>
    liveQueryRequests().filter(
      ([id, , useFinishedCache]) => id === dataSourceId && useFinishedCache
    ).length;

  it('retries without finished queries and keeps showing live queries', async () => {
    forbidFinishedQueries();
    render(inflightPage(makeCore()));

    await waitFor(() => expect(screen.getByText(FINISHED_QUERIES_DENIED)).toBeInTheDocument());
    await waitFor(() => expect(screen.getAllByText('live-task:1').length).toBeGreaterThan(0));
    expect(screen.queryByText(QUERY_INSIGHTS_DENIED)).not.toBeInTheDocument();
    expect(finishedQueryRequests()).toBe(1);
    // The switch stays available, and the finished-query totals are hidden rather than shown as 0.
    expect(getBySubj('live-queries-show-finished-toggle')).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByText('Total completions')).not.toBeInTheDocument();

    // Later polls leave finished queries out.
    const requests = liveQueryRequests().length;
    await advanceTimers(30_000);
    await waitFor(() => expect(liveQueryRequests().length).toBeGreaterThan(requests));
    expect(finishedQueryRequests()).toBe(1);
    expect(screen.getByText(FINISHED_QUERIES_DENIED)).toBeInTheDocument();
  });

  it('shows the access-denied view when the retry is forbidden too', async () => {
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>)
      .mockResolvedValueOnce(rowsFor('live-task:1'))
      .mockRejectedValue(forbidden);
    render(inflightPage(makeCore()));

    await waitFor(() => expect(accessDeniedHeading()).toBeInTheDocument());
    // The first fetch runs before the version check. Then come the finished-queries fetch and
    // its retry.
    expect(liveQueryRequests().map(([, , useFinishedCache]) => useFinishedCache)).toEqual([
      false,
      true,
      false,
    ]);
    expect(screen.queryByText(FINISHED_QUERIES_DENIED)).not.toBeInTheDocument();

    await advanceTimers(60_000);
    expect(retrieveLiveQueries).toHaveBeenCalledTimes(3);
  });

  it('asks for finished queries again after the switch is toggled', async () => {
    forbidFinishedQueries();
    render(inflightPage(makeCore()));
    await waitFor(() => expect(screen.getByText(FINISHED_QUERIES_DENIED)).toBeInTheDocument());

    fireEvent.click(getBySubj('live-queries-show-finished-toggle'));
    expect(screen.queryByText(FINISHED_QUERIES_DENIED)).not.toBeInTheDocument();

    fireEvent.click(getBySubj('live-queries-show-finished-toggle'));
    await waitFor(() => expect(finishedQueryRequests()).toBe(2));
    await waitFor(() => expect(screen.getByText(FINISHED_QUERIES_DENIED)).toBeInTheDocument());
  });

  it('asks for finished queries again after the data source changes', async () => {
    forbidFinishedQueries(['source-a']);
    renderWithDataSourcePicker(makeCore(), ['source-a', 'source-b']);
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
  const selectRowCheckbox = (taskId: string) =>
    getBySubj(`checkboxSelectRow-${taskId}-${START_TIME}`);
  const bulkCancelButton = () => screen.queryByRole('button', { name: /^Cancel \d+ quer/ });

  it('does not keep a bulk-cancel selection through the access-denied view', async () => {
    let sourceAForbidden = false;
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockImplementation(
      (_core, dataSourceId) =>
        dataSourceId === 'source-a' && sourceAForbidden
          ? Promise.reject({ statusCode: 403 })
          : Promise.resolve(rowsFor(dataSourceId === 'source-a' ? 'task-a:1' : 'task-b:1'))
    );
    renderWithDataSourcePicker(makeCore(), ['source-a', 'source-b']);
    await waitFor(() => expect(selectRowCheckbox('task-a:1')).toBeInTheDocument());
    fireEvent.click(selectRowCheckbox('task-a:1'));
    expect(screen.getByRole('button', { name: 'Cancel 1 query' })).toBeInTheDocument();

    sourceAForbidden = true;
    await advanceTimers(30_000);
    await waitFor(() => expect(accessDeniedHeading()).toBeInTheDocument());

    // Selecting another data source leaves the access-denied view.
    fireEvent.click(screen.getByRole('button', { name: 'Select source-b' }));
    await waitFor(() => expect(selectRowCheckbox('task-b:1')).toBeInTheDocument());
    expect(bulkCancelButton()).not.toBeInTheDocument();
  });

  it('does not keep a bulk-cancel selection when a later response restores access', async () => {
    (isVersion33OrHigher as jest.MockedFunction<typeof isVersion33OrHigher>).mockReturnValue(false);
    (isVersion37OrHigher as jest.MockedFunction<typeof isVersion37OrHigher>).mockReturnValue(false);
    const slowForbiddenPoll = createDeferred<LiveSearchQueryResponse>();
    const nextPoll = createDeferred<LiveSearchQueryResponse>();
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>)
      .mockResolvedValue(rowsFor('task-a:1'))
      .mockResolvedValueOnce(rowsFor('task-a:1'))
      .mockReturnValueOnce(slowForbiddenPoll.promise)
      .mockReturnValueOnce(nextPoll.promise);
    render(inflightPage(makeCore()));
    await waitFor(() => expect(selectRowCheckbox('task-a:1')).toBeInTheDocument());
    fireEvent.click(selectRowCheckbox('task-a:1'));
    expect(screen.getByRole('button', { name: 'Cancel 1 query' })).toBeInTheDocument();

    // The first poll outlives its timeout, so the next poll starts before it settles. The slow
    // forbidden response still applies, because no newer response has.
    await advanceTimers(60_000);
    await waitFor(() => expect(retrieveLiveQueries).toHaveBeenCalledTimes(3));
    await settle(() => slowForbiddenPoll.reject({ statusCode: 403 }));
    await waitFor(() => expect(accessDeniedHeading()).toBeInTheDocument());

    await settle(() => nextPoll.resolve(rowsFor('task-a:1')));
    await waitFor(() => expect(selectRowCheckbox('task-a:1')).toBeInTheDocument());
    expect(bulkCancelButton()).not.toBeInTheDocument();
  });

  it('closes the task flyout when the data source changes', async () => {
    (retrieveLiveQueries as jest.MockedFunction<typeof retrieveLiveQueries>).mockImplementation(
      async (_core, dataSourceId) => rowsFor(dataSourceId === 'source-a' ? 'task-a:1' : 'task-b:1')
    );
    renderWithDataSourcePicker(makeCore(), ['source-a', 'source-b']);
    // Task IDs become flyout links once the version check enables task details.
    await waitFor(() => expect(getBySubj('live-queries-show-finished-toggle')).toBeInTheDocument());
    await waitFor(() => expect(selectRowCheckbox('task-a:1')).toBeInTheDocument());
    fireEvent.click(screen.getAllByText('task-a:1')[0]);
    await waitFor(() => expect(screen.getByText('Task ID - task-a:1')).toBeInTheDocument());

    // The open flyout hides the page from the accessibility tree, so find the picker by text.
    fireEvent.click(screen.getByText('Select source-b'));
    await waitFor(() => expect(selectRowCheckbox('task-b:1')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Select source-a'));
    await waitFor(() => expect(getBySubj('live-queries-show-finished-toggle')).toBeInTheDocument());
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
              latency: { number: 2000 },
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
              latency: { number: 3000 },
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

  it('refreshes and warns when Kill Query hits a task that already finished', async () => {
    const core = makeCore();
    (core.http.post as jest.Mock).mockRejectedValue({
      response: { status: 404 },
      body: {
        statusCode: 404,
        message: 'Failed to cancel task task-abc:123: task [task-abc:123] is not found',
      },
    });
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

    await waitFor(() => expect(screen.getByText('Kill Query')).toBeInTheDocument());
    const fetchesBefore = (retrieveLiveQueries as jest.Mock).mock.calls.length;

    await act(async () => {
      screen.getByText('Kill Query').click();
    });

    await waitFor(() => {
      expect(core.http.post).toHaveBeenCalledWith('/api/tasks/task-abc:123/cancel');
      expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith(
        'The query already finished, so there was nothing to cancel.'
      );
      expect((retrieveLiveQueries as jest.Mock).mock.calls.length).toBeGreaterThan(fetchesBefore);
    });
    expect(core.notifications.toasts.addDanger).not.toHaveBeenCalled();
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
              latency: { number: 2000 },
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

    // The finished entry's latency is 2000 ms, as Query Insights reports it.
    expect(screen.getAllByText('2.00 s').length).toBeGreaterThanOrEqual(1);
    screen.getAllByText('finished-task:789')[0].click();

    await waitFor(() => {
      expect(screen.getByText('Task ID - finished-task:789')).toBeInTheDocument();
      expect(screen.getByText('View Top N')).toBeInTheDocument();
      // Completed task should NOT show Kill Query
      expect(screen.queryByText('Kill Query')).not.toBeInTheDocument();
    });
    expect(screen.getByText('2000 ms')).toBeInTheDocument();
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
            measurements: { latency: { number: 3000 }, cpu: { number: 0 }, memory: { number: 0 } },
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
        expect(screen.getByText('Completed')).toBeInTheDocument();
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
            measurements: { latency: { number: 1000 }, cpu: { number: 0 }, memory: { number: 0 } },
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
              latency: { number: 2000 },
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

  it('filters by memory in the units the column shows', async () => {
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
    // 4 KB, 8 KB and 2 KB of memory: only the second is above 5 KB, though all are above 5 bytes.
    const searchInput = screen.getByLabelText('Dynamic search bar');
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'memory > 5KB' } });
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

describe('InflightQueries - live and finished row normalization', () => {
  const measurements = {
    latency: { number: 1e9 },
    cpu: { number: 0 },
    memory: { number: 0 },
  };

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

  // Text of the cell under `columnName` in the row that contains `rowId`.
  const getCell = (rowId: string, columnName: string) => {
    const table = getMainTable();
    const headers = Array.from(table.querySelectorAll('thead th'));
    const columnIndex = headers.findIndex((th) => (th.textContent ?? '').trim() === columnName);
    expect(columnIndex).toBeGreaterThanOrEqual(0);
    const row = Array.from(table.querySelectorAll('tbody tr')).find((tr) =>
      (tr.textContent ?? '').includes(rowId)
    ) as HTMLElement;
    expect(row).toBeTruthy();
    return row.querySelectorAll('td')[columnIndex] as HTMLElement;
  };

  const getCellText = (rowId: string, columnName: string) =>
    (getCell(rowId, columnName).querySelector('.euiTableCellContent')?.textContent ?? '').trim();

  // The badge in the Status column; the Query source badge comes first in the row.
  const getStatusBadge = (rowId: string) =>
    getCell(rowId, 'Status').querySelector('.euiBadge') as HTMLElement;

  it('formats index, search type, coordinator node and status the same way for both row types', async () => {
    // Search type and Coordinator node are hidden by default. Show them so the
    // normalized values can be checked for both row types.
    localStorage.setItem(
      'queryInsights_live_visibleColumns',
      JSON.stringify({ search_type: true, coordinator_node: true })
    );
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [
          {
            id: 'live-multi:1',
            timestamp: 1640995200000,
            node_id: 'node1',
            description: 'indices[logs-a,logs-b], search_type[QUERY_THEN_FETCH]',
            measurements,
            is_cancelled: false,
          },
          {
            id: 'live-empty:2',
            timestamp: 1640995200000,
            description: '',
            measurements,
            is_cancelled: false,
          },
        ],
        finished_queries: [
          {
            id: 'finished-multi:3',
            timestamp: 1640995200000,
            node_id: 'node1',
            status: 'completed',
            indices: ['logs-a', 'logs-b'],
            search_type: 'query_then_fetch',
            measurements,
            task_resource_usages: [],
          },
          {
            id: 'finished-empty:4',
            timestamp: 1640995200000,
            status: 'completed',
            measurements,
            task_resource_usages: [],
          },
        ],
      },
    });
    renderPage();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(getMainTable().querySelectorAll('tbody tr')).toHaveLength(4);
    });

    // Values that are present use one format.
    ['live-multi:1', 'finished-multi:3'].forEach((id) => {
      expect(getCellText(id, 'Index')).toBe('logs-a, logs-b');
      expect(getCellText(id, 'Search type')).toBe('query then fetch');
      expect(getCellText(id, 'Coordinator node')).toBe('node1');
    });

    // Missing values use one placeholder.
    ['live-empty:2', 'finished-empty:4'].forEach((id) => {
      expect(getCellText(id, 'Index')).toBe('-');
      expect(getCellText(id, 'Search type')).toBe('-');
      expect(getCellText(id, 'Coordinator node')).toBe('-');
    });

    // Status labels use one casing.
    expect(getCellText('live-multi:1', 'Status')).toBe('Running');
    expect(getCellText('finished-multi:3', 'Status')).toBe('Completed');
  });

  it('shows a danger badge for failed and cancelled finished queries', async () => {
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [],
        finished_queries: [
          {
            id: 'finished-completed:1',
            timestamp: 1640995200000,
            node_id: 'node1',
            status: 'completed',
            failed: false,
            is_cancelled: false,
            measurements,
            task_resource_usages: [],
          },
          {
            id: 'finished-failed:2',
            timestamp: 1640995200000,
            node_id: 'node1',
            status: 'failed',
            is_cancelled: false,
            measurements,
            task_resource_usages: [],
          },
          {
            id: 'finished-cancelled:3',
            timestamp: 1640995200000,
            node_id: 'node1',
            status: 'cancelled',
            failed: false,
            is_cancelled: true,
            measurements,
            task_resource_usages: [],
          },
        ],
      },
    });
    renderPage();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(getMainTable().querySelectorAll('tbody tr')).toHaveLength(3);
    });

    const completed = getStatusBadge('finished-completed:1');
    const failed = getStatusBadge('finished-failed:2');
    const cancelled = getStatusBadge('finished-cancelled:3');

    expect(completed).toHaveTextContent('Completed');
    expect(failed).toHaveTextContent('Failed');
    expect(cancelled).toHaveTextContent('Cancelled');

    // Failed and cancelled share the danger color; completed uses the success color.
    expect(failed.style.backgroundColor).not.toBe('');
    expect(failed.style.backgroundColor).toBe(cancelled.style.backgroundColor);
    expect(completed.style.backgroundColor).not.toBe(failed.style.backgroundColor);
  });

  it('counts completions, cancellations and failures from the finished statuses', async () => {
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [
          {
            id: 'live-running:1',
            timestamp: 1640995200000,
            node_id: 'node1',
            description: 'indices[logs], search_type[QUERY_THEN_FETCH]',
            measurements,
            is_cancelled: false,
          },
          {
            id: 'live-cancelled:2',
            timestamp: 1640995200000,
            node_id: 'node1',
            description: 'indices[logs], search_type[QUERY_THEN_FETCH]',
            measurements,
            is_cancelled: true,
          },
        ],
        finished_queries: [
          { id: 'finished-completed:3', node_id: 'node1', status: 'completed', measurements },
          // Status is compared case-insensitively.
          { id: 'finished-completed:4', node_id: 'node1', status: 'COMPLETED', measurements },
          // Without a status, the failed flag decides.
          { id: 'finished-failed:5', node_id: 'node1', failed: true, measurements },
          { id: 'finished-failed:6', node_id: 'node1', status: 'Failed', measurements },
          { id: 'finished-cancelled:7', node_id: 'node1', status: 'cancelled', measurements },
          { id: 'finished-default:8', node_id: 'node1', measurements },
        ].map((q) => ({ timestamp: 1640995200000, task_resource_usages: [], ...q })),
      },
    });
    renderPage();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(getMainTable().querySelectorAll('tbody tr')).toHaveLength(8);
    });

    const countOf = (label: string) =>
      screen.getByText(label).closest('.euiPanel')?.querySelector('h2')?.textContent;

    expect(countOf('Total completions')).toBe('3');
    // The cancelled finished query plus the cancelled live one.
    expect(countOf('Total cancellations')).toBe('2');
    expect(countOf('Total failures')).toBe('2');
  });

  it('lists and counts only the finished queries of the workload group', async () => {
    (useLocation as jest.Mock).mockReturnValue({ search: '?wlmGroupId=group-a' });
    // A PPL query has no group of its own. Its searches name theirs.
    const finishedPpl = (id: string, wlmGroupId: string) => ({
      id,
      node_id: 'node1',
      status: 'completed',
      query_source: 'PPL',
      query_text: 'source=logs',
      measurements,
      child_searches: {
        count: 1,
        searches: [{ timestamp: 1640995200000, wlm_group_id: wlmGroupId }],
      },
    });
    mockLiveQueries({
      ok: true,
      response: {
        // The backend returns the running queries of the group only.
        live_queries: [
          {
            id: 'live-cancelled:1',
            timestamp: 1640995200000,
            node_id: 'node1',
            description: 'indices[logs], search_type[QUERY_THEN_FETCH]',
            measurements,
            is_cancelled: true,
            wlm_group_id: 'group-a',
          },
        ],
        finished_queries: [
          { id: 'finished-completed:2', status: 'completed', wlm_group_id: 'group-a' },
          { id: 'finished-failed:3', status: 'failed', wlm_group_id: 'group-a' },
          { id: 'finished-cancelled:4', status: 'cancelled', wlm_group_id: 'group-b' },
          { id: 'finished-completed:5', status: 'completed', wlm_group_id: 'group-b' },
          { id: 'finished-completed:6', status: 'completed' },
          finishedPpl('finished-ppl:7', 'group-a'),
          finishedPpl('finished-ppl:8', 'group-b'),
        ].map((q) => ({
          timestamp: 1640995200000,
          node_id: 'node1',
          measurements,
          task_resource_usages: [],
          ...q,
        })),
      },
    });
    renderPage();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(getMainTable().querySelectorAll('tbody tr')).toHaveLength(4);
    });
    const tableText = getMainTable().textContent;
    ['live-cancelled:1', 'finished-completed:2', 'finished-failed:3', 'finished-ppl:7'].forEach(
      (id) => expect(tableText).toContain(id)
    );

    const countOf = (label: string) =>
      screen.getByText(label).closest('.euiPanel')?.querySelector('h2')?.textContent;
    expect(countOf('Total completions')).toBe('2');
    // The cancelled live query. The cancelled finished one ran in another group.
    expect(countOf('Total cancellations')).toBe('1');
    expect(countOf('Total failures')).toBe('1');
  });

  it('matches a search type or index picked with spaces from the search bar', async () => {
    localStorage.setItem(
      'queryInsights_live_visibleColumns',
      JSON.stringify({ search_type: true })
    );
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [
          {
            id: 'live-qtf:1',
            timestamp: 1640995200000,
            node_id: 'node1',
            description: 'indices[logs-a,logs-b], search_type[QUERY_THEN_FETCH]',
            measurements,
            is_cancelled: false,
          },
          {
            id: 'live-dfs:2',
            timestamp: 1640995200000,
            node_id: 'node1',
            description: 'indices[logs-c], search_type[DFS_QUERY_THEN_FETCH]',
            measurements,
            is_cancelled: false,
          },
        ],
      },
    });
    renderPage();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(getMainTable().querySelectorAll('tbody tr')).toHaveLength(2);
    });

    // Picking a suggested value with spaces puts it in the search bar in quotes.
    const searchBar = screen.getByLabelText('Dynamic search bar') as HTMLInputElement;
    for (const [field, value] of [
      ['search_type', 'query then fetch'],
      ['index', 'logs-a, logs-b'],
    ]) {
      await act(async () => {
        fireEvent.change(searchBar, { target: { value: '' } });
        fireEvent.change(searchBar, { target: { value: `${field} = ` } });
      });
      const option = screen
        .getAllByRole('option')
        .find((o) => o.querySelector('span')?.textContent === value) as HTMLElement;
      expect(option).toBeTruthy();
      await act(async () => {
        fireEvent.mouseDown(option);
      });
      expect(searchBar.value).toBe(`${field} = "${value}" `);

      await waitFor(() => {
        const rows = getMainTable().querySelectorAll('tbody tr');
        expect(rows).toHaveLength(1);
        expect(rows[0]).toHaveTextContent('live-qtf:1');
      });
    }
  });

  it('leaves searches over all indices out of the index chart', async () => {
    mockLiveQueries({
      ok: true,
      response: {
        live_queries: [
          {
            id: 'live-all-indices:1',
            timestamp: 1640995200000,
            node_id: 'node1',
            // GET /_search names no index.
            description: 'indices[], search_type[QUERY_THEN_FETCH]',
            measurements,
            is_cancelled: false,
          },
        ],
      },
    });
    renderPage();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(getMainTable().querySelectorAll('tbody tr')).toHaveLength(1);
    });

    expect(getCellText('live-all-indices:1', 'Index')).toBe('-');
    expect(screen.getByText('No index data to display')).toBeInTheDocument();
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

  // A PPL query that has finished, as the finished-queries list reports it, with the searches it
  // ran if any.
  const FINISHED_ID = 'ludTvLmlQpW7fvLIs4agRA:77';
  const TOP_N_ID = 'topn-ppl-1';
  const withFinishedPpl = (childSearches?: unknown, entry: Record<string, unknown> = {}) => ({
    ...stubLiveQueriesPpl.between_searches,
    response: {
      ...stubLiveQueriesPpl.between_searches.response,
      finished_queries: [
        {
          id: FINISHED_ID,
          timestamp: 1640995200000,
          node_id: 'ludTvLmlQpW7fvLIs4agRA',
          status: 'completed',
          query_source: 'PPL',
          query_text: PPL_TEXT,
          top_n_id: TOP_N_ID,
          // As Query Insights reports it: latency in ms, CPU in ns, memory in bytes.
          measurements: {
            latency: { number: 37355 },
            cpu: { number: 36e9 },
            memory: { number: 4096 },
          },
          ...(childSearches ? { child_searches: childSearches } : {}),
          ...entry,
        },
      ],
    },
  });

  // A search that has finished, as the finished-queries list reports it.
  const SEARCH_ID = 'ludTvLmlQpW7fvLIs4agRA:78';
  const withFinishedSearch = (entry: Record<string, unknown> = {}) => ({
    ...stubLiveQueriesPpl.between_searches,
    response: {
      ...stubLiveQueriesPpl.between_searches.response,
      finished_queries: [
        {
          id: SEARCH_ID,
          timestamp: 1640995200000,
          node_id: 'ludTvLmlQpW7fvLIs4agRA',
          status: 'completed',
          indices: ['qibig'],
          measurements: {
            latency: { number: 12 },
            cpu: { number: 1e6 },
            memory: { number: 1024 },
          },
          ...entry,
        },
      ],
    },
  });

  // The text in a flyout's query panel.
  const queryCodeOf = (title: HTMLElement) =>
    (title.closest('.euiFlyout') as HTMLElement).querySelector('.euiCodeBlock__code')?.textContent;

  // A search a finished PPL query ran, as its entry lists it.
  const childSearch = (timestamp: number, indices: string[], latencyMillis: number, cpuMs = 1) => ({
    timestamp,
    indices,
    total_shards: 1,
    latency_millis: latencyMillis,
    cpu_nanos: cpuMs * 1e6,
    memory_bytes: 1024,
    failed: false,
  });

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

    expect(within(rowOf(PPL_ID)).getByText('logs, metrics')).toBeInTheDocument();
    expect(within(rowOf(dslId)).getByText('logs, metrics')).toBeInTheDocument();
  });
  // The PPL or DSL badge by a flyout's title.
  const querySourceBadgeOf = (title: HTMLElement) =>
    (title.closest('.euiFlyout') as HTMLElement).querySelector(
      '[data-test-subj="task-detail-query-source"]'
    )?.textContent;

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
    expect(querySourceBadgeOf(title)).toBe('PPL');
    // A PPL query isn't a search: each search it runs has its own type.
    expect(flyout.queryByText('Search Type')).not.toBeInTheDocument();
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

  it("lists a running PPL query's search indices the way Task Summary does", async () => {
    const payload = JSON.parse(JSON.stringify(stubLiveQueriesPpl.running_search));
    for (const q of payload.response.live_queries) {
      for (const task of q.shard_tasks || []) {
        if (task.description) {
          task.description = task.description.replace('indices[qibig]', 'indices[logs,metrics]');
        }
      }
    }
    await renderPage(payload);

    within(rowOf(PPL_ID)).getByText(PPL_ID).click();

    const title = await screen.findByText(`Task ID - ${PPL_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    const searches = tableUnder(flyout.getByText('Child Search Tasks'));
    expect(searches.getByText('logs, metrics')).toBeInTheDocument();
    expect(searches.queryByText('logs,metrics')).not.toBeInTheDocument();
  });

  it('lists only shard tasks in the flyout of a DSL search', async () => {
    await renderPage(stubLiveQueriesPpl.running_search);

    within(rowOf(DSL_ID)).getByText(DSL_ID).click();

    const title = await screen.findByText(`Task ID - ${DSL_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    expect(querySourceBadgeOf(title)).toBe('DSL');
    expect(flyout.getByText('Search Type')).toBeInTheDocument();
    expect(flyout.queryByText('Child Search Tasks')).not.toBeInTheDocument();
    const shards = tableUnder(flyout.getByText('Shard Tasks'));
    expect(shards.getByText('qibig[0]')).toBeInTheDocument();
  });

  it('shows a finished PPL query with its text and the indices it read', async () => {
    await renderPage(withFinishedPpl());
    const row = within(rowOf(FINISHED_ID));
    expect(row.getByText('PPL')).toBeInTheDocument();
    expect(row.getByText('qibig')).toBeInTheDocument();
    expect(row.getByText('37.35 s')).toBeInTheDocument();

    row.getByText(FINISHED_ID).click();
    const title = await screen.findByText(`Task ID - ${FINISHED_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    const code = (title.closest('.euiFlyout') as HTMLElement).querySelector('.euiCodeBlock__code');
    expect(code?.textContent).toBe(PPL_TEXT);
    // A finished query says what it was too.
    expect(querySourceBadgeOf(title)).toBe('PPL');
    expect(flyout.getByText('37355 ms')).toBeInTheDocument();
    expect(flyout.getByText(/^This query has finished\./)).toBeInTheDocument();
    expect(flyout.queryByText(/Refresh to update/)).not.toBeInTheDocument();
  });

  it('lists the searches a finished PPL query ran from its entry', async () => {
    await renderPage(
      withFinishedPpl(
        {
          count: 2,
          searches: [
            childSearch(1640995200100, ['qibig'], 120, 2),
            // A join's right side, which the text doesn't name with source=.
            childSearch(1640995200200, ['qibig_right'], 95),
          ],
        },
        { indices: ['qibig', 'qibig_right'] }
      )
    );
    const row = within(rowOf(FINISHED_ID));
    expect(row.getByText('qibig, qibig_right')).toBeInTheDocument();

    row.getByText(FINISHED_ID).click();
    const title = await screen.findByText(`Task ID - ${FINISHED_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    expect(
      flyout.getByText('This query has finished. Its CPU and memory include the 2 searches it ran.')
    ).toBeInTheDocument();
    const searches = tableUnder(flyout.getByText('Searches'));
    expect(searches.getByText('qibig')).toBeInTheDocument();
    expect(searches.getByText('qibig_right')).toBeInTheDocument();
    expect(searches.getByText('120.00 ms')).toBeInTheDocument();
    expect(searches.getByText('2.00 ms')).toBeInTheDocument();
    expect(searches.getAllByText('Completed')).toHaveLength(2);
    // Their tasks have ended, so there are none to list.
    expect(flyout.queryByText('Shard Tasks')).not.toBeInTheDocument();
  });

  it("shows a finished PPL query's searches as Query details shows them", async () => {
    await renderPage(
      withFinishedPpl(
        {
          count: 1,
          searches: [
            {
              timestamp: 1640995200100,
              indices: ['logs-a', 'logs-b'],
              total_shards: 3,
              latency_millis: 41,
              cpu_nanos: 2.5e6,
              memory_bytes: 1536,
              failed: true,
            },
          ],
        },
        { indices: ['logs-a', 'logs-b'] }
      )
    );

    within(rowOf(FINISHED_ID)).getByText(FINISHED_ID).click();
    const title = await screen.findByText(`Task ID - ${FINISHED_ID}`);
    const searches = tableUnder(
      within(title.closest('.euiFlyout') as HTMLElement).getByText('Searches')
    );
    // The same columns, formats and separator as Query details' Searches table.
    for (const column of [
      'Timestamp',
      'Indices',
      'Latency',
      'CPU Time',
      'Memory Usage',
      'Total Shards',
      'Status',
    ]) {
      expect(searches.getAllByText(column).length).toBeGreaterThanOrEqual(1);
    }
    expect(searches.getByText('logs-a, logs-b')).toBeInTheDocument();
    expect(searches.getByText('41.00 ms')).toBeInTheDocument();
    expect(searches.getByText('2.50 ms')).toBeInTheDocument();
    expect(searches.getByText('1.5 KB')).toBeInTheDocument();
    expect(searches.getByText('3')).toBeInTheDocument();
    expect(searches.getByText('Failed')).toBeInTheDocument();
  });

  it('shows every index a finished PPL query read, as its flyout does', async () => {
    // The entry names the indices of all 150 searches; it lists only the first ones.
    await renderPage(
      withFinishedPpl(
        {
          count: 150,
          searches: [
            childSearch(1640995200100, ['qibig'], 120),
            childSearch(1640995200200, ['qibig_right'], 95),
          ],
        },
        { indices: ['qibig', 'qibig_right', 'qibig_late'] }
      )
    );
    const row = within(rowOf(FINISHED_ID));
    expect(row.getByText('qibig, qibig_right, qibig_late')).toBeInTheDocument();

    row.getByText(FINISHED_ID).click();
    const title = await screen.findByText(`Task ID - ${FINISHED_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    expect(flyout.getByText('qibig, qibig_right, qibig_late')).toBeInTheDocument();
  });

  it("leaves Total Shards out of a finished PPL query's flyout, but not a search's", async () => {
    await renderPage(withFinishedPpl(undefined, { indices: ['qibig'], total_shards: 7 }));

    within(rowOf(FINISHED_ID)).getByText(FINISHED_ID).click();
    const pplTitle = await screen.findByText(`Task ID - ${FINISHED_ID}`);
    // The shards are its searches', which Query details leaves out too.
    expect(
      within(pplTitle.closest('.euiFlyout') as HTMLElement).queryByText('Total Shards')
    ).toBeNull();
    cleanup();

    await renderPage(withFinishedSearch({ total_shards: 7 }));
    within(rowOf(SEARCH_ID)).getByText(SEARCH_ID).click();
    const searchTitle = await screen.findByText(`Task ID - ${SEARCH_ID}`);
    const flyout = within(searchTitle.closest('.euiFlyout') as HTMLElement);
    expect(flyout.getByText('Total Shards')).toBeInTheDocument();
    expect(flyout.getByText('7')).toBeInTheDocument();
  });

  it('shows no search type for a finished PPL query, as while it ran', async () => {
    // Search type is hidden by default.
    localStorage.setItem(
      'queryInsights_live_visibleColumns',
      JSON.stringify({ search_type: true })
    );
    // A row's cell under Search type, without the column name EUI repeats in each cell.
    const searchTypeOf = (id: string) => {
      const row = rowOf(id);
      const headers = Array.from((row.closest('table') as HTMLElement).querySelectorAll('th'));
      const index = headers.findIndex((th) => th.textContent?.includes('Search type'));
      return row.querySelectorAll('td')[index].querySelector('.euiTableCellContent')?.textContent;
    };

    // The entry carries the search type Query Insights records for a PPL query, its searches'.
    await renderPage(withFinishedPpl(undefined, { search_type: 'query_then_fetch' }));
    expect(searchTypeOf(PPL_ID)).toBe('-');
    expect(searchTypeOf(FINISHED_ID)).toBe('-');
    cleanup();

    await renderPage(withFinishedSearch({ search_type: 'query_then_fetch' }));
    expect(searchTypeOf(SEARCH_ID)).toBe('query then fetch');
  });

  it('reads no index from a cut query text when the entry names them', async () => {
    await renderPage(
      withFinishedPpl(undefined, {
        query_text: 'source=qib',
        source_truncated: true,
        indices: ['qibig'],
      })
    );

    const row = within(rowOf(FINISHED_ID));
    expect(row.getByText('qibig')).toBeInTheDocument();
    expect(row.queryByText('qib')).not.toBeInTheDocument();
  });

  it("keeps the page of a finished PPL query's searches when the page refreshes", async () => {
    // 25 searches, so the table has three pages of 10.
    const searches = Array.from({ length: 25 }, (_, i) =>
      childSearch(1640995200000 + i, [`idx_${String(i + 1).padStart(2, '0')}`], 10 + i)
    );
    const payload = withFinishedPpl({ count: 25, searches });
    await renderPage(payload);
    within(rowOf(FINISHED_ID)).getByText(FINISHED_ID).click();
    const title = await screen.findByText(`Task ID - ${FINISHED_ID}`);
    const flyout = title.closest('.euiFlyout') as HTMLElement;

    await act(async () => {
      (flyout.querySelector('[data-test-subj="pagination-button-1"]') as HTMLElement).click();
    });
    expect(tableUnder(within(flyout).getByText('Searches')).getByText('idx_11')).toBeTruthy();

    // Each refresh reads the entry anew, as a new response does.
    const calls = (retrieveLiveQueries as jest.Mock).mock.calls.length;
    (retrieveLiveQueries as jest.Mock).mockImplementation(async () =>
      JSON.parse(JSON.stringify(payload))
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(DEFAULT_REFRESH_INTERVAL + 100);
    });
    expect((retrieveLiveQueries as jest.Mock).mock.calls.length).toBeGreaterThan(calls);

    const table = tableUnder(within(flyout).getByText('Searches'));
    expect(table.getByText('idx_11')).toBeTruthy();
    expect(table.queryByText('idx_01')).toBeNull();
  });

  it('says when a finished PPL query ran more searches than its entry lists', async () => {
    await renderPage(withFinishedPpl({ count: 250, searches: [childSearch(1, ['qibig'], 120)] }));

    within(rowOf(FINISHED_ID)).getByText(FINISHED_ID).click();
    const title = await screen.findByText(`Task ID - ${FINISHED_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    expect(
      flyout.getByText(
        'This query has finished. Its CPU and memory include the 250 searches it ran. ' +
          'The first 1 are listed.'
      )
    ).toBeInTheDocument();
  });

  it('says when no searches were recorded for a finished PPL query', async () => {
    await renderPage(withFinishedPpl());

    within(rowOf(FINISHED_ID)).getByText(FINISHED_ID).click();
    const title = await screen.findByText(`Task ID - ${FINISHED_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    expect(
      flyout.getByText('This query has finished. No searches were recorded for it.')
    ).toBeInTheDocument();
    expect(flyout.queryByText('Searches')).not.toBeInTheDocument();
  });

  it('tells a PPL query between searches has no running search', async () => {
    await renderPage(stubLiveQueriesPpl.between_searches);

    within(rowOf(PPL_ID)).getByText(PPL_ID).click();

    const title = await screen.findByText(`Task ID - ${PPL_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    expect(
      flyout.getByText('No searches running at this moment. Refresh to update.')
    ).toBeInTheDocument();
    // Before any search finishes, there is nothing to count.
    expect(flyout.queryByText('Finished Searches')).not.toBeInTheDocument();
  });

  // The searches a running PPL query has finished, as Live Queries reports them; their tasks are gone.
  const SEARCHES_SO_FAR = { count: 604, cpu_nanos: 7891230000, memory_bytes: 9123456789 };
  const withSearchesSoFar = <T extends { response: { live_queries: Array<{ id: string }> } }>(
    payload: T
  ) => ({
    ...payload,
    response: {
      ...payload.response,
      live_queries: payload.response.live_queries.map((q) =>
        q.id === PPL_ID ? { ...q, finished_searches: SEARCHES_SO_FAR } : q
      ),
    },
  });

  const finishedSearchesOf = (title: HTMLElement) => {
    const section = (title.closest('.euiFlyout') as HTMLElement).querySelector(
      '[data-test-subj="task-detail-finished-searches"]'
    );
    if (!section) throw new Error('no finished searches section');
    return within(section as HTMLElement);
  };

  it('shows the searches a running PPL query has finished beside the one it runs', async () => {
    await renderPage(withSearchesSoFar(stubLiveQueriesPpl.running_search));

    within(rowOf(PPL_ID)).getByText(PPL_ID).click();

    const title = await screen.findByText(`Task ID - ${PPL_ID}`);
    const finished = finishedSearchesOf(title);
    expect(
      finished.getByText(
        "604 searches have finished so far. Their CPU and memory are part of this query's usage."
      )
    ).toBeInTheDocument();
    expect(finished.getByText('7891.23')).toBeInTheDocument();
    expect(finished.getByText('9123456789')).toBeInTheDocument();
    // The search it is running is still listed with its shard task.
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    expect(
      tableUnder(flyout.getByText('Child Search Tasks')).getByText(SEARCH_TASK_ID)
    ).toBeTruthy();
  });

  it('shows the searches a PPL query between searches has finished', async () => {
    await renderPage(withSearchesSoFar(stubLiveQueriesPpl.between_searches));

    within(rowOf(PPL_ID)).getByText(PPL_ID).click();

    const title = await screen.findByText(`Task ID - ${PPL_ID}`);
    expect(finishedSearchesOf(title).getByText('Searches')).toBeInTheDocument();
    expect(finishedSearchesOf(title).getByText('604')).toBeInTheDocument();
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    expect(
      flyout.getByText('No searches running at this moment. Refresh to update.')
    ).toBeInTheDocument();
  });

  // After Kill Query, Live Queries lists the query as cancelled until it stops.
  const cancelling = <T extends { response: { live_queries: Array<{ id: string }> } }>(
    payload: T
  ) => ({
    ...payload,
    response: {
      ...payload.response,
      live_queries: payload.response.live_queries.map((q) =>
        q.id === PPL_ID ? { ...q, status: 'cancelled' } : q
      ),
    },
  });

  it('still shows a PPL query as running after Kill Query, until it stops', async () => {
    await renderPage(withSearchesSoFar(stubLiveQueriesPpl.running_search));
    within(rowOf(PPL_ID)).getByText(PPL_ID).click();
    const title = await screen.findByText(`Task ID - ${PPL_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);

    mockLiveQueries(cancelling(withSearchesSoFar(stubLiveQueriesPpl.running_search)));
    await act(async () => {
      flyout.getByText('Kill Query').click();
      await jest.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => expect(flyout.getByText('Cancelled')).toBeInTheDocument());
    expect(flyout.queryByText(/This query has finished/)).not.toBeInTheDocument();
    // The searches it has finished so far, and the one it still runs.
    expect(finishedSearchesOf(title).getByText('604')).toBeInTheDocument();
    expect(
      tableUnder(flyout.getByText('Child Search Tasks')).getByText(SEARCH_TASK_ID)
    ).toBeTruthy();
  });

  it('does not ask to refresh a PPL query being cancelled between searches', async () => {
    await renderPage(cancelling(stubLiveQueriesPpl.between_searches));

    within(rowOf(PPL_ID)).getByText(PPL_ID).click();

    const title = await screen.findByText(`Task ID - ${PPL_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    // A query being cancelled has no Refresh button.
    expect(flyout.queryByText('Refresh')).not.toBeInTheDocument();
    expect(flyout.getByText('No searches running at this moment.')).toBeInTheDocument();
    expect(flyout.queryByText(/This query has finished/)).not.toBeInTheDocument();
  });

  it('says no task details were recorded for a finished search without them', async () => {
    await renderPage(withFinishedSearch());

    within(rowOf(SEARCH_ID)).getByText(SEARCH_ID).click();

    const title = await screen.findByText(`Task ID - ${SEARCH_ID}`);
    const flyout = within(title.closest('.euiFlyout') as HTMLElement);
    expect(flyout.getByText('No task details were recorded for this query.')).toBeInTheDocument();
    expect(flyout.queryByText(/Refresh to update/)).not.toBeInTheDocument();
  });

  it('marks the text of a finished PPL query cut to the max source length', async () => {
    await renderPage(withFinishedPpl(undefined, { source_truncated: true }));

    within(rowOf(FINISHED_ID)).getByText(FINISHED_ID).click();

    const title = await screen.findByText(`Task ID - ${FINISHED_ID}`);
    expect(queryCodeOf(title)).toBe(PPL_TEXT + '\n...');
  });

  it('marks the source of a finished search cut to the max source length', async () => {
    const cut = '{"query":{"match":{"title":"abc';
    await renderPage(withFinishedSearch({ source: cut, source_truncated: true }));

    within(rowOf(SEARCH_ID)).getByText(SEARCH_ID).click();

    const title = await screen.findByText(`Task ID - ${SEARCH_ID}`);
    expect(queryCodeOf(title)).toBe(cut + '\n...');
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
              latency: { number: 3000 },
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

  it('keeps missing index, search type and coordinator node values last in both directions', async () => {
    // Search type and Coordinator node are hidden by default. Show them so their
    // placeholder sort order can be checked.
    localStorage.setItem(
      'queryInsights_live_visibleColumns',
      JSON.stringify({ search_type: true, coordinator_node: true })
    );
    const withoutDetails = {
      ...makeQuery('task-d:4', 2, 1e6, 1024),
      node_id: '',
      description: '',
    };
    const otherIndex = {
      ...makeQuery('task-e:5', 3, 1e6, 1024),
      node_id: 'nodeBeta',
      description: 'indices[logs-2024] search_type[dfs_query_then_fetch]',
    };
    mockLiveQueries(payload([makeQuery('task-a:1', 5, 3e6, 2048), withoutDetails, otherIndex]));
    renderPage();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });

    const sortIds = ['task-a:1', 'task-d:4', 'task-e:5'];
    await waitFor(() => {
      expect(getRowIds(sortIds)).toHaveLength(3);
    });

    const cases: Array<[string, string[], string[]]> = [
      ['Index', ['task-e:5', 'task-a:1', 'task-d:4'], ['task-a:1', 'task-e:5', 'task-d:4']],
      ['Search type', ['task-e:5', 'task-a:1', 'task-d:4'], ['task-a:1', 'task-e:5', 'task-d:4']],
      [
        'Coordinator node',
        ['task-a:1', 'task-e:5', 'task-d:4'],
        ['task-e:5', 'task-a:1', 'task-d:4'],
      ],
    ];

    for (const [column, ascending, descending] of cases) {
      await clickHeader(column);
      await waitFor(() => {
        expect(getRowIds(sortIds)).toEqual(ascending);
      });
      expect(getHeaderCell(column)).toHaveAttribute('aria-sort', 'ascending');

      await clickHeader(column);
      await waitFor(() => {
        expect(getRowIds(sortIds)).toEqual(descending);
      });
      expect(getHeaderCell(column)).toHaveAttribute('aria-sort', 'descending');
    }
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
