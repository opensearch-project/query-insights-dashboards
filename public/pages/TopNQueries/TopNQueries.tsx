/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Redirect, Route, Switch, useHistory, useLocation } from 'react-router-dom';
import { EuiTab, EuiTabs, EuiTitle, EuiSpacer } from '@elastic/eui';
import { AppMountParameters, CoreStart } from 'opensearch-dashboards/public';
import { DataSourceManagementPluginSetup } from 'src/plugins/data_source_management/public';
import { DataSourceOption } from 'src/plugins/data_source_management/public/components/data_source_menu/types';
import { DateTime } from 'luxon';
import QueryInsights from '../QueryInsights/QueryInsights';
import Configuration from '../Configuration/Configuration';
import QueryDetails from '../QueryDetails/QueryDetails';
import { InflightQueries } from '../InflightQueries/InflightQueries';
import { SearchQueryRecord } from '../../../types/types';
import { QueryGroupDetails } from '../QueryGroupDetails/QueryGroupDetails';
import TaskDetail from '../TaskDetail/TaskDetail';
import { QueryInsightsDashboardsPluginStartDependencies } from '../../types';
import { PageHeader } from '../../components/PageHeader';
import {
  getVersionOnce,
  getGroupBySettingsPath,
  isVersion31OrHigher,
  isVersion219,
} from '../../utils/version-utils';
import {
  DEFAULT_DELETE_AFTER_DAYS,
  DEFAULT_EXPORTER_TYPE,
  DEFAULT_GROUP_BY,
  DEFAULT_METRIC_ENABLED,
  DEFAULT_REMOTE_EXPORTER_ENABLED,
  DEFAULT_REMOTE_EXPORTER_PATH,
  DEFAULT_REMOTE_EXPORTER_REPOSITORY,
  DEFAULT_SHOW_LIVE_QUERIES_ON_ERROR,
  DEFAULT_TIME_UNIT,
  DEFAULT_TOP_N_SIZE,
  DEFAULT_WINDOW_SIZE,
  EXPORTER_TYPE,
  MetricType,
  QUERY_INSIGHTS_ACCESS_DENIED_TITLE,
  QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE,
  QUERY_INSIGHTS_SETTINGS_REQUEST_FAILED_MESSAGE,
  QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE,
  QUERY_INSIGHTS_SETTINGS_UPDATE_FAILED_MESSAGE,
} from '../../../common/constants';

import { parseDateString } from '../../../common/utils/DateUtils';
import {
  getErrorMessage,
  isFailedResponse,
  isForbiddenError,
} from '../../../common/utils/ErrorUtils';
import {
  getMergedMetricSettings,
  getMergedStringSettings,
  getTimeAndUnitFromString,
} from '../../../common/utils/MetricUtils';
import { getDataSourceEnabledUrl, getDataSourceFromUrl } from '../../utils/datasource-utils';
import { sharedDataSourceState } from '../../shared-state';

export const QUERY_INSIGHTS = '/queryInsights';
export const CONFIGURATION = '/configuration';
export const LIVE_QUERIES = '/LiveQueries';

export interface MetricSettings {
  isEnabled: boolean;
  currTopN: string;
  currWindowSize: string;
  currTimeUnit: string;
}

export interface GroupBySettings {
  groupBy: string;
}

export interface DataRetentionSettings {
  exporterType: string;
  deleteAfterDays: string;
}

export interface RemoteExporterSettings {
  enabled: boolean;
  repository: string;
  path: string;
}

export interface EnabledMetrics {
  latency: boolean;
  cpu: boolean;
  memory: boolean;
}

export type ConfigurationLoadState = 'loading' | 'ready' | 'accessDenied' | 'error';

export interface DataSourceContextType {
  dataSource: DataSourceOption;
  setDataSource: React.Dispatch<React.SetStateAction<DataSourceOption>>;
}

// export const LocalCluster = { label: 'Local cluster', id: '' };

export const DataSourceContext = createContext<DataSourceContextType | null>(null);

// The URL has no data source until the picker first writes the local cluster with the id '', so
// compare and key data sources by this normalized id.
const getUrlDataSourceId = () => getDataSourceFromUrl().id ?? '';

