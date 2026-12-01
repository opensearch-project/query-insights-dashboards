/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import QueryDetails from './QueryDetails';
import { MockQueries } from '../../../test/testUtils';
import '@testing-library/jest-dom';
import { MemoryRouter, Route } from 'react-router-dom';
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

describe('QueryDetails component', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (retrieveQueryById as jest.Mock).mockResolvedValue(mockQuery);
  });

  const renderQueryDetails = () => {
    return render(
      <MemoryRouter
        initialEntries={[
          `/query-details/?id=${hash(
            mockQuery.id
          )}&from=2025-01-21T22:30:33.347Z&to=2025-01-22T22:30:33.347Z&verbose=true`,
        ]}
      >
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
      </MemoryRouter>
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

  it('offers Open in Profiler for a DSL record', async () => {
    renderQueryDetails();

    await waitFor(() => {
      expect(screen.getByText('Open in Profiler')).toBeInTheDocument();
    });
  });

  it('hides Open in Profiler for a truncated DSL source, which cannot be parsed', async () => {
    (retrieveQueryById as jest.Mock).mockResolvedValue({
      ...mockQuery,
      source: '{"query":{"match":{"title":"abc',
      source_truncated: true,
    });
    const { container } = renderQueryDetails();

    await waitFor(() => {
      const code = getByTestSubj(container, 'query-details-source-section')?.querySelector('code');
      expect(code?.textContent).toContain('"title":"abc');
    });
    expect(screen.queryByText('Open in Profiler')).not.toBeInTheDocument();
  });

  describe('with a PPL record', () => {
    // query-insights 3.11+ records a PPL query with a null source, its text in query_text and no
    // phase latencies.
    const pplQuery = {
      ...mockQuery,
      source: null,
      query_source: 'PPL',
      query_text: 'source=logs | where status = 500 | head 5',
      phase_latency_map: undefined,
      task_resource_usages: [],
    };

    beforeEach(() => {
      (retrieveQueryById as jest.Mock).mockResolvedValue(pplQuery);
    });

    it('shows the PPL text instead of null', async () => {
      const { container } = renderQueryDetails();

      await waitFor(() => {
        expect(screen.getByText('source=logs | where status = 500 | head 5')).toBeInTheDocument();
      });
      const sourceSection = getByTestSubj(container, 'query-details-source-section');
      expect(sourceSection?.querySelector('code')?.textContent).not.toBe('null');
    });

    it('hides Open in Profiler and the phase latency chart', async () => {
      const { container } = renderQueryDetails();

      await waitFor(() => {
        expect(screen.getByText('source=logs | where status = 500 | head 5')).toBeInTheDocument();
      });
      expect(screen.queryByText('Open in Profiler')).not.toBeInTheDocument();
      expect(getByTestSubj(container, 'query-details-latency-chart')).not.toBeInTheDocument();
    });
  });
});
