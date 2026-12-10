/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { AppMountParameters, CoreStart } from 'opensearch-dashboards/public';
import { DataSourceManagementPluginSetup } from 'src/plugins/data_source_management/public';
import TopNQueries, { CONFIGURATION } from './TopNQueries';
import { QueryInsightsDashboardsPluginStartDependencies } from '../../types';
import { getVersionOnce } from '../../utils/version-utils';
import { sharedDataSourceState } from '../../shared-state';
import { getDataSourceFromUrl } from '../../utils/datasource-utils';

jest.mock('../QueryInsights/QueryInsights', () => () => <div>Mocked QueryInsights</div>);
jest.mock('../InflightQueries/InflightQueries', () => ({
  InflightQueries: () => <div>Mocked InflightQueries</div>,
}));
const mockQueryDetailsUrlReads: Array<string | undefined> = [];
jest.mock('../QueryDetails/QueryDetails', () => () => {
  const { useEffect: useMountEffect } = jest.requireActual('react');
  const { getDataSourceFromUrl: readDataSourceFromUrl } = jest.requireActual(
    '../../utils/datasource-utils'
  );
  // Query details reads the URL's data source in an effect when it mounts.
  useMountEffect(() => {
    mockQueryDetailsUrlReads.push(readDataSourceFromUrl().id);
  }, []);
  return <div>Mocked QueryDetails</div>;
});
jest.mock('../../utils/version-utils', () => ({
  ...jest.requireActual('../../utils/version-utils'),
  getVersionOnce: jest.fn(),
}));

const sourceX = { id: 'source-x', label: 'Source X' };

const settingsResponse = (
  topNSize: string,
  groupBy: string,
  exporterType: string,
  deleteAfterDays: string,
  repository: string
) => ({
  response: {
    persistent: {
      search: {
        insights: {
          top_queries: {
            latency: { enabled: 'true', top_n_size: topNSize, window_size: '10m' },
            cpu: { enabled: 'false' },
            memory: { enabled: 'false' },
            grouping: { group_by: groupBy },
            exporter: {
              type: exporterType,
              delete_after_days: deleteAfterDays,
              remote: { enabled: 'false', repository, path: 'query-insights' },
            },
          },
        },
      },
    },
  },
});

// Each data source has its own value for every setting that a save sends.
const localSettings = settingsResponse('5', 'none', 'none', '7', 'local-repo');
const sourceXSettings = settingsResponse('10', 'similarity', 'local_index', '30', 'source-x-repo');

const mockCore = {
  chrome: { setBreadcrumbs: jest.fn() },
  http: { get: jest.fn(), put: jest.fn() },
  uiSettings: { get: jest.fn().mockReturnValue(false) },
  notifications: { toasts: { addDanger: jest.fn(), addSuccess: jest.fn() } },
  savedObjects: { client: {} },
} as unknown as CoreStart;

let pickerReports = 0;

interface FakeDataSourceSelectableProps {
  componentConfig: {
    activeOption: Array<{ id: string; label: string }>;
    onSelectedDataSources: (dataSources: Array<{ id: string; label: string }>) => void;
  };
}

// Like DataSourceSelectable, report the shown option once the data sources load after mounting.
const FakeDataSourceSelectable = ({ componentConfig }: FakeDataSourceSelectableProps) => {
  const latestConfig = useRef(componentConfig);
  latestConfig.current = componentConfig;

  useEffect(() => {
    const timer = setTimeout(() => {
      const [option] = latestConfig.current.activeOption;
      latestConfig.current.onSelectedDataSources([{ id: option.id, label: option.label }]);
      pickerReports += 1;
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  return <div>{componentConfig.activeOption[0]?.label}</div>;
};

const renderWithDataSourcePicker = (route: string) =>
  render(
    <MemoryRouter initialEntries={[route]}>
      <TopNQueries
        core={mockCore}
        depsStart={
          {
            dataSource: { dataSourceEnabled: true },
          } as unknown as QueryInsightsDashboardsPluginStartDependencies
        }
        params={{ setHeaderActionMenu: undefined } as unknown as AppMountParameters}
        dataSourceManagement={
          {
            ui: { getDataSourceMenu: () => FakeDataSourceSelectable },
          } as unknown as DataSourceManagementPluginSetup
        }
      />
    </MemoryRouter>
  );

describe('TopNQueries with the MDS data source picker', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    pickerReports = 0;
    mockQueryDetailsUrlReads.length = 0;
    sharedDataSourceState.setDataSource({ id: '', label: 'Local cluster' });
    window.history.replaceState({}, '', '/');
    (getVersionOnce as jest.Mock).mockResolvedValue('3.1.0');
    (mockCore.http.get as jest.Mock).mockImplementation((endpoint, options) => {
      if (endpoint === '/api/settings') {
        return Promise.resolve(
          options.query.dataSourceId === sourceX.id ? sourceXSettings : localSettings
        );
      }
      if (endpoint.startsWith('/api/top_queries/')) {
        return Promise.resolve({ response: { top_queries: [] } });
      }
      return Promise.resolve({ ok: true, response: {} });
    });
    (mockCore.http.put as jest.Mock).mockResolvedValue({ ok: true });
  });

  it('reads and saves the data source kept in the shared state when the URL has none', async () => {
    // The user picked Source X, left Query Insights and came back through the navigation.
    sharedDataSourceState.setDataSource(sourceX);

    renderWithDataSourcePicker(CONFIGURATION);

    await waitFor(() => expect(pickerReports).toBe(1));
    await waitFor(() => expect(screen.getByDisplayValue('Local Index')).toBeInTheDocument());

    expect(getDataSourceFromUrl()).toEqual(sourceX);
    expect(screen.getByText('Source X')).toBeInTheDocument();
    expect(mockCore.http.get).toHaveBeenCalledWith(
      '/api/top_queries/latency',
      expect.objectContaining({ query: expect.objectContaining({ dataSourceId: sourceX.id }) })
    );
    for (const [endpoint, options] of (mockCore.http.get as jest.Mock).mock.calls) {
      if (endpoint === '/api/settings' || endpoint.startsWith('/api/top_queries/')) {
        expect(options.query.dataSourceId).toBe(sourceX.id);
      }
    }

    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockCore.http.put).toHaveBeenCalledTimes(1));
    // Only the changed Top N size is sent. The group by, exporter and remote values match source
    // X's saved settings, so leaving them out also shows that the save compared against them.
    expect(mockCore.http.put).toHaveBeenCalledWith('/api/update_settings', {
      query: {
        dataSourceId: sourceX.id,
        metric: 'latency',
        top_n_size: '7',
      },
    });
  });

  it('points the URL at the shared data source before child pages read it', async () => {
    sharedDataSourceState.setDataSource(sourceX);

    renderWithDataSourcePicker('/query-details');

    expect(screen.getByText('Mocked QueryDetails')).toBeInTheDocument();
    expect(mockQueryDetailsUrlReads).toEqual([sourceX.id]);
  });
});
