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
    currTopN: string;
  };
  cpuSettings: {
    isEnabled: boolean;
  };
  memorySettings: {
    isEnabled: boolean;
  };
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

  it('marks Configuration access denied when the settings request returns 403', async () => {
    const forbiddenError = {
      statusCode: 403,
      body: {
        message: '[security_exception] no permissions for cluster settings',
      },
    };
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
      if (endpoint === '/api/settings') {
        return Promise.reject(forbiddenError);
      }
      return Promise.resolve({ response: { top_queries: [] } });
    });

    renderTopNQueries(CONFIGURATION);

    await waitFor(() => {
      expect(screen.getByText('Mocked settings access denied')).toBeInTheDocument();
    });
    expect(mockConfigurationProps?.configurationLoadState).toBe('accessDenied');
  });

  it('does not update configuration state until the settings PUT succeeds', async () => {
    const settingsResponse = {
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
    const updateRequest = createDeferred<{ ok: boolean }>();
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
      Promise.resolve(
        endpoint === '/api/settings' ? settingsResponse : { response: { top_queries: [] } }
      )
    );
    (mockCore.http.put as jest.Mock).mockReturnValue(updateRequest.promise);

    renderTopNQueries(CONFIGURATION);
    await waitFor(() => expect(mockConfigurationProps?.configurationLoadState).toBe('ready'));
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('10');

    let savePromise: Promise<void>;
    await act(async () => {
      savePromise = mockConfigurationProps!.configInfo(
        false,
        true,
        'latency',
        '7',
        '10',
        'MINUTES',
        'local_index',
        'SIMILARITY',
        '179',
        false,
        '',
        'query-insights'
      );
      await Promise.resolve();
    });

    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('10');

    await act(async () => {
      updateRequest.resolve({ ok: true });
      await savePromise!;
    });

    await waitFor(() => expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7'));
  });

  it('applies a completed settings update after switching away and back', async () => {
    let sourceATopN = '10';
    const settingsResponse = (topNSize: string) => ({
      response: {
        persistent: {
          search: {
            insights: {
              top_queries: {
                latency: { enabled: 'true', top_n_size: topNSize, window_size: '1h' },
                cpu: { enabled: 'false' },
                memory: { enabled: 'false' },
              },
            },
          },
        },
      },
    });
    const updateRequest = createDeferred<{ ok: boolean }>();
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint, options) => {
      if (endpoint === '/api/settings') {
        return Promise.resolve(
          settingsResponse(options.query.dataSourceId === 'source-b' ? '20' : sourceATopN)
        );
      }
      return Promise.resolve({ response: { top_queries: [] } });
    });
    (mockCore.http.put as jest.Mock).mockReturnValue(updateRequest.promise);
    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-a', label: 'Source A' }))}`
    );

    renderTopNQueries(CONFIGURATION);
    await waitFor(() => expect(mockConfigurationProps?.latencySettings.currTopN).toBe('10'));

    let savePromise: Promise<void>;
    await act(async () => {
      savePromise = mockConfigurationProps!.configInfo(
        false,
        true,
        'latency',
        '7',
        '10',
        'MINUTES'
      );
      await Promise.resolve();
    });

    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-b', label: 'Source B' }))}`
    );
    await act(async () => {
      await mockConfigurationProps!.onDataSourceChange();
    });
    await waitFor(() => expect(mockConfigurationProps?.latencySettings.currTopN).toBe('20'));

    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-a', label: 'Source A' }))}`
    );
    await act(async () => {
      await mockConfigurationProps!.onDataSourceChange();
    });
    await waitFor(() => expect(mockConfigurationProps?.latencySettings.currTopN).toBe('10'));

    await act(async () => {
      sourceATopN = '7';
      updateRequest.resolve({ ok: true });
      await savePromise!;
    });

    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
  });

  it('does not leave the other data source settings when a save finishes during a switch back', async () => {
    const settingsResponse = (topNSize: string, otherMetricsEnabled: boolean) => ({
      response: {
        persistent: {
          search: {
            insights: {
              top_queries: {
                latency: { enabled: 'true', top_n_size: topNSize, window_size: '1h' },
                cpu: { enabled: String(otherMetricsEnabled), window_size: '1h' },
                memory: { enabled: String(otherMetricsEnabled), window_size: '1h' },
              },
            },
          },
        },
      },
    });
    const sourceAReRead = createDeferred<ReturnType<typeof settingsResponse>>();
    const updateRequest = createDeferred<{ ok: boolean }>();
    let sourceATopN = '10';
    let sourceASettingsReads = 0;
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint, options) => {
      if (endpoint === '/api/settings') {
        if (options.query.dataSourceId === 'source-b') {
          return Promise.resolve(settingsResponse('20', false));
        }
        sourceASettingsReads += 1;
        return sourceASettingsReads === 2
          ? sourceAReRead.promise
          : Promise.resolve(settingsResponse(sourceATopN, true));
      }
      return Promise.resolve({ response: { top_queries: [] } });
    });
    (mockCore.http.put as jest.Mock).mockReturnValue(updateRequest.promise);
    const selectSource = (id: string) =>
      window.history.replaceState(
        {},
        '',
        `/?dataSource=${encodeURIComponent(JSON.stringify({ id, label: id }))}`
      );
    selectSource('source-a');

    renderTopNQueries(CONFIGURATION);
    await waitFor(() => expect(mockConfigurationProps?.configurationLoadState).toBe('ready'));
    expect(mockConfigurationProps?.cpuSettings.isEnabled).toBe(true);

    let savePromise: Promise<void>;
    await act(async () => {
      savePromise = mockConfigurationProps!.configInfo(false, true, 'latency', '7', '1', 'HOURS');
      await Promise.resolve();
    });

    selectSource('source-b');
    await act(async () => {
      await mockConfigurationProps!.onDataSourceChange();
    });
    expect(mockConfigurationProps?.cpuSettings.isEnabled).toBe(false);

    selectSource('source-a');
    let switchBackPromise: Promise<void>;
    act(() => {
      switchBackPromise = Promise.resolve(mockConfigurationProps!.onDataSourceChange());
    });
    await waitFor(() => expect(sourceASettingsReads).toBe(2));
    (mockCore.http.get as jest.Mock).mockClear();

    await act(async () => {
      sourceATopN = '7';
      updateRequest.resolve({ ok: true });
      await savePromise!;
    });
    await act(async () => {
      sourceAReRead.resolve(settingsResponse('10', true));
      await switchBackPromise!;
    });

    await waitFor(() => expect(mockConfigurationProps?.configurationLoadState).toBe('ready'));
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
    expect(mockConfigurationProps?.cpuSettings.isEnabled).toBe(true);
    expect(mockConfigurationProps?.memorySettings.isEnabled).toBe(true);
    for (const metric of ['latency', 'cpu', 'memory']) {
      expect(mockCore.http.get).toHaveBeenCalledWith(
        `/api/top_queries/${metric}`,
        expect.objectContaining({
          query: expect.objectContaining({ dataSourceId: 'source-a' }),
        })
      );
    }
  });

  it('serializes saves for one data source so the newest save wins', async () => {
    const settingsResponse = {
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
    const firstUpdate = createDeferred<{ ok: boolean }>();
    const secondUpdate = createDeferred<{ ok: boolean }>();
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
      Promise.resolve(
        endpoint === '/api/settings' ? settingsResponse : { response: { top_queries: [] } }
      )
    );
    (mockCore.http.put as jest.Mock)
      .mockReturnValueOnce(firstUpdate.promise)
      .mockReturnValueOnce(secondUpdate.promise);

    renderTopNQueries(CONFIGURATION);
    await waitFor(() => expect(mockConfigurationProps?.configurationLoadState).toBe('ready'));

    let firstSave: Promise<void>;
    let secondSave: Promise<void>;
    await act(async () => {
      firstSave = mockConfigurationProps!.configInfo(false, true, 'latency', '7', '10', 'MINUTES');
      secondSave = mockConfigurationProps!.configInfo(false, true, 'latency', '9', '10', 'MINUTES');
      await Promise.resolve();
    });
    expect(mockCore.http.put).toHaveBeenCalledTimes(1);

    await act(async () => {
      firstUpdate.resolve({ ok: true });
      await firstSave!;
    });
    await waitFor(() => expect(mockCore.http.put).toHaveBeenCalledTimes(2));
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');

    await act(async () => {
      secondUpdate.resolve({ ok: true });
      await secondSave!;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('9');
  });

  it('applies and serializes local cluster saves across the first picker URL write', async () => {
    const settingsResponse = {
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
    const firstUpdate = createDeferred<{ ok: boolean }>();
    const secondUpdate = createDeferred<{ ok: boolean }>();
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
      Promise.resolve(
        endpoint === '/api/settings' ? settingsResponse : { response: { top_queries: [] } }
      )
    );
    (mockCore.http.put as jest.Mock)
      .mockReturnValueOnce(firstUpdate.promise)
      .mockReturnValueOnce(secondUpdate.promise);

    renderTopNQueries(CONFIGURATION);
    await waitFor(() => expect(mockConfigurationProps?.configurationLoadState).toBe('ready'));

    let firstSave: Promise<void>;
    let secondSave: Promise<void>;
    await act(async () => {
      firstSave = mockConfigurationProps!.configInfo(false, true, 'latency', '7', '10', 'MINUTES');
      await Promise.resolve();
    });
    // The picker writes the local cluster, with the id '', once its data sources load.
    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: '', label: 'Local cluster' }))}`
    );
    await act(async () => {
      secondSave = mockConfigurationProps!.configInfo(false, true, 'latency', '9', '10', 'MINUTES');
      await Promise.resolve();
    });
    expect(mockCore.http.put).toHaveBeenCalledTimes(1);

    await act(async () => {
      firstUpdate.resolve({ ok: true });
      await firstSave!;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
    await waitFor(() => expect(mockCore.http.put).toHaveBeenCalledTimes(2));

    await act(async () => {
      secondUpdate.resolve({ ok: true });
      await secondSave!;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('9');
  });

  it('keeps the last successful settings baseline when a later queued save fails', async () => {
    const settingsResponse = {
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
    const firstUpdate = createDeferred<{ ok: boolean }>();
    const secondUpdate = createDeferred<{ ok: boolean; response?: string }>();
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
      Promise.resolve(
        endpoint === '/api/settings' ? settingsResponse : { response: { top_queries: [] } }
      )
    );
    (mockCore.http.put as jest.Mock)
      .mockReturnValueOnce(firstUpdate.promise)
      .mockReturnValueOnce(secondUpdate.promise);

    renderTopNQueries(CONFIGURATION);
    await waitFor(() => expect(mockConfigurationProps?.configurationLoadState).toBe('ready'));

    let firstSave: Promise<void>;
    let secondSave: Promise<void>;
    await act(async () => {
      firstSave = mockConfigurationProps!.configInfo(false, true, 'latency', '7', '10', 'MINUTES');
      secondSave = mockConfigurationProps!.configInfo(false, true, 'latency', '9', '10', 'MINUTES');
      await Promise.resolve();
    });

    await act(async () => {
      firstUpdate.resolve({ ok: true });
      await firstSave!;
    });
    await waitFor(() => expect(mockCore.http.put).toHaveBeenCalledTimes(2));
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');

    await act(async () => {
      secondUpdate.resolve({ ok: false, response: 'Unable to update settings' });
      await expect(secondSave!).rejects.toThrow('Unable to update settings');
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
  });

  it('does not let a stale settings read overwrite a successful save', async () => {
    const settingsResponse = {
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
    const staleSettingsRequest = createDeferred<typeof settingsResponse>();
    const updateRequest = createDeferred<{ ok: boolean }>();
    let settingsRequestCount = 0;
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
      if (endpoint === '/api/settings') {
        settingsRequestCount += 1;
        return settingsRequestCount === 1
          ? Promise.resolve(settingsResponse)
          : staleSettingsRequest.promise;
      }
      return Promise.resolve({ response: { top_queries: [] } });
    });
    (mockCore.http.put as jest.Mock).mockReturnValue(updateRequest.promise);

    renderTopNQueries(CONFIGURATION);
    await waitFor(() => expect(mockConfigurationProps?.latencySettings.currTopN).toBe('10'));

    let savePromise: Promise<void>;
    let staleReadPromise: Promise<unknown>;
    await act(async () => {
      savePromise = mockConfigurationProps!.configInfo(
        false,
        true,
        'latency',
        '7',
        '10',
        'MINUTES'
      );
      staleReadPromise = mockConfigurationProps!.configInfo(true);
      await Promise.resolve();
    });

    await act(async () => {
      updateRequest.resolve({ ok: true });
      await savePromise!;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
    expect(mockConfigurationProps?.configurationLoadState).toBe('ready');

    await act(async () => {
      staleSettingsRequest.resolve(settingsResponse);
      await staleReadPromise!;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
    expect(mockConfigurationProps?.configurationLoadState).toBe('ready');
  });

  it('tracks concurrent settings saves independently for each data source', async () => {
    const settingsResponse = (topNSize: string) => ({
      response: {
        persistent: {
          search: {
            insights: {
              top_queries: {
                latency: { enabled: 'true', top_n_size: topNSize, window_size: '1h' },
                cpu: { enabled: 'false' },
                memory: { enabled: 'false' },
              },
            },
          },
        },
      },
    });
    const sourceAUpdate = createDeferred<{ ok: boolean }>();
    const sourceBUpdate = createDeferred<{ ok: boolean }>();
    let sourceATopN = '10';
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint, options) => {
      if (endpoint === '/api/settings') {
        return Promise.resolve(
          settingsResponse(options.query.dataSourceId === 'source-b' ? '20' : sourceATopN)
        );
      }
      return Promise.resolve({ response: { top_queries: [] } });
    });
    (mockCore.http.put as jest.Mock).mockImplementation((_endpoint, options) =>
      options.query.dataSourceId === 'source-b' ? sourceBUpdate.promise : sourceAUpdate.promise
    );
    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-a', label: 'Source A' }))}`
    );

    renderTopNQueries(CONFIGURATION);
    await waitFor(() => expect(mockConfigurationProps?.latencySettings.currTopN).toBe('10'));

    let sourceASave: Promise<void>;
    await act(async () => {
      sourceASave = mockConfigurationProps!.configInfo(
        false,
        true,
        'latency',
        '7',
        '10',
        'MINUTES'
      );
      await Promise.resolve();
    });

    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-b', label: 'Source B' }))}`
    );
    await act(async () => {
      await mockConfigurationProps!.onDataSourceChange();
    });

    let sourceBSave: Promise<void>;
    await act(async () => {
      sourceBSave = mockConfigurationProps!.configInfo(
        false,
        true,
        'latency',
        '17',
        '10',
        'MINUTES'
      );
      await Promise.resolve();
    });
    expect(mockCore.http.put).toHaveBeenCalledTimes(2);

    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-a', label: 'Source A' }))}`
    );
    await act(async () => {
      await mockConfigurationProps!.onDataSourceChange();
    });

    await act(async () => {
      sourceATopN = '7';
      sourceAUpdate.resolve({ ok: true });
      await sourceASave!;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');

    await act(async () => {
      sourceBUpdate.resolve({ ok: true });
      await sourceBSave!;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
  });

  it('rejects a save whose failure arrives after Query Insights unmounts', async () => {
    const settingsResponse = {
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
    const updateRequest = createDeferred<{ ok: boolean; response?: string }>();
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
      Promise.resolve(
        endpoint === '/api/settings' ? settingsResponse : { response: { top_queries: [] } }
      )
    );
    (mockCore.http.put as jest.Mock).mockReturnValue(updateRequest.promise);

    const { unmount } = renderTopNQueries(CONFIGURATION);
    await waitFor(() => expect(mockConfigurationProps?.configurationLoadState).toBe('ready'));

    let savePromise: Promise<void>;
    await act(async () => {
      savePromise = mockConfigurationProps!.configInfo(
        false,
        true,
        'latency',
        '7',
        '10',
        'MINUTES'
      );
      await Promise.resolve();
    });
    unmount();

    updateRequest.resolve({ ok: false, response: 'Unable to update settings' });
    await expect(savePromise!).rejects.toThrow('Unable to update settings');
  });

  it('sends a queued save after Query Insights unmounts and rejects with its failure', async () => {
    const settingsResponse = {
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
    const firstUpdate = createDeferred<{ ok: boolean }>();
    const secondUpdate = createDeferred<{ ok: boolean; response?: string }>();
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
      Promise.resolve(
        endpoint === '/api/settings' ? settingsResponse : { response: { top_queries: [] } }
      )
    );
    (mockCore.http.put as jest.Mock)
      .mockReturnValueOnce(firstUpdate.promise)
      .mockReturnValueOnce(secondUpdate.promise);

    const { unmount } = renderTopNQueries(CONFIGURATION);
    await waitFor(() => expect(mockConfigurationProps?.configurationLoadState).toBe('ready'));

    let firstSave: Promise<void>;
    let secondSave: Promise<void>;
    await act(async () => {
      firstSave = mockConfigurationProps!.configInfo(false, true, 'latency', '7', '10', 'MINUTES');
      secondSave = mockConfigurationProps!.configInfo(false, true, 'latency', '9', '10', 'MINUTES');
      await Promise.resolve();
    });
    unmount();

    firstUpdate.resolve({ ok: true });
    await firstSave!;
    await waitFor(() => expect(mockCore.http.put).toHaveBeenCalledTimes(2));
    expect(mockCore.http.put).toHaveBeenLastCalledWith('/api/update_settings', {
      query: expect.objectContaining({ metric: 'latency', top_n_size: '9' }),
    });

    secondUpdate.resolve({ ok: false, response: 'Unable to update settings' });
    await expect(secondSave!).rejects.toThrow('Unable to update settings');
  });

  it('applies a successful settings save after leaving and returning to Configuration', async () => {
    const settingsResponse = {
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
    const updateRequest = createDeferred<{ ok: boolean }>();
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
      Promise.resolve(
        endpoint === '/api/settings' ? settingsResponse : { response: { top_queries: [] } }
      )
    );
    (mockCore.http.put as jest.Mock).mockReturnValue(updateRequest.promise);

    renderTopNQueries(CONFIGURATION);
    await waitFor(() => expect(mockConfigurationProps?.latencySettings.currTopN).toBe('10'));

    let savePromise: Promise<void>;
    await act(async () => {
      savePromise = mockConfigurationProps!.configInfo(
        false,
        true,
        'latency',
        '7',
        '10',
        'MINUTES'
      );
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Top N queries' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Configuration' }));

    await act(async () => {
      updateRequest.resolve({ ok: true });
      await savePromise!;
    });
    expect(mockConfigurationProps?.latencySettings.currTopN).toBe('7');
  });

  it('reloads settings for the selected data source', async () => {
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
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
      Promise.resolve(
        endpoint === '/api/settings' ? mockSettingsResponse : { response: { top_queries: [] } }
      )
    );

    renderTopNQueries(QUERY_INSIGHTS);
    expect(mockQueryInsightsProps).toBeDefined();

    const dataSource = { id: 'next-source', label: 'Next source' };
    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify(dataSource))}`
    );

    await act(async () => {
      await mockQueryInsightsProps!.onDataSourceChange();
    });

    expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', {
      query: { dataSourceId: 'next-source' },
    });
    expect(getVersionOnce).toHaveBeenCalledWith('next-source');
  });

  it('waits for the selected data source settings before fetching its enabled metrics', async () => {
    const settingsResponse = (enabledMetric: 'latency' | 'cpu') => ({
      response: {
        persistent: {
          search: {
            insights: {
              top_queries: {
                latency: { enabled: String(enabledMetric === 'latency'), window_size: '1h' },
                cpu: { enabled: String(enabledMetric === 'cpu'), window_size: '1h' },
                memory: { enabled: 'false' },
              },
            },
          },
        },
      },
    });
    const sourceBSettings = createDeferred<ReturnType<typeof settingsResponse>>();

    (mockCore.http.get as jest.Mock).mockImplementation((endpoint, options) => {
      if (endpoint === '/api/settings') {
        return options.query.dataSourceId === 'source-b'
          ? sourceBSettings.promise
          : Promise.resolve(settingsResponse('latency'));
      }
      return Promise.resolve({ response: { top_queries: [] } });
    });
    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-a', label: 'Source A' }))}`
    );

    renderTopNQueries(QUERY_INSIGHTS);
    await waitFor(() => {
      expect(mockCore.http.get).toHaveBeenCalledWith(
        '/api/top_queries/latency',
        expect.objectContaining({
          query: expect.objectContaining({ dataSourceId: 'source-a' }),
        })
      );
    });
    (mockCore.http.get as jest.Mock).mockClear();

    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-b', label: 'Source B' }))}`
    );
    let sourceChangePromise: Promise<void>;
    act(() => {
      sourceChangePromise = Promise.resolve(mockQueryInsightsProps!.onDataSourceChange());
    });

    await waitFor(() => {
      expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', {
        query: { dataSourceId: 'source-b' },
      });
    });
    expect(mockCore.http.get).not.toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/top_queries\//),
      expect.anything()
    );

    await act(async () => {
      sourceBSettings.resolve(settingsResponse('cpu'));
      await sourceChangePromise!;
    });

    expect(mockCore.http.get).toHaveBeenCalledWith(
      '/api/top_queries/cpu',
      expect.objectContaining({
        query: expect.objectContaining({ dataSourceId: 'source-b' }),
      })
    );
    expect(mockCore.http.get).not.toHaveBeenCalledWith(
      '/api/top_queries/latency',
      expect.anything()
    );
    expect(mockCore.http.get).not.toHaveBeenCalledWith(
      '/api/top_queries/memory',
      expect.anything()
    );
  });

  it('fetches top queries when the first picker URL write lands during a settings read', async () => {
    const settingsResponse = {
      response: {
        persistent: {
          search: {
            insights: {
              top_queries: {
                latency: { enabled: 'true', window_size: '1h' },
                cpu: { enabled: 'false' },
                memory: { enabled: 'false' },
              },
            },
          },
        },
      },
    };
    const pendingSettings = createDeferred<typeof settingsResponse>();
    let settingsRequestCount = 0;
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
      if (endpoint === '/api/settings') {
        settingsRequestCount += 1;
        return settingsRequestCount === 1
          ? Promise.resolve(settingsResponse)
          : pendingSettings.promise;
      }
      return Promise.resolve({ response: { top_queries: [] } });
    });

    renderTopNQueries(QUERY_INSIGHTS);
    await waitFor(() => expect(mockQueryInsightsProps?.loading).toBe(false));
    (mockCore.http.get as jest.Mock).mockClear();

    let sourceChangePromise: Promise<void>;
    act(() => {
      sourceChangePromise = Promise.resolve(mockQueryInsightsProps!.onDataSourceChange());
    });
    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: '', label: 'Local cluster' }))}`
    );
    await act(async () => {
      pendingSettings.resolve(settingsResponse);
      await sourceChangePromise!;
    });

    expect(mockCore.http.get).toHaveBeenCalledWith('/api/top_queries/latency', expect.anything());
    expect(mockQueryInsightsProps?.loading).toBe(false);
  });

  it('does not clear loading when a newer refresh supersedes a data source settings request', async () => {
    const settingsResponse = {
      response: {
        persistent: {
          search: {
            insights: {
              top_queries: {
                latency: { enabled: 'true', window_size: '1h' },
                cpu: { enabled: 'false' },
                memory: { enabled: 'false' },
              },
            },
          },
        },
      },
    };
    const sourceChangeSettings = createDeferred<typeof settingsResponse>();
    const pendingTopQueries = createDeferred<{ response: { top_queries: [] } }>();
    let sourceChangeStarted = false;
    let pendingTopQueryRequests = 0;

    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
      if (endpoint === '/api/settings') {
        if (sourceChangeStarted) {
          sourceChangeStarted = false;
          return sourceChangeSettings.promise;
        }
        return Promise.resolve(settingsResponse);
      }
      if (endpoint.startsWith('/api/top_queries/')) {
        if (window.location.search.includes('source-b')) {
          pendingTopQueryRequests += 1;
          return pendingTopQueries.promise;
        }
        return Promise.resolve({ response: { top_queries: [] } });
      }
      return Promise.resolve({ response: { top_queries: [] } });
    });

    renderTopNQueries(QUERY_INSIGHTS);
    await waitFor(() => expect(mockQueryInsightsProps?.loading).toBe(false));

    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-b', label: 'Source B' }))}`
    );
    sourceChangeStarted = true;
    let sourceChangePromise: Promise<void>;
    act(() => {
      sourceChangePromise = Promise.resolve(mockQueryInsightsProps!.onDataSourceChange());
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
      expect(pendingTopQueryRequests).toBeGreaterThan(0);
      expect(mockQueryInsightsProps?.loading).toBe(true);
    });

    await act(async () => {
      sourceChangeSettings.resolve(settingsResponse);
      await sourceChangePromise!;
    });

    expect(mockQueryInsightsProps?.loading).toBe(true);

    await act(async () => {
      pendingTopQueries.resolve({ response: { top_queries: [] } });
      await pendingTopQueries.promise;
    });
    await waitFor(() => expect(mockQueryInsightsProps?.loading).toBe(false));
  });

  it('keeps fetching all metrics when selected source settings cannot be read', async () => {
    const sourceASettings = {
      response: {
        persistent: {
          search: {
            insights: {
              top_queries: {
                latency: { enabled: 'true', window_size: '1h' },
                cpu: { enabled: 'false' },
                memory: { enabled: 'false' },
              },
            },
          },
        },
      },
    };
    const forbiddenError = {
      statusCode: 403,
      body: { message: '[security_exception] no permissions for cluster settings' },
    };
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint, options) => {
      if (endpoint === '/api/settings') {
        return options.query.dataSourceId === 'source-b'
          ? Promise.reject(forbiddenError)
          : Promise.resolve(sourceASettings);
      }
      return Promise.resolve({ response: { top_queries: [] } });
    });
    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-a', label: 'Source A' }))}`
    );

    renderTopNQueries(QUERY_INSIGHTS);
    await waitFor(() => {
      expect(mockCore.http.get).toHaveBeenCalledWith(
        '/api/top_queries/latency',
        expect.any(Object)
      );
    });
    (mockCore.http.get as jest.Mock).mockClear();

    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-b', label: 'Source B' }))}`
    );
    await act(async () => {
      await mockQueryInsightsProps!.onDataSourceChange();
    });

    for (const metric of ['latency', 'cpu', 'memory']) {
      expect(mockCore.http.get).toHaveBeenCalledWith(
        `/api/top_queries/${metric}`,
        expect.objectContaining({
          query: expect.objectContaining({ dataSourceId: 'source-b' }),
        })
      );
    }
    (mockCore.http.get as jest.Mock).mockClear();

    act(() => {
      mockQueryInsightsProps!.onTimeChange({ start: 'now-2h', end: 'now' });
    });

    await waitFor(() => {
      for (const metric of ['latency', 'cpu', 'memory']) {
        expect(mockCore.http.get).toHaveBeenCalledWith(
          `/api/top_queries/${metric}`,
          expect.objectContaining({
            query: expect.objectContaining({ dataSourceId: 'source-b' }),
          })
        );
      }
    });
  });

  it('reloads settings after a data source change from Live Queries', async () => {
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
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
      Promise.resolve(
        endpoint === '/api/settings' ? mockSettingsResponse : { response: { top_queries: [] } }
      )
    );
    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-a', label: 'Source A' }))}`
    );

    renderTopNQueries(LIVE_QUERIES);
    await waitFor(() => expect(mockInflightQueriesProps?.onDataSourceChange).toBeDefined());

    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-b', label: 'Source B' }))}`
    );
    await act(async () => {
      await mockInflightQueriesProps!.onDataSourceChange!();
    });

    expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', {
      query: { dataSourceId: 'source-b' },
    });
  });

  it('uses the full parent refresh after a data source change from Configuration', async () => {
    const mockSettingsResponse = {
      response: {
        persistent: {
          search: {
            insights: {
              top_queries: {
                latency: { enabled: 'false' },
                cpu: { enabled: 'true', window_size: '1h' },
                memory: { enabled: 'false' },
              },
            },
          },
        },
      },
    };
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
      Promise.resolve(
        endpoint === '/api/settings' ? mockSettingsResponse : { response: { top_queries: [] } }
      )
    );

    renderTopNQueries(CONFIGURATION);
    await waitFor(() => expect(mockConfigurationProps?.onDataSourceChange).toBeDefined());
    (mockCore.http.get as jest.Mock).mockClear();
    window.history.replaceState(
      {},
      '',
      `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-b', label: 'Source B' }))}`
    );

    await act(async () => {
      await mockConfigurationProps!.onDataSourceChange();
    });

    expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', {
      query: { dataSourceId: 'source-b' },
    });
    expect(mockCore.http.get).toHaveBeenCalledWith(
      '/api/top_queries/cpu',
      expect.objectContaining({
        query: expect.objectContaining({ dataSourceId: 'source-b' }),
      })
    );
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
    const settingsWithCpuDisabled = {
      response: {
        persistent: {
          search: {
            insights: {
              top_queries: {
                latency: { enabled: 'true', top_n_size: '10', window_size: '1h' },
                cpu: { enabled: 'false' },
                memory: { enabled: 'true', top_n_size: '10', window_size: '1h' },
              },
            },
          },
        },
      },
    };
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

    const renderAndSettle = async () => {
      renderTopNQueries(QUERY_INSIGHTS);
      await waitForRequestsToSettle();
      (mockCore.http.get as jest.Mock).mockClear();
    };

    beforeEach(() => {
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) =>
        respondLater(
          endpoint === '/api/settings' ? settingsWithCpuDisabled : { response: { top_queries: [] } }
        )
      );
    });

    it('reads the settings once and then each enabled metric once on mount', async () => {
      renderTopNQueries(QUERY_INSIGHTS);
      await waitForRequestsToSettle();

      expect(countRequests()).toEqual(oneRound);
    });

    it('sends one round of requests for a data source switch', async () => {
      await renderAndSettle();

      window.history.replaceState(
        {},
        '',
        `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-b', label: 'Source B' }))}`
      );
      act(() => {
        void mockQueryInsightsProps!.onDataSourceChange();
      });
      await waitForRequestsToSettle();

      expect(countRequests()).toEqual(oneRound);
    });

    it('sends one round of requests for Refresh', async () => {
      await renderAndSettle();

      // The Refresh button reports the current time range to both callbacks.
      act(() => {
        mockQueryInsightsProps!.onTimeChange({ start: 'now-1h', end: 'now' });
        void mockQueryInsightsProps!.retrieveQueries('now-1h', 'now');
      });
      await waitForRequestsToSettle();

      expect(countRequests()).toEqual(oneRound);
    });

    it('sends one round of requests for a time change', async () => {
      await renderAndSettle();

      act(() => {
        mockQueryInsightsProps!.onTimeChange({ start: 'now-2h', end: 'now' });
      });
      await waitForRequestsToSettle();

      expect(countRequests()).toEqual(oneRound);
      expect(mockCore.http.get).toHaveBeenCalledWith(
        '/api/top_queries/latency',
        expect.objectContaining({ query: expect.objectContaining({ from: expect.any(String) }) })
      );
    });

    it('sends one round of requests when the current time range is applied again', async () => {
      await renderAndSettle();

      // The date picker reports a quick or recently used range that is picked again here, and
      // a relative range such as the last hour then ends at the current time.
      act(() => {
        mockQueryInsightsProps!.onTimeChange({ start: 'now-1h', end: 'now' });
      });
      await waitForRequestsToSettle();

      expect(countRequests()).toEqual(oneRound);
    });

    it('requests the queries once without reading the settings after a save', async () => {
      const waitForQuiet = () =>
        waitFor(() => expect(Date.now() - lastRequestAt).toBeGreaterThanOrEqual(50));
      (mockCore.http.put as jest.Mock).mockImplementation(() => respondLater({ ok: true }));
      renderTopNQueries(CONFIGURATION);
      await waitFor(() => expect(mockConfigurationProps?.configurationLoadState).toBe('ready'));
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
          : respondLater({ response: { top_queries: [] } })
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
        return respondLater({ response: { top_queries: [] } });
      });

      renderTopNQueries(QUERY_INSIGHTS);
      await waitForRequestsToSettle();

      expect(mockCore.notifications.toasts.addDanger).toHaveBeenCalledTimes(1);
    });

    it('stops a superseded round before its remaining metric and version requests', async () => {
      const heldLatency = createDeferred<{ response: { top_queries: Array<{ id: string }> } }>();
      let latencyRequests = 0;
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/top_queries/latency') {
          latencyRequests += 1;
          if (latencyRequests === 1) {
            lastRequestAt = Date.now();
            return heldLatency.promise;
          }
        }
        return respondLater(
          endpoint === '/api/settings' ? settingsWithCpuDisabled : { response: { top_queries: [] } }
        );
      });

      renderTopNQueries(QUERY_INSIGHTS);
      await waitFor(() => expect(latencyRequests).toBe(1));
      act(() => {
        mockQueryInsightsProps!.onTimeChange({ start: 'now-2h', end: 'now' });
      });
      await waitForRequestsToSettle();
      const requestsAfterNewerRound = countRequests();
      const versionReadsAfterNewerRound = (getVersionOnce as jest.Mock).mock.calls.length;

      await act(async () => {
        heldLatency.resolve({ response: { top_queries: [{ id: 'superseded' }] } });
        await heldLatency.promise;
      });
      await waitForRequestsToSettle();

      expect(countRequests()).toEqual(requestsAfterNewerRound);
      expect((getVersionOnce as jest.Mock).mock.calls.length).toBe(versionReadsAfterNewerRound);
      expect(mockQueryInsightsProps?.queries.map(({ id }) => id)).not.toContain('superseded');
    });

    it('stops a superseded settings read before its version request', async () => {
      const heldSettings = createDeferred<typeof settingsWithCpuDisabled>();
      let settingsReads = 0;
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/settings') {
          settingsReads += 1;
          if (settingsReads === 1) {
            lastRequestAt = Date.now();
            return heldSettings.promise;
          }
        }
        return respondLater(
          endpoint === '/api/settings' ? settingsWithCpuDisabled : { response: { top_queries: [] } }
        );
      });

      renderTopNQueries(QUERY_INSIGHTS);
      await waitFor(() => expect(settingsReads).toBe(1));
      window.history.replaceState(
        {},
        '',
        `/?dataSource=${encodeURIComponent(JSON.stringify({ id: 'source-b', label: 'Source B' }))}`
      );
      act(() => {
        void mockQueryInsightsProps!.onDataSourceChange();
      });
      await waitForRequestsToSettle();
      const versionReadsAfterSwitch = (getVersionOnce as jest.Mock).mock.calls.length;

      // The version lookup keeps one data source, so a stale lookup would also evict Source B.
      await act(async () => {
        heldSettings.resolve(settingsWithCpuDisabled);
        await heldSettings.promise;
      });
      await waitForRequestsToSettle();

      expect((getVersionOnce as jest.Mock).mock.calls.length).toBe(versionReadsAfterSwitch);
    });
  });

  describe('Error handling', () => {
    it('shows an access-denied state without a toast for an HTTP 403', async () => {
      const forbiddenError = {
        response: { status: 403 },
        body: {
          message:
            '[security_exception] no permissions for top queries and User [name=arn:aws:iam::123456789012:role/example]',
        },
      };
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/top_queries/latency') return Promise.reject(forbiddenError);
        return Promise.resolve({ response: { top_queries: [] } });
      });

      renderTopNQueries(QUERY_INSIGHTS);

      await waitFor(() => {
        expect(screen.getByText('Mocked access denied')).toBeInTheDocument();
      });
      expect(mockCore.notifications.toasts.addDanger).not.toHaveBeenCalled();
    });

    it('supports the legacy resolved security-exception response', async () => {
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/top_queries/latency') {
          return Promise.resolve({
            ok: false,
            response:
              'Data Source Error: [security_exception] no permissions for top queries and User [name=example]',
          });
        }
        return Promise.resolve({ response: { top_queries: [] } });
      });

      renderTopNQueries(QUERY_INSIGHTS);

      await waitFor(() => {
        expect(screen.getByText('Mocked access denied')).toBeInTheDocument();
      });
      expect(mockCore.notifications.toasts.addDanger).not.toHaveBeenCalled();
    });

    it('does not show access denied for an explicit authentication status', async () => {
      const authenticationError = {
        response: { status: 401 },
        body: {
          error: {
            type: 'security_exception',
          },
          message: 'Authentication required',
        },
      };
      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/top_queries/latency') {
          return Promise.reject(authenticationError);
        }
        return Promise.resolve({ response: { top_queries: [] } });
      });

      renderTopNQueries(QUERY_INSIGHTS);

      await waitFor(() => {
        expect(mockCore.notifications.toasts.addDanger).toHaveBeenCalled();
      });
      expect(screen.queryByText('Mocked access denied')).not.toBeInTheDocument();
    });

    it('ignores a stale forbidden response after a newer request succeeds', async () => {
      const firstLatencyRequest = createDeferred<{
        response: { top_queries: Array<{ id: string }> };
      }>();
      const forbiddenError = {
        response: { status: 403 },
        body: {
          message: '[security_exception] no permissions for top queries',
        },
      };
      let latencyRequestCount = 0;

      (mockCore.http.get as jest.Mock).mockImplementation((endpoint) => {
        if (endpoint === '/api/settings') {
          return Promise.resolve({ response: {} });
        }
        if (endpoint === '/api/top_queries/latency') {
          latencyRequestCount += 1;
          return latencyRequestCount === 1
            ? firstLatencyRequest.promise
            : Promise.resolve({ response: { top_queries: [{ id: 'new-result' }] } });
        }
        return Promise.resolve({ response: { top_queries: [] } });
      });

      renderTopNQueries(QUERY_INSIGHTS);

      await waitFor(() => {
        expect(latencyRequestCount).toBe(1);
        expect(mockQueryInsightsProps).toBeDefined();
      });

      await act(async () => {
        await mockQueryInsightsProps!.retrieveQueries('now-30m', 'now');
      });

      await waitFor(() => {
        expect(mockQueryInsightsProps?.queries.map(({ id }) => id)).toContain('new-result');
      });

      await act(async () => {
        firstLatencyRequest.reject(forbiddenError);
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
