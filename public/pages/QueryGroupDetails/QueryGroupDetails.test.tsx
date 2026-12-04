/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, render, screen, waitFor } from '@testing-library/react';
import { Route, Router } from 'react-router-dom';
import { createMemoryHistory, MemoryHistory } from 'history';
import { QueryGroupDetails } from './QueryGroupDetails';
import { CoreStart } from 'opensearch-dashboards/public';
import React from 'react';
import { mockQueries } from '../../../test/mocks/mockQueries';
import '@testing-library/jest-dom';
import { retrieveQueryById } from '../../../common/utils/QueryUtils';
import { DataSourceContext } from '../TopNQueries/TopNQueries';

jest.mock('object-hash', () => jest.fn(() => '8c1e50c035663459d567fa11d8eb494d'));

jest.mock('echarts-for-react', () => () => <div data-testid="echarts-mock" />);

jest.mock('../../utils/version-utils', () => ({
  getVersionOnce: jest.fn().mockResolvedValue('3.6.0'),
  isVersion33OrHigher: jest.fn().mockReturnValue(true),
  isVersion35OrHigher: jest.fn().mockReturnValue(true),
  isVersion36OrHigher: jest.fn().mockReturnValue(true),
}));

jest.mock('../../../common/utils/QueryUtils', () => ({
  // Keep the real getOpaqueId so the mock can't drift from production precedence;
  // only retrieveQueryById needs stubbing.
  ...jest.requireActual('../../../common/utils/QueryUtils'),
  retrieveQueryById: jest.fn(),
}));

jest.mock('react-ace', () => ({
  __esModule: true,
  default: () => <div>Mocked Ace Editor</div>,
}));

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

const mockQuery = mockQueries[0];
const queryGroupDetailsPath = (id: string) =>
  `/query-group-details?id=${id}&from=1632441600000&to=1632528000000&verbose=true`;

const accessDeniedTitle = "You don't have permission to view Query Insights data.";

describe('QueryGroupDetails', () => {
  const coreMock = {
    chrome: {
      setBreadcrumbs: jest.fn(),
    },
    uiSettings: {
      get: jest.fn().mockReturnValue(false),
    },
  } as unknown as CoreStart;

  beforeEach(() => {
    jest.clearAllMocks();
    (retrieveQueryById as jest.Mock).mockResolvedValue(mockQuery);
  });

  const renderComponent = async (
    history: MemoryHistory = createMemoryHistory({
      initialEntries: [queryGroupDetailsPath('mockId')],
    })
  ) => {
    let result!: ReturnType<typeof render>;
    // Wrap in act and flush the async effects (getVersionOnce -> setUserInfoSupported,
    // retrieveQueryById) so their state updates are covered and don't emit act() warnings.
    await act(async () => {
      result = render(
        <Router history={history}>
          <DataSourceContext.Provider value={mockDataSourceContext}>
            <Route path="/query-group-details">
              <QueryGroupDetails
                core={coreMock}
                depsStart={{ navigation: {} }}
                params={{} as any}
                dataSourceManagement={dataSourceManagementMock}
              />
            </Route>
          </DataSourceContext.Provider>
        </Router>
      );
      await Promise.resolve();
    });
    return result;
  };

  it('renders the QueryGroupDetails component', async () => {
    await renderComponent();

    expect(screen.getByText('Query group details')).toBeInTheDocument();
    expect(screen.getByText('Sample query details')).toBeInTheDocument();

    await waitFor(() => {
      expect(coreMock.chrome.setBreadcrumbs).toHaveBeenCalledWith([
        expect.objectContaining({ text: 'Query insights' }),
        expect.objectContaining({ text: expect.stringMatching(/^Query group details: .+/) }),
      ]);
    });
  });

  it('fetches and displays query group data', async () => {
    await renderComponent();

    await waitFor(() => {
      expect(retrieveQueryById).toHaveBeenCalledWith(
        coreMock,
        undefined,
        '1632441600000',
        '1632528000000',
        'mockId',
        true
      );
    });

    expect(screen.getByText('Query')).toBeInTheDocument();
    expect(screen.getByText('Latency')).toBeInTheDocument();
  });

  it('shows an access-denied message instead of query group details for a forbidden response', async () => {
    (retrieveQueryById as jest.Mock).mockRejectedValue({
      statusCode: 403,
      body: { message: '[security_exception] no permissions for top queries' },
    });

    await renderComponent();

    expect(
      await screen.findByRole('heading', { level: 2, name: accessDeniedTitle })
    ).toBeInTheDocument();
    expect(screen.queryByText('Sample query details')).not.toBeInTheDocument();
  });

  it('ignores a stale forbidden response after navigating to another query group', async () => {
    let rejectGroupA: (error: unknown) => void = () => undefined;
    const groupA = new Promise((_resolve, reject) => {
      rejectGroupA = reject;
    });
    (retrieveQueryById as jest.Mock).mockImplementation((_core, _dataSourceId, _from, _to, id) =>
      id === 'group-a' ? groupA : Promise.resolve({ ...mockQuery, id })
    );
    const history = createMemoryHistory({ initialEntries: [queryGroupDetailsPath('group-a')] });
    await renderComponent(history);

    await act(async () => history.push(queryGroupDetailsPath('group-b')));
    await act(async () => rejectGroupA({ statusCode: 403 }));

    expect((retrieveQueryById as jest.Mock).mock.calls.map((call) => call[4])).toEqual([
      'group-a',
      'group-b',
    ]);
    expect(screen.queryByText(accessDeniedTitle)).not.toBeInTheDocument();
    expect(screen.getByText('Sample query details')).toBeInTheDocument();
  });

  it('renders latency bar chart', async () => {
    await renderComponent();

    await waitFor(() => {
      expect(screen.getAllByText('Latency')).toHaveLength(1);
    });

    expect(screen.getByTestId('echarts-mock')).toBeInTheDocument();
  });

  it('renders tooltips', async () => {
    await renderComponent();

    const tooltips = screen.getAllByLabelText('Details tooltip');
    expect(tooltips).toHaveLength(2);
  });

  it('renders correct breadcrumb based on query timestamp', async () => {
    jest.spyOn(Date.prototype, 'toDateString').mockReturnValue('Mon Sep 24 2021');
    jest.spyOn(Date.prototype, 'toLocaleTimeString').mockReturnValue('12:00:00 AM');

    await renderComponent();

    await waitFor(() => {
      expect(coreMock.chrome.setBreadcrumbs).toHaveBeenCalledWith([
        {
          text: 'Query insights',
          href: '/queryInsights',
          onClick: expect.any(Function),
        },
        {
          text: 'Query group details: Sep 24, 2021 @ 12:00:00 AM',
        },
      ]);
    });
  });

  it('matches snapshot', async () => {
    const { container } = await renderComponent();

    await waitFor(() => {
      expect(retrieveQueryById).toHaveBeenCalled();
    });

    const dateElements = container.getElementsByClassName('euiText euiText--extraSmall');
    Array.from(dateElements).forEach((element) => {
      if (element.textContent?.includes('@')) {
        element.textContent = 'Sep 24, 2021 @ 12:00:00 AM';
      }
    });

    expect(container).toMatchSnapshot();
  });
});
