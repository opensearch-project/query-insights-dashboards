/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState, useRef, useCallback, useContext, useMemo } from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiText,
  EuiTitle,
  EuiTextAlign,
  EuiIcon,
  EuiButtonGroup,
  EuiSwitch,
  EuiSpacer,
  EuiInMemoryTable,
  EuiButton,
  EuiLink,
  EuiSelect,
  EuiBadge,
  EuiAccordion,
  EuiToolTip,
  EuiCallOut,
} from '@elastic/eui';
import {
  RadialChart,
  XYPlot,
  HorizontalBarSeries,
  XAxis,
  YAxis,
  HorizontalGridLines,
} from 'react-vis';
import 'react-vis/dist/style.css';
import { Duration } from 'luxon';
import { filesize } from 'filesize';
import { AppMountParameters, CoreStart } from 'opensearch-dashboards/public';
import { DataSourceManagementPluginSetup } from 'src/plugins/data_source_management/public';
import { useHistory, useLocation } from 'react-router-dom';
import { LiveSearchQueryResponse } from '../../../types/types';
import { retrieveLiveQueries } from '../../../common/utils/QueryUtils';
import { parseBytes } from '../../../common/utils/MetricUtils';
import { API_ENDPOINTS } from '../../../common/utils/apiendpoints';
import { notifyCancelTaskFailure } from '../../utils/cancel-task-utils';
import { TaskDetailFlyout } from './TaskDetailFlyout';
import {
  DEFAULT_REFRESH_INTERVAL,
  TOP_N_DISPLAY_LIMIT,
  WLM_GROUP_ID_PARAM,
  CHART_COLORS,
  REFRESH_INTERVAL_OPTIONS,
  USERNAME,
  USER_ROLES,
  BACKEND_ROLES,
  QUERY_INSIGHTS_FINISHED_QUERIES_ACCESS_DENIED_TITLE,
  QUERY_INSIGHTS_FINISHED_QUERIES_ACCESS_DENIED_DESCRIPTION,
} from '../../../common/constants';
import { QueryInsightsDashboardsPluginStartDependencies } from '../../types';
import { DataSourceContext } from '../TopNQueries/TopNQueries';
import { QueryInsightsDataSourceMenu } from '../../components/DataSourcePicker';
import {
  getDataSourceFromUrl,
  getSecurityPluginStatus,
  SecurityPluginStatus,
} from '../../utils/datasource-utils';
import {
  getVersionOnce,
  isVersion33OrHigher,
  isVersion38OrHigher,
  isVersion37OrHigher,
} from '../../utils/version-utils';
import {
  DynamicSearchBar,
  FieldDef,
  parseExpression,
  evaluateExpression,
} from '../../components/DynamicSearchBar';
import { SearchQueryRecord } from '../../../types/types';
import { useColumnVisibility, ColumnDef } from '../../hooks/useColumnVisibility';
import { ColumnVisibilityPopover } from '../../components/ColumnVisibilityPopover';
import {
  EMPTY_VALUE,
  QUERY_SOURCE_BADGE_COLORS,
  finishedPplIndices,
  formatIndices,
  liveQuerySource,
  pplIndices,
  pplQueryText,
} from '../../utils/live-query-utils';
import { QueryInsightsAccessDenied } from '../../components/QueryInsightsAccessDenied';
import { isForbiddenError } from '../../../common/utils/ErrorUtils';
import { withoutSearchParam } from '../../utils/url-utils';

type LiveQueryRaw = NonNullable<LiveSearchQueryResponse['response']>['live_queries'][number];

type LiveQueryRow = LiveQueryRaw & {
  index: string;
  search_type: string;
  coordinator_node: string;
  node_label: string;
  wlm_group: string;
  query_source: string;
  // The query text of a PPL row; a DSL row's source stays in its coordinator description.
  query_text?: string;
};

interface WlmGroupTally {
  total_completions?: number;
  total_cancellations?: number;
  total_rejections?: number;
}

interface WlmNodeStats {
  workload_groups?: Record<string, WlmGroupTally>;
}

// _nodes and cluster_name also appear; keep value loose
type WlmStatsBody = Record<string, WlmNodeStats | unknown>;

interface WlmGroupDetail {
  _id: string;
  name: string;
}

interface TableSort {
  field: string;
  direction: 'asc' | 'desc';
}

// Default sort for the live queries table: longest-running queries first.
// Computed columns (no `field`) are referenced by their column `name`.
const DEFAULT_TABLE_SORT: TableSort = { field: 'Time elapsed', direction: 'desc' };

// Live rows read "QUERY_THEN_FETCH" from the task description, finished rows get
// "query_then_fetch". Both are shown as "query then fetch".
const formatSearchType = (searchType?: string): string =>
  searchType ? searchType.replace(/_/g, ' ').toLowerCase() : EMPTY_VALUE;

// Missing values return undefined so the table keeps them last in both sort directions.
const sortValueOrUndefined = (value?: string): string | undefined =>
  value && value !== EMPTY_VALUE ? value : undefined;

// Same label the Status column renders, so sorting matches what the user sees.
// Finished statuses come from the backend in lowercase (e.g. 'completed'), so they are
// capitalized to match the live labels ('Running', 'Cancelled').
const getStatusLabel = (item: any): string => {
  if (item._finished) {
    const status = String(item._status || 'completed').toLowerCase();
    return status.charAt(0).toUpperCase() + status.slice(1);
  }
  if (item.is_cancelled === true) return 'Cancelled';
  return 'Running';
};

