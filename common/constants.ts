/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

export const TIMESTAMP = 'Timestamp';
export const TYPE = 'Type';
export const ID = 'Id';
export const QUERY_COUNT = 'Query Count';
export const LATENCY = 'Latency';
export const CPU_TIME = 'CPU Time';
export const MEMORY_USAGE = 'Memory Usage';
export const INDICES = 'Indices';
export const SEARCH_TYPE = 'Search Type';
export const NODE_ID = 'Coordinator Node ID';
export const TOTAL_SHARDS = 'Total Shards';
export const WLM_GROUP = 'WLM Group';
// Column header / search fieldMap key (UI). Same string as the wire key OPAQUE_ID_LABEL_KEY
// below by coincidence — they're independent and can change separately.
export const OPAQUE_ID = 'X-Opaque-Id';
export const USERNAME = 'Username';
export const USER_ROLES = 'User Roles';
export const BACKEND_ROLES = 'Backend Roles';
export const GROUP_BY = 'Group by';
export const QUERY_GROUP_HASHCODE = 'Query Group Hashcode';
export const AVERAGE_LATENCY = 'Average Latency';
export const AVERAGE_CPU_TIME = 'Average CPU Time';
export const AVERAGE_MEMORY_USAGE = 'Average Memory Usage';

export const MetricType = {
  LATENCY: 'latency',
  CPU: 'cpu',
  MEMORY: 'memory',
};
export const METRIC_TYPES_TEXT = [
  { value: MetricType.LATENCY, text: 'Latency' },
  { value: MetricType.CPU, text: 'CPU' },
  { value: MetricType.MEMORY, text: 'Memory' },
];
export const TIME_UNITS_TEXT = [
  { value: 'MINUTES', text: 'Minute(s)' },
  { value: 'HOURS', text: 'Hour(s)' },
];
export const MINUTES_OPTIONS = [
  { value: '1', text: '1' },
  { value: '5', text: '5' },
  { value: '10', text: '10' },
  { value: '30', text: '30' },
];
export const GROUP_BY_OPTIONS = [
  { value: 'none', text: 'None' },
  { value: 'similarity', text: 'Similarity' },
];
export const TIME_UNIT = {
  MINUTES: 'MINUTES',
  HOURS: 'HOURS',
};
export const TIME_UNIT_ABBREVIATION = {
  MINUTES: 'm',
  HOURS: 'h',
};
export const EXPORTER_TYPE = {
  localIndex: 'local_index',
  none: 'none',
};
export const EXPORTER_TYPES_LIST = [
  { value: EXPORTER_TYPE.localIndex, text: 'Local Index' },
  { value: EXPORTER_TYPE.none, text: 'None' },
];
export const DEFAULT_REMOTE_EXPORTER_ENABLED = false;
export const DEFAULT_REMOTE_EXPORTER_REPOSITORY = '';
export const DEFAULT_REMOTE_EXPORTER_PATH = 'query-insights';
export const DEFAULT_METRIC_ENABLED = true;
export const DEFAULT_TOP_N_SIZE = '10';
export const DEFAULT_WINDOW_SIZE = '5';
export const DEFAULT_TIME_UNIT = TIME_UNIT.MINUTES;
export const DEFAULT_GROUP_BY = 'none';
export const DEFAULT_EXPORTER_TYPE = EXPORTER_TYPE.localIndex;
export const DEFAULT_DELETE_AFTER_DAYS = '7';
export const DEFAULT_REFRESH_INTERVAL = 30000; // default 30s
export const NANOSECONDS_TO_SECONDS = 1e9;
export const TOP_N_DISPLAY_LIMIT = 9;
export const DEFAULT_SHOW_LIVE_QUERIES_ON_ERROR = false;
export const QUERY_INSIGHTS_ACCESS_DENIED_TITLE =
  "You don't have permission to view Query Insights data.";
export const QUERY_INSIGHTS_ACCESS_DENIED_DESCRIPTION =
  'Ask your administrator to grant the required Query Insights read permission.';