// Settings, top queries and saves read the data source from the URL, so a data source adopted
// from the shared state is written to the URL before anything reads it.
const writeDataSourceToUrl = (dataSource: DataSourceOption) => {
  if ((dataSource.id ?? '') !== getUrlDataSourceId()) {
    window.history.replaceState({}, '', getDataSourceEnabledUrl(dataSource).toString());
  }
};

// The shared state keeps the data source picked before leaving Query Insights. It wins over the
// URL, which has no data source after returning through the navigation or browser Back. Adopt it
// before the first render, because child pages read the URL in effects that run before ours.
const getInitialDataSource = (): DataSourceOption => {
  const sharedDataSource = sharedDataSourceState.getDataSource();
  if (sharedDataSource.id || sharedDataSource.label !== 'Local cluster') {
    writeDataSourceToUrl(sharedDataSource);
    return sharedDataSource;
  }
  return getDataSourceFromUrl();
};

const TopNQueries = ({
  core,
  depsStart,
  params,
  dataSourceManagement,
  initialStart = 'now-1h',
  initialEnd = 'now',
}: {
  core: CoreStart;
  depsStart: QueryInsightsDashboardsPluginStartDependencies;
  params: AppMountParameters;
  dataSourceManagement?: DataSourceManagementPluginSetup;
  initialStart?: string;
  initialEnd?: string;
}) => {
  const history = useHistory();
  const location = useLocation();
  const [loading, setLoading] = useState(false);
  const [currStart, setStart] = useState(initialStart);
  const [currEnd, setEnd] = useState(initialEnd);
  const timeRangeRef = useRef({ start: currStart, end: currEnd });
  timeRangeRef.current = { start: currStart, end: currEnd };
  const [topQueriesRefreshId, setTopQueriesRefreshId] = useState(0);
  const [showLiveQueries, setShowLiveQueries] = useState<boolean>(true);
  const [dataSource, setDataSource] = useState<DataSourceOption>(getInitialDataSource);
  const dataSourceId = getDataSourceFromUrl().id;

  // Sync with shared state
  useEffect(() => {
    const currentSharedState = sharedDataSourceState.getDataSource();
    if (currentSharedState.id || currentSharedState.label !== 'Local cluster') {
      writeDataSourceToUrl(currentSharedState);
      setDataSource(currentSharedState);
    } else if (dataSource?.id || dataSource?.label !== 'Local cluster') {
      sharedDataSourceState.setDataSource(dataSource);
    }

    return sharedDataSourceState.subscribe(setDataSource);
  }, []);

  const wrappedSetDataSource = (newDataSource: DataSourceOption) => {
    setDataSource(newDataSource);
    sharedDataSourceState.setDataSource(newDataSource);
  };

  const [recentlyUsedRanges, setRecentlyUsedRanges] = useState([
    { start: currStart, end: currEnd },
  ]);
  const [latencySettings, setLatencySettings] = useState<MetricSettings>({
    isEnabled: DEFAULT_METRIC_ENABLED,
    currTopN: DEFAULT_TOP_N_SIZE,
    currWindowSize: DEFAULT_WINDOW_SIZE,
    currTimeUnit: DEFAULT_TIME_UNIT,
  });

  const [cpuSettings, setCpuSettings] = useState<MetricSettings>({
    isEnabled: DEFAULT_METRIC_ENABLED,
    currTopN: DEFAULT_TOP_N_SIZE,
    currWindowSize: DEFAULT_WINDOW_SIZE,
    currTimeUnit: DEFAULT_TIME_UNIT,
  });

  const [memorySettings, setMemorySettings] = useState<MetricSettings>({
    isEnabled: DEFAULT_METRIC_ENABLED,
    currTopN: DEFAULT_TOP_N_SIZE,
    currWindowSize: DEFAULT_WINDOW_SIZE,
    currTimeUnit: DEFAULT_TIME_UNIT,
  });

  const [groupBySettings, setGroupBySettings] = useState<GroupBySettings>({ groupBy: 'none' });
  const [dataRetentionSettings, setDataRetentionSettings] = useState<DataRetentionSettings>({
    deleteAfterDays: '',
    exporterType: EXPORTER_TYPE.none,
  });

  const [remoteExporterSettings, setRemoteExporterSettings] = useState<RemoteExporterSettings>({
    enabled: DEFAULT_REMOTE_EXPORTER_ENABLED,
    repository: DEFAULT_REMOTE_EXPORTER_REPOSITORY,
    path: DEFAULT_REMOTE_EXPORTER_PATH,
  });
  // Clusters older than the remote repository exporter do not have its settings.
  const [remoteExporterSupported, setRemoteExporterSupported] = useState(true);

  // The settings as last loaded or saved. The save path sends only what differs from them, and it
  // reads them through this ref because retrieveConfigInfo is memoized.
  const savedSettingsRef = useRef({
    latency: latencySettings,
    cpu: cpuSettings,
    memory: memorySettings,
    groupBy: groupBySettings,
    dataRetention: dataRetentionSettings,
    remoteExporter: remoteExporterSettings,
  });
  savedSettingsRef.current = {
    latency: latencySettings,
    cpu: cpuSettings,
    memory: memorySettings,
    groupBy: groupBySettings,
    dataRetention: dataRetentionSettings,
    remoteExporter: remoteExporterSettings,
  };

  const setMetricSettings = (metricType: string, updates: Partial<MetricSettings>) => {
    switch (metricType) {
      case MetricType.LATENCY:
        setLatencySettings((prevSettings) => ({ ...prevSettings, ...updates }));
        break;
      case MetricType.CPU:
        setCpuSettings((prevSettings) => ({ ...prevSettings, ...updates }));
        break;
      case MetricType.MEMORY:
        setMemorySettings((prevSettings) => ({ ...prevSettings, ...updates }));
        break;
    }
  };

  const [queries, setQueries] = useState<SearchQueryRecord[]>([]);
  const [queryAccessDenied, setQueryAccessDenied] = useState(false);
  const [configurationLoadState, setConfigurationLoadState] =
    useState<ConfigurationLoadState>('loading');
  const latestQueryRequestId = useRef(0);
  const latestConfigRequestId = useRef(0);
  const configSaveQueueByDataSource = useRef(new Map<string, Promise<void>>());
  const latestDataSourceChangeId = useRef(0);
  const isMounted = useRef(true);
  const enabledMetricsRef = useRef<EnabledMetrics>({
    latency: DEFAULT_METRIC_ENABLED,
    cpu: DEFAULT_METRIC_ENABLED,
    memory: DEFAULT_METRIC_ENABLED,
  });

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      latestQueryRequestId.current += 1;
      latestConfigRequestId.current += 1;
      latestDataSourceChangeId.current += 1;
    };
  }, []);

  useEffect(() => {
    let isComponentUnmounted = false;

    (async () => {
      try {
        const version = await getVersionOnce(dataSourceId);
        const shouldShowLiveQueries = isVersion31OrHigher(version);

        if (!isComponentUnmounted) {
          setShowLiveQueries(shouldShowLiveQueries);
        }
      } catch (error) {
        console.error('Failed to fetch data source version:', error);
        if (!isComponentUnmounted) {
          setShowLiveQueries(DEFAULT_SHOW_LIVE_QUERIES_ON_ERROR);
        }
      }
    })();

    return () => {
      isComponentUnmounted = true;
    };
  }, [dataSourceId]);

  const tabs = useMemo<Array<{ id: string; name: string; route: string }>>(() => {
    const base = [
      { id: 'topNQueries', name: 'Top N queries', route: QUERY_INSIGHTS },
      { id: 'configuration', name: 'Configuration', route: CONFIGURATION },
    ];
    return showLiveQueries
      ? [{ id: 'liveQueries', name: 'Live queries', route: LIVE_QUERIES }, ...base]
      : base;
  }, [showLiveQueries]);

  const onSelectedTabChanged = (route: string) => {
    const { pathname: currPathname } = location;
    if (!currPathname.includes(route)) {
      history.push(route);
    }
  };

  const renderTab = (tab: { route: string; id: string; name: string }) => (
    <EuiTab
      onClick={() => onSelectedTabChanged(tab.route)}
      isSelected={location.pathname.includes(tab.route)}
      key={tab.id}
    >
      {tab.name}
    </EuiTab>
  );

  // TODO: refactor retrieveQueries and retrieveConfigInfo into a Util function
  const retrieveQueries = useCallback(
    async (start: string, end: string, enabledMetrics?: EnabledMetrics) => {
      const requestId = ++latestQueryRequestId.current;
      const requestDataSourceId = getDataSourceFromUrl().id;
      const metrics = enabledMetrics ?? enabledMetricsRef.current;
      setLoading(true);
      setQueryAccessDenied(false);
      const nullResponse = { response: { top_queries: [] } };
      const apiParams = {
        query: {
          from: parseDateString(start),
          to: parseDateString(end),
          dataSourceId: requestDataSourceId,
          verbose: false,
        },
      };
      // The metric endpoints usually fail for the same reason (for example missing
      // permissions), so collect the messages and show a single toast per refresh.
      const fetchErrors = new Set<string>();
      const fetchMetric = async (endpoint: string) => {
        try {
          // TODO: #13 refactor the interface definitions for requests and responses
          const response: {
            ok?: boolean;
            response: { top_queries: SearchQueryRecord[] } | string;
          } = await core.http.get(endpoint, apiParams);
          if (isForbiddenError(response)) {
            throw Object.assign(new Error(QUERY_INSIGHTS_ACCESS_DENIED_TITLE), {
              statusCode: 403,
            });
          }
          if (response?.ok === false) {
            throw new Error(
              typeof response.response === 'string'
                ? response.response
                : 'Failed to retrieve top queries'
            );
          }
          const responseBody =
            typeof response?.response === 'object' ? response.response : undefined;
          return {
            response: {
              top_queries: Array.isArray(responseBody?.top_queries) ? responseBody.top_queries : [],
            },
          };
        } catch (error) {
          if (isForbiddenError(error)) {
            throw error;
          }
          if (requestId !== latestQueryRequestId.current) {
            return nullResponse;
          }
          fetchErrors.add(
            error?.body?.message ??
              error?.message ??
              'An unknown error occurred while fetching top queries.'
          );
          return nullResponse;
        }
      };
      try {
        // A superseded request stops here rather than sending its remaining requests.
        const isSuperseded = () => requestId !== latestQueryRequestId.current;
        const respLatency = metrics.latency
          ? await fetchMetric('/api/top_queries/latency')
          : nullResponse;
        if (isSuperseded()) return;
        const respCpu = metrics.cpu ? await fetchMetric('/api/top_queries/cpu') : nullResponse;
        if (isSuperseded()) return;
        const respMemory = metrics.memory
          ? await fetchMetric('/api/top_queries/memory')
          : nullResponse;
        if (isSuperseded()) return;
        if (fetchErrors.size > 0) {
          core.notifications.toasts.addDanger({
            title: 'Failed to retrieve top queries',
            text: Array.from(fetchErrors).join('; '),
          });
        }
        const newQueries = [
          ...respLatency.response.top_queries,
          ...respCpu.response.top_queries,
          ...respMemory.response.top_queries,
        ];
        const noDuplicates: SearchQueryRecord[] = newQueries.filter(
          (query, index, self) => index === self.findIndex((q) => q.id === query.id)
        );

        const version = await getVersionOnce(requestDataSourceId);
        const is219OSVersion = isVersion219(version);

        const fromTime = DateTime.fromISO(parseDateString(start));
        const toTime = DateTime.fromISO(parseDateString(end));

        const isWithinTimeWindow = (q: SearchQueryRecord) => {
          const ts = DateTime.fromMillis(q.timestamp);
          return ts.isValid && ts >= fromTime && ts <= toTime;
        };

        const filteredQueries = is219OSVersion
          ? noDuplicates.filter(isWithinTimeWindow)
          : noDuplicates;
        if (requestId === latestQueryRequestId.current) {
          setQueries(filteredQueries);
        }
      } catch (error) {
        if (requestId !== latestQueryRequestId.current) {
          return;
        }
        if (isForbiddenError(error)) {
          setQueries([]);
          setQueryAccessDenied(true);
          return;
        }
        console.error('Error retrieving queries:', error);
      } finally {
        if (requestId === latestQueryRequestId.current) {
          setLoading(false);
        }
      }
    },
    [core]
  );

  const retrieveConfigInfo = useCallback(
    async (
      get: boolean,
      enabled: boolean = false,
      metric: string = '',
      newTopN: string = '',
      newWindowSize: string = '',
      newTimeUnit: string = '',
      newExporterType: string = '',
      newGroupBy: string = '',
      newDeleteAfterDays: string = '',
      newRemoteEnabled: boolean = false,
      newRemoteRepository: string = '',
      newRemotePath: string = ''
    ): Promise<EnabledMetrics | undefined> => {
      if (get) {
        const requestId = ++latestConfigRequestId.current;
        setConfigurationLoadState('loading');
        try {
          const requestDataSourceId = getDataSourceFromUrl().id;
          // const resp = await core.http.get('/api/settings', {query: {dataSourceId: '738ffbd0-d8de-11ef-9d96-eff1abd421b8'}});
          const resp = await core.http.get('/api/settings', {
            query: { dataSourceId: requestDataSourceId },
          });
          // A superseded read stops here rather than requesting the version.
          if (requestId !== latestConfigRequestId.current) {
            return;
          }
          if (isForbiddenError(resp)) {
            throw Object.assign(new Error(QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE), {
              statusCode: 403,
            });
          }
          if (isFailedResponse(resp)) {
            throw new Error(
              getErrorMessage(resp) ?? QUERY_INSIGHTS_SETTINGS_REQUEST_FAILED_MESSAGE
            );
          }
          const persistentSettings = resp?.response?.persistent?.search?.insights?.top_queries;
          const transientSettings = resp?.response?.transient?.search?.insights?.top_queries;
          const metrics = [
            {
              metricType: MetricType.LATENCY,
              metricSetting: getMergedMetricSettings(
                persistentSettings?.latency,
                transientSettings?.latency
              ),
            },
            {
              metricType: MetricType.CPU,
              metricSetting: getMergedMetricSettings(
                persistentSettings?.cpu,
                transientSettings?.cpu
              ),
            },
            {
              metricType: MetricType.MEMORY,
              metricSetting: getMergedMetricSettings(
                persistentSettings?.memory,
                transientSettings?.memory
              ),
            },
          ];

          // Read the size and window of a disabled metric too. Turning it on sends only enabled,
          // so the form must show the values the cluster keeps for it.
          const metricUpdates = metrics.map(({ metricType, metricSetting }) => {
            const [time, timeUnits] = getTimeAndUnitFromString(metricSetting.window_size);
            return {
              metricType,
              updates: {
                isEnabled: metricSetting.enabled !== 'false',
                currTopN: metricSetting.top_n_size ?? DEFAULT_TOP_N_SIZE,
                currWindowSize: time,
                currTimeUnit: timeUnits,
              },
            };
          });
          const enabledMetrics: EnabledMetrics = {
            latency: metricUpdates[0].updates.isEnabled,
            cpu: metricUpdates[1].updates.isEnabled,
            memory: metricUpdates[2].updates.isEnabled,
          };
          const version = await getVersionOnce(requestDataSourceId);
          const groupBy = getMergedStringSettings(
            getGroupBySettingsPath(version, persistentSettings),
            getGroupBySettingsPath(version, transientSettings),
            DEFAULT_GROUP_BY
          );

          const deleteAfterDays = getMergedStringSettings(
            persistentSettings?.exporter?.delete_after_days,
            transientSettings?.exporter?.delete_after_days,
            DEFAULT_DELETE_AFTER_DAYS
          );
          const exporterType = getMergedStringSettings(
            persistentSettings?.exporter?.type,
            transientSettings?.exporter?.type,
            DEFAULT_EXPORTER_TYPE
          );

          const remoteEnabled =
            persistentSettings?.exporter?.remote?.enabled === 'true' ||
            transientSettings?.exporter?.remote?.enabled === 'true';
          const remoteRepository = getMergedStringSettings(
            persistentSettings?.exporter?.remote?.repository,
            transientSettings?.exporter?.remote?.repository,
            DEFAULT_REMOTE_EXPORTER_REPOSITORY
          );
          const remotePath = getMergedStringSettings(
            persistentSettings?.exporter?.remote?.path,
            transientSettings?.exporter?.remote?.path,
            DEFAULT_REMOTE_EXPORTER_PATH
          );
          // The settings are read with include_defaults, so a cluster that has the remote exporter
          // lists its settings even when none of them is set. Without defaults in the response,
          // keep the section rather than hide it on a guess.
          const defaultSettings = resp?.response?.defaults;
          const isRemoteExporterSupported =
            defaultSettings === undefined ||
            [
              persistentSettings,
              transientSettings,
              defaultSettings?.search?.insights?.top_queries,
            ].some((settings) => settings?.exporter?.remote !== undefined);

          if (requestId !== latestConfigRequestId.current) {
            return;
          }

          enabledMetricsRef.current = enabledMetrics;
          metricUpdates.forEach(({ metricType, updates }) => {
            setMetricSettings(metricType, updates);
          });
          setGroupBySettings({ groupBy });
          setDataRetentionSettings({ deleteAfterDays, exporterType });
          setRemoteExporterSettings({
            enabled: remoteEnabled,
            repository: remoteRepository,
            path: remotePath,
          });
          setRemoteExporterSupported(isRemoteExporterSupported);
          setConfigurationLoadState('ready');
          return enabledMetrics;
        } catch (error) {
          if (requestId !== latestConfigRequestId.current) {
            return;
          }
          if (isForbiddenError(error)) {
            setConfigurationLoadState('accessDenied');
          } else {
            setConfigurationLoadState('error');
          }
          const fallbackMetrics = {
            latency: true,
            cpu: true,
            memory: true,
          };
          enabledMetricsRef.current = fallbackMetrics;
          return fallbackMetrics;
        }
      } else {
        const requestDataSourceId = getDataSourceFromUrl().id;
        const requestDataSourceKey = requestDataSourceId ?? '';
        const requestDataSourceChangeId = latestDataSourceChangeId.current;
        // Send only the settings that differ from the saved ones. A cluster rejects the whole
        // update when one key is unknown to it, so an untouched setting, such as the remote
        // exporter on a cluster that does not have it, must not block saving the others.
        const saved = savedSettingsRef.current;
        const savedMetric =
          metric === MetricType.LATENCY
            ? saved.latency
            : metric === MetricType.CPU
              ? saved.cpu
              : metric === MetricType.MEMORY
                ? saved.memory
                : undefined;
        const queryParams: Record<string, any> = {
          metric,
          dataSourceId: requestDataSourceId,
        };
        if (enabled !== savedMetric?.isEnabled) {
          queryParams.enabled = enabled;
        }
        if (newTopN !== savedMetric?.currTopN) {
          queryParams.top_n_size = newTopN;
        }
        const normalizedTimeUnit =
          newTimeUnit === 'MINUTES' ? 'm' : newTimeUnit === 'HOURS' ? 'h' : newTimeUnit;
        if (
          newWindowSize &&
          normalizedTimeUnit &&
          (newWindowSize !== savedMetric?.currWindowSize ||
            newTimeUnit !== savedMetric?.currTimeUnit)
        ) {
          queryParams.window_size = `${newWindowSize}${normalizedTimeUnit}`;
        }
        if (newGroupBy !== saved.groupBy.groupBy) {
          queryParams.group_by = newGroupBy;
        }
        if (newExporterType !== saved.dataRetention.exporterType) {
          queryParams.exporterType = newExporterType;
        }
        if (newDeleteAfterDays !== saved.dataRetention.deleteAfterDays) {
          queryParams.delete_after_days = newDeleteAfterDays;
        }
        if (newRemoteEnabled !== saved.remoteExporter.enabled) {
          queryParams.remote_enabled = newRemoteEnabled;
        }
        if (newRemoteRepository !== saved.remoteExporter.repository) {
          queryParams.remote_repository = newRemoteRepository;
        }
        if (newRemotePath !== saved.remoteExporter.path) {
          queryParams.remote_path = newRemotePath;
        }

        const previousSave =
          configSaveQueueByDataSource.current.get(requestDataSourceKey) ?? Promise.resolve();
        const save = previousSave
          .catch(() => undefined)
          .then(async () => {
            // Send a queued save even after unmounting, because the user asked for it. Its
            // failure then rejects, so that Configuration reports it.
            const response = await core.http.put('/api/update_settings', { query: queryParams });
            if (isForbiddenError(response)) {
              throw Object.assign(new Error(QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE), {
                statusCode: 403,
              });
            }
            if (isFailedResponse(response)) {
              throw new Error(
                getErrorMessage(response) ?? QUERY_INSIGHTS_SETTINGS_UPDATE_FAILED_MESSAGE
              );
            }
            // Failures are reported above even after unmounting. A success has nothing to update.
            if (!isMounted.current) {
              return;
            }
            if (requestDataSourceKey !== getUrlDataSourceId()) {
              return;
            }
            if (requestDataSourceChangeId !== latestDataSourceChangeId.current) {
              // The user switched away and back while this save was pending. Applying its values
              // would keep the other data source's values for the rest of the settings, so read
              // the saved settings again instead and let that read win.
              setTopQueriesRefreshId((refreshId) => refreshId + 1);
              return;
            }

            latestConfigRequestId.current += 1;
            // Apply only what this save wrote. A save that waited behind another one can carry
            // values from before that save finished for the settings it did not change, and
            // those must not replace what the earlier save wrote.
            const sent = (key: string) => key in queryParams;
            if (
              sent('enabled') &&
              (metric === MetricType.LATENCY ||
                metric === MetricType.CPU ||
                metric === MetricType.MEMORY)
            ) {
              enabledMetricsRef.current = {
                ...enabledMetricsRef.current,
                [metric]: enabled,
              };
            }
            if (sent('enabled') || sent('top_n_size') || sent('window_size')) {
              setMetricSettings(metric, {
                ...(sent('enabled') && { isEnabled: enabled }),
                ...(sent('top_n_size') && { currTopN: newTopN }),
                ...(sent('window_size') && {
                  currWindowSize: newWindowSize,
                  currTimeUnit: newTimeUnit,
                }),
              });
            }
            if (sent('group_by')) {
              setGroupBySettings({ groupBy: newGroupBy });
            }
            if (sent('delete_after_days') || sent('exporterType')) {
              setDataRetentionSettings((prev) => ({
                ...prev,
                ...(sent('delete_after_days') && { deleteAfterDays: newDeleteAfterDays }),
                ...(sent('exporterType') && { exporterType: newExporterType }),
              }));
            }
            if (sent('remote_enabled') || sent('remote_repository') || sent('remote_path')) {
              setRemoteExporterSettings((prev) => ({
                ...prev,
                ...(sent('remote_enabled') && { enabled: newRemoteEnabled }),
                ...(sent('remote_repository') && { repository: newRemoteRepository }),
                ...(sent('remote_path') && { path: newRemotePath }),
              }));
            }
            setConfigurationLoadState('ready');
            // Saved settings can change which queries are listed, so fetch them once more.
            void retrieveQueries(timeRangeRef.current.start, timeRangeRef.current.end);
          });

        configSaveQueueByDataSource.current.set(requestDataSourceKey, save);
        try {
          await save;
        } finally {
          if (configSaveQueueByDataSource.current.get(requestDataSourceKey) === save) {
            configSaveQueueByDataSource.current.delete(requestDataSourceKey);
          }
        }
      }
    },
    [core, retrieveQueries]
  );

  // Reads the settings first so that only the enabled metrics are requested. A newer round, data
  // source change or save supersedes this round, and then it stops before requesting queries.
  const retrieveSettingsAndQueries = useCallback(
    async (start: string, end: string) => {
      const requestId = ++latestQueryRequestId.current;
      const requestDataSourceId = getUrlDataSourceId();
      setLoading(true);

      const enabledMetrics = await retrieveConfigInfo(true);
      if (
        requestId !== latestQueryRequestId.current ||
        requestDataSourceId !== getUrlDataSourceId()
      ) {
        return;
      }
      if (!enabledMetrics) {
        return;
      }

      await retrieveQueries(start, end, enabledMetrics);
    },
    [retrieveConfigInfo, retrieveQueries]
  );

  const onDataSourceChange = useCallback(async () => {
    latestDataSourceChangeId.current += 1;
    setQueries([]);
    setQueryAccessDenied(false);

    await retrieveSettingsAndQueries(currStart, currEnd);
  }, [currEnd, currStart, retrieveSettingsAndQueries]);

  // The Refresh button reports the current time range to onTimeChange and then calls this. Both
  // updates land in one render, so the round effect below runs once.
  const refreshTopQueries = useCallback((start: string, end: string) => {
    setStart(start);
    setEnd(end);
    setTopQueriesRefreshId((refreshId) => refreshId + 1);
  }, []);

  const onTimeChange = ({ start, end }: { start: string; end: string }) => {
    const usedRange = recentlyUsedRanges.filter(
      (range) => !(range.start === start && range.end === end)
    );
    usedRange.unshift({ start, end });
    setStart(start);
    setEnd(end);
    // The date picker also reports a range that is picked again, so reload even when the range
    // is unchanged. A relative range then ends at the current time.
    setTopQueriesRefreshId((refreshId) => refreshId + 1);
    setRecentlyUsedRanges(usedRange.length > 10 ? usedRange.slice(0, 9) : usedRange);
  };

  // Mount, a time change and Refresh each start one round of settings and query requests.
  useEffect(() => {
    void retrieveSettingsAndQueries(currStart, currEnd);
  }, [currStart, currEnd, topQueriesRefreshId, retrieveSettingsAndQueries]);

  return (
    <DataSourceContext.Provider value={{ dataSource, setDataSource: wrappedSetDataSource }}>
      <div style={{ padding: '35px 35px' }}>
        <Switch>
          <Route exact path="/query-details">
            {() => {
              return (
                <QueryDetails
                  core={core}
                  depsStart={depsStart}
                  params={params}
                  dataSourceManagement={dataSourceManagement}
                />
              );
            }}
          </Route>
          <Route exact path="/query-group-details">
            {() => {
              return (
                <QueryGroupDetails
                  core={core}
                  depsStart={depsStart}
                  params={params}
                  dataSourceManagement={dataSourceManagement}
                />
              );
            }}
          </Route>
          <Route exact path="/task-detail">
            {() => (
              <TaskDetail
                core={core}
                depsStart={depsStart}
                params={params}
                dataSourceManagement={dataSourceManagement}
              />
            )}
          </Route>
          {showLiveQueries && (
            <Route exact path={LIVE_QUERIES}>
              <PageHeader
                coreStart={core}
                depsStart={depsStart}
                fallBackComponent={
                  <>
                    <EuiTitle size="l">
                      <h1>Query insights - In-flight queries</h1>
                    </EuiTitle>
                    <EuiSpacer size="l" />
                  </>
                }
              />
              <EuiTabs>{tabs.map(renderTab)}</EuiTabs>
              <EuiSpacer size="l" />
              <InflightQueries
                core={core}
                depsStart={depsStart}
                params={params}
                dataSourceManagement={dataSourceManagement}
                onDataSourceChange={onDataSourceChange}
              />
            </Route>
          )}
          <Route exact path={QUERY_INSIGHTS}>
            <PageHeader
              coreStart={core}
              depsStart={depsStart}
              fallBackComponent={
                <>
                  <EuiTitle size="l">
                    <h1>Query insights - Top N queries</h1>
                  </EuiTitle>
                  <EuiSpacer size="l" />
                </>
              }
            />
            <EuiTabs>{tabs.map(renderTab)}</EuiTabs>
            <EuiSpacer size="l" />
            <QueryInsights
              queries={queries}
              loading={loading}
              onTimeChange={onTimeChange}
              recentlyUsedRanges={recentlyUsedRanges}
              currStart={currStart}
              currEnd={currEnd}
              core={core}
              depsStart={depsStart}
              params={params}
              retrieveQueries={refreshTopQueries}
              onDataSourceChange={onDataSourceChange}
              dataSourceManagement={dataSourceManagement}
              accessDenied={queryAccessDenied}
            />
          </Route>
          <Route exact path={CONFIGURATION}>
            <PageHeader
              coreStart={core}
              depsStart={depsStart}
              fallBackComponent={
                <>
                  <EuiTitle size="l">
                    <h1>Query insights - Configuration</h1>
                  </EuiTitle>
                  <EuiSpacer size="l" />
                </>
              }
            />

            <EuiTabs>{tabs.map(renderTab)}</EuiTabs>
            <EuiSpacer size="l" />
            <Configuration
              latencySettings={latencySettings}
              cpuSettings={cpuSettings}
              memorySettings={memorySettings}
              groupBySettings={groupBySettings}
              dataRetentionSettings={dataRetentionSettings}
              remoteExporterSettings={remoteExporterSettings}
              remoteExporterSupported={remoteExporterSupported}
              configInfo={retrieveConfigInfo}
              onDataSourceChange={onDataSourceChange}
              configurationLoadState={configurationLoadState}
              core={core}
              depsStart={depsStart}
              params={params}
              dataSourceManagement={dataSourceManagement}
            />
          </Route>
          <Redirect to={QUERY_INSIGHTS} />
        </Switch>
      </div>
    </DataSourceContext.Provider>
  );
};

// eslint-disable-next-line import/no-default-export
export default TopNQueries;
