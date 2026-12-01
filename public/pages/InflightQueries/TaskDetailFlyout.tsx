/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCodeBlock,
  EuiDescriptionList,
  EuiBadge,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiFlexGrid,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiInMemoryTable,
  EuiPanel,
  EuiSpacer,
  EuiTitle,
} from '@elastic/eui';
import { filesize } from 'filesize';
import {
  ChildSearch,
  ChildSearches,
  RichLiveQueryRecord,
  TaskDetailRecord,
} from '../../../types/types';
import { SEARCH_ACTION } from '../../utils/live-query-utils';

const PanelItem = ({ label, value }: { label: string; value: string | number }) => (
  <EuiFlexItem>
    <EuiDescriptionList compressed listItems={[{ title: <h4>{label}</h4>, description: value }]} />
  </EuiFlexItem>
);

const convertTime = (ms: number) => {
  const date = new Date(ms);
  const loc = date.toDateString().split(' ');
  return `${loc[1]} ${loc[2]}, ${loc[3]} @ ${date.toLocaleTimeString('en-US')}`;
};

const formatCpu = (nanos: number) => {
  if (!nanos) return '-';
  return `${(nanos / 1e6).toFixed(2)} ms`;
};

const formatMem = (bytes: number) => {
  if (!bytes) return '-';
  return filesize(bytes, { standard: 'jedec' }) as string;
};

interface Props {
  task: RichLiveQueryRecord;
  onClose: () => void;
  onViewTopN?: (topNId: string) => void;
  onRefresh: () => void;
  onKillQuery?: () => void;
  // Whether the cluster version supports user info (Username / User Roles / Backend Roles).
  // Gates the user-info panel items so the flyout matches the table's version gate.
  userInfoSupported?: boolean;
}

const PHASE_DISPLAY: Record<string, string> = {
  query: 'Query',
  fetch: 'Fetch',
  'fetch/id': 'Fetch (ID)',
  'fetch/scroll': 'Fetch (Scroll)',
  dfs: 'DFS',
  dfs_pre_query: 'DFS Pre-Query',
  dfs_query: 'DFS Query',
  expand: 'Expand',
  can_match: 'Can Match',
};

