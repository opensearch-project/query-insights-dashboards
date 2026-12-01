/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { ISearchSource } from 'src/plugins/data/public';

export interface SearchQueryRecord {
  timestamp: number;
  measurements: {
    latency?: Measurement;
    cpu?: Measurement;
    memory?: Measurement;
  };
  total_shards: number;
  node_id: string;
  // source can be ISearchSource object for versions before 3.5 and string for versions after 3.5.
  // A SQL or PPL record (3.11+) has a null or missing source, and its text is in query_text.
  source: ISearchSource | string | null;
  source_truncated: boolean; // if source (as a string), or a SQL or PPL query_text, is truncated
  labels: Record<string, string>;
  search_type: string;
  indices: string[];
  phase_latency_map: PhaseLatencyMap;
  task_resource_usages: Task[];
  id: string;
  group_by: string;
  wlm_group_id?: string; // undefined when WLM is disabled or for old indices without this field
  username?: string;
  user_roles?: string[];
  backend_roles?: string[];
  failed?: boolean;
  query_source?: string; // 'DSL', 'SQL' or 'PPL' (3.11+). Missing means DSL.
  query_text?: string; // the text of a SQL or PPL query
  child_searches?: ChildSearches; // the searches a SQL or PPL query ran
}

// A search that a SQL or PPL query ran, as query-insights lists it on the query's record.
export interface ChildSearch {
  timestamp: number;
  indices: string[];
  total_shards: number;
  latency_millis: number;
  cpu_nanos: number;
  memory_bytes: number;
  failed: boolean;
  wlm_group_id?: string;
}

// count is every search the query ran, and searches holds at most the first 100 of them.
export interface ChildSearches {
  count: number;
  searches: ChildSearch[];
}

export interface Measurement {
  number: number;
  count: number;
  aggregationType: string;
}

export interface PhaseLatencyMap {
  expand?: number;
  query?: number;
  fetch?: number;
}

export interface TaskResourceUsage {
  cpu_time_in_nanos: number;
  memory_in_bytes: number;
}
export interface Task {
  action: string;
  taskId: number;
  parentTaskId: number;
  nodeId: string;
  taskResourceUsage: TaskResourceUsage;
}

export interface MetricSettingsResponse {
  enabled?: string; // Could be 'true' or 'false'
  window_size?: string; // E.g., '15m', '1h'
  top_n_size?: string;
}

export interface ExporterSettingsResponse {
  type?: string;
  delete_after_days?: string;
}

export interface QueryInsightsSettingsResponse {
  latency?: MetricSettingsResponse;
  cpu?: MetricSettingsResponse;
  memory?: MetricSettingsResponse;
  group_by?: string;
  exporter?: ExporterSettingsResponse;
}

// --- New rich live query types matching backend LiveQueryRecord ---
export interface TaskDetailRecord {
  task_id: string;
  node_id: string;
  action: string;
  status: string;
  description?: string;
  start_time: number;
  running_time_nanos: number;
  cpu_nanos: number;
  memory_bytes: number;
}

export interface RichLiveQueryRecord {
  id: string;
  status: string;
  start_time: number;
  wlm_group_id?: string;
  total_latency_millis: number;
  total_cpu_nanos: number;
  total_memory_bytes: number;
  coordinator_task?: TaskDetailRecord;
  shard_tasks: TaskDetailRecord[];
  username?: string;
  user_roles?: string[];
  backend_roles?: string[];
}

// Finished query record — extends SearchQueryRecord with top_n_id and status
export interface FinishedQueryRecord extends SearchQueryRecord {
  top_n_id?: string;
  status?: string;
}

// Legacy type kept for backward compatibility
export interface LiveSearchQueryRecord {
  timestamp: number;
  id: string;
  description: string;
  measurements: {
    latency?: Measurement;
    cpu?: Measurement;
    memory?: Measurement;
  };
  node_id: string;
  is_cancelled: boolean;
  wlm_group_id?: string; // undefined when WLM is disabled or for old indices without this field
  username?: string;
  user_roles?: string[];
  backend_roles?: string[];
}

export interface LiveQueriesApiResponse {
  live_queries: RichLiveQueryRecord[];
  finished_queries?: FinishedQueryRecord[];
}

export interface LiveSearchQueryResponse {
  ok: boolean;
  response: LiveQueriesApiResponse;
}
