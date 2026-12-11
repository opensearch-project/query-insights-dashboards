/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, useLocation } from 'react-router-dom';
import Configuration from './Configuration';
import { DataSourceContext } from '../TopNQueries/TopNQueries';
import { sharedDataSourceState } from '../../shared-state';
import { TIME_UNITS_TEXT, EXPORTER_TYPE } from '../../../common/constants';
import * as constants from '../../../common/constants';
import {
  validateTopNSize,
  validateWindowSize,
  validateDeleteAfterDays,
  validateConfiguration,
} from './configurationValidation';

const mockConfigInfo = jest.fn();
const mockOnDataSourceChange = jest.fn();
const mockCoreStart = {
  chrome: {
    setBreadcrumbs: jest.fn(),
  },
  http: {
    get: jest.fn().mockResolvedValue({ ok: true, response: {} }),
  },
  notifications: { toasts: { addSuccess: jest.fn(), addDanger: jest.fn() } },
};
const { addSuccess, addDanger } = mockCoreStart.notifications.toasts;

const defaultLatencySettings = {
  isEnabled: true,
  currTopN: '5',
  currWindowSize: '10',
  currTimeUnit: 'MINUTES',
};
const defaultCpuSettings = {
  isEnabled: false,
  currTopN: '10',
  currWindowSize: '1',
  currTimeUnit: 'HOURS',
};
const defaultMemorySettings = {
  isEnabled: false,
  currTopN: '15',
  currWindowSize: '2',
  currTimeUnit: 'HOURS',
};

const groupBySettings = {
  groupBy: 'SIMILARITY',
};

const dataRetentionSettings = {
  exporterType: 'local_index',
  deleteAfterDays: '179',
};

const remoteExporterSettings = {
  enabled: false,
  repository: '',
  path: 'query-insights',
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

const sourceB = { id: 'source-b', label: 'Source B' };
const forbiddenError = {
  statusCode: 403,
  body: { message: '[security_exception] no permissions for cluster settings' },
};
const serverError = { statusCode: 500, body: { message: 'Internal server error' } };
const saveDeniedToast = {
  title: "You don't have permission to update Query Insights settings.",
  text: 'Ask your administrator to grant the required cluster settings update permission.',
};
const saveFailedToast = (text: string) => ({
  title: 'Unable to update Query Insights settings.',
  text,
});

const createDeferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
};

let currentLocationPath = '';
const LocationDisplay = () => {
  currentLocationPath = useLocation().pathname;
  return null;
};

interface RenderConfigurationOptions {
  configurationLoadState?: 'loading' | 'ready' | 'accessDenied' | 'error';
  configInfo?: typeof mockConfigInfo;
  dataSource?: typeof mockDataSourceContext.dataSource;
  latencySettings?: typeof defaultLatencySettings;
  remoteSettings?: typeof remoteExporterSettings;
  remoteExporterSupported?: boolean;
}

const getConfigurationView = ({
  configurationLoadState = 'ready',
  configInfo = mockConfigInfo,
  dataSource = mockDataSourceContext.dataSource,
  latencySettings = defaultLatencySettings,
  remoteSettings = remoteExporterSettings,
  remoteExporterSupported,
}: RenderConfigurationOptions = {}) => (
  <MemoryRouter initialEntries={['/configuration']}>
    <DataSourceContext.Provider value={{ ...mockDataSourceContext, dataSource }}>
      <Configuration
        latencySettings={latencySettings}
        cpuSettings={defaultCpuSettings}
        memorySettings={defaultMemorySettings}
        groupBySettings={groupBySettings}
        configInfo={configInfo}
        configurationLoadState={configurationLoadState}
        dataRetentionSettings={dataRetentionSettings}
        remoteExporterSettings={remoteSettings}
        remoteExporterSupported={remoteExporterSupported}
        core={mockCoreStart}
        onDataSourceChange={mockOnDataSourceChange}
        depsStart={{ navigation: {} }}
        params={{} as any}
        dataSourceManagement={dataSourceManagementMock}
      />
      <LocationDisplay />
    </DataSourceContext.Provider>
  </MemoryRouter>
);

