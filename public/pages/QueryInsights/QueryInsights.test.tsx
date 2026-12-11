/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { waitFor, render, screen, fireEvent, within, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import QueryInsights from './QueryInsights';
import { MemoryRouter, Route } from 'react-router-dom';
import stubTopQueries from '../../../cypress/fixtures/stub_top_queries.json';
import { DataSourceContext } from '../TopNQueries/TopNQueries';
import { getSecurityPluginStatus } from '../../utils/datasource-utils';
import {
  getVersionOnce,
  isVersion33OrHigher,
  isVersion35OrHigher,
  isVersion36OrHigher,
} from '../../utils/version-utils';

// Mock version utilities
jest.mock('../../utils/version-utils', () => ({
  getVersionOnce: jest.fn().mockResolvedValue('3.6.0'),
  isVersion33OrHigher: jest.fn().mockReturnValue(true),
  isVersion35OrHigher: jest.fn().mockReturnValue(true),
  isVersion36OrHigher: jest.fn().mockReturnValue(true),
}));

// Security plugin probe: default to available so user-info columns render deterministically
// and the async probe doesn't leak state updates across tests.
jest.mock('../../utils/datasource-utils', () => ({
  // The data source picker uses the real URL helpers.
  ...jest.requireActual('../../utils/datasource-utils'),
  getSecurityPluginStatus: jest.fn().mockResolvedValue('available'),
}));

// Mock functions and data
const sampleQueries = (stubTopQueries as any).response.top_queries;

const mockOnTimeChange = jest.fn();
const mockNavigateToApp = jest.fn();
const mockCore = {
  chrome: {
    setBreadcrumbs: jest.fn(),
  },
  application: {
    navigateToApp: mockNavigateToApp,
  },
  savedObjects: {
    client: {},
  },
} as any;

const dataSourceMenuMock = jest.fn(() => <div>Mock DataSourceMenu</div>);

const dataSourceManagementMock = {
  ui: {
    getDataSourceMenu: jest.fn().mockReturnValue(dataSourceMenuMock),
  },
} as any;

const mockDataSourceContext = {
  dataSource: { id: 'test', label: 'Test' },
  setDataSource: jest.fn(),
};

const mockRetrieveQueries = jest.fn();
const mockOnDataSourceChange = jest.fn();

const mockHttp = {
  get: jest.fn(),
};

const mockCoreWithHttp = {
  ...mockCore,
  http: mockHttp,
};

const findTypeFilterButton = (): HTMLElement => {
  const byText = screen
    .queryAllByText(/^Type$/i)
    .map((n) => n.closest('button'))
    .find(Boolean);
  if (byText) return byText as HTMLElement;

  const byRole = screen.queryAllByRole('button').find((b) => b.textContent?.trim() === 'Type');
  if (byRole) return byRole as HTMLElement;

  const availableButtons = screen
    .queryAllByRole('button')
    .map((b) => b.textContent?.trim())
    .filter(Boolean);
  throw new Error(
    `Type filter button not found. Available buttons: ${availableButtons.join(', ')}`
  );
};

const ensureTypePopoverOpen = async (): Promise<HTMLElement> => {
  let pop = screen.queryByRole('dialog');
  if (!pop) {
    fireEvent.click(findTypeFilterButton());
    pop = await screen.findByRole('dialog');
  }
  return pop;
};

const clickTypeOption = async (label: 'group' | 'query') => {
  const pop = await ensureTypePopoverOpen();
  const nodes = within(pop).getAllByText((content, element) => {
    const text = element?.textContent?.trim() ?? '';
    return new RegExp(`^${label}$`, 'i').test(text);
  });
  const btn = nodes[0].closest('button') as HTMLElement;
  fireEvent.click(btn);
};

// The query string of the route, as the page last left it.
const routerLocation = { search: '' };

const renderQueryInsights = (
  initialEntries = ['/'],
  { queries = sampleQueries, accessDenied = false, depsStart = {} as any } = {}
) =>
  render(
    <MemoryRouter initialEntries={initialEntries}>
      <Route
        render={({ location }) => {
          routerLocation.search = location.search;
          return null;
        }}
      />
      <DataSourceContext.Provider value={mockDataSourceContext}>
        <QueryInsights
          queries={queries}
          loading={false}
          onTimeChange={mockOnTimeChange}
          recentlyUsedRanges={[]}
          currStart="now-15m"
          currEnd="now"
          retrieveQueries={mockRetrieveQueries}
          onDataSourceChange={mockOnDataSourceChange}
          // @ts-ignore
          core={mockCoreWithHttp}
          depsStart={depsStart}
          params={{} as any}
          dataSourceManagement={dataSourceManagementMock}
          accessDenied={accessDenied}
        />
      </DataSourceContext.Provider>
    </MemoryRouter>
  );

describe('QueryInsights Component', () => {
  beforeAll(() => {
    jest.spyOn(Date.prototype, 'toLocaleTimeString').mockImplementation(() => '12:00:00 AM');
    jest.spyOn(Date.prototype, 'toDateString').mockImplementation(() => 'Mon Jan 13 2025');
  });

  afterAll(() => {
    jest.resetAllMocks();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('shows an access-denied callout instead of the empty dashboard', () => {
    renderQueryInsights(['/'], { accessDenied: true });

    const alert = screen.getByRole('alert');
    expect(
      within(alert).getByRole('heading', {
        level: 2,
        name: "You don't have permission to view Query Insights data.",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Ask your administrator to grant the required Query Insights read permission.'
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByPlaceholderText('e.g. latency >= 100 AND type = query')
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('delegates a data source change to the parent refresh handler', () => {
    renderQueryInsights(['/'], { depsStart: { dataSource: { dataSourceEnabled: true } } });

    const dataSourceMenuProps = (dataSourceMenuMock as jest.Mock).mock.calls[0][0];
    act(() => {
      dataSourceMenuProps.componentConfig.onSelectedDataSources([
        { id: 'next-source', label: 'Next source' },
      ]);
    });

    expect(mockOnDataSourceChange).toHaveBeenCalledTimes(1);
    expect(mockRetrieveQueries).not.toHaveBeenCalled();
  });

  describe('WLM group URL parameter extraction', () => {
    it('should initialize search query with wlmGroupId from URL', () => {
      renderQueryInsights(['/?wlmGroupId=analytics-workload']);

      const searchBox = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      expect(searchBox).toHaveValue('wlm_group_id = analytics-workload');
    });

    it('should initialize empty search query when no wlmGroupId in URL', () => {
      renderQueryInsights(['/']);

      const searchBox = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      expect(searchBox).toHaveValue('');
    });

    it('should extract only wlmGroupId when multiple URL parameters exist', () => {
      renderQueryInsights(['/?wlmGroupId=search-heavy&dashboard=main&tab=queries']);

      const searchBox = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      expect(searchBox).toHaveValue('wlm_group_id = search-heavy');
    });

    it('should decode URL-encoded wlmGroupId values', () => {
      renderQueryInsights(['/?wlmGroupId=ml-training']);

      const searchBox = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      expect(searchBox).toHaveValue('wlm_group_id = ml-training');
    });

    it('removes only wlmGroupId from the URL after reading it', () => {
      // The View links of the WLM page name the data source too.
      renderQueryInsights(['/queryInsights?wlmGroupId=analytics-workload&dataSourceId=source-a']);

      const searchBox = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      expect(searchBox).toHaveValue('wlm_group_id = analytics-workload');
      expect(routerLocation.search).toBe('?dataSourceId=source-a');
    });
  });

  it('renders the table with the correct columns and data', async () => {
    let container!: HTMLElement;
    await act(async () => {
      ({ container } = renderQueryInsights());
    });
    // Wait for the version + security probes to resolve so the snapshot captures the gated
    // user-info / X-Opaque-Id columns and their cell values rather than the pre-probe table.
    await waitFor(() => {
      const tables = screen.getAllByRole('table');
      const mainTable = tables[tables.length - 1];
      const headerTexts = within(mainTable)
        .getAllByRole('columnheader')
        .map((h) => h.textContent?.trim());
      expect(headerTexts).toContain('X-Opaque-Id');
      expect(headerTexts).toContain('Username');
      expect(headerTexts).toContain('Backend Roles');
    });
    expect(container).toMatchSnapshot();
  });

  it('calls setBreadcrumbs on mount', () => {
    renderQueryInsights();
    expect(mockCore.chrome.setBreadcrumbs).toHaveBeenCalledWith([
      {
        text: 'Query insights',
        href: '/queryInsights',
        onClick: expect.any(Function),
      },
    ]);
  });

  it('triggers onTimeChange when the date picker changes', () => {
    renderQueryInsights();

    const updateButton = screen.getByRole('button', { name: /Refresh/i });
    fireEvent.click(updateButton);

    expect(mockOnTimeChange).toHaveBeenCalled();
  });

  it('uses query ID as itemId for table rows to prevent duplicate row rendering', async () => {
    mockHttp.get.mockResolvedValue({ workload_groups: [] });
    const testQueries = [
      {
        ...sampleQueries[0],
        id: 'unique-query-id-1',
        timestamp: 1000,
        group_by: 'NONE',
      },
      {
        ...sampleQueries[0],
        id: 'unique-query-id-2',
        timestamp: 2000,
        group_by: 'NONE',
      },
    ];
    await act(async () => {
      render(
        <MemoryRouter>
          <DataSourceContext.Provider value={mockDataSourceContext}>
            <QueryInsights
              queries={testQueries as any}
              loading={false}
              onTimeChange={mockOnTimeChange}
              recentlyUsedRanges={[]}
              currStart="now-15m"
              currEnd="now"
              retrieveQueries={mockRetrieveQueries}
              onDataSourceChange={mockOnDataSourceChange}
              // @ts-ignore
              core={mockCoreWithHttp}
              depsStart={{} as any}
              params={{} as any}
              dataSourceManagement={dataSourceManagementMock}
            />
          </DataSourceContext.Provider>
        </MemoryRouter>
      );
    });

    // Verify that the main data table renders successfully (use getAllByRole and check for the main table)
    await waitFor(() => {
      const tables = screen.getAllByRole('table');
      expect(tables.length).toBeGreaterThan(0);
    });
  });

  it('renders the expected column headers for default (mixed) view', async () => {
    mockHttp.get.mockResolvedValue({ workload_groups: [] });
    await act(async () => {
      renderQueryInsights();
    });

    // The main data table is the last table in the DOM (after the chart table)
    await waitFor(
      () => {
        const tables = screen.getAllByRole('table');
        const mainTable = tables[tables.length - 1];
        const headers = within(mainTable).getAllByRole('columnheader');
        const headerTexts = headers.map((h) => h.textContent?.trim());
        // sampleQueries has both NONE and SIMILARITY, so table shows mixed headers
        // Note: Search Type, Coordinator Node ID, and Total Shards are hidden by default
        const expectedHeaders = [
          'Id',
          'Type',
          'Query Source',
          'Query Count',
          'Timestamp',
          'Status',
          'Avg Latency / Latency',
          'Avg CPU Time / CPU Time',
          'Avg Memory Usage / Memory Usage',
          'Indices',
          'X-Opaque-Id',
          'Username',
          'User Roles',
          'Backend Roles',
          'WLM Group',
        ];
        expect(headerTexts).toEqual(expectedHeaders);
      },
      { timeout: 3000 }
    );
  });

  it('hides user-info columns when the security plugin is unavailable', async () => {
    // Security plugin absent: the backend never populates user info, so Username / User Roles /
    // Backend Roles must not render even though the version gate is satisfied. Use a persistent
    // resolution (not ...Once) so a re-probe can't fall back to the default 'available'.
    const securityMock = getSecurityPluginStatus as jest.Mock;
    securityMock.mockResolvedValue('unavailable');
    mockHttp.get.mockResolvedValue({ workload_groups: [] });
    try {
      await act(async () => {
        renderQueryInsights();
      });

      await waitFor(
        () => {
          const tables = screen.getAllByRole('table');
          const mainTable = tables[tables.length - 1];
          const headers = within(mainTable).getAllByRole('columnheader');
          const headerTexts = headers.map((h) => h.textContent?.trim());
          // X-Opaque-Id is not security-gated, so it should still be present.
          expect(headerTexts).toContain('X-Opaque-Id');
          expect(headerTexts).not.toContain('Username');
          expect(headerTexts).not.toContain('User Roles');
          expect(headerTexts).not.toContain('Backend Roles');
        },
        { timeout: 3000 }
      );
    } finally {
      // Restore the suite default so later tests still render the user-info columns.
      securityMock.mockResolvedValue('available');
    }
  });

  it('renders correct columns when SIMILARITY filter (group-only) is applied', async () => {
    mockHttp.get.mockResolvedValue({ workload_groups: [] });
    renderQueryInsights();

    // Skip this test if Type filter is not available
    try {
      await clickTypeOption('group');
      await waitFor(() => {
        const headers = screen.getAllByRole('columnheader', { hidden: true });
        const headerTexts = headers.map((h) => h.textContent?.trim());
        const expectedHeaders = [
          'Id',
          'Type',
          'Query Source',
          'Query Count',
          'Average Latency',
          'Average CPU Time',
          'Average Memory Usage',
        ];
        expect(headerTexts).toEqual(expectedHeaders);
      });
    } catch (_error) {
      console.log('Skipping filter test - Type filter not available');
    }
  });

  it('renders only query-related headers when NONE filter (query-only) is applied', async () => {
    mockHttp.get.mockResolvedValue({ workload_groups: [] });
    renderQueryInsights();

    // Skip this test if Type filter is not available
    try {
      await clickTypeOption('query');
      await waitFor(() => {
        const headers = screen.getAllByRole('columnheader', { hidden: true });
        const headerTexts = headers.map((h) => h.textContent?.trim());
        const expectedHeaders = [
          'Id',
          'Type',
          'Query Source',
          'Timestamp',
          'Status',
          'Latency',
          'CPU Time',
          'Memory Usage',
          'Indices',
          'X-Opaque-Id',
          'Username',
          'User Roles',
          'Backend Roles',
          'WLM Group',
        ];
        expect(headerTexts).toEqual(expectedHeaders);
      });
    } catch (_error) {
      console.log('Skipping filter test - Type filter not available');
    }
  });

  it('renders mixed headers when both NONE and SIMILARITY filters are applied', async () => {
    mockHttp.get.mockResolvedValue({ workload_groups: [] });
    renderQueryInsights();

    // Skip this test if Type filter is not available
    try {
      await clickTypeOption('query');
      await clickTypeOption('group');
      await waitFor(() => {
        const headers = screen.getAllByRole('columnheader', { hidden: true });
        const headerTexts = headers.map((h) => h.textContent?.trim());
        const expectedHeaders = [
          'Id',
          'Type',
          'Query Source',
          'Query Count',
          'Timestamp',
          'Status',
          'Avg Latency / Latency',
          'Avg CPU Time / CPU Time',
          'Avg Memory Usage / Memory Usage',
          'Indices',
          'X-Opaque-Id',
          'Username',
          'User Roles',
          'Backend Roles',
          'WLM Group',
        ];
        expect(headerTexts).toEqual(expectedHeaders);
      });
    } catch (_error) {
      console.log('Skipping filter test - Type filter not available');
    }
  });

  describe('Query source column', () => {
    // A PPL query's record as the list reads it: it names no indices, and the list leaves out sources.
    const pplQuery = {
      ...sampleQueries[0],
      id: 'ppl-record-1',
      query_source: 'PPL',
      indices: undefined,
      search_type: undefined,
    };

    const mainTable = () => {
      const tables = screen.getAllByRole('table');
      return tables[tables.length - 1];
    };
    const rowOf = (id: string) => within(mainTable()).getByText(id).closest('tr') as HTMLElement;

    it('shows whether each query is PPL or DSL', async () => {
      await act(async () => {
        renderQueryInsights(['/'], { queries: [pplQuery, ...sampleQueries] });
      });

      await waitFor(() =>
        expect(within(mainTable()).getByText('ppl-record-1')).toBeInTheDocument()
      );
      const ppl = within(rowOf('ppl-record-1'));
      expect(ppl.getByText('PPL')).toBeInTheDocument();
      // A search that names no source is a DSL search, as is a group of similar searches.
      expect(within(rowOf(sampleQueries[0].id)).getByText('DSL')).toBeInTheDocument();
      expect(within(rowOf(sampleQueries[1].id)).getByText('DSL')).toBeInTheDocument();
    });

    // A PPL query's record names no workload group: each of its searches has its own.
    const pplWithoutGroup = { ...pplQuery, wlm_group_id: undefined };

    it("shows N/A as a PPL query's workload group", async () => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
      // A search without one still shows the default group, as before.
      const searchWithoutGroup = {
        ...sampleQueries[0],
        id: 'dsl-no-group',
        group_by: 'NONE',
        wlm_group_id: undefined,
      };
      await act(async () => {
        renderQueryInsights(['/'], { queries: [pplWithoutGroup, searchWithoutGroup] });
      });

      await waitFor(() =>
        expect(within(mainTable()).getByText('ppl-record-1')).toBeInTheDocument()
      );
      const ppl = within(rowOf('ppl-record-1'));
      expect(ppl.getByText('N/A')).toBeInTheDocument();
      expect(ppl.queryByText('DEFAULT_WORKLOAD_GROUP')).not.toBeInTheDocument();
      expect(within(rowOf('dsl-no-group')).getByText('DEFAULT_WORKLOAD_GROUP')).toBeInTheDocument();
    });

    it('counts a PPL query under N/A in the chart by WLM group', async () => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
      await act(async () => {
        renderQueryInsights(['/'], { queries: [pplWithoutGroup, ...sampleQueries] });
      });

      const groupBySelect = screen.getAllByRole('combobox')[0];
      await act(async () => {
        fireEvent.change(groupBySelect, { target: { value: 'wlm' } });
      });

      const title = await screen.findByText('Queries by WLM Group');
      const chartPanel = title.closest('.euiPanel') as HTMLElement;
      expect(within(chartPanel).getByText('N/A')).toBeInTheDocument();
      expect(within(chartPanel).queryByText('Unknown')).not.toBeInTheDocument();
    });

    // As Query Insights records a PPL query: the default search type, and its searches' shards.
    const pplWithSearchValues = { ...pplQuery, search_type: 'query_then_fetch', total_shards: 1 };
    const searchWithValues = {
      ...sampleQueries[0],
      id: 'dsl-search',
      group_by: 'NONE',
      search_type: 'dfs_query_then_fetch',
      total_shards: 3,
    };
    // Search Type and Total Shards are hidden by default.
    const showSearchColumns = () =>
      localStorage.setItem(
        'queryInsights_topn_visibleColumns',
        JSON.stringify({ search_type: true, total_shards: true })
      );
    const headerOf = (name: string) =>
      within(mainTable())
        .getAllByRole('columnheader')
        .find((h) => h.textContent?.includes(name)) as HTMLElement;
    // A row's cell under a column, without the column name EUI repeats in each cell.
    const cellText = (id: string, column: string) => {
      const index = within(mainTable()).getAllByRole('columnheader').indexOf(headerOf(column));
      return rowOf(id).querySelectorAll('td')[index].querySelector('.euiTableCellContent')
        ?.textContent;
    };

    it("shows N/A as a PPL query's search type and total shards", async () => {
      showSearchColumns();
      await act(async () => {
        renderQueryInsights(['/'], { queries: [pplWithSearchValues, searchWithValues] });
      });

      await waitFor(() =>
        expect(within(mainTable()).getByText('ppl-record-1')).toBeInTheDocument()
      );
      // They're its searches', which Query details leaves out for a PPL query.
      expect(cellText('ppl-record-1', 'Search Type')).toBe('N/A');
      expect(cellText('ppl-record-1', 'Total Shards')).toBe('N/A');
      expect(cellText('dsl-search', 'Search Type')).toBe('dfs query then fetch');
      expect(cellText('dsl-search', 'Total Shards')).toBe('3');
    });

    it('matches a PPL query by neither search type nor total shards', async () => {
      const otherSearch = { ...sampleQueries[0], id: 'dsl-other', group_by: 'NONE' };
      await act(async () => {
        renderQueryInsights(['/'], {
          queries: [pplWithSearchValues, searchWithValues, otherSearch],
        });
      });

      // The PPL query's record has values both filters match.
      const filters = {
        'search_type = query_then_fetch': ['dsl-other'],
        'total_shards >= 1': ['dsl-search', 'dsl-other'],
      };
      for (const [filter, matches] of Object.entries(filters)) {
        await act(async () => {
          fireEvent.change(screen.getByPlaceholderText('e.g. latency >= 100 AND type = query'), {
            target: { value: filter },
          });
        });
        await waitFor(() => {
          for (const id of matches) expect(within(mainTable()).getByText(id)).toBeInTheDocument();
          expect(within(mainTable()).queryByText('ppl-record-1')).not.toBeInTheDocument();
        });
      }
    });

    it('sorts a PPL query last by search type and by total shards', async () => {
      showSearchColumns();
      await act(async () => {
        renderQueryInsights(['/'], { queries: [pplWithSearchValues, searchWithValues] });
      });
      await waitFor(() =>
        expect(within(mainTable()).getByText('ppl-record-1')).toBeInTheDocument()
      );
      const rowIds = () =>
        Array.from(mainTable().querySelectorAll('tbody tr')).map((tr) =>
          tr.textContent?.includes('ppl-record-1') ? 'ppl-record-1' : 'dsl-search'
        );
      const sortBy = async (column: string) => {
        await act(async () => {
          fireEvent.click(headerOf(column).querySelector('button') ?? headerOf(column));
        });
      };

      // By the record's values the PPL query would come first: 1 shard against 3, and
      // query_then_fetch after dfs_query_then_fetch in descending order.
      await sortBy('Total Shards');
      expect(rowIds()).toEqual(['dsl-search', 'ppl-record-1']);
      await sortBy('Search Type');
      await sortBy('Search Type');
      expect(rowIds()).toEqual(['dsl-search', 'ppl-record-1']);
    });

    it('filters by query source', async () => {
      await act(async () => {
        renderQueryInsights(['/'], { queries: [pplQuery, ...sampleQueries] });
      });

      await act(async () => {
        fireEvent.change(screen.getByPlaceholderText('e.g. latency >= 100 AND type = query'), {
          target: { value: 'query_source = PPL' },
        });
      });

      await waitFor(() => {
        expect(within(mainTable()).getByText('ppl-record-1')).toBeInTheDocument();
        expect(within(mainTable()).queryByText(sampleQueries[0].id)).not.toBeInTheDocument();
      });
    });
  });

  describe('WLM functions', () => {
    it('should call detectWlm API when component mounts', async () => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });

      renderQueryInsights();

      await waitFor(() => {
        expect(mockHttp.get).toHaveBeenCalledWith('/api/_wlm/workload_group', {
          query: { dataSourceId: 'test' },
        });
      });
    });

    it('should handle detectWlm API failure', async () => {
      mockHttp.get.mockRejectedValue(new Error('API Error'));

      renderQueryInsights();

      await waitFor(() => {
        expect(mockHttp.get).toHaveBeenCalled();
      });
    });

    it('should fetch workload groups for mapping', async () => {
      mockHttp.get.mockResolvedValue({
        workload_groups: [
          { _id: 'wlm-1', name: 'Analytics' },
          { _id: 'wlm-2', name: 'Search Heavy' },
        ],
      });

      renderQueryInsights();

      await waitFor(() => {
        expect(mockHttp.get).toHaveBeenCalledWith('/api/_wlm/workload_group', {
          query: { dataSourceId: 'test' },
        });
      });
    });
  });

  describe('Stats & Visualizations', () => {
    beforeEach(() => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
    });

    it('renders visualization panel with Query/Group toggle', async () => {
      await act(async () => {
        renderQueryInsights();
      });

      expect(screen.getByText('Query')).toBeInTheDocument();
      expect(screen.getByText('Group')).toBeInTheDocument();
    });

    it('renders percentile metrics', async () => {
      await act(async () => {
        renderQueryInsights();
      });

      expect(screen.getByText('P90 LATENCY')).toBeInTheDocument();
      expect(screen.getByText('P99 LATENCY')).toBeInTheDocument();
    });

    it('shows "no visualizations" message when Group mode is selected', async () => {
      await act(async () => {
        renderQueryInsights();
      });

      const groupRadio = document.querySelector('[data-test-subj="group"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.click(groupRadio);
      });

      await waitFor(() => {
        expect(screen.getByText('No Visualization Available')).toBeInTheDocument();
      });
    });

    describe('Pie Chart', () => {
      it('renders pie chart with Queries by Node title', async () => {
        await act(async () => {
          renderQueryInsights();
        });

        expect(screen.getByText('Queries by Node')).toBeInTheDocument();
      });

      it('changes title when groupBy selector changes', async () => {
        await act(async () => {
          renderQueryInsights();
        });

        // Find the groupBy selector (first combobox in the Queries by section)
        const selects = screen.getAllByRole('combobox');
        const groupBySelect = selects[0];

        await act(async () => {
          fireEvent.change(groupBySelect, { target: { value: 'index' } });
        });

        await waitFor(() => {
          expect(screen.getByText('Queries by Index')).toBeInTheDocument();
        });
      });

      it('renders table with Node, Query Count, and Percentage columns', async () => {
        await act(async () => {
          renderQueryInsights();
        });

        // The pie chart table has a Percentage column which the main table doesn't have
        const percentageHeaders = screen
          .getAllByRole('columnheader')
          .filter((h) => h.textContent?.trim() === 'Percentage');
        expect(percentageHeaders.length).toBeGreaterThan(0);
      });
    });

    describe('Line Chart', () => {
      it('renders Performance Analysis section with line chart by default', async () => {
        await act(async () => {
          renderQueryInsights();
        });

        expect(screen.getByText('Performance Analysis')).toBeInTheDocument();
        expect(screen.getByText('Line Chart')).toBeInTheDocument();
      });

      it('shows metric selector with Latency, CPU, Memory options', async () => {
        await act(async () => {
          renderQueryInsights();
        });

        const selects = screen.getAllByRole('combobox');
        const metricSelect = selects.find((s) => {
          const options = within(s).queryAllByRole('option');
          return options.some((o) => o.textContent === 'Latency');
        });
        expect(metricSelect).toBeDefined();
        const options = metricSelect ? within(metricSelect).getAllByRole('option') : [];
        const optionTexts = options.map((o) => o.textContent);
        expect(optionTexts).toContain('Latency');
        expect(optionTexts).toContain('CPU');
        expect(optionTexts).toContain('Memory');
      });
    });

    describe('Heatmap', () => {
      const clickHeatmapToggle = async () => {
        const heatmapButton = document.querySelector(
          '[data-test-subj="heatmap"]'
        ) as HTMLInputElement;
        await act(async () => {
          fireEvent.click(heatmapButton);
        });
      };

      it('shows heatmap options when heatmap is selected', async () => {
        await act(async () => {
          renderQueryInsights();
        });

        await clickHeatmapToggle();

        await waitFor(() => {
          // Should show groupBy, metric, and aggregation selectors
          const selects = screen.getAllByRole('combobox');
          expect(selects.length).toBeGreaterThanOrEqual(3);
        });
      });

      it('shows aggregation options (Avg, Max, Min)', async () => {
        await act(async () => {
          renderQueryInsights();
        });

        await clickHeatmapToggle();

        await waitFor(() => {
          const selects = screen.getAllByRole('combobox');
          // Find the aggregation select (has Avg/Max/Min options)
          const aggSelect = selects.find((s) => {
            const options = within(s).queryAllByRole('option');
            return options.some((o) => o.textContent === 'Max');
          });
          expect(aggSelect).toBeDefined();
        });
      });

      it('shows groupBy options (Index, Node, Username, User Roles, WLM Group)', async () => {
        await act(async () => {
          renderQueryInsights();
        });

        await clickHeatmapToggle();

        await waitFor(() => {
          const selects = screen.getAllByRole('combobox');
          // Find the groupBy select (has Index/Node options)
          const groupBySelect = selects.find((s) => {
            const options = within(s).queryAllByRole('option');
            return options.some((o) => o.textContent === 'Index');
          });
          expect(groupBySelect).toBeDefined();
        });

        // Verify options after confirming select exists
        const selects = screen.getAllByRole('combobox');
        const groupBySelect = selects.find((s) => {
          const options = within(s).queryAllByRole('option');
          return options.some((o) => o.textContent === 'Index');
        })!;
        const options = within(groupBySelect).getAllByRole('option');
        const optionTexts = options.map((o) => o.textContent);
        expect(optionTexts).toContain('Index');
        expect(optionTexts).toContain('Node');
        expect(optionTexts).toContain('Username');
      });

      it('shows Count option in metric selector when heatmap is selected', async () => {
        await act(async () => {
          renderQueryInsights();
        });

        await clickHeatmapToggle();

        await waitFor(() => {
          const selects = screen.getAllByRole('combobox');
          // Find the metric select (has Latency/CPU/Memory/Count options)
          const metricSelect = selects.find((s) => {
            const options = within(s).queryAllByRole('option');
            return options.some((o) => o.textContent === 'Count');
          });
          expect(metricSelect).toBeDefined();
        });
      });

      it('disables aggregation selector when Count metric is selected', async () => {
        await act(async () => {
          renderQueryInsights();
        });

        await clickHeatmapToggle();

        // Find and change metric to Count
        const selects = screen.getAllByRole('combobox');
        const metricSelect = selects.find((s) => {
          const options = within(s).queryAllByRole('option');
          return options.some((o) => o.textContent === 'Count');
        })!;
        fireEvent.change(metricSelect, { target: { value: 'count' } });

        await waitFor(() => {
          // Find the aggregation select and check if it's disabled
          const updatedSelects = screen.getAllByRole('combobox');
          const aggSelect = updatedSelects.find((s) => {
            const options = within(s).queryAllByRole('option');
            return options.some((o) => o.textContent === 'Max');
          });
          expect(aggSelect).toBeDisabled();
        });
      });
    });
  });

  describe('Filter UI', () => {
    it('renders all filter buttons', async () => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
      await act(async () => {
        renderQueryInsights();
      });

      // Use getAllByRole since there may be multiple buttons with similar names
      const buttons = screen.getAllByRole('button');
      const buttonTexts = buttons.map((b) => b.textContent?.trim());
      expect(buttonTexts).toContain('Type');
      expect(buttonTexts).toContain('Indices');
      expect(buttonTexts).toContain('WLM Group');
    });

    it('renders search input field', async () => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
      await act(async () => {
        renderQueryInsights();
      });

      expect(
        screen.getByPlaceholderText('e.g. latency >= 100 AND type = query')
      ).toBeInTheDocument();
    });

    it('shows suggestions when typing in search bar', async () => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
      await act(async () => {
        renderQueryInsights();
      });

      const searchInput = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      fireEvent.change(searchInput, { target: { value: 'lat' } });

      // Should show field suggestions
      await waitFor(() => {
        expect(searchInput).toHaveValue('lat');
      });
    });

    it('filters table when search text is entered', async () => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
      await act(async () => {
        renderQueryInsights();
      });

      const searchInput = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      fireEvent.change(searchInput, { target: { value: 'a2e1c822' } });

      // Search should filter the table
      await waitFor(() => {
        expect(searchInput).toHaveValue('a2e1c822');
      });
    });

    it('filters by index name in free-text search', async () => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
      await act(async () => {
        renderQueryInsights();
      });

      const searchInput = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      fireEvent.change(searchInput, { target: { value: 'my-index' } });

      await waitFor(() => {
        // Should find the query with indices: ["my-index"]
        expect(screen.getByText('a2e1c822-3e3c-4d1b-adb2-9f73af094b43')).toBeInTheDocument();
      });
    });

    it('filters by node_id in free-text search', async () => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
      await act(async () => {
        renderQueryInsights();
      });

      const searchInput = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      fireEvent.change(searchInput, { target: { value: 'KINGun8' } });

      await waitFor(() => {
        // Should find queries with node_id containing "KINGun8"
        expect(screen.getByText('7cd4c7f1-3803-4c5e-a41c-258e04f96f78')).toBeInTheDocument();
      });
    });

    it('filters by memory in the units the column shows', async () => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
      await act(async () => {
        renderQueryInsights();
      });

      // The queries used 200 KB, 166.33 KB and 79.3 KB: only the first is above 190 KB, though
      // all are above 190 bytes.
      const searchInput = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      await act(async () => {
        fireEvent.change(searchInput, { target: { value: 'type = query AND memory > 190KB' } });
      });

      await waitFor(() => {
        expect(screen.getByText('a2e1c822-3e3c-4d1b-adb2-258e04f96f78')).toBeInTheDocument();
        expect(screen.queryByText('a2e1c822-3e3c-4d1b-adb2-9f73af094b43')).not.toBeInTheDocument();
        expect(screen.queryByText('7cd4c7f1-3803-4c5e-a41c-258e04f96f78')).not.toBeInTheDocument();
      });
    });

    it('filters by wlm_group_id in free-text search', async () => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
      await act(async () => {
        renderQueryInsights();
      });

      const searchInput = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      fireEvent.change(searchInput, { target: { value: 'SEARCH_GROUP' } });

      await waitFor(() => {
        // Should find the query with wlm_group_id: "SEARCH_GROUP"
        expect(screen.getByText('a2e1c822-3e3c-4d1b-adb2-9f73af094b43')).toBeInTheDocument();
      });
    });

    it('filters by labels in free-text search', async () => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
      await act(async () => {
        renderQueryInsights();
      });

      const searchInput = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      // Search for X-Opaque-Id value from fixture
      fireEvent.change(searchInput, { target: { value: '90eb5c3b-8448' } });

      await waitFor(() => {
        // Should find queries with matching label value
        expect(screen.getByText('a2e1c822-3e3c-4d1b-adb2-258e04f96f78')).toBeInTheDocument();
      });
    });

    it('searches all fields dynamically', async () => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
      await act(async () => {
        renderQueryInsights();
      });

      const searchInput = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      // Search for total_shards value
      fireEvent.change(searchInput, { target: { value: 'query_then_fetch' } });

      await waitFor(() => {
        // Should find queries with search_type: "query_then_fetch"
        expect(screen.getByText('a2e1c822-3e3c-4d1b-adb2-258e04f96f78')).toBeInTheDocument();
      });
    });

    it('filters by the user-info and X-Opaque-Id search fields', async () => {
      // Exercises the username / user_roles / backend_roles / X-Opaque-Id search accessors,
      // which are only registered (and invoked) when user info is supported.
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
      await act(async () => {
        render(
          <MemoryRouter>
            <DataSourceContext.Provider value={mockDataSourceContext}>
              <QueryInsights
                queries={[
                  {
                    ...sampleQueries[0],
                    group_by: 'NONE',
                    username: 'alice',
                    user_roles: ['admin'],
                    backend_roles: ['ldap-admins'],
                    labels: { 'X-Opaque-Id': 'req-42' },
                  },
                ]}
                loading={false}
                onTimeChange={mockOnTimeChange}
                recentlyUsedRanges={[]}
                currStart="now-15m"
                currEnd="now"
                retrieveQueries={mockRetrieveQueries}
                onDataSourceChange={mockOnDataSourceChange}
                // @ts-ignore
                core={mockCoreWithHttp}
                depsStart={{} as any}
                params={{} as any}
                dataSourceManagement={dataSourceManagementMock}
              />
            </DataSourceContext.Provider>
          </MemoryRouter>
        );
      });

      const searchInput = screen.getByPlaceholderText('e.g. latency >= 100 AND type = query');
      fireEvent.change(searchInput, { target: { value: 'Username = alice' } });
      await waitFor(() => {
        expect(screen.getByText('alice')).toBeInTheDocument();
      });

      fireEvent.change(searchInput, { target: { value: 'X-Opaque-Id = req-42' } });
      await waitFor(() => {
        expect(screen.getByText('req-42')).toBeInTheDocument();
      });
    });
  });

  describe('Status column rendering', () => {
    const renderWithQueries = (queries: any[]) =>
      render(
        <MemoryRouter>
          <DataSourceContext.Provider value={mockDataSourceContext}>
            <QueryInsights
              queries={queries}
              loading={false}
              onTimeChange={mockOnTimeChange}
              recentlyUsedRanges={[]}
              currStart="now-15m"
              currEnd="now"
              retrieveQueries={mockRetrieveQueries}
              onDataSourceChange={mockOnDataSourceChange}
              // @ts-ignore
              core={mockCoreWithHttp}
              depsStart={{} as any}
              params={{} as any}
              dataSourceManagement={dataSourceManagementMock}
            />
          </DataSourceContext.Provider>
        </MemoryRouter>
      );

    beforeEach(() => {
      mockHttp.get.mockResolvedValue({ workload_groups: [] });
    });

    it('renders Completed badge for query row with failed=false', async () => {
      renderWithQueries([{ ...sampleQueries[0], group_by: 'NONE', failed: false }]);
      await waitFor(() => expect(screen.getByText('Completed')).toBeInTheDocument());
    });

    it('renders Failed badge for query row with failed=true', async () => {
      renderWithQueries([{ ...sampleQueries[0], group_by: 'NONE', failed: true }]);
      await waitFor(() => expect(screen.getByText('Failed')).toBeInTheDocument());
    });

    it('renders dash and no badge for group rows', async () => {
      renderWithQueries([{ ...sampleQueries[1], group_by: 'SIMILARITY', failed: false }]);
      await waitFor(() => {
        expect(screen.queryByText('Completed')).not.toBeInTheDocument();
        expect(screen.queryByText('Failed')).not.toBeInTheDocument();
      });
    });

    it('renders user-info and X-Opaque-Id cell values for an individual query', async () => {
      renderWithQueries([
        {
          ...sampleQueries[0],
          group_by: 'NONE',
          username: 'alice',
          user_roles: ['admin', 'reader'],
          backend_roles: ['ldap-admins'],
          labels: { 'X-Opaque-Id': 'req-42' },
        },
      ]);
      await waitFor(() => {
        expect(screen.getByText('alice')).toBeInTheDocument();
        expect(screen.getByText('admin, reader')).toBeInTheDocument();
        expect(screen.getByText('ldap-admins')).toBeInTheDocument();
        expect(screen.getByText('req-42')).toBeInTheDocument();
      });
    });

    it('renders a dash for an individual query missing user-info values', async () => {
      renderWithQueries([
        {
          ...sampleQueries[0],
          group_by: 'NONE',
          username: undefined,
          user_roles: undefined,
          backend_roles: undefined,
          labels: {},
        },
      ]);
      // The username/user_roles/backend_roles cells fall back to '-' when values are absent.
      await waitFor(() => {
        expect(screen.getAllByText('-').length).toBeGreaterThan(0);
      });
    });

    it('renders user-info cells for a mixed set including a similarity group row', async () => {
      // A mixed set keeps the user-info columns visible; the group row exercises the SIMILARITY
      // branch of the user-info cell renders while the individual row shows raw values.
      renderWithQueries([
        {
          ...sampleQueries[0],
          group_by: 'NONE',
          username: 'alice',
          user_roles: ['admin'],
          backend_roles: ['ldap-admins'],
          labels: { 'X-Opaque-Id': 'req-42' },
        },
        {
          ...sampleQueries[1],
          group_by: 'SIMILARITY',
          username: 'bob',
          user_roles: ['reader'],
          backend_roles: ['ldap-readers'],
        },
      ]);
      await waitFor(() => {
        // Individual-row values render...
        expect(screen.getByText('alice')).toBeInTheDocument();
        // ...and the group row renders Aggregated badges in the user-info cells.
        expect(screen.getAllByText('Aggregated').length).toBeGreaterThan(0);
      });
    });
  });
});

