/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { EuiBadge, EuiBasicTableColumn } from '@elastic/eui';
import { ChildSearch } from '../../types/types';
import { calculateMemory, calculateMetric } from '../../common/utils/MetricUtils';
import {
  CPU_TIME,
  INDICES,
  LATENCY,
  MEMORY_USAGE,
  TIMESTAMP,
  TOTAL_SHARDS,
} from '../../common/constants';

/**
 * The columns of a table of the searches a SQL or PPL query ran, as its record lists them. Query
 * details and the Live Queries flyout both list them, so a query's searches look the same on both.
 *
 * @param convertTime shows a search's start, in epoch milliseconds, as the page shows times
 */
export const recordedSearchColumns = (
  convertTime: (millis: number) => string
): Array<EuiBasicTableColumn<ChildSearch>> => [
  {
    field: 'timestamp',
    name: TIMESTAMP,
    render: (timestamp: number) => convertTime(timestamp),
    sortable: true,
  },
  {
    field: 'indices',
    name: INDICES,
    render: (indices: string[]) => (indices || []).join(', ') || '-',
  },
  {
    field: 'latency_millis',
    name: LATENCY,
    render: (millis: number) => calculateMetric(millis, 1, 'ms'),
    sortable: true,
  },
  {
    field: 'cpu_nanos',
    name: CPU_TIME,
    render: (nanos: number) => calculateMetric(nanos, 1, 'ms', 1000000),
    sortable: true,
  },
  {
    field: 'memory_bytes',
    name: MEMORY_USAGE,
    render: (bytes: number) => calculateMemory(bytes, 1),
    sortable: true,
  },
  {
    field: 'total_shards',
    name: TOTAL_SHARDS,
  },
  {
    field: 'failed',
    name: 'Status',
    render: (failed: boolean) => (
      <EuiBadge color={failed ? 'danger' : 'success'}>{failed ? 'Failed' : 'Completed'}</EuiBadge>
    ),
  },
];