export const TaskDetailFlyout: React.FC<Props> = ({
  task,
  onClose,
  onViewTopN,
  onRefresh,
  onKillQuery,
  userInfoSupported = false,
}) => {
  const coord = task.coordinator_task;
  const desc = coord?.description || '';
  const indexMatch = desc.match(/indices\[([^\]]+)\]/);
  const searchTypeMatch = desc.match(/search_type\[([^\]]+)\]/);
  const sourceMatch = desc.match(/source\[(.+)\]/s);

  const indices = (task as any)._indices || (indexMatch ? indexMatch[1] : '-');
  const searchType =
    (task as any)._searchType?.replace(/_/g, ' ') ||
    (searchTypeMatch ? searchTypeMatch[1].replace(/_/g, ' ') : '-');
  const coordinatorNode = (task as any)._nodeId || coord?.node_id || '-';
  // A PPL query's source is its query text. Its tasks are the searches it runs and their shard
  // tasks, which the flyout lists apart.
  const { _querySource, _queryText } = task as RichLiveQueryRecord & {
    _querySource?: string;
    _queryText?: string;
  };
  const isPpl = _querySource === 'PPL';
  const querySource = isPpl
    ? _queryText || null
    : (task as any)._source || (sourceMatch ? sourceMatch[1] : null);
  const childSearchTasks = isPpl ? task.shard_tasks.filter((t) => t.action === SEARCH_ACTION) : [];
  const shardTasks = isPpl
    ? task.shard_tasks.filter((t) => t.action !== SEARCH_ACTION)
    : task.shard_tasks;
  const totalShards = (task as any)._totalShards;
  const taskResourceUsages = (task as any)._taskResourceUsages;

  const isFinished =
    task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled';
  const endTime = coord ? coord.start_time + coord.running_time_nanos / 1e6 : 0;
  // A row from the finished queries cache. A live query that is being cancelled is 'cancelled' too,
  // but it is still running and keeps its coordinator task.
  const {
    _finished: isFinishedRow = false,
    _childSearches,
    _sourceTruncated = false,
  } = task as RichLiveQueryRecord & {
    _finished?: boolean;
    _childSearches?: ChildSearches;
    _sourceTruncated?: boolean;
  };
  // A finished query's text or source cut to the max source length is marked as Query Details
  // marks it.
  const cutMarker = _sourceTruncated ? '\n...' : '';
  // A finished SQL or PPL query has no tasks left. Its record lists the searches it ran in
  // child_searches (3.11+), where searches holds at most the first 100 and count is every one.
  const childSearches = isFinishedRow ? _childSearches : undefined;
  const finishedSearches: ChildSearch[] = childSearches?.searches || [];
  const finishedSearchCount: number = childSearches?.count ?? finishedSearches.length;
  // A finished query's record has nothing more to show, and only a running query can be refreshed.
  const noResourcesText = isFinishedRow
    ? isPpl
      ? 'No searches were recorded for this query.'
      : 'No task details were recorded for this query.'
    : (isPpl ? 'No searches running at this moment.' : 'No active shard tasks at this moment.') +
      (isFinished ? '' : ' Refresh to update.');

  const shardColumns = [
    { field: 'task_id', name: 'Task ID' },
    { field: 'node_id', name: 'Node ID', truncateText: true },
    {
      name: 'Shard',
      render: (t: TaskDetailRecord) => {
        const match = t.description?.match(/shardId\[\[([^\]]+)\]\[(\d+)\]\]/);
        return match ? `${match[1]}[${match[2]}]` : '-';
      },
    },
    {
      name: 'Phase',
      render: (t: TaskDetailRecord) => {
        const match = t.action.match(/\[([^\]]+)\]/);
        const raw = match ? match[1].replace('phase/', '') : t.action;
        return PHASE_DISPLAY[raw] ?? raw;
      },
    },
    { name: 'CPU Time (ms)', render: (t: TaskDetailRecord) => (t.cpu_nanos / 1e6).toFixed(2) },
    { name: 'Memory (bytes)', render: (t: TaskDetailRecord) => t.memory_bytes },
  ];

  // A PPL query's searches have no shard or phase; each shows the indices it reads.
  const childSearchColumns = [
    { field: 'task_id', name: 'Task ID' },
    { field: 'node_id', name: 'Node ID', truncateText: true },
    {
      name: 'Indices',
      render: (t: TaskDetailRecord) => t.description?.match(/indices\[([^\]]+)\]/)?.[1] ?? '-',
    },
    { name: 'CPU Time (ms)', render: (t: TaskDetailRecord) => (t.cpu_nanos / 1e6).toFixed(2) },
    { name: 'Memory (bytes)', render: (t: TaskDetailRecord) => t.memory_bytes },
  ];

  const finishedSearchColumns = [
    { name: 'Indices', render: (s: ChildSearch) => s.indices?.join(', ') || '-' },
    { field: 'total_shards', name: 'Total Shards' },
    { field: 'latency_millis', name: 'Latency (ms)' },
    { name: 'CPU Time (ms)', render: (s: ChildSearch) => (s.cpu_nanos / 1e6).toFixed(2) },
    { field: 'memory_bytes', name: 'Memory (bytes)' },
    { name: 'Status', render: (s: ChildSearch) => (s.failed ? 'Failed' : 'Completed') },
  ];

  return (
    <EuiFlyout onClose={onClose} size="l" ownFocus>
      <EuiFlyoutHeader hasBorder>
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center">
          <EuiFlexItem>
            <EuiTitle size="m">
              <h2>Task ID - {task.id}</h2>
            </EuiTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="s">
              {!isFinished && (
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty iconType="refresh" onClick={onRefresh} size="s">
                    Refresh
                  </EuiButtonEmpty>
                </EuiFlexItem>
              )}
              {!isFinished && onKillQuery && (
                <EuiFlexItem grow={false}>
                  <EuiButton color="danger" onClick={onKillQuery} size="s" iconType="cross">
                    Kill Query
                  </EuiButton>
                </EuiFlexItem>
              )}
              {isFinished && onViewTopN && (
                <EuiFlexItem grow={false}>
                  <EuiButton
                    onClick={() => onViewTopN((task as any)._topNId || task.id)}
                    size="s"
                    iconType="inspect"
                    fill
                  >
                    View Top N
                  </EuiButton>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {/* Task Summary */}
        <EuiPanel>
          <EuiTitle size="s">
            <h3>Task Summary</h3>
          </EuiTitle>
          <EuiHorizontalRule margin="xs" />
          <EuiFlexGrid columns={3}>
            <EuiFlexItem>
              <EuiDescriptionList
                compressed
                listItems={[
                  {
                    title: <h4>Status</h4>,
                    description: (
                      <EuiBadge
                        color={
                          task.status === 'failed' || task.status === 'cancelled'
                            ? 'danger'
                            : task.status === 'completed'
                              ? 'success'
                              : 'primary'
                        }
                      >
                        {task.status}
                      </EuiBadge>
                    ),
                  },
                ]}
              />
            </EuiFlexItem>
            <PanelItem label="Start Time" value={convertTime(task.start_time)} />
            {isFinished && endTime > 0 && (
              <PanelItem label="End Time" value={convertTime(endTime)} />
            )}
            <PanelItem label="Coordinator Node" value={coordinatorNode} />
            <PanelItem label="Search Type" value={searchType} />
            <PanelItem label="Indices" value={indices} />
            {(task as any)._topNId && <PanelItem label="Top N ID" value={(task as any)._topNId} />}
            {task.wlm_group_id && <PanelItem label="WLM Group" value={task.wlm_group_id} />}
            {userInfoSupported && task.username && (
              <PanelItem label="Username" value={task.username} />
            )}
            {userInfoSupported && task.user_roles && task.user_roles.length > 0 && (
              <PanelItem label="User Roles" value={task.user_roles.join(', ')} />
            )}
            {userInfoSupported && task.backend_roles && task.backend_roles.length > 0 && (
              <PanelItem label="Backend Roles" value={task.backend_roles.join(', ')} />
            )}
            <PanelItem label="Time Elapsed" value={`${task.total_latency_millis} ms`} />
            <PanelItem label="CPU Usage" value={formatCpu(task.total_cpu_nanos)} />
            <PanelItem label="Memory Usage" value={formatMem(task.total_memory_bytes)} />
            {totalShards != null && <PanelItem label="Total Shards" value={totalShards} />}
          </EuiFlexGrid>
        </EuiPanel>

        <EuiSpacer size="m" />

        {/* Task Resource Usage */}
        <EuiPanel>
          <EuiTitle size="s">
            <h3>Task Resource Usage</h3>
          </EuiTitle>
          <EuiHorizontalRule margin="xs" />

          {coord && (
            <>
              <EuiTitle size="xs">
                <h4>Coordinator Task</h4>
              </EuiTitle>
              <EuiFlexGrid columns={4}>
                <PanelItem label="Task ID" value={coord.task_id} />
                <PanelItem label="Node ID" value={coord.node_id} />
                <PanelItem label="CPU Time (ms)" value={(coord.cpu_nanos / 1e6).toFixed(2)} />
                <PanelItem label="Memory (bytes)" value={coord.memory_bytes} />
              </EuiFlexGrid>
              <EuiSpacer size="m" />
            </>
          )}

          {childSearchTasks.length > 0 && (
            <>
              <EuiTitle size="xs">
                <h4>Child Search Tasks</h4>
              </EuiTitle>
              <EuiHorizontalRule margin="xs" />
              <EuiInMemoryTable
                tableCaption="Child search tasks"
                items={childSearchTasks}
                columns={childSearchColumns}
                itemId="task_id"
                pagination={{ initialPageSize: 10, showPerPageOptions: false }}
              />
              <EuiSpacer size="m" />
            </>
          )}

          {finishedSearches.length > 0 && (
            <>
              <EuiTitle size="xs">
                <h4>Child Searches</h4>
              </EuiTitle>
              <EuiHorizontalRule margin="xs" />
              {finishedSearchCount > finishedSearches.length && (
                <p>
                  Showing the first {finishedSearches.length} of the {finishedSearchCount} searches
                  this query ran.
                </p>
              )}
              <EuiInMemoryTable
                tableCaption="Child searches"
                items={finishedSearches}
                columns={finishedSearchColumns}
                pagination={{ initialPageSize: 10, showPerPageOptions: false }}
              />
              <EuiSpacer size="m" />
            </>
          )}

          {shardTasks.length > 0 && (
            <>
              <EuiTitle size="xs">
                <h4>Shard Tasks</h4>
              </EuiTitle>
              <EuiHorizontalRule margin="xs" />
              <EuiInMemoryTable
                tableCaption="Shard tasks"
                items={shardTasks}
                columns={shardColumns}
                itemId="task_id"
                pagination={{ initialPageSize: 10, showPerPageOptions: false }}
              />
            </>
          )}

          {task.shard_tasks.length === 0 &&
            !taskResourceUsages?.length &&
            finishedSearches.length === 0 && <p>{noResourcesText}</p>}

          {/* Finished query task resource usages (old format) */}
          {taskResourceUsages?.length > 0 && task.shard_tasks.length === 0 && (
            <>
              <EuiTitle size="xs">
                <h4>Coordinator Task</h4>
              </EuiTitle>
              <EuiHorizontalRule margin="xs" />
              {taskResourceUsages
                .filter((t: any) => t.parentTaskId === -1)
                .map((t: any) => (
                  <EuiFlexGrid columns={4} key={t.taskId}>
                    <PanelItem label="Task ID" value={t.taskId} />
                    <PanelItem label="Node ID" value={t.nodeId} />
                    <PanelItem
                      label="CPU Time (ms)"
                      value={(t.taskResourceUsage.cpu_time_in_nanos / 1e6).toFixed(2)}
                    />
                    <PanelItem label="Memory (bytes)" value={t.taskResourceUsage.memory_in_bytes} />
                  </EuiFlexGrid>
                ))}
              <EuiSpacer size="m" />
              <EuiTitle size="xs">
                <h4>Shard Tasks</h4>
              </EuiTitle>
              <EuiHorizontalRule margin="xs" />
              <EuiInMemoryTable
                items={taskResourceUsages.filter((t: any) => t.parentTaskId !== -1)}
                columns={[
                  { field: 'taskId', name: 'Task ID' },
                  { field: 'nodeId', name: 'Node ID', truncateText: true },
                  {
                    field: 'action',
                    name: 'Phase',
                    render: (action: string) => {
                      const m = action.match(/\[([^\]]+)\]/);
                      const raw = m ? m[1].replace('phase/', '') : action;
                      return PHASE_DISPLAY[raw] ?? raw;
                    },
                  },
                  {
                    name: 'CPU Time (ms)',
                    render: (t: any) => (t.taskResourceUsage.cpu_time_in_nanos / 1e6).toFixed(2),
                  },
                  {
                    name: 'Memory (bytes)',
                    render: (t: any) => t.taskResourceUsage.memory_in_bytes,
                  },
                ]}
                itemId="taskId"
                pagination={{ initialPageSize: 10, showPerPageOptions: false }}
              />
            </>
          )}
        </EuiPanel>

        {/* Query Source */}
        {querySource && (
          <>
            <EuiSpacer size="m" />
            <EuiPanel>
              <EuiTitle size="s">
                <h3>{isPpl ? 'PPL Query' : 'Query Source'}</h3>
              </EuiTitle>
              <EuiHorizontalRule margin="xs" />
              <EuiCodeBlock
                language={isPpl ? undefined : 'json'}
                paddingSize="m"
                fontSize="s"
                overflowHeight={400}
                isCopyable
              >
                {(() => {
                  if (isPpl) return String(querySource) + cutMarker;
                  try {
                    if (typeof querySource === 'object')
                      return JSON.stringify(querySource, null, 2);
                    return JSON.stringify(JSON.parse(querySource), null, 2);
                  } catch {
                    return String(querySource) + cutMarker;
                  }
                })()}
              </EuiCodeBlock>
            </EuiPanel>
          </>
        )}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};
