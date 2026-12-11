/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useState, useEffect, useContext, useRef } from 'react';
import {
  EuiBottomBar,
  EuiButton,
  EuiButtonEmpty,
  EuiCallOut,
  EuiComboBox,
  EuiFieldNumber,
  EuiFieldText,
  EuiFlexGrid,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiFormRow,
  EuiHealth,
  EuiLink,
  EuiPanel,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiDescriptionList,
  EuiLoadingSpinner,
} from '@elastic/eui';
import { useHistory, useLocation } from 'react-router-dom';
import { AppMountParameters, CoreStart } from 'opensearch-dashboards/public';
import { DataSourceManagementPluginSetup } from 'src/plugins/data_source_management/public';
import {
  QUERY_INSIGHTS,
  ConfigurationLoadState,
  MetricSettings,
  GroupBySettings,
  DataSourceContext,
  DataRetentionSettings,
  RemoteExporterSettings,
  EnabledMetrics,
} from '../TopNQueries/TopNQueries';
import {
  METRIC_TYPES_TEXT,
  TIME_UNITS_TEXT,
  MINUTES_OPTIONS,
  GROUP_BY_OPTIONS,
  EXPORTER_TYPES_LIST,
  EXPORTER_TYPE,
  REMOTE_REPOSITORY_REGISTRATION_CONFIG,
  QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_DESCRIPTION,
  QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE,
  QUERY_INSIGHTS_SETTINGS_REQUEST_FAILED_MESSAGE,
  QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_DESCRIPTION,
  QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE,
  QUERY_INSIGHTS_SETTINGS_UPDATE_FAILED_MESSAGE,
} from '../../../common/constants';
import { QueryInsightsDataSourceMenu } from '../../components/DataSourcePicker';
import { QueryInsightsDashboardsPluginStartDependencies } from '../../types';
import { validateConfiguration } from './configurationValidation';
import RegisterRepositoryFlyout from './Components/RegisterRepositoryFlyout';
import { QueryInsightsAccessDenied } from '../../components/QueryInsightsAccessDenied';
import { getErrorMessage, isForbiddenError } from '../../../common/utils/ErrorUtils';
import { sharedDataSourceState } from '../../shared-state';

type ConfigInfo = (
  get: boolean,
  enabled?: boolean,
  metric?: string,
  newTopN?: string,
  newWindowSize?: string,
  newTimeUnit?: string,
  newExporterType?: string,
  newGroupBy?: string,
  newDeleteAfterDays?: string,
  newRemoteEnabled?: boolean,
  newRemoteRepository?: string,
  newRemotePath?: string
) => Promise<EnabledMetrics | undefined>;

