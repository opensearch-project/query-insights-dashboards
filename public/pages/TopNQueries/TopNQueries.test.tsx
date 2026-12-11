/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import TopNQueries, { QUERY_INSIGHTS, CONFIGURATION, LIVE_QUERIES } from './TopNQueries';
import { CoreStart, AppMountParameters } from 'opensearch-dashboards/public';
import { QueryInsightsDashboardsPluginStartDependencies } from '../../types';
import { getVersionOnce } from '../../utils/version-utils';
import { sharedDataSourceState } from '../../shared-state';

interface MockQueryInsightsProps {
  accessDenied?: boolean;
  loading: boolean;
  queries: Array<{ id?: string }>;
  retrieveQueries: (start: string, end: string) => Promise<void> | void;
  onDataSourceChange: () => Promise<void> | void;
  onTimeChange: ({ start, end }: { start: string; end: string }) => void;
}

let mockQueryInsightsProps: MockQueryInsightsProps | undefined;

interface MockConfigurationProps {
  configurationLoadState: 'loading' | 'ready' | 'accessDenied' | 'error';
  configInfo: (...args: any[]) => Promise<any>;
  onDataSourceChange: () => Promise<void> | void;
  latencySettings: {
    isEnabled: boolean;
    currTopN: string;
    currWindowSize: string;
    currTimeUnit: string;
  };
  cpuSettings: {
    isEnabled: boolean;
  };
  groupBySettings: { groupBy: string };
  dataRetentionSettings: { deleteAfterDays: string; exporterType: string };
  remoteExporterSettings: { enabled: boolean; repository: string; path: string };
  remoteExporterSupported: boolean;
}

let mockConfigurationProps: MockConfigurationProps | undefined;

interface MockInflightQueriesProps {
  onDataSourceChange?: () => Promise<void> | void;
}

let mockInflightQueriesProps: MockInflightQueriesProps | undefined;

jest.mock('../QueryInsights/QueryInsights', () => (props: MockQueryInsightsProps) => {
  mockQueryInsightsProps = props;
  return (
    <div>
      Mocked QueryInsights
      {props.accessDenied && <span>Mocked access denied</span>}
    </div>
  );
});
jest.mock('../Configuration/Configuration', () => (props: MockConfigurationProps) => {
  mockConfigurationProps = props;
  return (
    <div>
      Mocked Configuration
      {props.configurationLoadState === 'accessDenied' && (
        <span>Mocked settings access denied</span>
      )}
    </div>
  );
});
jest.mock('../InflightQueries/InflightQueries', () => ({
  InflightQueries: (props: MockInflightQueriesProps) => {
    mockInflightQueriesProps = props;
    return <div>Mocked InflightQueries</div>;
  },
}));
jest.mock('../QueryDetails/QueryDetails', () => () => <div>Mocked QueryDetails</div>);
jest.mock('../../utils/version-utils');

const mockCore = {
  http: {
    get: jest.fn(),
    put: jest.fn(),
  },
  uiSettings: {
    get: jest.fn().mockReturnValue(false),
  },
  notifications: {
    toasts: {
      addDanger: jest.fn(),
      addSuccess: jest.fn(),
      addWarning: jest.fn(),
      addError: jest.fn(),
    },
  },
} as unknown as CoreStart;

const setUpDefaultEnabledSettings = () => {
  const mockLatencyResponse = { response: { top_queries: [{ id: '1' }, { id: '2' }] } };
  const mockCpuResponse = { response: { top_queries: [{ id: '2' }, { id: '3' }] } };
  const mockMemoryResponse = { response: { top_queries: [{ id: '1' }] } };
  // Mock API responses for each metric
  (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
    if (endpoint === '/api/top_queries/latency') return Promise.resolve(mockLatencyResponse);
    if (endpoint === '/api/top_queries/cpu') return Promise.resolve(mockCpuResponse);
    if (endpoint === '/api/top_queries/memory') return Promise.resolve(mockMemoryResponse);
    return Promise.resolve({ response: { top_queries: [] } });
  });
  // Mock API response for all metrics enabled
  const mockSettingsResponse = {
    response: {
      persistent: {
        search: {
          insights: {
            top_queries: {
              latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
              cpu: { enabled: 'true', top_n_size: '10', window_size: '1h' },
              memory: { enabled: 'true', top_n_size: '5', window_size: '30m' },
            },
          },
        },
      },
    },
  };
  (mockCore.http.get as jest.Mock).mockResolvedValueOnce(mockSettingsResponse);
};

const mockDepsStart = {} as QueryInsightsDashboardsPluginStartDependencies;
const mockParams = {} as AppMountParameters;

const createDeferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
};

const renderTopNQueries = (type: string) =>
  render(
    <MemoryRouter initialEntries={[type]}>
      <TopNQueries core={mockCore} depsStart={mockDepsStart} params={mockParams} />
    </MemoryRouter>
  );

const emptyTopQueries = { response: { top_queries: [] } };

const topQueriesSettings = (topQueries: object) => ({
  response: { persistent: { search: { insights: { top_queries: topQueries } } } },
});

// Latency is enabled with the given top N size, and the other metrics are disabled.
const latencyOnlySettings = (topNSize = '10') =>
  topQueriesSettings({
    latency: { enabled: 'true', top_n_size: topNSize, window_size: '1h' },
    cpu: { enabled: 'false' },
    memory: { enabled: 'false' },
  });

// Answers settings reads with readSettings and the other requests with no top queries.
const mockSettingsReads = (readSettings: (dataSourceId?: string) => unknown) =>
  (mockCore.http.get as jest.Mock).mockImplementation((endpoint, options) =>
    Promise.resolve(
      endpoint === '/api/settings' ? readSettings(options.query.dataSourceId) : emptyTopQueries
    )
  );

const selectDataSource = (id: string, label = id) =>
  window.history.replaceState(
    {},
    '',
    `/?dataSource=${encodeURIComponent(JSON.stringify({ id, label }))}`
  );

const expectTopQueriesRead = (metric: string, dataSourceId: string) =>
  expect(mockCore.http.get).toHaveBeenCalledWith(
    `/api/top_queries/${metric}`,
    expect.objectContaining({ query: expect.objectContaining({ dataSourceId }) })
  );

const renderConfiguration = async () => {
  const view = renderTopNQueries(CONFIGURATION);
  await waitFor(() => expect(mockConfigurationProps?.configurationLoadState).toBe('ready'));
  return view;
};

const switchConfigurationDataSource = async (id: string) => {
  selectDataSource(id);
  await act(async () => {
    await mockConfigurationProps!.onDataSourceChange();
  });
};

// Answers the settings saves, in order, with the returned deferred responses.
const deferSaveResponses = (count: number) => {
  const responses = Array.from({ length: count }, () =>
    createDeferred<{ ok: boolean; response?: string }>()
  );
  let saves = 0;
  (mockCore.http.put as jest.Mock).mockImplementation(() => responses[saves++].promise);
  return responses;
};

// Starts a latency save for each top N size. Saves for one data source are sent one at a time.
const startSaves = async (...topNSizes: string[]) => {
  let saves: Array<Promise<void>> = [];
  await act(async () => {
    saves = topNSizes.map((topNSize) =>
      mockConfigurationProps!.configInfo(false, true, 'latency', topNSize, '10', 'MINUTES')
    );
    await Promise.resolve();
  });
  return saves;
};