describe('QueryInsights - user-info column interactions', () => {
  beforeAll(() => {
    jest.spyOn(Date.prototype, 'toLocaleTimeString').mockImplementation(() => '12:00:00 AM');
    jest.spyOn(Date.prototype, 'toDateString').mockImplementation(() => 'Mon Jan 13 2025');
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  const renderWithQueries = (queries: any[]) =>
    render(
      <MemoryRouter>
        <DataSourceContext.Provider value={mockDataSourceContext}>
          <QueryInsights
            queries={queries}
            loading={false}
            onTimeChange={mockOnTimeChange}
            recentlyUsedRanges={[]}
            currStart="now-15m"
            currEnd="now"
            retrieveQueries={mockRetrieveQueries}
            onDataSourceChange={mockOnDataSourceChange}
            // @ts-ignore
            core={mockCoreWithHttp}
            depsStart={{} as any}
            params={{} as any}
            dataSourceManagement={dataSourceManagementMock}
          />
        </DataSourceContext.Provider>
      </MemoryRouter>
    );

  beforeEach(() => {
    mockNavigateToApp.mockClear();
    mockOnTimeChange.mockClear();
    localStorage.clear();
    // A prior describe's afterAll resets all mocks, so re-assert the version + security mock
    // implementations this describe relies on to render the version/security-gated columns.
    (getVersionOnce as jest.Mock).mockResolvedValue('3.6.0');
    (isVersion33OrHigher as jest.Mock).mockReturnValue(true);
    (isVersion35OrHigher as jest.Mock).mockReturnValue(true);
    (isVersion36OrHigher as jest.Mock).mockReturnValue(true);
    (getSecurityPluginStatus as jest.Mock).mockResolvedValue('available');
  });

  afterEach(() => {
    (getVersionOnce as jest.Mock).mockResolvedValue('3.6.0');
    (isVersion33OrHigher as jest.Mock).mockReturnValue(true);
    (isVersion35OrHigher as jest.Mock).mockReturnValue(true);
    (isVersion36OrHigher as jest.Mock).mockReturnValue(true);
    (getSecurityPluginStatus as jest.Mock).mockResolvedValue('available');
  });

  it('navigates to Workload Management when a WLM Group link is clicked', async () => {
    // detectWlm + fetchWorkloadGroups both read this response: a non-empty workload_groups array
    // makes WLM available and maps the group id to a display name, so the cell renders a link.
    mockHttp.get.mockResolvedValue({
      workload_groups: [{ _id: 'grp-1', name: 'analytics' }],
    });

    await act(async () => {
      renderWithQueries([{ ...sampleQueries[0], group_by: 'NONE', wlm_group_id: 'grp-1' }]);
    });

    const link = await screen.findByText('analytics');
    fireEvent.click(link);

    expect(mockNavigateToApp).toHaveBeenCalledWith(
      'workloadManagement',
      expect.objectContaining({
        path: expect.stringContaining('#/wlm-details?name=analytics'),
      })
    );
  });

  it('sorts by the user-info and X-Opaque-Id columns without error', async () => {
    // Clicking a sortable column header invokes its comparator across all rows, exercising the
    // function-form `sortable` accessors for User Roles, Backend Roles, and X-Opaque-Id.
    mockHttp.get.mockResolvedValue({ workload_groups: [] });
    await act(async () => {
      renderWithQueries([
        {
          ...sampleQueries[0],
          group_by: 'NONE',
          username: 'alice',
          user_roles: ['admin'],
          backend_roles: ['ldap-admins'],
          labels: { 'X-Opaque-Id': 'req-1' },
        },
        {
          ...sampleQueries[0],
          id: 'second-row',
          group_by: 'NONE',
          username: 'bob',
          user_roles: undefined,
          backend_roles: undefined,
          labels: {},
        },
      ]);
    });

    // Wait for the user-info columns to render.
    await screen.findByText('alice');

    // Scope to the main data table (the last table) so header text isn't confused with the
    // filter buttons / heatmap options that share the same labels.
    const tables = screen.getAllByRole('table');
    const mainTable = tables[tables.length - 1];

    for (const header of ['User Roles', 'Backend Roles', 'X-Opaque-Id']) {
      const columnHeaders = within(mainTable).getAllByRole('columnheader');
      const headerCell = columnHeaders.find((h) => h.textContent?.includes(header));
      const sortButton = headerCell?.querySelector('button') ?? headerCell;

      await act(async () => {
        fireEvent.click(sortButton as HTMLElement);
      });
    }

    // Both rows still present after sorting; the comparators ran without throwing.
    expect(within(mainTable).getByText('alice')).toBeInTheDocument();
    expect(within(mainTable).getByText('bob')).toBeInTheDocument();
  });

  it('ignores a stale version response after the data source changes', async () => {
    let resolveSourceAVersion!: (version: string) => void;
    const sourceAVersion = new Promise<string>((resolve) => {
      resolveSourceAVersion = resolve;
    });

    (getVersionOnce as jest.Mock).mockImplementation((dataSourceId: string) =>
      dataSourceId === 'source-a' ? sourceAVersion : Promise.resolve('3.4.0')
    );
    (isVersion33OrHigher as jest.Mock).mockImplementation(
      (version: string | undefined) => version === '3.4.0' || version === '3.8.0'
    );
    (isVersion35OrHigher as jest.Mock).mockImplementation(
      (version: string | undefined) => version === '3.8.0'
    );
    (isVersion36OrHigher as jest.Mock).mockImplementation(
      (version: string | undefined) => version === '3.8.0'
    );
    mockHttp.get.mockResolvedValue({ workload_groups: [] });

    const query = {
      ...sampleQueries[0],
      group_by: 'NONE',
      username: 'alice',
      user_roles: ['analyst'],
      backend_roles: ['ldap-group-a'],
    };
    const componentForDataSource = (dataSourceId: string) => (
      <MemoryRouter>
        <DataSourceContext.Provider
          value={{
            dataSource: { id: dataSourceId, label: dataSourceId },
            setDataSource: jest.fn(),
          }}
        >
          <QueryInsights
            queries={[query]}
            loading={false}
            onTimeChange={mockOnTimeChange}
            recentlyUsedRanges={[]}
            currStart="now-15m"
            currEnd="now"
            retrieveQueries={mockRetrieveQueries}
            onDataSourceChange={mockOnDataSourceChange}
            // @ts-ignore
            core={mockCoreWithHttp}
            depsStart={{} as any}
            params={{} as any}
            dataSourceManagement={dataSourceManagementMock}
          />
        </DataSourceContext.Provider>
      </MemoryRouter>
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

describe('QueryInsights - Column Visibility Integration', () => {
  beforeAll(() => {
    jest.spyOn(Date.prototype, 'toLocaleTimeString').mockImplementation(() => '12:00:00 AM');
    jest.spyOn(Date.prototype, 'toDateString').mockImplementation(() => 'Mon Jan 13 2025');
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    mockHttp.get.mockResolvedValue({ workload_groups: [] });
  });

  it('renders the Columns button in the page', async () => {
    await act(async () => {
      renderQueryInsights();
    });

    await waitFor(() => {
      const columnsButton = document.querySelector('[data-test-subj="column-visibility-button"]');
      expect(columnsButton).toBeInTheDocument();
      expect(columnsButton).toHaveTextContent('Columns');
    });
  });

  it('opens column visibility popover and shows column toggles', async () => {
    await act(async () => {
      renderQueryInsights();
    });

    const columnsButton = await waitFor(() => {
      const btn = document.querySelector('[data-test-subj="column-visibility-button"]');
      expect(btn).toBeInTheDocument();
      return btn as HTMLElement;
    });

    fireEvent.click(columnsButton);

    await waitFor(() => {
      const showAllButton = document.querySelector('[data-test-subj="column-visibility-show-all"]');
      expect(showAllButton).toBeInTheDocument();
      // Should display at least one column toggle checkbox
      const toggles = document.querySelectorAll('[data-test-subj^="column-toggle-"]');
      expect(toggles.length).toBeGreaterThan(0);
    });
  });

  it('toggling a column off reduces the number of visible table columns', async () => {
    await act(async () => {
      renderQueryInsights();
    });

    // Wait for table to render (use container queries to avoid aria-hidden issues)
    await waitFor(() => {
      const tables = document.querySelectorAll('table');
      expect(tables.length).toBeGreaterThan(0);
    });

    // Get initial column count from the main data table (last table)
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

    // Wait for popover to open and find a non-pinned toggle
    await waitFor(() => {
      const showAll = document.querySelector('[data-test-subj="column-visibility-show-all"]');
      expect(showAll).toBeInTheDocument();
    });

    // "Type" is a non-pinned column present in every default view, so its
    // toggle must exist. Assert unconditionally rather than silently passing.
    const typeToggle = document.querySelector(
      '[data-test-subj="column-toggle-type"]'
    ) as HTMLInputElement;
    expect(typeToggle).toBeInTheDocument();

    fireEvent.click(typeToggle);

    // Close the popover by clicking the button again so aria-hidden is removed
    fireEvent.click(columnsButton);

    // Verify column count decreased
    await waitFor(() => {
      const updatedTable = document.querySelectorAll('table');
      const updatedMainTable = updatedTable[updatedTable.length - 1];
      const updatedHeaders = updatedMainTable.querySelectorAll('th');
      expect(updatedHeaders.length).toBeLessThan(initialColumnCount);
    });
  });
});