const renderConfiguration = (options: RenderConfigurationOptions = {}) =>
  render(getConfigurationView(options));

const getWindowSizeConfigurations = () => screen.getAllByRole('combobox');
const getTopNSizeConfiguration = () => screen.getAllByRole('spinbutton');
const getEnableToggle = () => {
  const toggles = screen.getAllByRole('switch');
  return toggles[0]; // First switch is the top-n-metric toggle
};
const editAndSave = () => {
  fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '7' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
};
// Renders Configuration and starts a save that stays pending until the test settles it.
const startPendingSave = () => {
  const save = createDeferred<void>();
  const configInfo = jest.fn().mockReturnValue(save.promise);
  const view = renderConfiguration({ configInfo });
  editAndSave();
  return { ...view, save, configInfo };
};
type PendingSave = ReturnType<typeof startPendingSave>;

describe('Configuration Component', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Query Insights keeps the shared state on the selected data source.
    sharedDataSourceState.setDataSource(mockDataSourceContext.dataSource);
  });

  it('renders with default settings', () => {
    const { container } = renderConfiguration();
    expect(container).toMatchSnapshot('should match default settings snapshot');
  });

  it('hides the remote exporter section and skips its requests on a cluster without it', async () => {
    renderConfiguration({ remoteExporterSupported: false });

    expect(screen.getByText('Top n queries monitoring configuration settings')).toBeInTheDocument();
    expect(screen.queryByText('Remote repository exporter settings')).not.toBeInTheDocument();
    expect(screen.queryByText('Statuses for remote exporter')).not.toBeInTheDocument();
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockCoreStart.http.get).not.toHaveBeenCalledWith(
      '/api/snapshot/repositories',
      expect.anything()
    );
  });

  // The following tests test the interactions on the frontend with Mocks.
  it('updates state when toggling metrics and enables Save button when changes are made', () => {
    const { container } = renderConfiguration();
    // before toggling the metric
    expect(getWindowSizeConfigurations()[0]).toHaveValue('latency');
    expect(getEnableToggle()).toBeChecked();
    // toggle the metric
    fireEvent.change(getWindowSizeConfigurations()[0], { target: { value: 'cpu' } });
    // after toggling the metric
    expect(getWindowSizeConfigurations()[0]).toHaveValue('cpu');
    // the enabled box should be disabled by default based on our configuration
    const cpuEnableBox = getEnableToggle();
    expect(cpuEnableBox).toBeInTheDocument();
    expect(cpuEnableBox).not.toBeChecked();

    fireEvent.click(getEnableToggle());
    expect(getEnableToggle()).toBeChecked();
    expect(screen.getByText('Save')).toBeEnabled();
    expect(container).toMatchSnapshot('should match settings snapshot after toggling');
  });

  it('validates topNSize and windowSize inputs and disables Save button for invalid input', () => {
    renderConfiguration();
    fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '101' } });
    expect(screen.queryByText('Save')).not.toBeInTheDocument();
    fireEvent.change(getWindowSizeConfigurations()[1], { target: { value: '999' } });
    expect(screen.queryByText('Save')).not.toBeInTheDocument();
  });

  it('waits for configInfo and stays on Configuration after saving', async () => {
    renderConfiguration();
    fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '7' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => {
      expect(mockConfigInfo).toHaveBeenCalledWith(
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
    });
    expect(addSuccess).toHaveBeenCalledWith('Saved Query Insights settings.');
    expect(currentLocationPath).toBe('/configuration');
  });

  it('disables configuration edits while a save is pending', async () => {
    const { save } = startPendingSave();
    const topNInput = getTopNSizeConfiguration()[0];

    expect(topNInput).toBeDisabled();
    expect(getWindowSizeConfigurations()[0]).toBeDisabled();
    expect(getEnableToggle()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

    await act(async () => save.resolve());
    expect(topNInput).toBeEnabled();
    expect(topNInput).toHaveValue(7);
  });

  it('ignores a save completion from a previously selected data source', async () => {
    const { save: firstSave, configInfo, rerender } = startPendingSave();
    const secondSave = createDeferred<void>();
    configInfo.mockReturnValue(secondSave.promise);
    rerender(getConfigurationView({ configInfo, dataSource: sourceB }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(configInfo).toHaveBeenCalledTimes(2);

    await act(async () => firstSave.resolve());
    expect(addSuccess).not.toHaveBeenCalled();
    expect(addDanger).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await act(async () => secondSave.resolve());
    expect(addSuccess).toHaveBeenCalledTimes(1);
  });

  const leaveConfiguration = ({ unmount }: PendingSave) => unmount();
  it.each([
    {
      name: 'shows a permission error for a save that fails after leaving Configuration',
      moveOn: leaveConfiguration,
      error: forbiddenError,
      toast: saveDeniedToast,
    },
    {
      name: 'shows the error of a save that fails after leaving Configuration',
      moveOn: leaveConfiguration,
      error: new Error('Network error'),
      toast: saveFailedToast('Network error'),
    },
    {
      name: 'names the data source of a save that fails after leaving Configuration and picking another one',
      moveOn: (pendingSave: PendingSave) => {
        leaveConfiguration(pendingSave);
        // The pickers on the other pages share the selection.
        sharedDataSourceState.setDataSource(sourceB);
      },
      error: serverError,
      toast: saveFailedToast('Settings for Test were not saved. Internal server error'),
    },
    {
      name: 'names the data source of a save that fails after picking another one',
      moveOn: ({ rerender, configInfo }: PendingSave) =>
        rerender(getConfigurationView({ configInfo, dataSource: sourceB })),
      error: serverError,
      toast: saveFailedToast('Settings for Test were not saved. Internal server error'),
    },
    {
      name: 'falls back to a retry hint when a save fails with an empty message',
      moveOn: () => undefined,
      error: new Error(''),
      toast: saveFailedToast('Refresh the page and try again.'),
    },
  ])('$name', async ({ moveOn, error, toast }) => {
    const pendingSave = startPendingSave();
    moveOn(pendingSave);

    await act(async () => pendingSave.save.reject(error));
    expect(addDanger.mock.calls).toEqual([[toast]]);
    expect(addSuccess).not.toHaveBeenCalled();
  });

  it('keeps unsaved values and shows a permission error when saving is forbidden', async () => {
    renderConfiguration({ configInfo: jest.fn().mockRejectedValue(forbiddenError) });
    editAndSave();

    await waitFor(() => expect(addDanger).toHaveBeenCalledWith(saveDeniedToast));
    expect(getTopNSizeConfiguration()[0]).toHaveValue(7);
  });

  it('shows the saved settings after its own save, including one it held from before an earlier save', async () => {
    const { rerender } = renderConfiguration();
    fireEvent.change(document.querySelector('select#minutes')!, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(addSuccess).toHaveBeenCalledWith('Saved Query Insights settings.'));

    // The page now has this save's window and, from an earlier save, a Top N size of 7.
    rerender(
      getConfigurationView({
        latencySettings: { ...defaultLatencySettings, currTopN: '7', currWindowSize: '5' },
      })
    );

    expect(getTopNSizeConfiguration()[0]).toHaveValue(7);
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('preserves an unsaved draft when persisted settings change', () => {
    const { rerender } = renderConfiguration();
    fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '9' } });

    rerender(
      getConfigurationView({ latencySettings: { ...defaultLatencySettings, currTopN: '7' } })
    );

    expect(getTopNSizeConfiguration()[0]).toHaveValue(9);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(getTopNSizeConfiguration()[0]).toHaveValue(7);
  });

  it.each([
    { name: 'while its settings load', loadingFirst: true },
    { name: 'together with its settings', loadingFirst: false },
  ])('discards an unsaved draft when another data source is picked $name', ({ loadingFirst }) => {
    const { rerender } = renderConfiguration();
    fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '9' } });

    if (loadingFirst) {
      rerender(getConfigurationView({ dataSource: sourceB, configurationLoadState: 'loading' }));
    }
    rerender(
      getConfigurationView({
        dataSource: sourceB,
        latencySettings: { ...defaultLatencySettings, currTopN: '7' },
      })
    );

    expect(getTopNSizeConfiguration()[0]).toHaveValue(7);
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('shows an access-denied message instead of editable defaults when settings cannot be read', () => {
    renderConfiguration({ configurationLoadState: 'accessDenied' });

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: "You don't have permission to view Query Insights settings.",
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Top n queries monitoring configuration settings')
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(mockCoreStart.http.get).not.toHaveBeenCalled();
  });

  it('resets state on Cancel button click', async () => {
    renderConfiguration();
    fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '7' } });
    fireEvent.click(screen.getByText('Cancel'));
    expect(getTopNSizeConfiguration()[0]).toHaveValue(5); // Resets to initial value
  });

  describe('Validation Logic Tests', () => {
    describe('TopN Size Validation', () => {
      it('should hide Save button when topN size is less than 1', () => {
        renderConfiguration();
        fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '0' } });
        expect(screen.queryByText('Save')).not.toBeInTheDocument();
      });

      it('should hide Save button when topN size is greater than 100', () => {
        renderConfiguration();
        fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '101' } });
        expect(screen.queryByText('Save')).not.toBeInTheDocument();
      });

      it('should show Save button when topN size is within valid range (1-100)', () => {
        renderConfiguration();
        fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '50' } });
        expect(screen.getByText('Save')).toBeInTheDocument();
      });
    });

    describe('Window Size Validation - Minutes', () => {
      it('should hide Save button when window size is empty for minutes', () => {
        renderConfiguration();
        fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '6' } });
        fireEvent.change(getWindowSizeConfigurations()[2], { target: { value: 'MINUTES' } });
        fireEvent.change(getWindowSizeConfigurations()[1], { target: { value: '' } });
        expect(screen.queryByText('Save')).not.toBeInTheDocument();
      });

      it('should hide Save button when window size is NaN for minutes', () => {
        renderConfiguration();
        fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '6' } });
        fireEvent.change(getWindowSizeConfigurations()[2], { target: { value: 'MINUTES' } });
        fireEvent.change(getWindowSizeConfigurations()[1], { target: { value: 'invalid' } });
        expect(screen.queryByText('Save')).not.toBeInTheDocument();
      });

      it('should show Save button when window size is valid for minutes', () => {
        renderConfiguration();
        fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '6' } });
        fireEvent.change(getWindowSizeConfigurations()[2], { target: { value: 'MINUTES' } });
        fireEvent.change(getWindowSizeConfigurations()[1], { target: { value: '5' } });
        expect(screen.getByText('Save')).toBeInTheDocument();
      });
    });

    describe('Window Size Validation - Hours', () => {
      it('should show Save button when window size is within valid range (1-24) for hours', () => {
        renderConfiguration();
        fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '6' } });
        fireEvent.change(getWindowSizeConfigurations()[2], { target: { value: 'HOURS' } });
        fireEvent.change(getWindowSizeConfigurations()[1], { target: { value: '12' } });
        expect(screen.getByText('Save')).toBeInTheDocument();
      });
    });

    describe('Delete After Days Validation', () => {
      it('should hide Save button when delete after days is less than 1 for local index', () => {
        renderConfiguration();
        fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '6' } });
        const deleteAfterField = getTopNSizeConfiguration()[1];
        fireEvent.change(deleteAfterField, { target: { value: '0' } });
        expect(screen.queryByText('Save')).not.toBeInTheDocument();
      });

      it('should hide Save button when delete after days is greater than 180 for local index', () => {
        renderConfiguration();
        fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '6' } });
        const deleteAfterField = getTopNSizeConfiguration()[1];
        fireEvent.change(deleteAfterField, { target: { value: '181' } });
        expect(screen.queryByText('Save')).not.toBeInTheDocument();
      });

      it('should show Save button when delete after days is within valid range (1-180) for local index', () => {
        renderConfiguration();
        fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '6' } });
        const deleteAfterField = getTopNSizeConfiguration()[1];
        fireEvent.change(deleteAfterField, { target: { value: '90' } });
        expect(screen.getByText('Save')).toBeInTheDocument();
      });

      it('should show Save button when exporter is changed to none', () => {
        renderConfiguration();
        fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '6' } });
        fireEvent.change(screen.getByDisplayValue('Local Index'), { target: { value: 'none' } });
        expect(screen.getByText('Save')).toBeInTheDocument();
      });
    });

    describe('Combined Validation Scenarios', () => {
      it('should hide Save button when multiple validation rules fail', () => {
        renderConfiguration();
        fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '101' } });
        expect(screen.queryByText('Save')).not.toBeInTheDocument();
      });

      it('should show Save button when all validation rules pass', () => {
        renderConfiguration();
        fireEvent.change(getTopNSizeConfiguration()[0], { target: { value: '25' } });
        expect(screen.getByText('Save')).toBeInTheDocument();
      });
    });
  });

  describe('Validation Utility Functions', () => {
    describe('validateTopNSize', () => {
      it('should return false for values less than 1', () => {
        expect(validateTopNSize('0')).toBe(false);
        expect(validateTopNSize('-1')).toBe(false);
      });

      it('should return false for values greater than 100', () => {
        expect(validateTopNSize('101')).toBe(false);
        expect(validateTopNSize('200')).toBe(false);
      });

      it('should return true for valid values (1-100)', () => {
        expect(validateTopNSize('1')).toBe(true);
        expect(validateTopNSize('50')).toBe(true);
        expect(validateTopNSize('100')).toBe(true);
      });

      it('should return false for non-numeric strings', () => {
        expect(validateTopNSize('abc')).toBe(false);
        expect(validateTopNSize('')).toBe(false);
        expect(validateTopNSize('10.5')).toBe(false);
      });
    });

    describe('validateWindowSize', () => {
      it('should validate minutes correctly', () => {
        const minutesUnit = TIME_UNITS_TEXT[0].value;
        expect(validateWindowSize('', minutesUnit)).toBe(false);
        expect(validateWindowSize('abc', minutesUnit)).toBe(false);
        expect(validateWindowSize('1', minutesUnit)).toBe(true);
        expect(validateWindowSize('30', minutesUnit)).toBe(true);
      });

      it('should validate hours correctly', () => {
        const hoursUnit = TIME_UNITS_TEXT[1].value;
        expect(validateWindowSize('0', hoursUnit)).toBe(false);
        expect(validateWindowSize('25', hoursUnit)).toBe(false);
        expect(validateWindowSize('1', hoursUnit)).toBe(true);
        expect(validateWindowSize('24', hoursUnit)).toBe(true);
      });
    });

    describe('validateDeleteAfterDays', () => {
      it('should validate local index correctly', () => {
        const localIndexType = EXPORTER_TYPE.localIndex;
        expect(validateDeleteAfterDays('0', localIndexType)).toBe(false);
        expect(validateDeleteAfterDays('181', localIndexType)).toBe(false);
        expect(validateDeleteAfterDays('1', localIndexType)).toBe(true);
        expect(validateDeleteAfterDays('180', localIndexType)).toBe(true);
      });

      it('should return true for non-local index', () => {
        const noneType = EXPORTER_TYPE.none;
        expect(validateDeleteAfterDays('0', noneType)).toBe(true);
        expect(validateDeleteAfterDays('abc', noneType)).toBe(true);
      });
    });

    describe('validateConfiguration', () => {
      it('should return false when any validation fails', () => {
        expect(validateConfiguration('101', '5', 'MINUTES', '30', EXPORTER_TYPE.localIndex)).toBe(
          false
        );
        expect(validateConfiguration('50', '', 'MINUTES', '30', EXPORTER_TYPE.localIndex)).toBe(
          false
        );
        expect(validateConfiguration('50', '5', 'MINUTES', '181', EXPORTER_TYPE.localIndex)).toBe(
          false
        );
      });

      it('should return false when remote is enabled but repository is empty', () => {
        expect(
          validateConfiguration('50', '5', 'MINUTES', '30', EXPORTER_TYPE.localIndex, true, '')
        ).toBe(false);
      });

      it('should return true when remote is enabled with a repository', () => {
        expect(
          validateConfiguration(
            '50',
            '5',
            'MINUTES',
            '30',
            EXPORTER_TYPE.localIndex,
            true,
            'my-repo'
          )
        ).toBe(true);
      });

      it('should return true when remote is disabled regardless of repository', () => {
        expect(
          validateConfiguration('50', '5', 'MINUTES', '30', EXPORTER_TYPE.localIndex, false, '')
        ).toBe(true);
      });
    });
  });

  describe('Remote Repository Exporter', () => {
    const getRemoteToggle = () => {
      const toggles = screen.getAllByRole('switch');
      return toggles[toggles.length - 1]; // Last switch is the remote exporter toggle
    };

    it('should show remote exporter toggle in disabled state by default', () => {
      renderConfiguration();
      const remoteToggle = getRemoteToggle();
      expect(remoteToggle).not.toBeChecked();
    });

    it('should not show repository fields when remote exporter is disabled', () => {
      renderConfiguration();
      expect(screen.queryByText('exporter.remote.repository')).not.toBeInTheDocument();
      expect(screen.queryByText('exporter.remote.path')).not.toBeInTheDocument();
    });

    it('should check plugin when remote toggle is enabled', async () => {
      mockCoreStart.http.get.mockResolvedValue({ ok: true, response: {} });
      renderConfiguration();
      fireEvent.click(getRemoteToggle());
      await waitFor(() => {
        expect(mockCoreStart.http.get).toHaveBeenCalledWith(
          '/api/cat/plugins',
          expect.objectContaining({ query: { dataSourceId: 'test' } })
        );
      });
    });

    it('should show plugin not installed error when plugin is missing', async () => {
      mockCoreStart.http.get.mockImplementation((url: string) => {
        if (url === '/api/cat/plugins') {
          return Promise.resolve({ ok: true, response: [{ component: 'other-plugin' }] });
        }
        return Promise.resolve({ ok: true, response: {} });
      });
      renderConfiguration();
      fireEvent.click(getRemoteToggle());
      await waitFor(() => {
        expect(screen.getByText('The repository-s3 plugin is not installed')).toBeInTheDocument();
      });
    });

    it('should show repository fields when plugin check fails (optimistic fallback)', async () => {
      mockCoreStart.http.get.mockImplementation((url: string) => {
        if (url === '/api/cat/plugins') {
          return Promise.reject(new Error('Network error'));
        }
        return Promise.resolve({ ok: true, response: {} });
      });
      renderConfiguration();
      fireEvent.click(getRemoteToggle());
      await waitFor(() => {
        expect(screen.getByText('Register new')).toBeInTheDocument();
      });
    });

    it('should show repository fields when plugin is installed', async () => {
      mockCoreStart.http.get.mockImplementation((url: string) => {
        if (url === '/api/cat/plugins') {
          return Promise.resolve({ ok: true, response: [{ component: 'repository-s3' }] });
        }
        if (url === '/api/snapshot/repositories') {
          return Promise.resolve({ ok: true, response: { 'my-repo': { type: 's3' } } });
        }
        return Promise.resolve({ ok: true, response: {} });
      });
      renderConfiguration();
      fireEvent.click(getRemoteToggle());
      await waitFor(() => {
        expect(screen.getByText('Register new')).toBeInTheDocument();
      });
    });

    it('should show repository fields on load when remote exporter is already enabled', async () => {
      mockCoreStart.http.get.mockImplementation((url: string) => {
        if (url === '/api/cat/plugins') {
          return Promise.resolve({ ok: true, response: [{ component: 'repository-s3' }] });
        }
        if (url === '/api/snapshot/repositories') {
          return Promise.resolve({ ok: true, response: { 'my-repo': { type: 's3' } } });
        }
        return Promise.resolve({ ok: true, response: {} });
      });
      render(
        <MemoryRouter>
          <DataSourceContext.Provider value={mockDataSourceContext}>
            <Configuration
              latencySettings={defaultLatencySettings}
              cpuSettings={defaultCpuSettings}
              memorySettings={defaultMemorySettings}
              groupBySettings={groupBySettings}
              configInfo={mockConfigInfo}
              configurationLoadState="ready"
              dataRetentionSettings={dataRetentionSettings}
              remoteExporterSettings={{ enabled: true, repository: 'my-repo', path: 'insights' }}
              core={mockCoreStart}
              onDataSourceChange={mockOnDataSourceChange}
              depsStart={{ navigation: {} }}
              params={{} as any}
              dataSourceManagement={dataSourceManagementMock}
            />
          </DataSourceContext.Provider>
        </MemoryRouter>
      );
      await waitFor(() => {
        expect(screen.getByText('Register new')).toBeInTheDocument();
      });
    });

    it('ignores repository and plugin responses from the previously selected data source', async () => {
      const requests: Record<string, ReturnType<typeof createDeferred>> = {};
      mockCoreStart.http.get.mockImplementation((url: string, { query }: any) => {
        requests[`${query.dataSourceId} ${url}`] = createDeferred();
        return requests[`${query.dataSourceId} ${url}`].promise;
      });
      const respond = (dataSourceId: string, repository: string, plugin: string) =>
        act(async () => {
          requests[`${dataSourceId} /api/snapshot/repositories`].resolve({
            ok: true,
            response: { [repository]: { type: 's3' } },
          });
          requests[`${dataSourceId} /api/cat/plugins`].resolve({
            ok: true,
            response: [{ component: plugin }],
          });
        });
      const remoteSettings = { enabled: true, repository: '', path: 'insights' };
      const { rerender, container } = renderConfiguration({ remoteSettings });
      rerender(getConfigurationView({ remoteSettings, dataSource: sourceB }));

      await respond(sourceB.id, 'source-b-repository', 'repository-s3');
      // The previously selected data source answers last.
      await respond(mockDataSourceContext.dataSource.id, 'stale-repository', 'other-plugin');

      expect(
        screen.queryByText('The repository-s3 plugin is not installed')
      ).not.toBeInTheDocument();
      fireEvent.keyDown(container.querySelector('[data-test-subj="comboBoxSearchInput"]')!, {
        key: 'ArrowDown',
      });
      expect(screen.getByText('source-b-repository')).toBeInTheDocument();
      expect(screen.queryByText('stale-repository')).not.toBeInTheDocument();
    });

    it('should show remote exporter status as Disabled in status panel', () => {
      renderConfiguration();
      expect(screen.getByText('Remote Exporter')).toBeInTheDocument();
    });

    it('should not show Save when remote is enabled but no repository selected', async () => {
      mockCoreStart.http.get.mockImplementation((url: string) => {
        if (url === '/api/cat/plugins') {
          return Promise.resolve({ ok: true, response: [{ component: 'repository-s3' }] });
        }
        return Promise.resolve({ ok: true, response: {} });
      });
      renderConfiguration();
      fireEvent.click(getRemoteToggle());
      await waitFor(() => {
        expect(screen.getByText('Register new')).toBeInTheDocument();
      });
      expect(screen.queryByText('Save')).not.toBeInTheDocument();
    });

    it('should open register repository flyout when Register new is clicked', async () => {
      mockCoreStart.http.get.mockImplementation((url: string) => {
        if (url === '/api/cat/plugins') {
          return Promise.resolve({ ok: true, response: [{ component: 'repository-s3' }] });
        }
        return Promise.resolve({ ok: true, response: {} });
      });
      renderConfiguration();
      fireEvent.click(getRemoteToggle());
      await waitFor(() => {
        expect(screen.getByText('Register new')).toBeInTheDocument();
      });
      // When registration is enabled the help text mentions registering a new repository.
      expect(
        screen.getByText('Select an existing repository or register a new one.')
      ).toBeInTheDocument();
      fireEvent.click(screen.getByText('Register new'));
      await waitFor(() => {
        expect(screen.getByText('Register S3 repository')).toBeInTheDocument();
      });
    });

    it('should hide Register new when repository registration is disabled', async () => {
      // Self-contained: flip the flag off, then restore it at the end so no shared mock is needed.
      const flag = jest.replaceProperty(constants, 'REMOTE_REPOSITORY_REGISTRATION_CONFIG', {
        enabled: false,
      });
      mockCoreStart.http.get.mockImplementation((url: string) => {
        if (url === '/api/cat/plugins') {
          return Promise.resolve({ ok: true, response: [{ component: 'repository-s3' }] });
        }
        if (url === '/api/snapshot/repositories') {
          return Promise.resolve({ ok: true, response: { 'my-repo': { type: 's3' } } });
        }
        return Promise.resolve({ ok: true, response: {} });
      });
      renderConfiguration();
      fireEvent.click(getRemoteToggle());
      // The repository selector still renders (users can pick an existing repository)...
      await waitFor(() => {
        expect(screen.getByText('exporter.remote.repository')).toBeInTheDocument();
      });
      // ...but the registration entry point is gone, and the help text drops the "register" wording.
      expect(screen.queryByText('Register new')).not.toBeInTheDocument();
      expect(screen.getByText('Select an existing repository.')).toBeInTheDocument();
      expect(
        screen.queryByText('Select an existing repository or register a new one.')
      ).not.toBeInTheDocument();
      flag.restore();
    });

    it('should hide fields when toggle is turned off after being on', async () => {
      mockCoreStart.http.get.mockImplementation((url: string) => {
        if (url === '/api/cat/plugins') {
          return Promise.resolve({ ok: true, response: [{ component: 'repository-s3' }] });
        }
        return Promise.resolve({ ok: true, response: {} });
      });
      renderConfiguration();
      fireEvent.click(getRemoteToggle());
      await waitFor(() => {
        expect(screen.getByText('Register new')).toBeInTheDocument();
      });
      fireEvent.click(getRemoteToggle());
      expect(screen.queryByText('Register new')).not.toBeInTheDocument();
    });

    it('should only show S3 type repositories in dropdown', async () => {
      mockCoreStart.http.get.mockImplementation((url: string) => {
        if (url === '/api/cat/plugins') {
          return Promise.resolve({ ok: true, response: [{ component: 'repository-s3' }] });
        }
        if (url === '/api/snapshot/repositories') {
          return Promise.resolve({
            ok: true,
            response: {
              's3-repo': { type: 's3' },
              'fs-repo': { type: 'fs' },
              'another-s3': { type: 's3' },
            },
          });
        }
        return Promise.resolve({ ok: true, response: {} });
      });
      renderConfiguration();
      fireEvent.click(getRemoteToggle());
      await waitFor(() => {
        expect(screen.getByText('Register new')).toBeInTheDocument();
      });
      // EuiComboBox renders options as data attributes or in dropdown
      // The repoOptions state should only contain s3 repos
      expect(screen.queryByText('fs-repo')).not.toBeInTheDocument();
    });

    it('should reset remote fields on Cancel', async () => {
      mockCoreStart.http.get.mockImplementation((url: string) => {
        if (url === '/api/cat/plugins') {
          return Promise.resolve({ ok: true, response: [{ component: 'repository-s3' }] });
        }
        return Promise.resolve({ ok: true, response: {} });
      });
      render(
        <MemoryRouter>
          <DataSourceContext.Provider value={mockDataSourceContext}>
            <Configuration
              latencySettings={defaultLatencySettings}
              cpuSettings={defaultCpuSettings}
              memorySettings={defaultMemorySettings}
              groupBySettings={groupBySettings}
              configInfo={mockConfigInfo}
              configurationLoadState="ready"
              dataRetentionSettings={dataRetentionSettings}
              remoteExporterSettings={{ enabled: true, repository: 'my-repo', path: 'insights' }}
              core={mockCoreStart}
              onDataSourceChange={mockOnDataSourceChange}
              depsStart={{ navigation: {} }}
              params={{} as any}
              dataSourceManagement={dataSourceManagementMock}
            />
          </DataSourceContext.Provider>
        </MemoryRouter>
      );
      await waitFor(() => {
        expect(screen.getByText('Register new')).toBeInTheDocument();
      });
      // Change the path
      const pathInput = screen.getByDisplayValue('insights');
      fireEvent.change(pathInput, { target: { value: 'new-path' } });
      expect(screen.getByDisplayValue('new-path')).toBeInTheDocument();
      // Click Cancel
      fireEvent.click(screen.getByText('Cancel'));
      // Should reset to original value
      expect(screen.getByDisplayValue('insights')).toBeInTheDocument();
    });
  });
});
