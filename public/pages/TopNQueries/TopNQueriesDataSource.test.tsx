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

const settingsResponse = ({
  topNSize,
  groupBy,
  exporterType,
  deleteAfterDays,
  repository,
}: {
  topNSize: string;
  groupBy: string;
  exporterType: string;
  deleteAfterDays: string;
  repository: string;
}) => ({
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

const localSettings = settingsResponse({
  topNSize: '5',
  groupBy: 'none',
  exporterType: 'none',
  deleteAfterDays: '7',
  repository: 'local-repository',
});
const sourceXSettings = settingsResponse({
  topNSize: '10',
  groupBy: 'similarity',
  exporterType: 'local_index',
  deleteAfterDays: '30',
  repository: 'source-x-repository',
});

const mockCore = {
  chrome: { setBreadcrumbs: jest.fn() },
  http: { get: jest.fn(), put: jest.fn() },
  uiSettings: { get: jest.fn().mockReturnValue(false) },
  notifications: {
    toasts: { addDanger: jest.fn(), addSuccess: jest.fn() },
  },
  savedObjects: { client: {} },
} as unknown as CoreStart;

let pickerReports = 0;

interface FakeDataSourceSelectableProps {
  componentConfig: {
    activeOption: Array<{ id: string; label: string }>;
    onSelectedDataSources: (dataSources: Array<{ id: string; label: string }>) => void;
  };
}

// Like DataSourceSelectable, load the data sources after mounting and then report the option that
// the picker shows at that point.
const FakeDataSourceSelectable = ({ componentConfig }: FakeDataSourceSelectableProps) => {
  const latestConfig = useRef(componentConfig);
  latestConfig.current = componentConfig;

  useEffect(() => {
    let mounted = true;
    setTimeout(() => {
      if (!mounted) return;
      const [option] = latestConfig.current.activeOption;
      latestConfig.current.onSelectedDataSources([{ id: option.id, label: option.label }]);
      pickerReports += 1;
    }, 0);
    return () => {
      mounted = false;
    };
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
    expect(mockCore.http.get).toHaveBeenCalledWith('/api/settings', {
      query: { dataSourceId: sourceX.id },
    });
    expect(mockCore.http.get).toHaveBeenCalledWith(
      '/api/top_queries/latency',
      expect.objectContaining({
        query: expect.objectContaining({ dataSourceId: sourceX.id }),
      })
    );
    for (const call of (mockCore.http.get as jest.Mock).mock.calls) {
      if (call[0] === '/api/settings' || call[0].startsWith('/api/top_queries/')) {
        expect(call[1].query.dataSourceId).toBe(sourceX.id);
      }
    }

    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockCore.http.put).toHaveBeenCalledTimes(1));
    expect(mockCore.http.put).toHaveBeenCalledWith('/api/update_settings', {
      query: expect.objectContaining({
        dataSourceId: sourceX.id,
        metric: 'latency',
        top_n_size: '7',
        group_by: 'similarity',
        exporterType: 'local_index',
        delete_after_days: '30',
        remote_repository: 'source-x-repository',
      }),
    });
  });

  it('points the URL at the shared data source before child pages read it', async () => {
    sharedDataSourceState.setDataSource(sourceX);

    renderWithDataSourcePicker('/query-details');

    expect(screen.getByText('Mocked QueryDetails')).toBeInTheDocument();
    expect(mockQueryDetailsUrlReads).toEqual([sourceX.id]);
  });
});