describe('TopNQueries Component', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.history.replaceState({}, '', '/');
    // The shared state outlives each render, as it outlives app switches in the browser.
    sharedDataSourceState.setDataSource({ id: '', label: 'Local cluster' });
    mockQueryInsightsProps = undefined;
    mockConfigurationProps = undefined;
    mockInflightQueriesProps = undefined;
    (getVersionOnce as jest.Mock).mockResolvedValue('3.1.0');
  });

  it('renders and switches tabs correctly', () => {
    const container = renderTopNQueries(QUERY_INSIGHTS);

    // Check for Query Insights tab content
    expect(screen.getByText('Mocked QueryInsights')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Live queries' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Top N queries' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Configuration' })).toBeInTheDocument();
    expect(container).toMatchSnapshot();

    // Switch to Configuration tab
    fireEvent.click(screen.getByText('Configuration'));
    expect(screen.getByText('Mocked Configuration')).toBeInTheDocument();
  });

  it('updates settings in retrieveConfigInfo based on API response', async () => {
    const mockSettingsResponse = {
      response: {
        persistent: {
          search: {
            insights: {
              top_queries: {
                latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                cpu: { enabled: 'false' },
                memory: { enabled: 'true', top_n_size: '5', window_size: '30m' },
              },
            },
          },
        },
      },
    };
    (mockCore.http.get as jest.Mock).mockResolvedValueOnce(mockSettingsResponse);
    const container = renderTopNQueries(CONFIGURATION);
    await waitFor(() => {
      expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', {
        query: { dataSourceId: undefined },
      });
      expect(screen.getByText('Mocked Configuration')).toBeInTheDocument();
      expect(container).toMatchSnapshot();
    });
  });

  it('marks Configuration access denied and requests every metric when the source settings are forbidden', async () => {
    const forbiddenError = {
      statusCode: 403,
      body: { message: '[security_exception] no permissions for cluster settings' },
    };
    mockSettingsReads((dataSourceId) =>
      dataSourceId === 'source-b' ? Promise.reject(forbiddenError) : latencyOnlySettings()
    );
    selectDataSource('source-a');
    await renderConfiguration();

    await switchConfigurationDataSource('source-b');

    expect(screen.getByText('Mocked settings access denied')).toBeInTheDocument();
    ['latency', 'cpu', 'memory'].forEach((metric) => expectTopQueriesRead(metric, 'source-b'));
  });

  it('serializes local cluster saves across the first picker URL write and applies each once its PUT succeeds', async () => {
    const [firstUpdate, secondUpdate] = deferSaveResponses(2);
    mockSettingsReads(() => latencyOnlySettings());
    await renderConfiguration();

    const [firstSave] = await startSaves('7');
    // The picker writes the local cluster, with the id '', once its data sources load.
    selectDataSource('', 'Local cluster');
    const [secondSave] = await startSaves('9');
    expect(mockCore.http.put).toHaveBeenCalledTimes(1);
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('10');

    await act(async () => {
      firstUpdate.resolve({ ok: true });
      await firstSave;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
    await waitFor(() => expect(mockCore.http.put).toHaveBeenCalledTimes(2));

    await act(async () => {
      secondUpdate.resolve({ ok: true });
      await secondSave;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('9');
  });

  it('keeps the last successful settings baseline when a later queued save fails', async () => {
    const [firstUpdate, secondUpdate] = deferSaveResponses(2);
    mockSettingsReads(() => latencyOnlySettings());
    await renderConfiguration();
    const [firstSave, secondSave] = await startSaves('7', '9');

    await act(async () => {
      firstUpdate.resolve({ ok: true });
      await firstSave;
    });
    await waitFor(() => expect(mockCore.http.put).toHaveBeenCalledTimes(2));
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');

    await act(async () => {
      secondUpdate.resolve({ ok: false, response: 'Unable to update settings' });
      await expect(secondSave).rejects.toThrow('Unable to update settings');
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
  });

  it('does not let a stale settings read overwrite a successful save', async () => {
    const staleRead = createDeferred<ReturnType<typeof latencyOnlySettings>>();
    const [update] = deferSaveResponses(1);
    let settingsReads = 0;
    mockSettingsReads(() => (++settingsReads === 1 ? latencyOnlySettings() : staleRead.promise));
    await renderConfiguration();

    const [save] = await startSaves('7');
    let staleReadDone: Promise<unknown>;
    act(() => {
      staleReadDone = mockConfigurationProps!.configInfo(true);
    });
    await act(async () => {
      update.resolve({ ok: true });
      await save;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');

    await act(async () => {
      staleRead.resolve(latencyOnlySettings());
      await staleReadDone!;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
    expect(mockConfigurationProps?.configurationLoadState).toBe('ready');
  });

  it('tracks concurrent settings saves independently for each data source', async () => {
    const sourceAUpdate = createDeferred<{ ok: boolean }>();
    const sourceBUpdate = createDeferred<{ ok: boolean }>();
    let sourceATopN = '10';
    mockSettingsReads((dataSourceId) =>
      latencyOnlySettings(dataSourceId === 'source-b' ? '20' : sourceATopN)
    );
    (mockCore.http.put as jest.Mock).mockImplementation((_endpoint, options) =>
      options.query.dataSourceId === 'source-b' ? sourceBUpdate.promise : sourceAUpdate.promise
    );
    selectDataSource('source-a');
    await renderConfiguration();
    const [sourceASave] = await startSaves('7');

    await switchConfigurationDataSource('source-b');
    const [sourceBSave] = await startSaves('17');
    expect(mockCore.http.put).toHaveBeenCalledTimes(2);

    await switchConfigurationDataSource('source-a');
    await act(async () => {
      sourceATopN = '7';
      sourceAUpdate.resolve({ ok: true });
      await sourceASave;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');

    await act(async () => {
      sourceBUpdate.resolve({ ok: true });
      await sourceBSave;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
  });

  it('does not leave the other data source settings when a save finishes during a switch back', async () => {
    const settings = (topNSize: string, otherMetricsEnabled: boolean) =>
      topQueriesSettings({
        latency: { enabled: 'true', top_n_size: topNSize, window_size: '1h' },
        cpu: { enabled: String(otherMetricsEnabled), window_size: '1h' },
        memory: { enabled: String(otherMetricsEnabled), window_size: '1h' },
      });
    const sourceAReRead = createDeferred<ReturnType<typeof settings>>();
    const [update] = deferSaveResponses(1);
    let sourceATopN = '10';
    let sourceAReads = 0;
    mockSettingsReads((dataSourceId) => {
      if (dataSourceId === 'source-b') return settings('20', false);
      sourceAReads += 1;
      return sourceAReads === 2 ? sourceAReRead.promise : settings(sourceATopN, true);
    });
    selectDataSource('source-a');
    await renderConfiguration();
    const [save] = await startSaves('7');

    await switchConfigurationDataSource('source-b');
    expect(mockConfigurationProps?.cpuSettings.isEnabled).toBe(false);

    selectDataSource('source-a');
    let switchBack: Promise<void>;
    act(() => {
      switchBack = Promise.resolve(mockConfigurationProps!.onDataSourceChange());
    });
    await waitFor(() => expect(sourceAReads).toBe(2));
    (mockCore.http.get as jest.Mock).mockClear();

    await act(async () => {
      sourceATopN = '7';
      update.resolve({ ok: true });
      await save;
    });
    await act(async () => {
      sourceAReRead.resolve(settings('10', true));
      await switchBack!;
    });

    await waitFor(() => expect(mockConfigurationProps?.configurationLoadState).toBe('ready'));
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
    expect(mockConfigurationProps?.cpuSettings.isEnabled).toBe(true);
    ['latency', 'cpu', 'memory'].forEach((metric) => expectTopQueriesRead(metric, 'source-a'));
  });

  it('sends a queued save after Query Insights unmounts and rejects with its failure', async () => {
    const [firstUpdate, secondUpdate] = deferSaveResponses(2);
    mockSettingsReads(() => latencyOnlySettings());
    const { unmount } = await renderConfiguration();
    const [firstSave, secondSave] = await startSaves('7', '9');
    unmount();

    firstUpdate.resolve({ ok: true });
    await firstSave;
    await waitFor(() => expect(mockCore.http.put).toHaveBeenCalledTimes(2));
    expect(mockCore.http.put).toHaveBeenLastCalledWith('/api/update_settings', {
      query: expect.objectContaining({ metric: 'latency', top_n_size: '9' }),
    });

    secondUpdate.resolve({ ok: false, response: 'Unable to update settings' });
    await expect(secondSave).rejects.toThrow('Unable to update settings');
  });

  it('applies a successful settings save after leaving and returning to Configuration', async () => {
    const [update] = deferSaveResponses(1);
    mockSettingsReads(() => latencyOnlySettings());
    await renderConfiguration();
    const [save] = await startSaves('7');

    fireEvent.click(screen.getByRole('tab', { name: 'Top N queries' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Configuration' }));
    await act(async () => {
      update.resolve({ ok: true });
      await save;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
  });

  it('keeps an earlier save when a save queued behind it carries that setting from before it finished', async () => {
    const [firstUpdate, secondUpdate] = deferSaveResponses(2);
    mockSettingsReads(() => latencyOnlySettings());
    selectDataSource('source-a');
    await renderConfiguration();
    const props = mockConfigurationProps!;
    const save = (topN: string, windowSize: string) =>
      props.configInfo(
        false,
        true,
        'latency',
        topN,
        windowSize,
        'HOURS',
        props.dataRetentionSettings.exporterType,
        props.groupBySettings.groupBy,
        props.dataRetentionSettings.deleteAfterDays,
        props.remoteExporterSettings.enabled,
        props.remoteExporterSettings.repository,
        props.remoteExporterSettings.path
      );
    let firstSave: Promise<void> = Promise.resolve();
    let secondSave: Promise<void> = Promise.resolve();
    await act(async () => {
      // The first save changes the Top N size. The second comes from a Configuration view opened
      // while the first save was pending, so it still holds the old size and changes the window.
      firstSave = save('7', '1');
      secondSave = save('10', '2');
      await Promise.resolve();
    });

    await act(async () => {
      firstUpdate.resolve({ ok: true });
      await firstSave;
    });
    await waitFor(() => expect(mockCore.http.put).toHaveBeenCalledTimes(2));
    await act(async () => {
      secondUpdate.resolve({ ok: true });
      await secondSave;
    });

    expect((mockCore.http.put as jest.Mock).mock.calls.map(([, { query }]) => query)).toEqual([
      { metric: 'latency', dataSourceId: 'source-a', top_n_size: '7' },
      { metric: 'latency', dataSourceId: 'source-a', window_size: '2h' },
    ]);
    expect(mockConfigurationProps?.latencySettings).toEqual({
      isEnabled: true,
      currTopN: '7',
      currWindowSize: '2',
      currTimeUnit: 'HOURS',
    });
  });

  // Starts a latency save like Configuration does, without waiting for it, passing the saved value
  // of every setting not in changes.
  const startLatencySave = (changes: Partial<Record<string, string | boolean>>) => {
    const props = mockConfigurationProps!;
    return props.configInfo(
      false,
      (changes.enabled as boolean | undefined) ?? props.latencySettings.isEnabled,
      'latency',
      (changes.topN as string | undefined) ?? props.latencySettings.currTopN,
      (changes.windowSize as string | undefined) ?? props.latencySettings.currWindowSize,
      (changes.timeUnit as string | undefined) ?? props.latencySettings.currTimeUnit,
      (changes.exporterType as string | undefined) ?? props.dataRetentionSettings.exporterType,
      (changes.groupBy as string | undefined) ?? props.groupBySettings.groupBy,
      (changes.deleteAfterDays as string | undefined) ??
        props.dataRetentionSettings.deleteAfterDays,
      (changes.remoteEnabled as boolean | undefined) ?? props.remoteExporterSettings.enabled,
      (changes.remoteRepository as string | undefined) ?? props.remoteExporterSettings.repository,
      (changes.remotePath as string | undefined) ?? props.remoteExporterSettings.path
    );
  };

  it.each([
    [
      'enabled',
      { enabled: false },
      { enabled: false },
      (p: MockConfigurationProps) => p.latencySettings.isEnabled,
      false,
    ],
    [
      'the window size',
      { windowSize: '2' },
      { window_size: '2h' },
      (p: MockConfigurationProps) => p.latencySettings.currWindowSize,
      '2',
    ],
    [
      'the window unit',
      { timeUnit: 'MINUTES' },
      { window_size: '1m' },
      (p: MockConfigurationProps) => p.latencySettings.currTimeUnit,
      'MINUTES',
    ],
    [
      'the group by',
      { groupBy: 'similarity' },
      { group_by: 'similarity' },
      (p: MockConfigurationProps) => p.groupBySettings.groupBy,
      'similarity',
    ],
    [
      'the exporter type',
      { exporterType: 'none' },
      { exporterType: 'none' },
      (p: MockConfigurationProps) => p.dataRetentionSettings.exporterType,
      'none',
    ],
    [
      'the delete after days',
      { deleteAfterDays: '30' },
      { delete_after_days: '30' },
      (p: MockConfigurationProps) => p.dataRetentionSettings.deleteAfterDays,
      '30',
    ],
    [
      'remote enabled',
      { remoteEnabled: true },
      { remote_enabled: true },
      (p: MockConfigurationProps) => p.remoteExporterSettings.enabled,
      true,
    ],
    [
      'the remote repository',
      { remoteRepository: 'repo1' },
      { remote_repository: 'repo1' },
      (p: MockConfigurationProps) => p.remoteExporterSettings.repository,
      'repo1',
    ],
    [
      'the remote path',
      { remotePath: 'custom' },
      { remote_path: 'custom' },
      (p: MockConfigurationProps) => p.remoteExporterSettings.path,
      'custom',
    ],
  ])(
    'keeps %s from an earlier save when a save queued behind it still holds the old value',
    async (_setting, firstChange, sent, read, saved) => {
      const [firstUpdate, secondUpdate] = deferSaveResponses(2);
      mockSettingsReads(() => latencyOnlySettings());
      selectDataSource('source-a');
      await renderConfiguration();
      let firstSave: Promise<void> = Promise.resolve();
      let secondSave: Promise<void> = Promise.resolve();
      await act(async () => {
        firstSave = startLatencySave(firstChange);
        // Queued behind the first save, this one still holds the setting's old value.
        secondSave = startLatencySave({ topN: '11' });
        await Promise.resolve();
      });

      await act(async () => {
        firstUpdate.resolve({ ok: true });
        await firstSave;
      });
      await waitFor(() => expect(mockCore.http.put).toHaveBeenCalledTimes(2));
      await act(async () => {
        secondUpdate.resolve({ ok: true });
        await secondSave;
      });

      expect((mockCore.http.put as jest.Mock).mock.calls.map(([, { query }]) => query)).toEqual([
        { metric: 'latency', dataSourceId: 'source-a', ...sent },
        { metric: 'latency', dataSourceId: 'source-a', top_n_size: '11' },
      ]);
      expect(read(mockConfigurationProps!)).toBe(saved);
      expect(mockConfigurationProps?.latencySettings.currTopN).toBe('11');
    }
  );

  // Saves latency like Configuration does, passing the saved value of every setting not in changes.
  const saveLatency = async (
    changes: Partial<{
      enabled: boolean;
      topN: string;
      windowSize: string;
      timeUnit: string;
      exporterType: string;
      groupBy: string;
      deleteAfterDays: string;
      remoteEnabled: boolean;
      remoteRepository: string;
      remotePath: string;
    }>
  ) => {
    const props = mockConfigurationProps!;
    await act(async () => {
      await props.configInfo(
        false,
        changes.enabled ?? props.latencySettings.isEnabled,
        'latency',
        changes.topN ?? props.latencySettings.currTopN,
        changes.windowSize ?? props.latencySettings.currWindowSize,
        changes.timeUnit ?? props.latencySettings.currTimeUnit,
        changes.exporterType ?? props.dataRetentionSettings.exporterType,
        changes.groupBy ?? props.groupBySettings.groupBy,
        changes.deleteAfterDays ?? props.dataRetentionSettings.deleteAfterDays,
        changes.remoteEnabled ?? props.remoteExporterSettings.enabled,
        changes.remoteRepository ?? props.remoteExporterSettings.repository,
        changes.remotePath ?? props.remoteExporterSettings.path
      );
    });
  };

  it.each([
    ['enabled', { enabled: false }, { enabled: false }],
    ['the Top N size', { topN: '11' }, { top_n_size: '11' }],
    ['the window size', { windowSize: '2' }, { window_size: '2h' }],
    ['the window unit', { timeUnit: 'MINUTES' }, { window_size: '1m' }],
    ['the group by', { groupBy: 'similarity' }, { group_by: 'similarity' }],
    ['the exporter type', { exporterType: 'none' }, { exporterType: 'none' }],
    ['the delete after days', { deleteAfterDays: '30' }, { delete_after_days: '30' }],
    ['remote enabled', { remoteEnabled: true }, { remote_enabled: true }],
    ['the remote repository', { remoteRepository: 'repo1' }, { remote_repository: 'repo1' }],
    ['the remote path', { remotePath: 'custom' }, { remote_path: 'custom' }],
    ['a cleared remote path', { remotePath: '' }, { remote_path: '' }],
  ])('sends only %s when only it changed', async (_setting, changes, sent) => {
    (mockCore.http.put as jest.Mock).mockResolvedValue({ ok: true });
    mockSettingsReads(() => latencyOnlySettings());
    selectDataSource('source-a');
    await renderConfiguration();

    await saveLatency(changes);

    expect(mockCore.http.put).toHaveBeenCalledWith('/api/update_settings', {
      query: { metric: 'latency', dataSourceId: 'source-a', ...sent },
    });
  });

  it('shows and keeps the saved size and window of a disabled metric when it is turned on', async () => {
    (mockCore.http.put as jest.Mock).mockResolvedValue({ ok: true });
    mockSettingsReads(() =>
      topQueriesSettings({
        latency: { enabled: 'false', top_n_size: '50', window_size: '10m' },
        cpu: { enabled: 'false' },
        memory: { enabled: 'false' },
      })
    );
    await renderConfiguration();
    const savedLatency = { currTopN: '50', currWindowSize: '10', currTimeUnit: 'MINUTES' };
    expect(mockConfigurationProps?.latencySettings).toEqual({ isEnabled: false, ...savedLatency });

    await saveLatency({ enabled: true });

    // The cluster keeps the saved size and window, so turning the metric on sends only enabled.
    expect(mockCore.http.put).toHaveBeenCalledWith('/api/update_settings', {
      query: { metric: 'latency', dataSourceId: undefined, enabled: true },
    });
    expect(mockConfigurationProps?.latencySettings).toEqual({ isEnabled: true, ...savedLatency });
  });

  it('shows the defaults, not the previous data source values, for a disabled metric without them', async () => {
    mockSettingsReads((dataSourceId) =>
      topQueriesSettings({
        latency:
          dataSourceId === 'source-b'
            ? { enabled: 'false' }
            : { enabled: 'true', top_n_size: '25', window_size: '30m' },
        cpu: { enabled: 'false' },
        memory: { enabled: 'false' },
      })
    );
    selectDataSource('source-a');
    await renderConfiguration();

    await switchConfigurationDataSource('source-b');

    await waitFor(() =>
      expect(mockConfigurationProps?.latencySettings).toEqual({
        isEnabled: false,
        currTopN: '10',
        currWindowSize: '5',
        currTimeUnit: 'MINUTES',
      })
    );
  });

  const withTopQueries = (topQueries: object) => ({
    search: { insights: { top_queries: topQueries } },
  });
  const remoteExporter = {
    exporter: { remote: { enabled: 'true', repository: 'repo1', path: 'custom' } },
  };
  const noRemoteExporter = { exporter: { type: 'none' } };
  const latencyOnlyTopQueries =
    latencyOnlySettings().response.persistent.search.insights.top_queries;

  it.each([
    ['lists no remote exporter settings', { defaults: withTopQueries(noRemoteExporter) }, false],
    [
      'lists the remote exporter settings in its defaults',
      { defaults: withTopQueries(remoteExporter) },
      true,
    ],
    [
      'has the remote exporter settings set in persistent',
      {
        persistent: withTopQueries({ ...latencyOnlyTopQueries, ...remoteExporter }),
        defaults: withTopQueries(noRemoteExporter),
      },
      true,
    ],
    [
      'has the remote exporter settings set in transient',
      { transient: withTopQueries(remoteExporter), defaults: withTopQueries(noRemoteExporter) },
      true,
    ],
    ['sends no defaults', {}, true],
  ])(
    'tells Configuration whether the cluster has the remote exporter when it %s',
    async (_case, settings, supported) => {
      mockSettingsReads(() => ({ response: { ...latencyOnlySettings().response, ...settings } }));
      await renderConfiguration();

      expect(mockConfigurationProps?.remoteExporterSupported).toBe(supported);
    }
  );

  it('shows the remote exporter again after switching from a cluster without it', async () => {
    mockSettingsReads((dataSourceId) => ({
      response: {
        ...latencyOnlySettings().response,
        defaults: withTopQueries(dataSourceId === 'source-b' ? remoteExporter : noRemoteExporter),
      },
    }));
    selectDataSource('source-a');
    await renderConfiguration();
    expect(mockConfigurationProps?.remoteExporterSupported).toBe(false);

    await switchConfigurationDataSource('source-b');

    await waitFor(() => expect(mockConfigurationProps?.remoteExporterSupported).toBe(true));
  });

  it.each([
    ['Top N queries', QUERY_INSIGHTS, () => mockQueryInsightsProps!.onDataSourceChange()],
    ['Live queries', LIVE_QUERIES, () => mockInflightQueriesProps!.onDataSourceChange!()],
    ['Configuration', CONFIGURATION, () => mockConfigurationProps!.onDataSourceChange()],
  ])(
    'waits for the new data source settings before fetching its enabled metrics after a switch on %s',
    async (_page, route, reportDataSourceChange) => {
      const settings = (enabledMetric: string) =>
        topQueriesSettings({
          latency: { enabled: String(enabledMetric === 'latency'), window_size: '1h' },
          cpu: { enabled: String(enabledMetric === 'cpu'), window_size: '1h' },
          memory: { enabled: 'false' },
        });
      const sourceBSettings = createDeferred<ReturnType<typeof settings>>();
      mockSettingsReads((dataSourceId) =>
        dataSourceId === 'source-b' ? sourceBSettings.promise : settings('latency')
      );
      selectDataSource('source-a');
      renderTopNQueries(route);
      await waitFor(() => expectTopQueriesRead('latency', 'source-a'));
      (mockCore.http.get as jest.Mock).mockClear();

      selectDataSource('source-b');
      let sourceChange: Promise<void>;
      act(() => {
        sourceChange = Promise.resolve(reportDataSourceChange());
      });
      await waitFor(() =>
        expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', {
          query: { dataSourceId: 'source-b' },
        })
      );
      expect(mockCore.http.get).not.toHaveBeenCalledWith(
        expect.stringMatching(/^\/api\/top_queries\//),
        expect.anything()
      );

      await act(async () => {
        sourceBSettings.resolve(settings('cpu'));
        await sourceChange!;
      });
      expectTopQueriesRead('cpu', 'source-b');
      expect(mockCore.http.get).not.toHaveBeenCalledWith(
        '/api/top_queries/latency',
        expect.anything()
      );
      expect(getVersionOnce).toHaveBeenCalledWith('source-b');
    }
  );

  it('fetches top queries when the first picker URL write lands during a settings read', async () => {
    const pendingSettings = createDeferred<ReturnType<typeof latencyOnlySettings>>();
    let settingsReads = 0;
    mockSettingsReads(() =>
      ++settingsReads === 1 ? latencyOnlySettings() : pendingSettings.promise
    );
    renderTopNQueries(QUERY_INSIGHTS);
    await waitFor(() => expect(mockQueryInsightsProps?.loading).toBe(false));
    (mockCore.http.get as jest.Mock).mockClear();

    let sourceChange: Promise<void>;
    act(() => {
      sourceChange = Promise.resolve(mockQueryInsightsProps!.onDataSourceChange());
    });
    selectDataSource('', 'Local cluster');
    await act(async () => {
      pendingSettings.resolve(latencyOnlySettings());
      await sourceChange!;
    });

    expect(mockCore.http.get).toHaveBeenCalledWith('/api/top_queries/latency', expect.anything());
    expect(mockQueryInsightsProps?.loading).toBe(false);
  });

  it('does not clear loading when a newer refresh supersedes a data source settings request', async () => {
    const sourceChangeSettings = createDeferred<ReturnType<typeof latencyOnlySettings>>();
    const sourceBTopQueries = createDeferred<typeof emptyTopQueries>();
    let holdNextSettingsRead = false;
    let sourceBTopQueryRequests = 0;
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint, options) => {
      if (endpoint === '/api/settings') {
        const hold = holdNextSettingsRead;
        holdNextSettingsRead = false;
        return hold ? sourceChangeSettings.promise : Promise.resolve(latencyOnlySettings());
      }
      if (options.query.dataSourceId !== 'source-b') return Promise.resolve(emptyTopQueries);
      sourceBTopQueryRequests += 1;
      return sourceBTopQueries.promise;
    });

    renderTopNQueries(QUERY_INSIGHTS);
    await waitFor(() => expect(mockQueryInsightsProps?.loading).toBe(false));

    selectDataSource('source-b');
    holdNextSettingsRead = true;
    let sourceChange: Promise<void>;
    act(() => {
      sourceChange = Promise.resolve(mockQueryInsightsProps!.onDataSourceChange());
    });
    await waitFor(() =>
      expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', {
        query: { dataSourceId: 'source-b' },
      })
    );

    act(() => {
      mockQueryInsightsProps!.onTimeChange({ start: 'now-2h', end: 'now' });
    });
    await waitFor(() => {
      expect(sourceBTopQueryRequests).toBeGreaterThan(0);
      expect(mockQueryInsightsProps?.loading).toBe(true);
    });

    await act(async () => {
      sourceChangeSettings.resolve(latencyOnlySettings());
      await sourceChange!;
    });
    expect(mockQueryInsightsProps?.loading).toBe(true);

    await act(async () => {
      sourceBTopQueries.resolve(emptyTopQueries);
      await sourceBTopQueries.promise;
    });
    await waitFor(() => expect(mockQueryInsightsProps?.loading).toBe(false));
  });

  it('reloads a switched data source with the time range picked before the switch', async () => {
    const range = { start: '2025-01-01T00:00:00.000Z', end: '2025-01-08T00:00:00.000Z' };
    mockSettingsReads(() => latencyOnlySettings());
    renderTopNQueries(QUERY_INSIGHTS);
    await waitFor(() => expect(mockQueryInsightsProps?.loading).toBe(false));
    act(() => {
      mockQueryInsightsProps!.onTimeChange(range);
    });
    await waitFor(() => expect(mockQueryInsightsProps?.loading).toBe(false));
    (mockCore.http.get as jest.Mock).mockClear();

    selectDataSource('source-b');
    await act(async () => {
      await mockQueryInsightsProps!.onDataSourceChange();
    });

    expect(mockCore.http.get).toHaveBeenCalledWith('/api/top_queries/latency', {
      query: { from: range.start, to: range.end, dataSourceId: 'source-b', verbose: false },
    });
  });

  it('fetches queries for all metrics in retrieveQueries', async () => {
    setUpDefaultEnabledSettings();
    const container = renderTopNQueries(QUERY_INSIGHTS);
    await waitFor(() => {
      // Verify each endpoint is called
      expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', expect.any(Object));
      expect(mockCore.http.get).toHaveBeenCalledWith(
        '/api/top_queries/latency',
        expect.any(Object)
      );
      expect(mockCore.http.get).toHaveBeenCalledWith('/api/top_queries/cpu', expect.any(Object));
      expect(mockCore.http.get).toHaveBeenCalledWith('/api/top_queries/memory', expect.any(Object));
      // Check that deduplicated queries would be displayed in QueryInsights
      expect(screen.getByText('Mocked QueryInsights')).toBeInTheDocument();

      expect(container).toMatchSnapshot();
    });
  });

  it('fetches queries for only enabled metrics in retrieveQueries', async () => {
    const mockResponse = { response: { top_queries: [{ id: '1' }, { id: '2' }] } };
    // Mock API responses for each metric
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
      if (endpoint === '/api/top_queries/latency') return Promise.resolve(mockResponse);
      if (endpoint === '/api/top_queries/cpu') return Promise.resolve(mockResponse);
      if (endpoint === '/api/top_queries/memory') return Promise.resolve(mockResponse);
      return Promise.resolve({ response: { top_queries: [] } });
    });
    // Mock API response for only one metrics enabled
    const mockSettingsResponse = {
      response: {
        persistent: {
          search: {
            insights: {
              top_queries: {
                latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                cpu: { enabled: 'false' },
                memory: { enabled: 'false' },
              },
            },
          },
        },
      },
    };
    (mockCore.http.get as jest.Mock).mockResolvedValueOnce(mockSettingsResponse);
    const container = renderTopNQueries(QUERY_INSIGHTS);
    await waitFor(() => {
      // Verify each endpoint is called
      expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', expect.any(Object));
      expect(mockCore.http.get).toHaveBeenCalledWith(
        '/api/top_queries/latency',
        expect.any(Object)
      );
      expect(mockCore.http.get).not.toHaveBeenCalledWith(
        '/api/top_queries/cpu',
        expect.any(Object)
      );
      expect(mockCore.http.get).not.toHaveBeenCalledWith(
        '/api/top_queries/memory',
        expect.any(Object)
      );
      // Check that deduplicated queries would be displayed in QueryInsights
      expect(screen.getByText('Mocked QueryInsights')).toBeInTheDocument();

      expect(container).toMatchSnapshot();
    });
  });

  it('updates time range and fetches data when time range changes', async () => {
    setUpDefaultEnabledSettings();
    (mockCore.http.get as jest.Mock).mockResolvedValueOnce({ response: { top_queries: [] } });
    // Render with initial time range
    const { rerender } = render(
      <MemoryRouter initialEntries={[QUERY_INSIGHTS]}>
        <TopNQueries
          core={mockCore}
          initialStart="now-1h"
          initialEnd="now"
          depsStart={mockDepsStart}
          params={mockParams}
        />
      </MemoryRouter>
    );
    // Mock a new response for the time range update
    (mockCore.http.get as jest.Mock).mockResolvedValueOnce({
      response: { top_queries: [{ id: 'newQuery' }] },
    });

    // Re-render with updated time range to simulate a change
    rerender(
      <MemoryRouter initialEntries={[QUERY_INSIGHTS]}>
        <TopNQueries
          core={mockCore}
          initialStart="now-7d"
          initialEnd="now"
          depsStart={mockDepsStart}
          params={mockParams}
        />
      </MemoryRouter>
    );
    // Verify that the component re-fetches data for the new time range
    await waitFor(() => {
      expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', expect.any(Object));
      expect(mockCore.http.get).toHaveBeenCalledWith(
        '/api/top_queries/latency',
        expect.any(Object)
      );
      expect(mockCore.http.get).toHaveBeenCalledWith('/api/top_queries/cpu', expect.any(Object));
      expect(mockCore.http.get).toHaveBeenCalledWith('/api/top_queries/memory', expect.any(Object));
    });
  });

  describe('Group by settings extraction', () => {
    it('should extract group_by from persistent settings', async () => {
      const mockSettingsResponse = {
        response: {
          persistent: {
            search: {
              insights: {
                top_queries: {
                  latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                  grouping: { group_by: 'similarity' },
                },
              },
            },
          },
        },
      };
      (mockCore.http.get as jest.Mock).mockResolvedValueOnce(mockSettingsResponse);

      renderTopNQueries(CONFIGURATION);

      await waitFor(() => {
        expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', {
          query: { dataSourceId: undefined },
        });
      });
    });

    it('should extract group_by from transient settings when both exist', async () => {
      const mockSettingsResponse = {
        response: {
          persistent: {
            search: {
              insights: {
                top_queries: {
                  latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                  grouping: { group_by: 'similarity' },
                },
              },
            },
          },
          transient: {
            search: {
              insights: {
                top_queries: {
                  grouping: { group_by: 'none' },
                },
              },
            },
          },
        },
      };
      (mockCore.http.get as jest.Mock).mockResolvedValueOnce(mockSettingsResponse);

      renderTopNQueries(CONFIGURATION);

      await waitFor(() => {
        expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', {
          query: { dataSourceId: undefined },
        });
      });
    });

    it('should use default group_by when neither persistent nor transient settings exist', async () => {
      const mockSettingsResponse = {
        response: {
          persistent: {
            search: {
              insights: {
                top_queries: {
                  latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                },
              },
            },
          },
        },
      };
      (mockCore.http.get as jest.Mock).mockResolvedValueOnce(mockSettingsResponse);

      renderTopNQueries(CONFIGURATION);

      await waitFor(() => {
        expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', {
          query: { dataSourceId: undefined },
        });
      });
    });

    it('should handle missing grouping object gracefully', async () => {
      const mockSettingsResponse = {
        response: {
          persistent: {
            search: {
              insights: {
                top_queries: {
                  latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                  // No grouping object
                },
              },
            },
          },
        },
      };
      (mockCore.http.get as jest.Mock).mockResolvedValueOnce(mockSettingsResponse);

      renderTopNQueries(CONFIGURATION);

      await waitFor(() => {
        expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', {
          query: { dataSourceId: undefined },
        });
      });
    });
  });

  describe('Query deduplication', () => {
    it('should deduplicate queries by ID from multiple metric endpoints', async () => {
      // Setup: Create queries with duplicate IDs but different measurements
      const mockLatencyResponse = {
        response: {
          top_queries: [
            {
              id: 'query1',
              timestamp: 1000,
              measurements: { latency: { number: 100, count: 1, aggregationType: 'NONE' } },
              total_shards: 1,
              node_id: 'node1',
              search_type: 'query_then_fetch',
              indices: ['index1'],
              group_by: 'NONE',
            },
            {
              id: 'query2',
              timestamp: 2000,
              measurements: { latency: { number: 200, count: 1, aggregationType: 'NONE' } },
              total_shards: 1,
              node_id: 'node1',
              search_type: 'query_then_fetch',
              indices: ['index1'],
              group_by: 'NONE',
            },
          ],
        },
      };

      const mockCpuResponse = {
        response: {
          top_queries: [
            {
              id: 'query1', // Duplicate ID with different measurements
              timestamp: 1000,
              measurements: { cpu: { number: 5000000, count: 1, aggregationType: 'NONE' } },
              total_shards: 1,
              node_id: 'node1',
              search_type: 'query_then_fetch',
              indices: ['index1'],
              group_by: 'NONE',
            },
            {
              id: 'query3',
              timestamp: 3000,
              measurements: { cpu: { number: 3000000, count: 1, aggregationType: 'NONE' } },
              total_shards: 1,
              node_id: 'node1',
              search_type: 'query_then_fetch',
              indices: ['index1'],
              group_by: 'NONE',
            },
          ],
        },
      };

      const mockMemoryResponse = {
        response: {
          top_queries: [
            {
              id: 'query2', // Duplicate ID with different measurements
              timestamp: 2000,
              measurements: { memory: { number: 1024, count: 1, aggregationType: 'NONE' } },
              total_shards: 1,
              node_id: 'node1',
              search_type: 'query_then_fetch',
              indices: ['index1'],
              group_by: 'NONE',
            },
          ],
        },
      };

      // Mock settings response - all metrics enabled
      const mockSettingsResponse = {
        response: {
          persistent: {
            search: {
              insights: {
                top_queries: {
                  latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                  cpu: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                  memory: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                },
              },
            },
          },
        },
      };

      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/settings') return Promise.resolve(mockSettingsResponse);
        if (endpoint === '/api/top_queries/latency') return Promise.resolve(mockLatencyResponse);
        if (endpoint === '/api/top_queries/cpu') return Promise.resolve(mockCpuResponse);
        if (endpoint === '/api/top_queries/memory') return Promise.resolve(mockMemoryResponse);
        return Promise.resolve({ response: { top_queries: [] } });
      });

      const container = renderTopNQueries(QUERY_INSIGHTS);

      // Verify that all endpoints are called
      await waitFor(() => {
        expect(mockCore.http.get).toHaveBeenCalledWith(
          '/api/top_queries/latency',
          expect.any(Object)
        );
        expect(mockCore.http.get).toHaveBeenCalledWith('/api/top_queries/cpu', expect.any(Object));
        expect(mockCore.http.get).toHaveBeenCalledWith(
          '/api/top_queries/memory',
          expect.any(Object)
        );
      });

      // Verify that the component renders without errors
      // The actual deduplication logic is tested at the unit level
      expect(screen.getByText('Mocked QueryInsights')).toBeInTheDocument();
      expect(container).toMatchSnapshot();
    });

    it('should handle empty responses without errors', async () => {
      const mockEmptyResponse = { response: { top_queries: [] } };
      const mockSettingsResponse = {
        response: {
          persistent: {
            search: {
              insights: {
                top_queries: {
                  latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                  cpu: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                  memory: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                },
              },
            },
          },
        },
      };

      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/settings') return Promise.resolve(mockSettingsResponse);
        return Promise.resolve(mockEmptyResponse);
      });

      const container = renderTopNQueries(QUERY_INSIGHTS);

      await waitFor(() => {
        expect(mockCore.http.get).toHaveBeenCalledWith(
          '/api/top_queries/latency',
          expect.any(Object)
        );
        expect(mockCore.http.get).toHaveBeenCalledWith('/api/top_queries/cpu', expect.any(Object));
        expect(mockCore.http.get).toHaveBeenCalledWith(
          '/api/top_queries/memory',
          expect.any(Object)
        );
      });

      // Should handle empty results gracefully and render without error
      expect(screen.getByText('Mocked QueryInsights')).toBeInTheDocument();
      expect(container).toMatchSnapshot();
    });

    it('should preserve first occurrence when deduplicating by ID', async () => {
      // Test that the first occurrence of a duplicate ID is preserved
      const mockLatencyResponse = {
        response: {
          top_queries: [
            {
              id: 'duplicateQuery',
              timestamp: 1000,
              measurements: { latency: { number: 100, count: 1, aggregationType: 'NONE' } },
              total_shards: 5,
              node_id: 'node1',
              search_type: 'query_then_fetch',
              indices: ['index1'],
              group_by: 'NONE',
            },
          ],
        },
      };

      const mockCpuResponse = {
        response: {
          top_queries: [
            {
              id: 'duplicateQuery', // Same ID but different properties
              timestamp: 2000, // Different timestamp
              measurements: { cpu: { number: 5000000, count: 1, aggregationType: 'NONE' } },
              total_shards: 10, // Different shard count
              node_id: 'node2', // Different node
              search_type: 'dfs_query_then_fetch', // Different search type
              indices: ['index2'], // Different indices
              group_by: 'NONE',
            },
          ],
        },
      };

      const mockSettingsResponse = {
        response: {
          persistent: {
            search: {
              insights: {
                top_queries: {
                  latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                  cpu: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                  memory: { enabled: 'false' },
                },
              },
            },
          },
        },
      };

      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/settings') return Promise.resolve(mockSettingsResponse);
        if (endpoint === '/api/top_queries/latency') return Promise.resolve(mockLatencyResponse);
        if (endpoint === '/api/top_queries/cpu') return Promise.resolve(mockCpuResponse);
        return Promise.resolve({ response: { top_queries: [] } });
      });

      const container = renderTopNQueries(QUERY_INSIGHTS);

      // Verify API calls are made
      await waitFor(() => {
        expect(mockCore.http.get).toHaveBeenCalledWith(
          '/api/top_queries/latency',
          expect.any(Object)
        );
        expect(mockCore.http.get).toHaveBeenCalledWith('/api/top_queries/cpu', expect.any(Object));
      });

      // Verify the component renders successfully
      expect(screen.getByText('Mocked QueryInsights')).toBeInTheDocument();
      expect(container).toMatchSnapshot();
    });
  });

  describe('Requests per trigger', () => {
    const settingsWithCpuDisabled = topQueriesSettings({
      latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
      cpu: { enabled: 'false' },
      memory: { enabled: 'true', top_n_size: '10', window_size: '1h' },
    });
    const oneRound = { settings: 1, latency: 1, cpu: 0, memory: 1 };
    let lastRequestAt = 0;

    // Like a network response, settle on a later task so that React renders and runs effects
    // between the requests, as it does in the browser.
    const respondLater = <T,>(value: T, rejectWith?: unknown, delay = 1) => {
      lastRequestAt = Date.now();
      return new Promise<T>((resolve, reject) =>
        setTimeout(() => (rejectWith ? reject(rejectWith) : resolve(value)), delay)
      );
    };
    const respondToRequest = (endpoint: string) =>
      respondLater(endpoint === '/api/settings' ? settingsWithCpuDisabled : emptyTopQueries);

    const waitForRequestsToSettle = () =>
      waitFor(() => {
        expect(Date.now() - lastRequestAt).toBeGreaterThanOrEqual(50);
        expect(mockQueryInsightsProps?.loading).toBe(false);
      });

    const countRequests = () => {
      const endpoints = (mockCore.http.get as jest.Mock).mock.calls.map(([endpoint]) => endpoint);
      const count = (endpoint: string) => endpoints.filter((called) => called === endpoint).length;
      return {
        settings: count('/api/settings'),
        latency: count('/api/top_queries/latency'),
        cpu: count('/api/top_queries/cpu'),
        memory: count('/api/top_queries/memory'),
      };
    };

    // Holds the first request to the endpoint until the returned deferred settles.
    const holdFirstRequest = (heldEndpoint: string) => {
      const held = createDeferred<unknown>();
      let requests = 0;
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint !== heldEndpoint || ++requests > 1) return respondToRequest(endpoint);
        lastRequestAt = Date.now();
        return held.promise;
      });
      return { held, requestCount: () => requests };
    };

    beforeEach(() => {
      (mockCore.http.get as jest.Mock).mockImplementation(respondToRequest);
    });

    it('reads the settings once and then each enabled metric once on mount', async () => {
      renderTopNQueries(QUERY_INSIGHTS);
      await waitForRequestsToSettle();

      expect(countRequests()).toEqual(oneRound);
    });

    it.each([
      [
        'a data source switch',
        () => {
          selectDataSource('source-b');
          void mockQueryInsightsProps!.onDataSourceChange();
        },
      ],
      [
        // The Refresh button reports the current time range to both callbacks.
        'Refresh',
        () => {
          mockQueryInsightsProps!.onTimeChange({ start: 'now-1h', end: 'now' });
          void mockQueryInsightsProps!.retrieveQueries('now-1h', 'now');
        },
      ],
      [
        'a time change',
        () => mockQueryInsightsProps!.onTimeChange({ start: 'now-2h', end: 'now' }),
      ],
      [
        // The date picker also reports a range that is picked again, such as the last hour.
        'the current time range applied again',
        () => mockQueryInsightsProps!.onTimeChange({ start: 'now-1h', end: 'now' }),
      ],
    ])('sends one round of requests for %s', async (_trigger, trigger) => {
      renderTopNQueries(QUERY_INSIGHTS);
      await waitForRequestsToSettle();
      (mockCore.http.get as jest.Mock).mockClear();

      act(trigger);
      await waitForRequestsToSettle();

      expect(countRequests()).toEqual(oneRound);
    });

    it('requests the queries once without reading the settings after a save', async () => {
      const waitForQuiet = () =>
        waitFor(() => expect(Date.now() - lastRequestAt).toBeGreaterThanOrEqual(50));
      (mockCore.http.put as jest.Mock).mockImplementation(() => respondLater({ ok: true }));
      await renderConfiguration();
      await waitForQuiet();
      (mockCore.http.get as jest.Mock).mockClear();

      await act(async () => {
        await mockConfigurationProps!.configInfo(false, true, 'latency', '7', '1', 'HOURS');
      });
      await waitForQuiet();

      expect(countRequests()).toEqual({ ...oneRound, settings: 0 });
    });

    it('requests every metric once when the settings read is forbidden', async () => {
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
        endpoint === '/api/settings'
          ? respondLater(undefined, { statusCode: 403, body: { message: 'Forbidden' } })
          : respondLater(emptyTopQueries)
      );

      renderTopNQueries(QUERY_INSIGHTS);
      await waitForRequestsToSettle();

      expect(countRequests()).toEqual({ settings: 1, latency: 1, cpu: 1, memory: 1 });
    });

    it('shows one error toast for a metric request that fails faster than the settings read', async () => {
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/settings')
          return respondLater(settingsWithCpuDisabled, undefined, 10);
        if (endpoint === '/api/top_queries/latency') {
          return respondLater(undefined, { body: { message: 'Internal server error' } });
        }
        return respondLater(emptyTopQueries);
      });

      renderTopNQueries(QUERY_INSIGHTS);
      await waitForRequestsToSettle();

      expect(mockCore.notifications.toasts.addDanger).toHaveBeenCalledTimes(1);
    });

    it('stops a superseded round before its remaining metric and version requests', async () => {
      const latency = holdFirstRequest('/api/top_queries/latency');
      renderTopNQueries(QUERY_INSIGHTS);
      await waitFor(() => expect(latency.requestCount()).toBe(1));
      act(() => {
        mockQueryInsightsProps!.onTimeChange({ start: 'now-2h', end: 'now' });
      });
      await waitForRequestsToSettle();
      const requestsAfterNewerRound = countRequests();
      const versionReadsAfterNewerRound = (getVersionOnce as jest.Mock).mock.calls.length;

      await act(async () => {
        latency.held.resolve({ response: { top_queries: [{ id: 'superseded' }] } });
        await latency.held.promise;
      });
      await waitForRequestsToSettle();

      expect(countRequests()).toEqual(requestsAfterNewerRound);
      expect((getVersionOnce as jest.Mock).mock.calls.length).toBe(versionReadsAfterNewerRound);
      expect(mockQueryInsightsProps?.queries.map(({ id }) => id)).not.toContain('superseded');
    });

    it('stops a superseded settings read before its version request', async () => {
      const settings = holdFirstRequest('/api/settings');
      renderTopNQueries(QUERY_INSIGHTS);
      await waitFor(() => expect(settings.requestCount()).toBe(1));
      selectDataSource('source-b');
      act(() => {
        void mockQueryInsightsProps!.onDataSourceChange();
      });
      await waitForRequestsToSettle();
      const versionReadsAfterSwitch = (getVersionOnce as jest.Mock).mock.calls.length;

      // The version lookup keeps one data source, so a stale lookup would also evict Source B.
      await act(async () => {
        settings.held.resolve(settingsWithCpuDisabled);
        await settings.held.promise;
      });
      await waitForRequestsToSettle();

      expect((getVersionOnce as jest.Mock).mock.calls.length).toBe(versionReadsAfterSwitch);
    });
  });

  describe('Error handling', () => {
    it.each([
      [
        'an HTTP 403',
        () =>
          Promise.reject({
            response: { status: 403 },
            body: { message: '[security_exception] no permissions for top queries' },
          }),
      ],
      [
        'the legacy resolved security-exception response',
        () =>
          Promise.resolve({
            ok: false,
            response:
              'Data Source Error: [security_exception] no permissions for top queries and User [name=example]',
          }),
      ],
    ])('shows an access-denied state without a toast for %s', async (_response, respond) => {
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
        endpoint === '/api/top_queries/latency' ? respond() : Promise.resolve(emptyTopQueries)
      );

      renderTopNQueries(QUERY_INSIGHTS);

      await waitFor(() => expect(screen.getByText('Mocked access denied')).toBeInTheDocument());
      expect(mockCore.notifications.toasts.addDanger).not.toHaveBeenCalled();
    });

    it('does not show access denied for an explicit authentication status', async () => {
      const authenticationError = {
        response: { status: 401 },
        body: { error: { type: 'security_exception' }, message: 'Authentication required' },
      };
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
        endpoint === '/api/top_queries/latency'
          ? Promise.reject(authenticationError)
          : Promise.resolve(emptyTopQueries)
      );

      renderTopNQueries(QUERY_INSIGHTS);

      await waitFor(() => expect(mockCore.notifications.toasts.addDanger).toHaveBeenCalled());
      expect(screen.queryByText('Mocked access denied')).not.toBeInTheDocument();
    });

    it('ignores a stale forbidden response after a newer request succeeds', async () => {
      const firstLatencyRequest = createDeferred<unknown>();
      let latencyRequests = 0;
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/settings') return Promise.resolve({ response: {} });
        if (endpoint !== '/api/top_queries/latency') return Promise.resolve(emptyTopQueries);
        latencyRequests += 1;
        return latencyRequests === 1
          ? firstLatencyRequest.promise
          : Promise.resolve({ response: { top_queries: [{ id: 'new-result' }] } });
      });

      renderTopNQueries(QUERY_INSIGHTS);
      await waitFor(() => expect(latencyRequests).toBe(1));

      await act(async () => {
        await mockQueryInsightsProps!.retrieveQueries('now-30m', 'now');
      });
      await waitFor(() =>
        expect(mockQueryInsightsProps?.queries.map(({ id }) => id)).toContain('new-result')
      );

      await act(async () => {
        firstLatencyRequest.reject({
          response: { status: 403 },
          body: { message: '[security_exception] no permissions for top queries' },
        });
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(mockQueryInsightsProps?.accessDenied).toBe(false);
        expect(mockQueryInsightsProps?.queries.map(({ id }) => id)).toContain('new-result');
      });
    });

    it('show a danger toast when a top queries fails', async () => {
      const mockSettingsResponse = {
        response: {
          persistent: {
            search: {
              insights: {
                top_queries: {
                  latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                  cpu: { enabled: 'false' },
                  memory: { enabled: 'false' },
                },
              },
            },
          },
        },
      };

      const fetchError = {
        body: { message: 'no handler found for uri [/_insights/top_queries] and method [GET]' },
      };
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/settings') return Promise.resolve(mockSettingsResponse);
        if (endpoint === '/api/top_queries/latency') return Promise.reject(fetchError);
        return Promise.resolve({ response: { top_queries: [] } });
      });

      renderTopNQueries(QUERY_INSIGHTS);

      await waitFor(() => {
        expect(mockCore.notifications.toasts.addDanger).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'Failed to retrieve top queries',
            text: expect.stringContaining('no handler found'),
          })
        );
      });
    });

    it('shows one toast per refresh when every metric fails for the same reason', async () => {
      const mockSettingsResponse = {
        response: {
          persistent: {
            search: {
              insights: {
                top_queries: {
                  latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                  cpu: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                  memory: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                },
              },
            },
          },
        },
      };
      const forbidden = { body: { message: 'no permissions for [cluster:admin/top_queries]' } };
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/settings') return Promise.resolve(mockSettingsResponse);
        if (endpoint.startsWith('/api/top_queries/')) return Promise.reject(forbidden);
        return Promise.resolve({ response: { top_queries: [] } });
      });
      const toastCalls = () =>
        (mockCore.notifications.toasts.addDanger as jest.Mock).mock.calls.filter(
          ([toast]) => toast?.title === 'Failed to retrieve top queries'
        );
      const memoryFetches = () =>
        (mockCore.http.get as jest.Mock).mock.calls.filter(
          ([endpoint]) => endpoint === '/api/top_queries/memory'
        ).length;

      renderTopNQueries(QUERY_INSIGHTS);

      await waitFor(() => expect(toastCalls().length).toBeGreaterThan(0));
      await waitFor(() => expect(toastCalls().length).toBe(memoryFetches()));
      expect(toastCalls()[0][0].text).toBe(forbidden.body.message);
    });

    it('rejects a failed settings save without its own toast, so that Configuration reports it', async () => {
      const rejection = { body: { message: 'settings update rejected' } };
      (mockCore.http.get as jest.Mock).mockResolvedValue({ response: {} });
      (mockCore.http.put as jest.Mock).mockRejectedValue(rejection);

      renderTopNQueries(CONFIGURATION);
      await waitFor(() => expect(mockConfigurationProps).toBeDefined());

      await expect(
        mockConfigurationProps!.configInfo(
          false,
          true,
          'latency',
          '10',
          '5',
          'MINUTES',
          'local_index',
          'none',
          '7'
        )
      ).rejects.toBe(rejection);

      expect(mockCore.http.put).toHaveBeenCalledWith('/api/update_settings', expect.any(Object));
      expect(mockCore.notifications.toasts.addDanger).not.toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Failed to save settings' })
      );
    });

    it('use error.message when error.body.message is absent', async () => {
      const mockSettingsResponse = {
        response: {
          persistent: {
            search: {
              insights: {
                top_queries: {
                  latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                  cpu: { enabled: 'false' },
                  memory: { enabled: 'false' },
                },
              },
            },
          },
        },
      };
      const plainError = new Error('network down');
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/settings') return Promise.resolve(mockSettingsResponse);
        if (endpoint === '/api/top_queries/latency') return Promise.reject(plainError);
        return Promise.resolve({ response: { top_queries: [] } });
      });

      renderTopNQueries(QUERY_INSIGHTS);

      await waitFor(() => {
        expect(mockCore.notifications.toasts.addDanger).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'Failed to retrieve top queries',
            text: 'network down',
          })
        );
      });
    });
  });
});