export const QUERY_INSIGHTS_REQUEST_FAILED_MESSAGE = 'Unable to retrieve Query Insights data.';
export const QUERY_INSIGHTS_FINISHED_QUERIES_ACCESS_DENIED_TITLE =
  "You don't have permission to view finished queries.";
export const QUERY_INSIGHTS_FINISHED_QUERIES_ACCESS_DENIED_DESCRIPTION =
  'Showing live queries only. Ask your administrator to grant the finished queries permission.';
export const QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_TITLE =
  "You don't have permission to view Query Insights settings.";
export const QUERY_INSIGHTS_SETTINGS_ACCESS_DENIED_DESCRIPTION =
  'Ask your administrator to grant the required cluster settings read permission.';
export const QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_TITLE =
  "You don't have permission to update Query Insights settings.";
export const QUERY_INSIGHTS_SETTINGS_UPDATE_DENIED_DESCRIPTION =
  'Ask your administrator to grant the required cluster settings update permission.';
export const QUERY_INSIGHTS_SETTINGS_REQUEST_FAILED_MESSAGE =
  'Unable to retrieve Query Insights settings.';
export const QUERY_INSIGHTS_SETTINGS_UPDATE_FAILED_MESSAGE =
  'Unable to update Query Insights settings.';
export const QUERY_INSIGHTS_CANCEL_DENIED_MESSAGE = "You don't have permission to cancel queries.";
export const QUERY_INSIGHTS_CANCEL_FAILED_MESSAGE = 'Unable to cancel the query.';
export const WLM_ACCESS_DENIED_MESSAGE =
  "You don't have permission to view workload management data.";
export const WLM_REQUEST_FAILED_MESSAGE = 'Unable to retrieve workload management data.';
export const WLM_GROUP_ID_PARAM = 'wlmGroupId';
export const ALL_WORKLOAD_GROUPS_TEXT = 'All workload groups';
export const DEFAULT_WORKLOAD_GROUP = 'DEFAULT_WORKLOAD_GROUP';
export const CHART_COLORS = [
  '#1f77b4',
  '#ff7f0e',
  '#2ca02c',
  '#d62728',
  '#9467bd',
  '#8c564b',
  '#e377c2',
  '#7f7f7f',
  '#bcbd22',
  '#17becf',
];
export const REFRESH_INTERVAL_OPTIONS = [
  { value: '5000', text: '5 seconds' },
  { value: '10000', text: '10 seconds' },
  { value: '30000', text: '30 seconds' },
  { value: '60000', text: '1 minute' },
];

// Validation constants
export const VALIDATION_LIMITS = {
  TOP_N_SIZE: {
    MIN: 1,
    MAX: 100,
  },
  WINDOW_SIZE_HOURS: {
    MIN: 1,
    MAX: 24,
  },
  DELETE_AFTER_DAYS: {
    MIN: 1,
    MAX: 180,
  },
};

export interface ConfigSchema {
  wlm: { enabled: boolean };
  // Controls whether users can register new S3 repositories from the remote exporter UI
  remoteRepositoryRegistration: { enabled: boolean };
}

const DEFAULT_CONFIG: ConfigSchema = {
  wlm: { enabled: true },
  remoteRepositoryRegistration: { enabled: true },
};

export const WLM_CONFIG: Readonly<ConfigSchema['wlm']> = Object.freeze({ ...DEFAULT_CONFIG.wlm });

export const REMOTE_REPOSITORY_REGISTRATION_CONFIG: Readonly<
  ConfigSchema['remoteRepositoryRegistration']
> = Object.freeze({ ...DEFAULT_CONFIG.remoteRepositoryRegistration });

// Wire key: the backend copies the incoming X-Opaque-Id header into record.labels under this
// key. Read from records, not shown as UI text.
export const OPAQUE_ID_LABEL_KEY = 'X-Opaque-Id';