const Configuration = ({
  latencySettings,
  cpuSettings,
  memorySettings,
  groupBySettings,
  dataRetentionSettings,
  remoteExporterSettings,
  remoteExporterSupported = true,
  configInfo,
  onDataSourceChange,
  configurationLoadState,
  core,
  depsStart,
  params,
  dataSourceManagement,
}: {
  latencySettings: MetricSettings;
  cpuSettings: MetricSettings;
  memorySettings: MetricSettings;
  groupBySettings: GroupBySettings;
  dataRetentionSettings: DataRetentionSettings;
  remoteExporterSettings: RemoteExporterSettings;
  remoteExporterSupported?: boolean;
  configInfo: ConfigInfo;
  onDataSourceChange: () => Promise<void> | void;
  configurationLoadState: ConfigurationLoadState;
  core: CoreStart;
  params: AppMountParameters;
  dataSourceManagement?: DataSourceManagementPluginSetup;
  depsStart: QueryInsightsDashboardsPluginStartDependencies;
}) => {
  const history = useHistory();
  const location = useLocation();

  const [metric, setMetric] = useState<'latency' | 'cpu' | 'memory'>('latency');
  const [isEnabled, setIsEnabled] = useState<boolean>(latencySettings.isEnabled);
  const [topNSize, setTopNSize] = useState(latencySettings.currTopN);
  const [windowSize, setWindowSize] = useState(latencySettings.currWindowSize);
  const [time, setTime] = useState(latencySettings.currTimeUnit);
  const [groupBy, setGroupBy] = useState(groupBySettings.groupBy);
  const { dataSource, setDataSource } = useContext(DataSourceContext)!;
  const [deleteAfterDays, setDeleteAfterDays] = useState(dataRetentionSettings.deleteAfterDays);
  const [exporterType, setExporterTypeType] = useState(dataRetentionSettings.exporterType);

  const [remoteEnabled, setRemoteEnabled] = useState(remoteExporterSettings.enabled);
  const [remoteRepository, setRemoteRepository] = useState(remoteExporterSettings.repository);
  const [remotePath, setRemotePath] = useState(remoteExporterSettings.path);
  const [isRepoFlyoutOpen, setIsRepoFlyoutOpen] = useState(false);
  const [repoOptions, setRepoOptions] = useState<Array<{ label: string }>>([]);
  const [isS3PluginInstalled, setIsS3PluginInstalled] = useState<boolean | null>(null);
  const [isCheckingPlugin, setIsCheckingPlugin] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const dataSourceId = dataSource?.id || '';
  const selectedDataSourceId = useRef(dataSourceId);
  const latestPluginRequestId = useRef(0);
  const latestRepositoryRequestId = useRef(0);
  const latestSaveRequestId = useRef(0);
  const isMounted = useRef(true);
  const settingsDataSourceChanged = useRef(false);
  if (selectedDataSourceId.current !== dataSourceId) {
    selectedDataSourceId.current = dataSourceId;
    settingsDataSourceChanged.current = true;
  }

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  useEffect(() => {
    latestPluginRequestId.current += 1;
    latestRepositoryRequestId.current += 1;
    latestSaveRequestId.current += 1;
    setRepoOptions([]);
    setIsS3PluginInstalled(null);
    setIsCheckingPlugin(false);
    setIsRepoFlyoutOpen(false);
    setIsSaving(false);

    return () => {
      latestPluginRequestId.current += 1;
      latestRepositoryRequestId.current += 1;
      latestSaveRequestId.current += 1;
    };
  }, [dataSourceId]);

  const checkS3Plugin = useCallback(async () => {
    const requestId = ++latestPluginRequestId.current;
    const requestDataSourceId = dataSourceId;
    const isCurrentRequest = () =>
      requestId === latestPluginRequestId.current &&
      requestDataSourceId === selectedDataSourceId.current;

    setIsCheckingPlugin(true);
    try {
      const resp = await core.http.get('/api/cat/plugins', {
        query: { dataSourceId: requestDataSourceId },
      });
      if (isCurrentRequest() && resp.ok && Array.isArray(resp.response)) {
        const found = resp.response.some(
          (p: { component: string }) => p.component === 'repository-s3'
        );
        setIsS3PluginInstalled(found);
      }
    } catch (error) {
      if (!isCurrentRequest()) {
        return;
      }
      console.error('Failed to check for repository-s3 plugin:', error);
      // On failure, assume plugin is installed so the user isn't stuck
      setIsS3PluginInstalled(true);
    } finally {
      if (isCurrentRequest()) {
        setIsCheckingPlugin(false);
      }
    }
  }, [core.http, dataSourceId]);

  const fetchRepositories = useCallback(async () => {
    const requestId = ++latestRepositoryRequestId.current;
    const requestDataSourceId = dataSourceId;
    const isCurrentRequest = () =>
      requestId === latestRepositoryRequestId.current &&
      requestDataSourceId === selectedDataSourceId.current;

    try {
      const resp = await core.http.get('/api/snapshot/repositories', {
        query: { dataSourceId: requestDataSourceId },
      });
      if (isCurrentRequest() && resp.ok && resp.response) {
        const names = Object.keys(resp.response)
          .filter((name) => resp.response[name].type === 's3')
          .map((name) => ({ label: name }));
        setRepoOptions(names);
      }
    } catch (error) {
      if (isCurrentRequest()) {
        console.error('Failed to fetch snapshot repositories:', error);
      }
    }
  }, [core.http, dataSourceId]);

  useEffect(() => {
    if (configurationLoadState !== 'ready' || !remoteExporterSupported) {
      return;
    }
    fetchRepositories();
    if (remoteExporterSettings.enabled) {
      checkS3Plugin();
    }
  }, [
    fetchRepositories,
    checkS3Plugin,
    remoteExporterSettings.enabled,
    configurationLoadState,
    remoteExporterSupported,
  ]);

  const [metricSettingsMap, setMetricSettingsMap] = useState({
    latency: latencySettings,
    cpu: cpuSettings,
    memory: memorySettings,
  });

  const [groupBySettingMap, setGroupBySettingMap] = useState({
    groupBy: groupBySettings,
  });

  const [dataRetentionSettingMap, setDataRetentionSettingMap] = useState({
    dataRetention: dataRetentionSettings,
  });

  const [remoteExporterSettingMap, setRemoteExporterSettingMap] = useState({
    remoteExporter: remoteExporterSettings,
  });

  const hasLocalEdits = useRef(false);
  const isChanged =
    isEnabled !== metricSettingsMap[metric].isEnabled ||
    topNSize !== metricSettingsMap[metric].currTopN ||
    windowSize !== metricSettingsMap[metric].currWindowSize ||
    time !== metricSettingsMap[metric].currTimeUnit ||
    groupBy !== groupBySettingMap.groupBy.groupBy ||
    exporterType !== dataRetentionSettingMap.dataRetention.exporterType ||
    deleteAfterDays !== dataRetentionSettingMap.dataRetention.deleteAfterDays ||
    remoteEnabled !== remoteExporterSettingMap.remoteExporter.enabled ||
    remoteRepository !== remoteExporterSettingMap.remoteExporter.repository ||
    remotePath !== remoteExporterSettingMap.remoteExporter.path;
  // Recomputed on every render. Only the settings effect below reads it, in the same commit.
  hasLocalEdits.current = settingsDataSourceChanged.current ? false : isChanged;

  useEffect(() => {
    if (configurationLoadState !== 'ready') {
      return;
    }

    const nextMetricSettingsMap = {
      latency: latencySettings,
      cpu: cpuSettings,
      memory: memorySettings,
    };
    const nextGroupBySettingMap = {
      groupBy: groupBySettings,
    };
    const nextDataRetentionSettingMap = {
      dataRetention: dataRetentionSettings,
    };
    const nextRemoteExporterSettingMap = {
      remoteExporter: remoteExporterSettings,
    };

    setMetricSettingsMap(nextMetricSettingsMap);
    setGroupBySettingMap(nextGroupBySettingMap);
    setDataRetentionSettingMap(nextDataRetentionSettingMap);
    setRemoteExporterSettingMap(nextRemoteExporterSettingMap);

    if (!hasLocalEdits.current) {
      const currentMetric = nextMetricSettingsMap[metric];
      setTopNSize(currentMetric.currTopN);
      setWindowSize(currentMetric.currWindowSize);
      setTime(currentMetric.currTimeUnit);
      setIsEnabled(currentMetric.isEnabled);
      setGroupBy(nextGroupBySettingMap.groupBy.groupBy);
      setDeleteAfterDays(nextDataRetentionSettingMap.dataRetention.deleteAfterDays);
      setExporterTypeType(nextDataRetentionSettingMap.dataRetention.exporterType);
      setRemoteEnabled(nextRemoteExporterSettingMap.remoteExporter.enabled);
      setRemoteRepository(nextRemoteExporterSettingMap.remoteExporter.repository);
      setRemotePath(nextRemoteExporterSettingMap.remoteExporter.path);
    }

    settingsDataSourceChanged.current = false;
  }, [
    configurationLoadState,
    latencySettings,
    cpuSettings,
    memorySettings,
    groupBySettings,
    dataRetentionSettings,
    remoteExporterSettings,
    metric,
  ]);

  const newOrReset = useCallback(() => {
    const currMetric = metricSettingsMap[metric];
    setTopNSize(currMetric.currTopN);
    setWindowSize(currMetric.currWindowSize);
    setTime(currMetric.currTimeUnit);
    setIsEnabled(currMetric.isEnabled);
    setGroupBy(groupBySettingMap.groupBy.groupBy);
    setDeleteAfterDays(dataRetentionSettingMap.dataRetention.deleteAfterDays);
    setExporterTypeType(dataRetentionSettingMap.dataRetention.exporterType);
    setRemoteEnabled(remoteExporterSettingMap.remoteExporter.enabled);
    setRemoteRepository(remoteExporterSettingMap.remoteExporter.repository);
    setRemotePath(remoteExporterSettingMap.remoteExporter.path);
    hasLocalEdits.current = false;
  }, [
    metric,
    metricSettingsMap,
    groupBySettingMap,
    dataRetentionSettingMap,
    remoteExporterSettingMap,
  ]);

  useEffect(() => {
    core.chrome.setBreadcrumbs([
      {
        text: 'Query insights',
        href: QUERY_INSIGHTS,
        onClick: (e) => {
          e.preventDefault();
          history.push(QUERY_INSIGHTS);
        },
      },
    ]);
  }, [core.chrome, history, location]);

  const onMetricChange = (e: any) => {
    const nextMetric = e.target.value as 'latency' | 'cpu' | 'memory';
    const nextSettings = metricSettingsMap[nextMetric];
    setMetric(nextMetric);
    setTopNSize(nextSettings.currTopN);
    setWindowSize(nextSettings.currWindowSize);
    setTime(nextSettings.currTimeUnit);
    setIsEnabled(nextSettings.isEnabled);
  };

  const onEnabledChange = (e: any) => {
    setIsEnabled(e.target.checked);
  };

  const onTopNSizeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setTopNSize(e.target.value);
  };

  const onWindowSizeChange = (
    e: React.ChangeEvent<HTMLInputElement> | React.ChangeEvent<HTMLSelectElement>
  ) => {
    setWindowSize(e.target.value);
  };

  const onTimeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setTime(e.target.value);
  };

  const onExporterTypeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setExporterTypeType(e.target.value);
  };

  const onGroupByChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setGroupBy(e.target.value);
  };

  const onDeleteAfterDaysChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setDeleteAfterDays(e.target.value);
  };

  const onRemoteEnabledChange = (e: any) => {
    const enabling = e.target.checked;
    setRemoteEnabled(enabling);
    if (enabling && isS3PluginInstalled === null) {
      checkS3Plugin();
    }
  };

  const onRemotePathChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setRemotePath(e.target.value);
  };

  const MinutesBox = () => (
    <EuiSelect
      id="minutes"
      required={true}
      options={MINUTES_OPTIONS}
      value={windowSize}
      onChange={onWindowSizeChange}
      disabled={isSaving}
    />
  );

  const HoursBox = () => (
    <EuiFieldNumber
      min={1}
      max={24}
      required={true}
      value={windowSize}
      onChange={onWindowSizeChange}
      disabled={isSaving}
    />
  );

  const WindowChoice = time === TIME_UNITS_TEXT[0].value ? MinutesBox : HoursBox;
  const isLocalIndex = exporterType === EXPORTER_TYPE.localIndex;
  const parsedDeleteAfter = parseInt(deleteAfterDays, 10);
  const isDeleteAfterValid = !isLocalIndex || (parsedDeleteAfter >= 1 && parsedDeleteAfter <= 180);

  const isValid =
    validateConfiguration(
      topNSize,
      windowSize,
      time,
      deleteAfterDays,
      exporterType,
      remoteEnabled,
      remoteRepository
    ) &&
    (!remoteEnabled || isS3PluginInstalled !== false);

  const saveConfiguration = async () => {
    const requestId = ++latestSaveRequestId.current;
    const requestDataSourceId = dataSourceId;
    const requestDataSourceLabel = dataSource?.label;
    const isCurrentRequest = () =>
      requestId === latestSaveRequestId.current &&
      requestDataSourceId === selectedDataSourceId.current;

    setIsSaving(true);
    try {
      await configInfo(
        false,
        isEnabled,
        metric,
        topNSize,
        windowSize,
        time,
        exporterType,
        groupBy,
        deleteAfterDays,
        remoteEnabled,
        remoteRepository,
        remotePath
      );
      if (!isCurrentRequest()) {
        return;
      }
      // The form now holds what was saved. Make it the baseline, so the form has no unsaved
      // edits and the next settings update from the page replaces it with the saved settings.
      // This relies on React rendering this update together with the page's update from the same
      // save, so nothing may be awaited between the page applying a save and this point.
      setMetricSettingsMap((prev) => ({
        ...prev,
        [metric]: { isEnabled, currTopN: topNSize, currWindowSize: windowSize, currTimeUnit: time },
      }));
      setGroupBySettingMap({ groupBy: { groupBy } });
      setDataRetentionSettingMap({ dataRetention: { deleteAfterDays, exporterType } });
      setRemoteExporterSettingMap({
        remoteExporter: { enabled: remoteEnabled, repository: remoteRepository, path: remotePath },
      });
      core.notifications.toasts.addSuccess('Saved Query Insights settings.');
    } catch (error) {
      // Show failures even after the user leaves this page or picks another data source, so that
      // a save that did not go through is not mistaken for a saved one. Toasts outlive the page.
      // After this page unmounts, the shared state keeps following the pickers on other pages.
      const currentDataSourceId = isMounted.current
        ? selectedDataSourceId.current
        : sharedDataSourceState.getDataSource().id || '';
      const unsavedDataSource =
        requestDataSourceId !== currentDataSourceId && requestDataSourceLabel
          ? `Settings for ${requestDataSourceLabel} were not saved. `
          : '';
      if (isForbiddenError(error)) {
        core.notifications.toasts.addDanger({
          title: QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE,
          text: `${unsavedDataSource}${QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_DESCRIPTION}`,
        });
      } else {
        core.notifications.toasts.addDanger({
          title: QUERY_INSIGHTS_SETTINGS_UPDATE_FAILED_MESSAGE,
          text: `${unsavedDataSource}${getErrorMessage(error) || 'Refresh the page and try again.'}`,
        });
      }
    } finally {
      if (requestId === latestSaveRequestId.current) {
        setIsSaving(false);
      }
    }
  };

  const formRowPadding = { padding: '0px 0px 20px' };
  const enabledSymb = <EuiHealth color="primary">Enabled</EuiHealth>;
  const disabledSymb = <EuiHealth color="default">Disabled</EuiHealth>;

  const dataSourceMenu = (
    <QueryInsightsDataSourceMenu
      coreStart={core}
      depsStart={depsStart}
      params={params}
      dataSourceManagement={dataSourceManagement}
      setDataSource={setDataSource}
      selectedDataSource={dataSource}
      onManageDataSource={() => {}}
      onSelectedDataSource={() => {
        void onDataSourceChange();
      }}
      dataSourcePickerReadOnly={false}
    />
  );

  if (configurationLoadState !== 'ready') {
    return (
      <div>
        {dataSourceMenu}
        <EuiSpacer size="m" />
        {configurationLoadState === 'loading' && (
          <EuiFlexGroup justifyContent="center" alignItems="center" gutterSize="s" role="status">
            <EuiFlexItem grow={false}>
              <EuiLoadingSpinner size="xl" />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText>Loading Query Insights settings.</EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        )}
        {configurationLoadState === 'accessDenied' && (
          <QueryInsightsAccessDenied
            title={QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE}
            description={QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_DESCRIPTION}
            dataTestSubj="queryInsightsSettingsAccessDenied"
          />
        )}
        {configurationLoadState === 'error' && (
          <EuiCallOut
            title={QUERY_INSIGHTS_SETTINGS_REQUEST_FAILED_MESSAGE}
            color="danger"
            iconType="alert"
            heading="h2"
            role="alert"
            data-test-subj="queryInsightsSettingsError"
          >
            <p>Refresh the page. If the problem continues, contact your administrator.</p>
          </EuiCallOut>
        )}
      </div>
    );
  }

  return (
    <div>
      {dataSourceMenu}
      <EuiFlexGroup>
        <EuiFlexItem grow={6}>
          <EuiPanel paddingSize="m">
            <EuiForm>
              <EuiFlexItem>
                <EuiTitle size="s">
                  <h2>Top n queries monitoring configuration settings</h2>
                </EuiTitle>
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiFlexGrid columns={2} gutterSize="s" style={{ padding: '15px 0px' }}>
                  <EuiFlexItem>
                    <EuiDescriptionList
                      compressed={true}
                      listItems={[
                        {
                          title: <h3>Metric Type</h3>,
                          description: 'Specify the metric type to set settings for.',
                        },
                      ]}
                    />
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiFormRow style={formRowPadding}>
                      <EuiSelect
                        id="metricType"
                        required={true}
                        options={METRIC_TYPES_TEXT}
                        value={metric}
                        onChange={onMetricChange}
                        disabled={isSaving}
                      />
                    </EuiFormRow>
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiDescriptionList
                      compressed={true}
                      listItems={[
                        {
                          title: <h3>Enabled</h3>,
                          description: `Enable/disable top N query monitoring by ${metric}.`,
                        },
                      ]}
                    />
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiFormRow style={formRowPadding}>
                      <EuiFlexItem>
                        <EuiSpacer size="s" />
                        <EuiSwitch
                          label=""
                          checked={isEnabled}
                          onChange={onEnabledChange}
                          data-test-subj="top-n-metric-toggle"
                          disabled={isSaving}
                        />
                      </EuiFlexItem>
                    </EuiFormRow>
                  </EuiFlexItem>
                  {isEnabled ? (
                    <>
                      <EuiFlexItem>
                        <EuiDescriptionList
                          compressed={true}
                          listItems={[
                            {
                              title: <h3>Value of N (count)</h3>,
                              description:
                                'Specify the value of N. N is the number of queries to be collected within the window size.',
                            },
                          ]}
                        />
                      </EuiFlexItem>
                      <EuiFlexItem>
                        <EuiFormRow
                          label={`${metric}.top_n_size`}
                          helpText="Max allowed limit 100."
                          style={formRowPadding}
                        >
                          <EuiFieldNumber
                            min={1}
                            max={100}
                            required={isEnabled}
                            value={topNSize}
                            onChange={onTopNSizeChange}
                            disabled={isSaving}
                          />
                        </EuiFormRow>
                      </EuiFlexItem>
                      <EuiFlexItem>
                        <EuiDescriptionList
                          compressed={true}
                          listItems={[
                            {
                              title: <h3>Window size</h3>,
                              description:
                                ' The duration during which the Top N queries are collected.',
                            },
                          ]}
                        />
                      </EuiFlexItem>
                      <EuiFlexItem>
                        <EuiFormRow
                          label={`${metric}.window_size`}
                          helpText="Max allowed limit 24 hours."
                          style={{ padding: '15px 0px 5px' }}
                        >
                          <EuiFlexGroup>
                            <EuiFlexItem style={{ flexDirection: 'row' }}>
                              <WindowChoice />
                            </EuiFlexItem>
                            <EuiFlexItem>
                              <EuiSelect
                                id="timeUnit"
                                required={isEnabled}
                                options={TIME_UNITS_TEXT}
                                value={time}
                                onChange={onTimeChange}
                                disabled={isSaving}
                              />
                            </EuiFlexItem>
                          </EuiFlexGroup>
                        </EuiFormRow>
                      </EuiFlexItem>
                    </>
                  ) : null}
                </EuiFlexGrid>
              </EuiFlexItem>
            </EuiForm>
          </EuiPanel>
        </EuiFlexItem>
        <EuiFlexItem grow={2}>
          <EuiPanel paddingSize="m" grow={false}>
            <EuiFlexItem>
              <EuiTitle size="s">
                <h2>Statuses for configuration metrics</h2>
              </EuiTitle>
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiFlexGroup>
                <EuiFlexItem>
                  <EuiText size="s">Latency</EuiText>
                </EuiFlexItem>
                <EuiFlexItem>
                  <EuiSpacer size="xs" />
                  {latencySettings.isEnabled ? enabledSymb : disabledSymb}
                </EuiFlexItem>
              </EuiFlexGroup>
              <EuiFlexGroup>
                <EuiFlexItem>
                  <EuiText size="s">CPU Usage</EuiText>
                </EuiFlexItem>
                <EuiFlexItem>
                  <EuiSpacer size="xs" />
                  {cpuSettings.isEnabled ? enabledSymb : disabledSymb}
                </EuiFlexItem>
              </EuiFlexGroup>
              <EuiFlexGroup>
                <EuiFlexItem>
                  <EuiText size="s">Memory</EuiText>
                </EuiFlexItem>
                <EuiFlexItem>
                  <EuiSpacer size="xs" />
                  {memorySettings.isEnabled ? enabledSymb : disabledSymb}
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiFlexItem>
          </EuiPanel>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiFlexGroup>
        <EuiFlexItem grow={6}>
          <EuiPanel paddingSize="m">
            <EuiForm>
              <EuiFlexItem>
                <EuiTitle size="s">
                  <h2>Top n queries grouping configuration settings</h2>
                </EuiTitle>
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiFlexGrid columns={2} gutterSize="s" style={{ padding: '15px 0px' }}>
                  <EuiFlexItem>
                    <EuiDescriptionList
                      compressed={true}
                      listItems={[
                        {
                          title: <h3>Group By</h3>,
                          description: ' Specify the group by type.',
                        },
                      ]}
                    />
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiFormRow style={formRowPadding}>
                      <EuiSelect
                        id="groupBy"
                        required={true}
                        options={GROUP_BY_OPTIONS}
                        value={groupBy}
                        onChange={onGroupByChange}
                        disabled={isSaving}
                      />
                    </EuiFormRow>
                  </EuiFlexItem>
                </EuiFlexGrid>
              </EuiFlexItem>
            </EuiForm>
          </EuiPanel>
        </EuiFlexItem>
        <EuiFlexItem grow={2}>
          <EuiPanel paddingSize="m" grow={false}>
            <EuiFlexItem>
              <EuiTitle size="s">
                <h2>Statuses for group by</h2>
              </EuiTitle>
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiFlexGroup>
                <EuiFlexItem>
                  <EuiText size="s">Group By</EuiText>
                </EuiFlexItem>
                <EuiFlexItem>
                  <EuiSpacer size="xs" />
                  {groupBySettings.groupBy === 'similarity' ? enabledSymb : disabledSymb}
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiFlexItem>
          </EuiPanel>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiFlexGroup>
        <EuiFlexItem grow={6}>
          <EuiPanel paddingSize="m">
            <EuiForm>
              <EuiFlexItem>
                <EuiTitle size="s">
                  <h2>Export and data retention settings</h2>
                </EuiTitle>
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiFlexGrid columns={2} gutterSize="s" style={{ padding: '15px 0px' }}>
                  <EuiFlexItem>
                    <EuiDescriptionList
                      compressed={true}
                      listItems={[
                        {
                          title: <h3>Exporter</h3>,
                          description: ' Configure a sink for exporting Query Insights data.',
                        },
                      ]}
                    />
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiFormRow style={formRowPadding}>
                      <EuiSelect
                        id="exporterType"
                        required={true}
                        options={EXPORTER_TYPES_LIST}
                        value={exporterType}
                        onChange={onExporterTypeChange}
                        disabled={isSaving}
                      />
                    </EuiFormRow>
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiDescriptionList
                      compressed={true}
                      listItems={[
                        {
                          title: <h3>Delete After (days)</h3>,
                          description: ' Number of days to retain Query Insights data.',
                        },
                      ]}
                    />
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiFormRow
                      style={formRowPadding}
                      helpText="Max allowed limit 180."
                      isInvalid={isLocalIndex && !isDeleteAfterValid}
                      error={
                        isLocalIndex && !isDeleteAfterValid
                          ? 'Please enter a value between 1 and 180.'
                          : undefined
                      }
                    >
                      <EuiFieldNumber
                        disabled={!isLocalIndex || isSaving}
                        min={1}
                        max={180}
                        value={
                          !isLocalIndex ? '' : deleteAfterDays === '' ? '' : Number(deleteAfterDays)
                        }
                        onChange={onDeleteAfterDaysChange}
                        isInvalid={isLocalIndex && !isDeleteAfterValid}
                      />
                    </EuiFormRow>
                  </EuiFlexItem>
                </EuiFlexGrid>
              </EuiFlexItem>
            </EuiForm>
          </EuiPanel>
        </EuiFlexItem>
        <EuiFlexItem grow={2}>
          <EuiPanel paddingSize="m" grow={false}>
            <EuiFlexItem>
              <EuiTitle size="s">
                <h2>Statuses for export and retention</h2>
              </EuiTitle>
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiFlexGroup>
                <EuiFlexItem>
                  <EuiText size="s">Exporter</EuiText>
                </EuiFlexItem>
                <EuiFlexItem>
                  <EuiSpacer size="xs" />
                  {exporterType === EXPORTER_TYPE.localIndex ? enabledSymb : disabledSymb}
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiFlexItem>
          </EuiPanel>
        </EuiFlexItem>
      </EuiFlexGroup>
      {/* Clusters without the remote repository exporter have none of its settings. */}
      {remoteExporterSupported && (
        <EuiFlexGroup>
          <EuiFlexItem grow={6}>
            <EuiPanel paddingSize="m">
              <EuiForm>
                <EuiFlexItem>
                  <EuiTitle size="s">
                    <h2>Remote repository exporter settings</h2>
                  </EuiTitle>
                  <EuiSpacer size="xs" />
                  <EuiText size="xs" color="subdued">
                    Export top N query insights data to a remote S3 repository for cheaper,
                    long-term storage. Unlike the local index exporter, Query Insights does not read
                    from remote repository data. Data retention is managed by the bucket
                    configuration, not OpenSearch.
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexItem>
                  <EuiFlexGrid columns={2} gutterSize="s" style={{ padding: '15px 0px' }}>
                    <EuiFlexItem>
                      <EuiDescriptionList
                        compressed={true}
                        listItems={[
                          {
                            title: <h3>Enabled</h3>,
                            description: 'Enable or disable the remote repository exporter.',
                          },
                        ]}
                      />
                    </EuiFlexItem>
                    <EuiFlexItem>
                      <EuiFormRow style={formRowPadding}>
                        <EuiFlexItem>
                          <EuiSpacer size="s" />
                          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                            <EuiFlexItem grow={false}>
                              <EuiSwitch
                                label=""
                                checked={remoteEnabled}
                                onChange={onRemoteEnabledChange}
                                data-test-subj="remote-exporter-toggle"
                                disabled={isSaving}
                              />
                            </EuiFlexItem>
                            {isCheckingPlugin && (
                              <EuiFlexItem grow={false}>
                                <EuiLoadingSpinner size="m" />
                              </EuiFlexItem>
                            )}
                          </EuiFlexGroup>
                        </EuiFlexItem>
                      </EuiFormRow>
                    </EuiFlexItem>
                  </EuiFlexGrid>
                </EuiFlexItem>
                {remoteEnabled && isS3PluginInstalled === false && (
                  <EuiFlexItem>
                    <EuiCallOut
                      title="The repository-s3 plugin is not installed"
                      color="danger"
                      iconType="alert"
                      size="s"
                    >
                      <EuiText size="xs">
                        <p>
                          The remote exporter requires the{' '}
                          <EuiLink
                            href="https://opensearch.org/docs/latest/tuning-your-cluster/availability-and-recovery/snapshots/snapshot-restore/#amazon-s3"
                            target="_blank"
                            external
                          >
                            repository-s3 plugin
                          </EuiLink>
                          . Follow the setup guide to install the plugin, configure AWS credentials,
                          and restart the cluster.
                        </p>
                      </EuiText>
                    </EuiCallOut>
                  </EuiFlexItem>
                )}
                {remoteEnabled && isS3PluginInstalled === true && (
                  <EuiFlexItem>
                    <EuiFlexGrid columns={2} gutterSize="s" style={{ padding: '0px 0px 15px' }}>
                      <EuiFlexItem>
                        <EuiDescriptionList
                          compressed={true}
                          listItems={[
                            {
                              title: <h3>Repository</h3>,
                              description:
                                'The name of the registered snapshot repository to use for exporting data.',
                            },
                          ]}
                        />
                      </EuiFlexItem>
                      <EuiFlexItem>
                        <EuiFormRow
                          label="exporter.remote.repository"
                          helpText={
                            REMOTE_REPOSITORY_REGISTRATION_CONFIG.enabled
                              ? 'Select an existing repository or register a new one.'
                              : 'Select an existing repository.'
                          }
                          style={formRowPadding}
                          isInvalid={remoteEnabled && remoteRepository.trim() === ''}
                          error={
                            remoteEnabled && remoteRepository.trim() === ''
                              ? 'Repository name is required when remote export is enabled.'
                              : undefined
                          }
                        >
                          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                            <EuiFlexItem>
                              <EuiComboBox
                                placeholder={
                                  repoOptions.length === 0
                                    ? 'No S3 repositories registered'
                                    : 'Select a registered S3 repository'
                                }
                                singleSelection={{ asPlainText: true }}
                                options={repoOptions}
                                isLoading={isCheckingPlugin}
                                isDisabled={isSaving}
                                selectedOptions={
                                  remoteRepository ? [{ label: remoteRepository }] : []
                                }
                                onChange={(selected) => {
                                  setRemoteRepository(selected.length > 0 ? selected[0].label : '');
                                }}
                                data-test-subj="remote-exporter-repository"
                              />
                            </EuiFlexItem>
                            {REMOTE_REPOSITORY_REGISTRATION_CONFIG.enabled && (
                              <EuiFlexItem grow={false}>
                                <EuiButton
                                  size="s"
                                  onClick={() => setIsRepoFlyoutOpen(true)}
                                  data-test-subj="register-repo-button"
                                  isDisabled={isSaving}
                                >
                                  Register new
                                </EuiButton>
                              </EuiFlexItem>
                            )}
                          </EuiFlexGroup>
                        </EuiFormRow>
                      </EuiFlexItem>
                      <EuiFlexItem>
                        <EuiDescriptionList
                          compressed={true}
                          listItems={[
                            {
                              title: <h3>Path</h3>,
                              description:
                                'The base path within the repository for organizing exported files.',
                            },
                          ]}
                        />
                      </EuiFlexItem>
                      <EuiFlexItem>
                        <EuiFormRow label="exporter.remote.path" style={formRowPadding}>
                          <EuiFieldText
                            placeholder="query-insights"
                            value={remotePath}
                            onChange={onRemotePathChange}
                            data-test-subj="remote-exporter-path"
                            disabled={isSaving}
                          />
                        </EuiFormRow>
                      </EuiFlexItem>
                    </EuiFlexGrid>
                  </EuiFlexItem>
                )}
              </EuiForm>
            </EuiPanel>
          </EuiFlexItem>
          <EuiFlexItem grow={2}>
            <EuiPanel paddingSize="m" grow={false}>
              <EuiFlexItem>
                <EuiTitle size="s">
                  <h2>Statuses for remote exporter</h2>
                </EuiTitle>
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiFlexGroup>
                  <EuiFlexItem>
                    <EuiText size="s">Remote Exporter</EuiText>
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiSpacer size="xs" />
                    {remoteExporterSettings.enabled ? enabledSymb : disabledSymb}
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiFlexItem>
            </EuiPanel>
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
      {isChanged && isValid ? (
        <EuiBottomBar>
          <EuiFlexGroup gutterSize="s" justifyContent="flexEnd">
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                color="ghost"
                size="s"
                iconType="cross"
                onClick={newOrReset}
                isDisabled={isSaving}
              >
                Cancel
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                data-test-subj={'save-config-button'}
                color="primary"
                fill
                size="s"
                iconType="check"
                isLoading={isSaving}
                onClick={saveConfiguration}
              >
                Save
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiBottomBar>
      ) : null}
      {REMOTE_REPOSITORY_REGISTRATION_CONFIG.enabled && isRepoFlyoutOpen && (
        <RegisterRepositoryFlyout
          core={core}
          dataSourceId={dataSource?.id}
          onClose={() => setIsRepoFlyoutOpen(false)}
          onSuccess={(repoName) => {
            setRemoteRepository(repoName);
            fetchRepositories();
          }}
        />
      )}
    </div>
  );
};

// eslint-disable-next-line import/no-default-export
export default Configuration;