export const InflightQueries = ({
  core,
  depsStart,
  params,
  dataSourceManagement,
  onDataSourceChange,
}: {
  core: CoreStart;
  params: AppMountParameters;
  dataSourceManagement?: DataSourceManagementPluginSetup;
  depsStart: QueryInsightsDashboardsPluginStartDependencies;
  onDataSourceChange?: () => Promise<void> | void;
}) => {
  const activeFetch = useRef<{ sourceId: string; requestKey: string; token: number } | null>(null);
  const nextFetchToken = useRef(0);
  // Set when the in-flight fetch blocks a call that asks for different parameters. The fetch
  // effect then runs once more after that fetch settles.
  const followUpFetchPending = useRef(false);
  const [followUpFetchCount, setFollowUpFetchCount] = useState(0);
  const latestLiveQueryRequestId = useRef(0);
  const latestAppliedLiveQueryRequestId = useRef(0);
  const [query, setQuery] = useState<LiveSearchQueryResponse | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const { dataSource, setDataSource } = useContext(DataSourceContext)!;
  // A page opened without a dataSource URL param has no id until the MDS picker mounts and
  // reports the local cluster as ''. Both mean the local cluster, so compare one normalized id.
  const dataSourceId = dataSource?.id ?? '';
  const selectedDataSourceId = useRef(dataSourceId);
  selectedDataSourceId.current = dataSourceId;
  const [nodeCounts, setNodeCounts] = useState<Record<string, number>>({});
  const [indexCounts, setIndexCounts] = useState<Record<string, number>>({});

  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(true);
  const [showFinishedQueries, setShowFinishedQueries] = useState(true);
  // The source that denied its finished queries. Requests to it leave them out until the source
  // changes or the switch is toggled.
  const [finishedQueriesDeniedDataSourceId, setFinishedQueriesDeniedDataSourceId] =
    useState<string>();
  const finishedQueriesDenied = finishedQueriesDeniedDataSourceId === dataSourceId;
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [refreshInterval, setRefreshInterval] = useState(DEFAULT_REFRESH_INTERVAL);

  const [wlmGroupOptions, setWlmGroupOptions] = useState<Array<{ id: string; name: string }>>([]);

  const invalidatePendingLiveQueryResponses = useCallback(() => {
    latestAppliedLiveQueryRequestId.current = ++latestLiveQueryRequestId.current;
  }, []);

  useEffect(() => {
    return () => invalidatePendingLiveQueryResponses();
  }, [dataSourceId, invalidatePendingLiveQueryResponses]);

  const location = useLocation();
  const history = useHistory();
  // The group from a WLM 'View' link stays in the route until it is cleared. It applies only to
  // the data source the link named, so going back after a data source switch does not filter.
  const routeParams = new URLSearchParams(location.search);
  const linkDataSourceId = routeParams.get('dataSourceId');
  const wlmGroupId =
    linkDataSourceId === null || linkDataSourceId === dataSourceId
      ? routeParams.get(WLM_GROUP_ID_PARAM) || undefined
      : undefined;
  // Removes only the group from the route. Other params, such as a data source, stay.
  const clearWlmGroupFilter = useCallback(() => {
    const { pathname, search, hash } = history.location;
    const nextSearch = withoutSearchParam(search, WLM_GROUP_ID_PARAM);
    if (nextSearch !== search) {
      history.replace({ pathname, search: nextSearch, hash });
    }
  }, [history]);
  const wlmIdToNameMap = React.useMemo(
    () => Object.fromEntries(wlmGroupOptions.map((g) => [g.id, g.name])),
    [wlmGroupOptions]
  );

  const [detectedWlmAvailable, setWlmAvailable] = useState<boolean>(false);
  const [detectedQueryInsightWlmNavigationSupported, setQueryInsightWlmNavigationSupported] =
    useState<boolean>(false);
  const [detectedTaskDetailSupported, setTaskDetailSupported] = useState<boolean>(false);
  const [detectedUserInfoVersionGate, setUserInfoVersionGate] = useState<boolean>(false);
  const [capabilityDataSourceId, setCapabilityDataSourceId] = useState<string | undefined>();
  const capabilitiesAreCurrent = capabilityDataSourceId === dataSourceId;
  const wlmAvailable = capabilitiesAreCurrent && detectedWlmAvailable;
  const queryInsightWlmNavigationSupported =
    capabilitiesAreCurrent && detectedQueryInsightWlmNavigationSupported;
  const taskDetailSupported = capabilitiesAreCurrent && detectedTaskDetailSupported;
  const userInfoVersionGate = capabilitiesAreCurrent && detectedUserInfoVersionGate;
  // User info comes from the security plugin, so gate on it being available too. Wait for the
  // probe before showing the columns (avoids a flash), then fail open.
  const [securityStatus, setSecurityStatus] = useState<SecurityPluginStatus>('unknown');
  const [securityProbed, setSecurityProbed] = useState<boolean>(false);
  const wlmCacheRef = useRef<Record<string, boolean>>({});

  const detectWlm = useCallback(async (): Promise<boolean> => {
    const cacheKey = dataSourceId || 'default';
    if (wlmCacheRef.current[cacheKey] !== undefined) {
      return wlmCacheRef.current[cacheKey];
    }

    try {
      const httpQuery = dataSourceId ? { dataSourceId } : undefined;
      const res = await core.http.get('/api/_wlm/workload_group', { query: httpQuery });
      const hasValidStructure = Boolean(
        res && typeof res === 'object' && Array.isArray(res.workload_groups)
      );
      wlmCacheRef.current[cacheKey] = hasValidStructure;
      return hasValidStructure;
    } catch (e) {
      console.warn('[LiveQueries] WLM workload group API failed; assuming WLM unavailable', e);
      wlmCacheRef.current[cacheKey] = false;
      return false;
    }
  }, [core.http, dataSourceId]);

  useEffect(() => {
    let cancelled = false;
    const requestDataSourceId = dataSourceId;
    const isCurrentDataSource = () =>
      !cancelled && requestDataSourceId === selectedDataSourceId.current;

    const checkWlmSupport = async () => {
      try {
        const version = await getVersionOnce(requestDataSourceId || '');
        if (!isCurrentDataSource()) {
          return;
        }
        const versionSupported = isVersion33OrHigher(version);
        setWlmAvailable(false);
        setQueryInsightWlmNavigationSupported(versionSupported);
        setTaskDetailSupported(isVersion37OrHigher(version));
        // Live queries expose user info from LiveQueryRecord, which the backend added in 3.8,
        // so the Live Queries user-info columns are gated at 3.8. (Top-N / Query Details read
        // SearchQueryRecord, which has carried user info since 3.5 — hence the different gate.)
        setUserInfoVersionGate(isVersion38OrHigher(version));
        setCapabilityDataSourceId(requestDataSourceId);

        if (versionSupported) {
          const hasWlm = await detectWlm();
          if (isCurrentDataSource()) {
            setWlmAvailable(hasWlm);
          }
        } else {
          setWlmAvailable(false);
        }
      } catch (e) {
        if (!isCurrentDataSource()) {
          return;
        }
        console.warn('Failed to check version for WLM groups support', e);
        setWlmAvailable(false);
        setQueryInsightWlmNavigationSupported(false);
        setTaskDetailSupported(false);
        setUserInfoVersionGate(false);
        setCapabilityDataSourceId(requestDataSourceId);
      }
    };

    setCapabilityDataSourceId(undefined);
    setWlmAvailable(false);
    setQueryInsightWlmNavigationSupported(false);
    setTaskDetailSupported(false);
    setUserInfoVersionGate(false);
    checkWlmSupport();

    return () => {
      cancelled = true;
    };
  }, [detectWlm, dataSourceId]);

  useEffect(() => {
    let cancelled = false;
    const requestDataSourceId = dataSourceId;
    setSecurityProbed(false);
    (async () => {
      const status = await getSecurityPluginStatus(core.http, requestDataSourceId);
      if (!cancelled && requestDataSourceId === selectedDataSourceId.current) {
        setSecurityStatus(status);
        setSecurityProbed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [core.http, dataSourceId]);

  const [finishedQueryStats, setFinishedQueryStats] = useState<{
    total_completions: number;
    total_cancellations: number;
    total_failures: number;
  }>({ total_completions: 0, total_cancellations: 0, total_failures: 0 });

  const fetchActiveWlmGroups = useCallback(async () => {
    const requestDataSourceId = dataSourceId;
    const isCurrentDataSource = () => requestDataSourceId === selectedDataSourceId.current;
    if (!isCurrentDataSource()) {
      return {};
    }
    const httpQuery = requestDataSourceId ? { dataSourceId: requestDataSourceId } : undefined;
    let statsBody: WlmStatsBody = {};
    try {
      const statsRes = await core.http.get(API_ENDPOINTS.WLM_STATS, { query: httpQuery });
      if (!isCurrentDataSource()) {
        return {};
      }
      statsBody = statsRes as WlmStatsBody;
    } catch (e) {
      if (!isCurrentDataSource()) {
        return {};
      }
      console.warn('[LiveQueries] Failed to fetch WLM stats', e);
      setWlmGroupOptions((current) => (current.length === 0 ? current : []));
      return {};
    }

    const activeGroupIds = new Set<string>();

    // Sample WLM stats response:
    // {
    //   "_nodes": { "total": 2, "successful": 2, "failed": 0 },
    //   "cluster_name": "integTest",
    //   "tFvUEfRYTDq2LvVP52QKRg": {
    //     "workload_groups": {
    //       "DEFAULT_WORKLOAD_GROUP": {
    //         "total_completions": 318,
    //         "total_rejections": 0,
    //         "total_cancellations": 0
    //       }
    //     }
    //   },
    //   "kdQwbWg-RKmfaGf9K0uRFg": {
    //     "workload_groups": {
    //       "DEFAULT_WORKLOAD_GROUP": {
    //         "total_completions": 638,
    //         "total_rejections": 0,
    //         "total_cancellations": 0
    //       }
    //     }
    //   }
    // }
    for (const [key, maybeNode] of Object.entries(statsBody)) {
      // Skip metadata fields - only process actual node entries
      if (key === '_nodes' || key === 'cluster_name') continue;
      const nodeStats = maybeNode as WlmNodeStats;
      const workloadGroups = nodeStats.workload_groups ?? {};
      for (const [groupId] of Object.entries(workloadGroups)) {
        activeGroupIds.add(groupId);
      }
    }

    // fetch group NAMES only if plugin exists and version supported
    const idToNameMap: Record<string, string> = {};
    try {
      if (wlmAvailable && queryInsightWlmNavigationSupported) {
        const groupsRes = await core.http.get(API_ENDPOINTS.WLM_WORKLOAD_GROUP, {
          query: httpQuery,
        });
        if (!isCurrentDataSource()) {
          return {};
        }
        const details = ((groupsRes as { body?: { workload_groups?: WlmGroupDetail[] } }).body
          ?.workload_groups ??
          (groupsRes as { workload_groups?: WlmGroupDetail[] }).workload_groups ??
          []) as WlmGroupDetail[];

        for (const g of details) idToNameMap[g._id] = g.name;
      }
    } catch (e) {
      if (!isCurrentDataSource()) {
        return {};
      }
      console.warn('[LiveQueries] Failed to fetch workload groups', e);
    }

    if (!isCurrentDataSource()) {
      return {};
    }
    const options = queryInsightWlmNavigationSupported
      ? Array.from(activeGroupIds).map((id) => ({ id, name: idToNameMap[id] || id }))
      : [];
    // Keep the current array when the groups are unchanged. A new array would recreate the fetch
    // callbacks and rerun the fetch effect after every poll.
    setWlmGroupOptions((current) =>
      JSON.stringify(current) === JSON.stringify(options) ? current : options
    );
    return idToNameMap;
  }, [core.http, dataSourceId, wlmAvailable, queryInsightWlmNavigationSupported]);

  const liveQueries = query?.response?.live_queries ?? [];

  // User info columns are shown when the cluster version supports them (LiveQueryRecord carries
  // user info from 3.8; see the version-check effect) AND the security plugin is available
  // (the backend only fills these fields from the security plugin's user context). Not gated on
  // data presence: on a polled list, a data-presence heuristic would drop the columns on every
  // empty poll and re-add them (force-shown, churning saved prefs) on the next non-empty one,
  // so the columns would flicker and could never be toggled while idle.
  const userInfoSupported =
    userInfoVersionGate && securityProbed && securityStatus !== 'unavailable';

  const convertTime = (unixTime: number) => {
    const date = new Date(unixTime);
    const loc = date.toDateString().split(' ');
    return `${loc[1]} ${loc[2]}, ${loc[3]} @ ${date.toLocaleTimeString('en-US')}`;
  };

  // Finished queries come from the backend's finished-queries cache, which 3.7+ clusters have.
  const requestFinishedQueries =
    taskDetailSupported && showFinishedQueries && !finishedQueriesDenied;

  const fetchLiveQueries = useCallback(
    async (idToNameMapParam?: Record<string, string>) => {
      const requestDataSourceId = dataSourceId;
      if (requestDataSourceId !== selectedDataSourceId.current) {
        return;
      }
      const requestId = ++latestLiveQueryRequestId.current;
      const canApplyResponse = () =>
        requestId > latestAppliedLiveQueryRequestId.current &&
        requestDataSourceId === selectedDataSourceId.current;
      let retrieved: LiveSearchQueryResponse;
      try {
        retrieved = await retrieveLiveQueries(
          core,
          requestDataSourceId,
          wlmGroupId,
          requestFinishedQueries
        );
      } catch (error) {
        if (!canApplyResponse()) {
          return;
        }
        if (isForbiddenError(error)) {
          if (requestFinishedQueries) {
            // The backend reads finished queries as the caller and fails the whole request when
            // that permission is missing. Leave them out for this source. That changes the
            // request, so the fetch effect retries once for the live queries alone.
            setFinishedQueriesDeniedDataSourceId(requestDataSourceId);
            return;
          }
          latestAppliedLiveQueryRequestId.current = requestId;
          setAccessDenied(true);
          setQuery(null);
          setNodeCounts({});
          setIndexCounts({});
          setFinishedQueryStats({
            total_completions: 0,
            total_cancellations: 0,
            total_failures: 0,
          });
          // The access-denied view unmounts the table, which then stops pruning the selection.
          setSelectedItems([]);
          setSelectedTaskId(null);
          return;
        }
        throw error;
      }

      if (!canApplyResponse()) {
        return;
      }

      if (retrieved?.response?.live_queries) {
        latestAppliedLiveQueryRequestId.current = requestId;
        setAccessDenied(false);
        const mapFromOptions: Record<string, string> = Object.fromEntries(
          wlmGroupOptions.map((g) => [g.id, g.name])
        );
        const idToName = { ...mapFromOptions, ...(idToNameMapParam ?? {}) };

        const tempNodeCount: Record<string, number> = {};
        const indexCount: Record<string, number> = {};

        const parsed: LiveQueryRow[] = retrieved.response.live_queries.map((q) => {
          const desc = (q as any).coordinator_task?.description || (q as any).description || '';
          // A PPL row's coordinator is the PPL task, which is described by its query text
          // rather than by a search's indices and source.
          const querySource = liveQuerySource(q.coordinator_task?.action);
          const queryText = querySource === 'PPL' ? pplQueryText(desc) : undefined;
          const indexMatch = desc.match(/indices\[(.*?)\]/);
          const searchTypeMatch = desc.match(/search_type\[(.*?)\]/);
          const nodeId = (q as any).coordinator_task?.node_id || (q as any).node_id || '';

          const wlmDisplay =
            typeof q.wlm_group_id === 'string' && q.wlm_group_id.trim() !== ''
              ? (idToName[q.wlm_group_id] ?? q.wlm_group_id)
              : 'N/A';

          // Normalize measurements for both old and new API formats
          // For running queries, top-level totals may be 0 — sum from shard tasks instead
          const shards = (q as any).shard_tasks || [];
          const shardCpuTotal = shards.reduce((sum: number, s: any) => sum + (s.cpu_nanos || 0), 0);
          const shardMemTotal = shards.reduce(
            (sum: number, s: any) => sum + (s.memory_bytes || 0),
            0
          );
          const measurements = (q as any).measurements || {
            latency: { number: ((q as any).total_latency_millis || 0) * 1e6 },
            cpu: { number: (q as any).total_cpu_nanos || shardCpuTotal || 0 },
            memory: { number: (q as any).total_memory_bytes || shardMemTotal || 0 },
          };

          // A PPL row reads its indices from the query text and its searches; both are shown the
          // way a search's indices[...] are, so the same indices count once by index.
          const index = formatIndices(
            queryText !== undefined
              ? pplIndices(queryText, shards)
              : indexMatch
                ? indexMatch[1]
                : undefined
          );

          return {
            ...q,
            timestamp: (q as any).timestamp || (q as any).start_time,
            description: desc,
            node_id: nodeId,
            measurements,
            is_cancelled: (q as any).status === 'cancelled' || (q as any).is_cancelled === true,
            index,
            query_source: querySource,
            query_text: queryText,
            search_type: formatSearchType(
              searchTypeMatch ? searchTypeMatch[1] : (q as any).search_type
            ),
            coordinator_node: nodeId || EMPTY_VALUE,
            node_label: nodeId,
            wlm_group: wlmDisplay,
          };
        });

        setQuery({ ...retrieved, response: { live_queries: parsed } });

        // Merge finished queries if available. The backend applies the group to running queries
        // only, so finished ones are filtered here. The backend keeps only the 100 slowest
        // finished queries of the cluster, so a group can show fewer than it ran. A PPL query has
        // no group of its own and is kept when one of its searches ran in the group, as while it
        // was running.
        const finishedQueries = ((retrieved.response as any).finished_queries || []).filter(
          (fq: any) =>
            wlmGroupId === undefined ||
            fq.wlm_group_id === wlmGroupId ||
            (fq.child_searches?.searches ?? []).some((s: any) => s?.wlm_group_id === wlmGroupId)
        );
        if (showFinishedQueries && finishedQueries.length > 0) {
          let completions = 0;
          let cancellations = 0;
          let failures = 0;
          const finishedRows: LiveQueryRow[] = finishedQueries.map((fq: any) => {
            const wlmDisplay =
              typeof fq.wlm_group_id === 'string' && fq.wlm_group_id.trim() !== ''
                ? (idToName[fq.wlm_group_id] ?? fq.wlm_group_id)
                : 'N/A';
            // Keep the raw backend status in lowercase; getStatusLabel formats it for display.
            const status = String(fq.status || (fq.failed ? 'failed' : 'completed')).toLowerCase();
            if (status === 'failed') failures++;
            else if (status === 'cancelled') cancellations++;
            else completions++;
            return {
              ...fq,
              id: fq.id,
              timestamp: fq.timestamp,
              node_id: fq.node_id || '-',
              description: '',
              is_cancelled: fq.is_cancelled === true,
              measurements: {
                ...fq.measurements,
                // A finished entry is a Query Insights record, whose latency is in milliseconds.
                // Running queries' rows carry nanoseconds, which the table and the flyout read.
                latency: {
                  ...fq.measurements?.latency,
                  number: (fq.measurements?.latency?.number || 0) * 1e6,
                },
                cpu: fq.measurements?.cpu || { number: 0 },
                memory: fq.measurements?.memory || { number: 0 },
              },
              // The indices every search of the entry read, as its flyout shows them. A PPL query
              // that ran no search has none, so they're read from its text.
              index: formatIndices(
                fq.indices?.length
                  ? fq.indices
                  : fq.query_source === 'PPL' && typeof fq.query_text === 'string'
                    ? finishedPplIndices(fq.query_text)
                    : undefined
              ),
              query_source: fq.query_source || 'DSL',
              query_text: fq.query_source === 'PPL' ? fq.query_text : undefined,
              // A PPL query's entry carries its searches' search type. Its row showed no search
              // type while it ran, and its flyout leaves the search type out.
              search_type:
                fq.query_source === 'PPL' ? EMPTY_VALUE : formatSearchType(fq.search_type),
              coordinator_node: fq.node_id || EMPTY_VALUE,
              node_label: fq.node_id || '-',
              wlm_group: wlmDisplay,
              _finished: true,
              _topNId: fq.top_n_id,
              _status: status,
            };
          });
          setFinishedQueryStats({
            total_completions: completions,
            total_cancellations: cancellations + parsed.filter((p) => p.is_cancelled).length,
            total_failures: failures,
          });
          const allRows = [...parsed, ...finishedRows];
          setQuery({ ...retrieved, response: { live_queries: allRows } });
        } else {
          setFinishedQueryStats({
            total_completions: 0,
            total_cancellations: parsed.filter((p) => p.is_cancelled).length,
            total_failures: 0,
          });
        }

        parsed.forEach((liveQuery) => {
          const nodeId = liveQuery.node_id;
          tempNodeCount[nodeId] = (tempNodeCount[nodeId] || 0) + 1;
          const index = liveQuery.index;
          // A search over all indices has no index to count, so the chart can show its empty state.
          if (index && typeof index === 'string' && index !== EMPTY_VALUE) {
            indexCount[index] = (indexCount[index] || 0) + 1;
          }
        });

        const sortedNodes = Object.entries(tempNodeCount).sort(([, a], [, b]) => b - a);
        const nodeCount: Record<string, number> = {};
        let othersCount = 0;
        sortedNodes.forEach(([nodeId, count], i) => {
          if (i < TOP_N_DISPLAY_LIMIT) nodeCount[nodeId] = count;
          else othersCount += count;
        });
        if (othersCount > 0) nodeCount.others = othersCount;
        setNodeCounts(nodeCount);

        const sortedIndices = Object.entries(indexCount).sort(([, a], [, b]) => b - a);
        const topIndexCount: Record<string, number> = {};
        let indexOthersCount = 0;
        sortedIndices.forEach(([indexName, count], i) => {
          if (i < TOP_N_DISPLAY_LIMIT) topIndexCount[indexName] = count;
          else indexOthersCount += count;
        });
        if (indexOthersCount > 0) topIndexCount.others = indexOthersCount;
        setIndexCounts(topIndexCount);
      }
    },
    // deps for react-hooks/exhaustive-deps
    [core, dataSourceId, wlmGroupId, wlmGroupOptions, showFinishedQueries, requestFinishedQueries]
  );

  function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const timeoutId = setTimeout(() => reject(new Error('Timed out')), ms);
      promise
        .then((res) => {
          clearTimeout(timeoutId);
          resolve(res);
        })
        .catch((err) => {
          clearTimeout(timeoutId);
          reject(err);
        });
    });
  }

  const fetchLiveQueriesSafe = useCallback(async () => {
    const sourceId = dataSourceId;
    // WLM detection decides whether the group names load, so it is part of the request.
    const requestKey = JSON.stringify([
      wlmGroupId,
      requestFinishedQueries,
      queryInsightWlmNavigationSupported,
      wlmAvailable,
    ]);
    if (activeFetch.current?.sourceId === sourceId) {
      // Polls and re-renders repeat the in-flight request, so drop them. A call that asks for
      // different parameters, such as after a capability or toggle change, runs after it settles.
      if (activeFetch.current.requestKey !== requestKey) {
        followUpFetchPending.current = true;
      }
      return;
    }
    const token = ++nextFetchToken.current;
    activeFetch.current = { sourceId, requestKey, token };
    // This fetch uses the current parameters, so it covers any follow-up still pending.
    followUpFetchPending.current = false;
    try {
      let idToNameMap: Record<string, string> | undefined;
      if (queryInsightWlmNavigationSupported) {
        try {
          idToNameMap = await withTimeout(fetchActiveWlmGroups(), refreshInterval - 500);
        } catch (e) {
          console.warn('[LiveQueries] fetchActiveWlmGroups timed out or failed', e);
        }
      }
      try {
        await withTimeout(fetchLiveQueries(idToNameMap), refreshInterval - 500);
      } catch (e) {
        console.warn('[LiveQueries] fetchLiveQueries timed out or failed', e);
      }
    } finally {
      if (activeFetch.current?.token === token) {
        activeFetch.current = null;
        if (followUpFetchPending.current) {
          followUpFetchPending.current = false;
          // Rerun the fetch effect, which uses the then-current source and parameters and does
          // not fetch while access is denied.
          setFollowUpFetchCount((count) => count + 1);
        }
      }
    }
  }, [
    dataSourceId,
    refreshInterval,
    fetchActiveWlmGroups,
    fetchLiveQueries,
    queryInsightWlmNavigationSupported,
    wlmAvailable,
    wlmGroupId,
    requestFinishedQueries,
  ]);

  useEffect(() => {
    if (accessDenied) return;

    void fetchLiveQueriesSafe();

    if (!autoRefreshEnabled) return;
    const interval = setInterval(() => {
      void fetchLiveQueriesSafe();
    }, refreshInterval);

    return () => clearInterval(interval);
  }, [
    autoRefreshEnabled,
    accessDenied,
    refreshInterval,
    fetchLiveQueriesSafe,
    queryInsightWlmNavigationSupported,
    followUpFetchCount,
  ]);

  const [pagination, setPagination] = useState({ pageIndex: 0 });
  // Sort is kept in component state so it survives the periodic refreshes.
  const [tableSort, setTableSort] = useState<TableSort>(DEFAULT_TABLE_SORT);
  const tableSorting = useMemo(() => ({ sort: tableSort }), [tableSort]);
  const [searchQuery, setSearchQuery] = useState('');

  // --- Field definitions for DynamicSearchBar ---
  const searchFields = useMemo<FieldDef[]>(() => {
    const fields: FieldDef[] = [
      { label: 'Task ID', key: 'id', accessor: (q) => (q as any).id, type: 'string' },
      {
        label: 'Query Source',
        key: 'query_source',
        accessor: (q) => (q as unknown as LiveQueryRow).query_source,
        type: 'string',
      },
      { label: 'Index', key: 'index', accessor: (q) => (q as any).index, type: 'string' },
      {
        label: 'Search Type',
        key: 'search_type',
        accessor: (q) => (q as any).search_type,
        type: 'string',
      },
      {
        label: 'Coordinator Node',
        key: 'coordinator_node',
        accessor: (q) => (q as any).coordinator_node,
        type: 'string',
      },
      {
        label: 'Latency',
        key: 'latency',
        accessor: (q) => {
          const val = (q as any).measurements?.latency?.number;
          return val != null ? val / 1e9 : undefined;
        },
        type: 'number',
        unit: 's',
      },
      {
        label: 'CPU',
        key: 'cpu',
        accessor: (q) => {
          const val = (q as any).measurements?.cpu?.number;
          return val != null ? val / 1e9 : undefined;
        },
        type: 'number',
        unit: 's',
      },
      {
        label: 'Memory',
        key: 'memory',
        accessor: (q) => (q as any).measurements?.memory?.number,
        type: 'number',
        unit: 'B',
        // In the units the column shows, such as 40GB; a bare number is bytes.
        parse: parseBytes,
      },
      {
        label: 'Status',
        key: 'status',
        accessor: (q) => getStatusLabel(q),
        type: 'string',
      },
      {
        label: 'WLM Group',
        key: 'wlm_group',
        accessor: (q) => (q as any).wlm_group,
        type: 'string',
      },
    ];
    if (userInfoSupported) {
      fields.push(
        {
          label: 'Username',
          key: 'username',
          accessor: (q) => (q as any).username,
          type: 'string',
        },
        {
          label: 'User Roles',
          key: 'user_roles',
          accessor: (q) => (q as any).user_roles,
          type: 'array',
        },
        {
          label: 'Backend Roles',
          key: 'backend_roles',
          accessor: (q) => (q as any).backend_roles,
          type: 'array',
        }
      );
    }
    return fields;
  }, [userInfoSupported]);

  const fieldMap = useMemo(() => {
    const map = new Map<string, FieldDef>();
    searchFields.forEach((f) => {
      map.set(f.key.toLowerCase(), f);
      map.set(f.label.toLowerCase(), f);
    });
    return map;
  }, [searchFields]);

  // --- Column visibility ---
  const columnDefs = useMemo<ColumnDef[]>(() => {
    const defs: ColumnDef[] = [
      { id: 'timestamp', label: 'Timestamp' },
      { id: 'task_id', label: 'Task ID', pinned: true },
      { id: 'query_source', label: 'Query Source' },
      { id: 'index', label: 'Index' },
      { id: 'coordinator_node', label: 'Coordinator Node', defaultVisible: false },
      { id: 'time_elapsed', label: 'Time Elapsed' },
      { id: 'cpu_usage', label: 'CPU Usage' },
      { id: 'memory_usage', label: 'Memory Usage' },
      { id: 'search_type', label: 'Search Type', defaultVisible: false },
    ];
    // Keep this order matching the rendered table below: search_type, user info, status, WLM.
    if (userInfoSupported) {
      defs.push(
        { id: 'username', label: USERNAME },
        { id: 'user_roles', label: USER_ROLES },
        { id: 'backend_roles', label: BACKEND_ROLES }
      );
    }
    defs.push({ id: 'status', label: 'Status' });
    if (queryInsightWlmNavigationSupported) {
      defs.push({ id: 'wlm_group', label: 'WLM Group' });
    }
    defs.push({ id: 'actions', label: 'Actions', pinned: true });
    return defs;
  }, [queryInsightWlmNavigationSupported, userInfoSupported]);

  const {
    visibleColumnIds,
    isColumnVisible,
    toggleColumn,
    showAll,
    hideAll,
    columns: columnDefsForPopover,
  } = useColumnVisibility({
    storageKey: 'queryInsights_live_visibleColumns',
    columns: columnDefs,
  });

  // Filter live queries based on the dynamic search expression
  const filteredQueries = useMemo(() => {
    if (!searchQuery.trim()) return liveQueries;
    const parsed = parseExpression(searchQuery);
    return liveQueries.filter((q) =>
      evaluateExpression(q as unknown as SearchQueryRecord, parsed, fieldMap)
    );
  }, [liveQueries, searchQuery, fieldMap]);

  const formatTime = (seconds: number): string => {
    if (isNaN(seconds) || seconds == null) return '-';
    if (seconds < 1e-3) return `${(seconds * 1e6).toFixed(2)} µs`;
    if (seconds < 1) return `${(seconds * 1e3).toFixed(2)} ms`;

    const duration = Duration.fromObject({ seconds }).shiftTo(
      'days',
      'hours',
      'minutes',
      'seconds'
    );
    const parts = [];

    if (duration.days) parts.push(`${duration.days} d`);
    if (duration.hours) parts.push(`${duration.hours} h`);
    if (duration.minutes) parts.push(`${duration.minutes} m`);
    if (duration.seconds) parts.push(`${duration.seconds.toFixed(2)} s`);

    return parts.join(' ');
  };

  const formatMemory = (bytes: number): string => {
    return filesize(bytes, { base: 2, standard: 'jedec' });
  };

  const chartOptions = [
    { id: 'donut', label: 'Donut', iconType: 'visPie' },
    { id: 'bar', label: 'Bar', iconType: 'visBarHorizontal' },
  ];

  const [selectedChartIdByIndex, setSelectedChartIdByIndex] = useState('donut');
  const [selectedChartIdByNode, setSelectedChartIdByNode] = useState('donut');

  const onChartChangeByIndex = (optionId: string) => {
    setSelectedChartIdByIndex(optionId);
  };

  const onChartChangeByNode = (optionId: string) => {
    setSelectedChartIdByNode(optionId);
  };

  const [selectedItems, setSelectedItems] = useState<any[]>([]);

  const selection = {
    selectable: (item: any) => item.is_cancelled !== true && !item._finished,
    onSelectionChange: (selected: any[]) => {
      setSelectedItems(selected);
    },
  };

  const Legend = ({ data }: { data: Record<string, number> }) => (
    <EuiFlexGroup direction="row" wrap responsive={false} gutterSize="s">
      {Object.entries(data).map(([label, value], idx) => (
        <EuiFlexItem key={label} grow={false}>
          <EuiText size="xs">
            <span
              style={{
                display: 'inline-block',
                width: 12,
                height: 12,
                backgroundColor: CHART_COLORS[idx % CHART_COLORS.length],
                marginRight: 6,
              }}
            />
            {label}: {value}
          </EuiText>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );

  const metrics = React.useMemo(() => {
    if (!query || !query.response?.live_queries?.length) return null;

    const queries = query.response.live_queries.filter(
      (q) => !(q as any)._finished && !q.is_cancelled
    );

    if (queries.length === 0) return null;

    const activeQueries = queries.length;
    let totalLatency = 0;
    let totalCPU = 0;
    let totalMemory = 0;
    let longestLatency = 0;
    let longestQueryId = '';

    queries.forEach((q) => {
      const latency = q.measurements?.latency?.number ?? 0;
      const cpu = q.measurements?.cpu?.number ?? 0;
      const memory = q.measurements?.memory?.number ?? 0;

      totalLatency += latency;
      totalCPU += cpu;
      totalMemory += memory;

      if (latency > longestLatency) {
        longestLatency = latency;
        longestQueryId = q.id;
      }
    });

    return {
      activeQueries,
      avgElapsedSec: totalLatency / activeQueries / 1000000000,
      longestElapsedSec: longestLatency / 1000000000,
      longestQueryId,
      totalCPUSec: totalCPU / 1000000000,
      totalMemoryBytes: totalMemory,
    };
  }, [query]);

  const getReactVisChartData = (counts: Record<string, number>) => {
    return Object.entries(counts).map(([label, value], index) => ({
      x: value, // value for horizontal bar
      y: label, // category
      angle: value,
      label,
      color: CHART_COLORS[index % CHART_COLORS.length],
    }));
  };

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
        // The picker writes the reported data source to the URL before calling this. When it is
        // the one this page already shows, only the URL was behind, so keep the live queries and
        // reload only Top N, which reads the URL.
        if ((getDataSourceFromUrl().id ?? '') === (selectedDataSourceId.current ?? '')) {
          void onDataSourceChange?.();
          return;
        }
        invalidatePendingLiveQueryResponses();
        // Workload group ids belong to one cluster, so another source is not filtered by them.
        clearWlmGroupFilter();
        setAccessDenied(false);
        setFinishedQueriesDeniedDataSourceId(undefined);
        setSelectedItems([]);
        setSelectedTaskId(null);
        setQuery(null);
        setNodeCounts({});
        setIndexCounts({});
        setFinishedQueryStats({
          total_completions: 0,
          total_cancellations: 0,
          total_failures: 0,
        });
        void onDataSourceChange?.();
      }}
      dataSourcePickerReadOnly={false}
    />
  );

  if (accessDenied) {
    return (
      <div>
        {dataSourceMenu}
        <EuiSpacer size="m" />
        <QueryInsightsAccessDenied dataTestSubj="liveQueriesAccessDenied" />
      </div>
    );
  }

  return (
    <div>
      {dataSourceMenu}
      <EuiSpacer size="m" />
      <EuiFlexGroup alignItems="flexStart" gutterSize="m">
        <EuiFlexItem grow>
          <DynamicSearchBar
            fields={searchFields}
            queries={liveQueries as unknown as SearchQueryRecord[]}
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="e.g. latency >= 1 AND status = Running"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup
            alignItems="center"
            gutterSize="s"
            responsive={false}
            style={{ minHeight: 40 }}
          >
            <EuiFlexItem grow={false}>
              <ColumnVisibilityPopover
                columns={columnDefsForPopover}
                visibleColumnIds={visibleColumnIds}
                onToggleColumn={toggleColumn}
                onShowAll={showAll}
                onHideAll={hideAll}
              />
            </EuiFlexItem>
            {taskDetailSupported && (
              <EuiFlexItem grow={false}>
                <EuiSwitch
                  label={<span style={{ fontSize: '16px' }}>Show finished queries</span>}
                  checked={showFinishedQueries}
                  onChange={(e) => {
                    // Toggling asks for finished queries again, in case access was granted.
                    setFinishedQueriesDeniedDataSourceId(undefined);
                    setShowFinishedQueries(e.target.checked);
                  }}
                  data-test-subj="live-queries-show-finished-toggle"
                />
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false}>
              <EuiSwitch
                label={<span style={{ fontSize: '16px' }}>Auto-refresh</span>}
                checked={autoRefreshEnabled}
                onChange={(e) => setAutoRefreshEnabled(e.target.checked)}
                data-test-subj="live-queries-autorefresh-toggle"
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiSelect
                value={String(refreshInterval)}
                onChange={(e) => setRefreshInterval(parseInt(e.target.value, 10))}
                options={REFRESH_INTERVAL_OPTIONS}
                disabled={!autoRefreshEnabled}
                data-test-subj="live-queries-refresh-interval"
                style={{ minWidth: 140 }}
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                iconType="refresh"
                onClick={async () => {
                  await fetchLiveQueriesSafe();
                }}
                data-test-subj="live-queries-refresh-button"
              >
                Refresh
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {/* The group scopes the stats as well as the table, so it is shown above both. */}
      {wlmGroupId !== undefined && (
        <>
          <EuiBadge
            color="hollow"
            iconType="cross"
            iconSide="right"
            iconOnClick={clearWlmGroupFilter}
            iconOnClickAriaLabel="Remove WLM group filter"
            data-test-subj="live-queries-wlm-group-filter"
          >
            WLM group: {wlmIdToNameMap[wlmGroupId] ?? wlmGroupId}
          </EuiBadge>
          <EuiSpacer size="m" />
        </>
      )}
      {taskDetailSupported && showFinishedQueries && finishedQueriesDenied && (
        <>
          {/* eslint-disable-next-line @elastic/eui/callout-announce-on-mount -- not an OUI prop */}
          <EuiCallOut
            title={QUERY_INSIGHTS_FINISHED_QUERIES_ACCESS_DENIED_TITLE}
            color="warning"
            iconType="alert"
            size="s"
            data-test-subj="liveQueriesFinishedQueriesAccessDenied"
          >
            <p>{QUERY_INSIGHTS_FINISHED_QUERIES_ACCESS_DENIED_DESCRIPTION}</p>
          </EuiCallOut>
          <EuiSpacer size="m" />
        </>
      )}

      <EuiPanel>
        <EuiAccordion
          id="live-queries-visualizations"
          buttonContent={
            <EuiTitle size="s">
              <h3>Stats & Visualizations</h3>
            </EuiTitle>
          }
          initialIsOpen={true}
        >
          <EuiSpacer size="m" />
          <EuiFlexGroup>
            {/* Active Queries */}
            <EuiFlexItem>
              <EuiPanel paddingSize="m" data-test-subj="panel-active-queries">
                <EuiFlexItem>
                  <EuiTextAlign textAlign="center">
                    <EuiText size="s">
                      <p>Active queries</p>
                    </EuiText>
                    <EuiTitle size="l">
                      <h2>
                        <b>{metrics?.activeQueries ?? 0}</b>
                      </h2>
                    </EuiTitle>
                    <EuiIcon type="visGauge" aria-hidden={true} />
                  </EuiTextAlign>
                </EuiFlexItem>
              </EuiPanel>
            </EuiFlexItem>

            {/* Avg. elapsed time */}
            <EuiFlexItem>
              <EuiPanel paddingSize="m" data-test-subj="panel-avg-elapsed-time">
                <EuiFlexItem>
                  <EuiTextAlign textAlign="center">
                    <EuiText size="s">
                      <p>Avg. elapsed time</p>
                    </EuiText>
                    <EuiTitle size="l">
                      <h2>
                        <b>{metrics ? formatTime(metrics.avgElapsedSec) : 0}</b>
                      </h2>
                    </EuiTitle>
                    <EuiText size="s">
                      <p>(Avg. across {metrics?.activeQueries ?? 0} active queries)</p>
                    </EuiText>
                  </EuiTextAlign>
                </EuiFlexItem>
              </EuiPanel>
            </EuiFlexItem>

            {/* Longest running query */}
            <EuiFlexItem>
              <EuiPanel paddingSize="m" data-test-subj="panel-longest-query">
                <EuiFlexItem>
                  <EuiTextAlign textAlign="center">
                    <EuiText size="s">
                      <p>Longest running query</p>
                    </EuiText>
                    <EuiTitle size="l">
                      <h2>
                        <b>{metrics ? formatTime(metrics.longestElapsedSec) : 0}</b>
                      </h2>
                    </EuiTitle>
                    {metrics?.longestQueryId && (
                      <EuiText size="s">
                        <p>
                          ID:{' '}
                          {taskDetailSupported ? (
                            <EuiLink onClick={() => setSelectedTaskId(metrics.longestQueryId)}>
                              {metrics.longestQueryId}
                            </EuiLink>
                          ) : (
                            metrics.longestQueryId
                          )}
                        </p>
                      </EuiText>
                    )}
                  </EuiTextAlign>
                </EuiFlexItem>
              </EuiPanel>
            </EuiFlexItem>

            {/* Total CPU usage */}
            <EuiFlexItem>
              <EuiPanel paddingSize="m" data-test-subj="panel-total-cpu">
                <EuiFlexItem>
                  <EuiTextAlign textAlign="center">
                    <EuiText size="s">
                      <p>Total CPU usage</p>
                    </EuiText>
                    <EuiTitle size="l">
                      <h2>
                        <b>{metrics ? formatTime(metrics.totalCPUSec) : 0}</b>
                      </h2>
                    </EuiTitle>
                    <EuiText size="s">
                      <p>(Sum across {metrics?.activeQueries ?? 0} active queries)</p>
                    </EuiText>
                  </EuiTextAlign>
                </EuiFlexItem>
              </EuiPanel>
            </EuiFlexItem>

            {/* Total memory usage */}
            <EuiFlexItem>
              <EuiPanel paddingSize="m" data-test-subj="panel-total-memory">
                <EuiFlexItem>
                  <EuiTextAlign textAlign="center">
                    <EuiText size="s">
                      <p>Total memory usage</p>
                    </EuiText>
                    <EuiTitle size="l">
                      <h2>
                        <b>{metrics ? formatMemory(metrics.totalMemoryBytes) : 0}</b>
                      </h2>
                    </EuiTitle>
                    <EuiText size="s">
                      <p>(Sum across {metrics?.activeQueries ?? 0} active queries)</p>
                    </EuiText>
                  </EuiTextAlign>
                </EuiFlexItem>
              </EuiPanel>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiFlexGroup>
            {/* Queries by Node */}
            <EuiFlexItem>
              <EuiPanel paddingSize="m">
                <EuiFlexGroup justifyContent="spaceBetween" alignItems="center">
                  <EuiTitle size="xs">
                    <p>Active Queries by Node</p>
                  </EuiTitle>
                  <EuiButtonGroup
                    legend="Chart Type"
                    options={chartOptions}
                    idSelected={selectedChartIdByNode}
                    onChange={onChartChangeByNode}
                    color="primary"
                  />
                </EuiFlexGroup>
                <EuiSpacer size="l" />
                {Object.keys(nodeCounts).length > 0 ? (
                  selectedChartIdByNode === 'donut' ? (
                    <>
                      <RadialChart
                        data={getReactVisChartData(nodeCounts)}
                        width={300}
                        height={300}
                        innerRadius={80}
                        radius={140}
                        colorType="literal"
                        data-test-subj="chart-node-donut"
                      />
                      <EuiSpacer size="s" />
                      <Legend data={nodeCounts} />
                    </>
                  ) : (
                    <XYPlot
                      yType="ordinal"
                      width={400}
                      height={300}
                      margin={{ left: 180 }}
                      colorType="literal"
                      data-test-subj="chart-node-bar"
                    >
                      <HorizontalGridLines />
                      <XAxis />
                      <YAxis />
                      <HorizontalBarSeries
                        data={getReactVisChartData(nodeCounts)}
                        getColor={(d) => d.color}
                      />
                    </XYPlot>
                  )
                ) : (
                  <EuiTextAlign textAlign="center">
                    <EuiSpacer size="xl" />
                    <EuiIcon type="visPie" size="xxl" color="subdued" aria-hidden={true} />
                    <EuiSpacer size="s" />
                    <EuiTitle size="s">
                      <h3>No Visualization Available</h3>
                    </EuiTitle>
                    <EuiText color="subdued" size="s">
                      <p>No active queries to display</p>
                    </EuiText>
                    <EuiSpacer size="xl" />
                  </EuiTextAlign>
                )}
              </EuiPanel>
            </EuiFlexItem>

            {/* Queries by Index */}
            <EuiFlexItem>
              <EuiPanel paddingSize="m">
                <EuiFlexGroup justifyContent="spaceBetween" alignItems="center">
                  <EuiTitle size="xs">
                    <p>Active Queries by Index</p>
                  </EuiTitle>
                  <EuiButtonGroup
                    legend="Chart Type"
                    options={chartOptions}
                    idSelected={selectedChartIdByIndex}
                    onChange={onChartChangeByIndex}
                    color="primary"
                  />
                </EuiFlexGroup>
                <EuiSpacer size="l" />
                {Object.keys(indexCounts).length > 0 ? (
                  selectedChartIdByIndex === 'donut' ? (
                    <>
                      <RadialChart
                        data={getReactVisChartData(indexCounts)}
                        width={300}
                        height={300}
                        innerRadius={80}
                        radius={140}
                        colorType="literal"
                        data-test-subj="chart-index-donut"
                      />
                      <EuiSpacer size="s" />
                      <Legend data={indexCounts} />
                    </>
                  ) : (
                    <XYPlot
                      yType="ordinal"
                      width={500}
                      height={300}
                      margin={{ left: 180 }}
                      data-test-subj="chart-index-bar"
                    >
                      <HorizontalGridLines />
                      <XAxis />
                      <YAxis />
                      <HorizontalBarSeries
                        data={getReactVisChartData(indexCounts)}
                        colorType="literal"
                        getColor={(d) => d.color}
                      />
                    </XYPlot>
                  )
                ) : (
                  <EuiTextAlign textAlign="center">
                    <EuiSpacer size="xl" />
                    <EuiIcon type="visPie" size="xxl" color="subdued" aria-hidden={true} />
                    <EuiSpacer size="s" />
                    <EuiTitle size="s">
                      <h3>No Visualization Available</h3>
                    </EuiTitle>
                    <EuiText color="subdued" size="s">
                      <p>No index data to display</p>
                    </EuiText>
                    <EuiSpacer size="xl" />
                  </EuiTextAlign>
                )}
              </EuiPanel>
            </EuiFlexItem>
          </EuiFlexGroup>
          {/* Without finished queries these totals would read 0, so hide them. */}
          {taskDetailSupported && showFinishedQueries && !finishedQueriesDenied && (
            <EuiFlexGroup>
              {/* Finished Query Stats Panels */}
              <EuiFlexItem>
                <EuiPanel paddingSize="m">
                  <EuiTextAlign textAlign="center">
                    <EuiText size="s">
                      <p>Total completions</p>
                    </EuiText>
                    <EuiTitle size="l">
                      <h2>{finishedQueryStats.total_completions}</h2>
                    </EuiTitle>
                  </EuiTextAlign>
                </EuiPanel>
              </EuiFlexItem>

              <EuiFlexItem>
                <EuiPanel paddingSize="m">
                  <EuiTextAlign textAlign="center">
                    <EuiText size="s">
                      <p>Total cancellations</p>
                    </EuiText>
                    <EuiTitle size="l">
                      <h2>{finishedQueryStats.total_cancellations}</h2>
                    </EuiTitle>
                  </EuiTextAlign>
                </EuiPanel>
              </EuiFlexItem>

              <EuiFlexItem>
                <EuiPanel paddingSize="m">
                  <EuiTextAlign textAlign="center">
                    <EuiText size="s">
                      <p>Total failures</p>
                    </EuiText>
                    <EuiTitle size="l">
                      <h2>{finishedQueryStats.total_failures}</h2>
                    </EuiTitle>
                  </EuiTextAlign>
                </EuiPanel>
              </EuiFlexItem>
            </EuiFlexGroup>
          )}
        </EuiAccordion>
      </EuiPanel>

      <EuiSpacer size="m" />
      <EuiPanel paddingSize="m">
        {selectedItems.length > 0 && (
          <>
            <EuiFlexGroup alignItems="center" gutterSize="m">
              <EuiFlexItem grow={false}>
                <EuiButton
                  color="danger"
                  iconType="trash"
                  onClick={async () => {
                    const httpClient = dataSource?.id
                      ? depsStart.data.dataSources.get(dataSource.id)
                      : core.http;

                    await Promise.allSettled(
                      selectedItems.map((item) =>
                        httpClient.post(API_ENDPOINTS.CANCEL_TASK(item.id)).then(
                          () => ({ status: 'fulfilled', id: item.id }),
                          (err: any) => ({ status: 'rejected', id: item.id, error: err })
                        )
                      )
                    );
                    setSelectedItems([]);
                  }}
                >
                  Cancel {selectedItems.length} {selectedItems.length !== 1 ? 'queries' : 'query'}
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="m" />
          </>
        )}
        <EuiInMemoryTable
          items={filteredQueries}
          columns={(() => {
            const allColumns = [
              ...(isColumnVisible('timestamp')
                ? [
                    {
                      name: 'Timestamp',
                      render: (item: any) => convertTime(item.timestamp),
                      sortable: (item: any) => item.timestamp,
                    },
                  ]
                : []),
              ...(isColumnVisible('task_id')
                ? [
                    {
                      field: 'id',
                      name: 'Task ID',
                      sortable: true,
                      render: taskDetailSupported
                        ? (id: string) => (
                            <EuiLink onClick={() => setSelectedTaskId(id)}>{id}</EuiLink>
                          )
                        : undefined,
                    },
                  ]
                : []),
              ...(isColumnVisible('query_source')
                ? [
                    {
                      field: 'query_source',
                      name: 'Query source',
                      sortable: true,
                      render: (source: string, item: LiveQueryRaw) => {
                        const queryText = (item as LiveQueryRow).query_text;
                        const badge = (
                          <EuiBadge color={QUERY_SOURCE_BADGE_COLORS[source] ?? 'hollow'}>
                            {source}
                          </EuiBadge>
                        );
                        return queryText ? (
                          <EuiToolTip content={queryText}>{badge}</EuiToolTip>
                        ) : (
                          badge
                        );
                      },
                    },
                  ]
                : []),
              ...(isColumnVisible('index')
                ? [
                    {
                      field: 'index',
                      name: 'Index',
                      sortable: (item: any) => sortValueOrUndefined(item.index),
                    },
                  ]
                : []),
              ...(isColumnVisible('coordinator_node')
                ? [
                    {
                      field: 'coordinator_node',
                      name: 'Coordinator node',
                      sortable: (item: any) => sortValueOrUndefined(item.coordinator_node),
                    },
                  ]
                : []),
              ...(isColumnVisible('time_elapsed')
                ? [
                    {
                      name: 'Time elapsed',
                      render: (item: any) => formatTime(item.measurements?.latency?.number / 1e9),
                      sortable: (item: any) => item.measurements?.latency?.number,
                    },
                  ]
                : []),
              ...(isColumnVisible('cpu_usage')
                ? [
                    {
                      name: 'CPU usage',
                      render: (item: any) => formatTime(item.measurements?.cpu?.number / 1e9),
                      sortable: (item: any) => item.measurements?.cpu?.number,
                    },
                  ]
                : []),
              ...(isColumnVisible('memory_usage')
                ? [
                    {
                      name: 'Memory usage',
                      render: (item: any) => formatMemory(item.measurements?.memory?.number),
                      sortable: (item: any) => item.measurements?.memory?.number,
                    },
                  ]
                : []),
              ...(isColumnVisible('search_type')
                ? [
                    {
                      field: 'search_type',
                      name: 'Search type',
                      sortable: (item: any) => sortValueOrUndefined(item.search_type),
                    },
                  ]
                : []),
              ...(userInfoSupported && isColumnVisible('username')
                ? [
                    {
                      field: 'username',
                      name: USERNAME,
                      render: (username: string) => username || '-',
                      // Empty usernames sort last in both directions.
                      sortable: (item: any) =>
                        item.username ? String(item.username).toLowerCase() : undefined,
                    },
                  ]
                : []),
              ...(userInfoSupported && isColumnVisible('user_roles')
                ? [
                    {
                      field: 'user_roles',
                      name: USER_ROLES,
                      render: (roles: string[]) => roles?.join(', ') || '-',
                    },
                  ]
                : []),
              ...(userInfoSupported && isColumnVisible('backend_roles')
                ? [
                    {
                      field: 'backend_roles',
                      name: BACKEND_ROLES,
                      render: (roles: string[]) => roles?.join(', ') || '-',
                    },
                  ]
                : []),
              ...(isColumnVisible('status')
                ? [
                    {
                      name: 'Status',
                      // Finished statuses come from the backend in lowercase (e.g. 'completed'),
                      // so sort on the lowercase label to order live and finished rows together.
                      sortable: (item: any) => getStatusLabel(item).toLowerCase(),
                      render: (item: any) => {
                        const label = getStatusLabel(item);
                        if (item._finished) {
                          const status = label.toLowerCase();
                          const isError =
                            item.is_cancelled === true ||
                            status === 'failed' ||
                            status === 'cancelled';
                          return (
                            <EuiBadge color={isError ? 'danger' : 'success'}>{label}</EuiBadge>
                          );
                        }
                        return (
                          <EuiBadge color={label === 'Cancelled' ? 'danger' : 'primary'}>
                            {label}
                          </EuiBadge>
                        );
                      },
                    },
                  ]
                : []),
              ...(queryInsightWlmNavigationSupported && isColumnVisible('wlm_group')
                ? [
                    {
                      name: 'WLM Group',
                      // Sort by the displayed group name; 'N/A' sorts last.
                      sortable: (item: any) => {
                        if (!item.wlm_group || item.wlm_group === 'N/A') return undefined;
                        const groupName = wlmIdToNameMap[item.wlm_group] ?? item.wlm_group;
                        return String(groupName).toLowerCase();
                      },
                      render: (item: any) => {
                        if (!item.wlm_group || item.wlm_group === 'N/A') {
                          return 'N/A';
                        }

                        const displayName = wlmIdToNameMap[item.wlm_group] ?? item.wlm_group;

                        if (wlmAvailable) {
                          return (
                            <EuiLink
                              onClick={() => {
                                const dsParam = `&dataSourceId=${dataSource?.id || ''}`;
                                core.application.navigateToApp('workloadManagement', {
                                  path: `#/wlm-details?name=${encodeURIComponent(
                                    displayName
                                  )}${dsParam}`,
                                });
                              }}
                              color="primary"
                            >
                              {displayName} <EuiIcon type="popout" size="s" aria-hidden={true} />
                            </EuiLink>
                          );
                        }

                        // Plugin not available → simple text
                        return <span>{displayName}</span>;
                      },
                    },
                  ]
                : []),
              // Actions column always last
              ...(isColumnVisible('actions')
                ? [
                    {
                      name: 'Actions',
                      actions: [
                        {
                          name: 'Cancel',
                          description: 'Cancel this query',
                          icon: 'trash',
                          color: 'danger',
                          type: 'icon',
                          available: (item: any) =>
                            item.is_cancelled !== true && !(item as any)._finished,
                          onClick: async (item: any) => {
                            try {
                              const httpClient = dataSource?.id
                                ? depsStart.data.dataSources.get(dataSource.id)
                                : core.http;

                              await httpClient.post(API_ENDPOINTS.CANCEL_TASK(item.id));
                              await new Promise((r) => setTimeout(r, 300));
                            } catch (err) {
                              console.error('Failed to cancel task', err);
                              notifyCancelTaskFailure(core.notifications, err);
                            }
                            // Refresh either way. A failed cancel often means the task already finished.
                            await fetchLiveQueries();
                          },
                        },
                      ],
                    },
                  ]
                : []),
            ];
            return allColumns;
          })()}
          selection={selection}
          sorting={tableSorting}
          allowNeutralSort={false}
          pagination={{
            pageIndex: pagination.pageIndex,
            pageSize: 10,
            pageSizeOptions: [10, 20, 50],
          }}
          onTableChange={(e: {
            page?: { index: number };
            sort?: { field: string | number | symbol; direction: 'asc' | 'desc' };
          }) => {
            // Clicking a column header reports page index 0, so a new sort starts on page 1.
            setPagination({ pageIndex: e.page?.index ?? 0 });
            const nextSort = e.sort;
            if (nextSort?.field && nextSort.direction) {
              const field = String(nextSort.field);
              const direction = nextSort.direction;
              setTableSort((prev) =>
                prev.field === field && prev.direction === direction ? prev : { field, direction }
              );
            }
          }}
          itemId={(row) => `${row.id}-${row.timestamp}`}
          loading={!query}
        />
      </EuiPanel>

      {/* Task Detail Flyout */}
      {taskDetailSupported &&
        selectedTaskId &&
        (() => {
          const flyoutQueries = query?.response?.live_queries || [];
          const selectedItem = flyoutQueries.find((q) => q.id === selectedTaskId);
          if (!selectedItem) return null;
          // An entry of the finished queries cache, rather than a running query.
          const finished = (selectedItem as any)._finished === true;
          // Build a RichLiveQueryRecord-compatible object from the row
          const richTask = {
            id: selectedItem.id,
            status: finished
              ? (selectedItem as any)._status || 'completed'
              : selectedItem.is_cancelled
                ? 'cancelled'
                : 'running',
            start_time: selectedItem.timestamp || (selectedItem as any).start_time,
            wlm_group_id: selectedItem.wlm_group_id,
            total_latency_millis: (selectedItem.measurements?.latency?.number || 0) / 1e6,
            total_cpu_nanos: selectedItem.measurements?.cpu?.number || 0,
            total_memory_bytes: selectedItem.measurements?.memory?.number || 0,
            coordinator_task: (selectedItem as any).coordinator_task || null,
            shard_tasks: (selectedItem as any).shard_tasks || [],
            // User identity (populated on 3.8+ clusters); carried through so the flyout
            // can render Username / User Roles / Backend Roles when userInfoSupported.
            username: (selectedItem as any).username,
            user_roles: (selectedItem as any).user_roles,
            backend_roles: (selectedItem as any).backend_roles,
            _topNId: (selectedItem as any)._topNId,
            // A query being cancelled is 'cancelled' too, but it's still running.
            _finished: finished,
            _querySource: (selectedItem as LiveQueryRow).query_source,
            _queryText: (selectedItem as LiveQueryRow).query_text,
            // Direct fields for finished queries
            _indices: (selectedItem as any).indices?.join(', ') || selectedItem.index,
            _searchType: (selectedItem as any).search_type || selectedItem.search_type,
            _nodeId: (selectedItem as any).node_id || selectedItem.coordinator_node,
            _totalShards: (selectedItem as any).total_shards,
            _source: (selectedItem as any).source,
            _sourceTruncated: (selectedItem as any).source_truncated === true,
            _taskResourceUsages: (selectedItem as any).task_resource_usages,
            finished_searches: selectedItem.finished_searches,
          };
          return (
            <TaskDetailFlyout
              task={richTask as any}
              childSearches={(selectedItem as any).child_searches}
              userInfoSupported={userInfoSupported}
              onClose={() => setSelectedTaskId(null)}
              onRefresh={async () => {
                await fetchLiveQueries();
              }}
              onKillQuery={
                richTask.status === 'running'
                  ? async () => {
                      try {
                        await core.http.post(API_ENDPOINTS.CANCEL_TASK(selectedTaskId));
                      } catch (e) {
                        console.error('Failed to cancel task:', e);
                        notifyCancelTaskFailure(core.notifications, e);
                      }
                      await fetchLiveQueries();
                    }
                  : undefined
              }
              onViewTopN={
                richTask._topNId || richTask.status !== 'running'
                  ? (_topNId) => {
                      const id = richTask._topNId || selectedTaskId;
                      const now = new Date().toISOString();
                      const from = new Date(Date.now() - 60 * 60 * 1000).toISOString();
                      history.push(
                        `/query-details?from=${encodeURIComponent(from)}&to=${encodeURIComponent(
                          now
                        )}&id=${encodeURIComponent(id)}&verbose=true`
                      );
                    }
                  : undefined
              }
            />
          );
        })()}
    </div>
  );
};
