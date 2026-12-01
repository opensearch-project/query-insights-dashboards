/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TaskDetailFlyout } from './TaskDetailFlyout';
import { RichLiveQueryRecord } from '../../../types/types';

const baseTask = {
  id: 'node1:84',
  status: 'running',
  start_time: 1700000000000,
  total_latency_millis: 120,
  total_cpu_nanos: 5000000,
  total_memory_bytes: 2048,
  coordinator_task: null,
  shard_tasks: [],
};

const renderFlyout = (task: Record<string, unknown>) =>
  render(
    <TaskDetailFlyout
      task={{ ...baseTask, ...task } as unknown as RichLiveQueryRecord}
      onClose={jest.fn()}
      onRefresh={jest.fn()}
      onViewTopN={jest.fn()}
    />
  );

const pplText = 'source=orders | join left=o right=c ON o.id = c.id customers';

// A search as query-insights 3.11+ lists it in a finished SQL or PPL query's child_searches.
const childSearch = (indices: string[], overrides: Record<string, unknown> = {}) => ({
  timestamp: 1700000000000,
  indices,
  total_shards: 1,
  latency_millis: 40,
  cpu_nanos: 2500000,
  memory_bytes: 1024,
  failed: false,
  ...overrides,
});

describe('TaskDetailFlyout', () => {
  describe('finished PPL query', () => {
    // A row from the finished queries cache, as InflightQueries passes it.
    const finishedPpl = {
      status: 'completed',
      _finished: true,
      _querySource: 'PPL',
      _queryText: pplText,
    };

    it('lists the searches the query ran', () => {
      renderFlyout({
        ...finishedPpl,
        _childSearches: {
          count: 2,
          searches: [childSearch(['orders']), childSearch(['customers'], { failed: true })],
        },
      });

      expect(screen.getByText('Child Searches')).toBeInTheDocument();
      expect(screen.getByText('orders')).toBeInTheDocument();
      expect(screen.getByText('customers')).toBeInTheDocument();
      expect(screen.getByText('Completed')).toBeInTheDocument();
      expect(screen.getByText('Failed')).toBeInTheDocument();
      expect(screen.queryByText(/Refresh to update/)).not.toBeInTheDocument();
      // The table replaces the empty-state text, and every search the query ran is listed.
      expect(screen.queryByText(/were recorded/)).not.toBeInTheDocument();
      expect(screen.queryByText(/^Showing the first/)).not.toBeInTheDocument();
    });

    it('notes when the record holds only the first of its searches', () => {
      renderFlyout({
        ...finishedPpl,
        _childSearches: { count: 25, searches: [childSearch(['orders'])] },
      });

      expect(
        screen.getByText('Showing the first 1 of the 25 searches this query ran.')
      ).toBeInTheDocument();
    });

    it('does not ask for a refresh when no searches were recorded', () => {
      renderFlyout(finishedPpl);

      expect(screen.getByText('No searches were recorded for this query.')).toBeInTheDocument();
      expect(screen.queryByText(/Refresh to update/)).not.toBeInTheDocument();
      expect(screen.queryByText('Refresh')).not.toBeInTheDocument();
    });

    it("shows each search's indices, shards, latency, CPU and memory", () => {
      renderFlyout({
        ...finishedPpl,
        _childSearches: {
          count: 1,
          searches: [
            childSearch(['logs-a', 'logs-b'], {
              total_shards: 3,
              latency_millis: 41,
              cpu_nanos: 2500000,
              memory_bytes: 1536,
            }),
          ],
        },
      });

      const table = screen.getByRole('dialog').querySelector('table') as HTMLElement;
      expect(within(table).getByText('logs-a, logs-b')).toBeInTheDocument();
      expect(within(table).getByText('3')).toBeInTheDocument();
      expect(within(table).getByText('41')).toBeInTheDocument();
      // CPU is reported in nanoseconds and shown in milliseconds.
      expect(within(table).getByText('2.50')).toBeInTheDocument();
      expect(within(table).getByText('1536')).toBeInTheDocument();
    });

    it('marks a PPL text that was cut to the max source length', () => {
      renderFlyout({ ...finishedPpl, _sourceTruncated: true });

      expect(screen.getByRole('dialog').querySelector('code')?.textContent).toBe(pplText + '\n...');
    });

    it('still shows the PPL text', () => {
      renderFlyout(finishedPpl);

      expect(screen.getByText('PPL Query')).toBeInTheDocument();
      expect(screen.getByText(pplText)).toBeInTheDocument();
    });
  });

  it('keeps the refresh hint for a running PPL query between searches', () => {
    renderFlyout({ _querySource: 'PPL', _queryText: pplText });

    expect(
      screen.getByText('No searches running at this moment. Refresh to update.')
    ).toBeInTheDocument();
    expect(screen.queryByText('Child Searches')).not.toBeInTheDocument();
  });

  it('keeps the refresh hint for a running DSL query with no shard tasks', () => {
    renderFlyout({});

    expect(
      screen.getByText('No active shard tasks at this moment. Refresh to update.')
    ).toBeInTheDocument();
  });

  it('marks a DSL source that was cut to the max source length', () => {
    const cut = '{"query":{"match":{"title":"abc';
    renderFlyout({ status: 'completed', _finished: true, _source: cut, _sourceTruncated: true });

    expect(screen.getByRole('dialog').querySelector('code')?.textContent).toBe(cut + '\n...');
  });

  it('does not ask for a refresh on a finished DSL query without task details', () => {
    renderFlyout({ status: 'completed', _finished: true });

    expect(screen.getByText('No task details were recorded for this query.')).toBeInTheDocument();
    expect(screen.queryByText(/Refresh to update/)).not.toBeInTheDocument();
  });

  describe('live query that is being cancelled', () => {
    // Live Queries lists a cancelled query until it stops, with its coordinator task and the
    // status 'cancelled'. It has no record yet, and its Refresh button is hidden.
    const cancelling = {
      status: 'cancelled',
      coordinator_task: {
        task_id: 'node1:84',
        node_id: 'node1',
        action: 'indices:data/read/search',
        status: 'cancelled',
        description: 'indices[orders]',
        start_time: 1700000000000,
        running_time_nanos: 2e9,
        cpu_nanos: 1e6,
        memory_bytes: 512,
      },
    };

    it('says no shard tasks are running, without a refresh hint', () => {
      renderFlyout(cancelling);

      expect(screen.getByText('Coordinator Task')).toBeInTheDocument();
      expect(screen.getByText('No active shard tasks at this moment.')).toBeInTheDocument();
      expect(screen.queryByText(/were recorded/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Refresh to update/)).not.toBeInTheDocument();
    });

    it('says no searches are running for a PPL query and ignores child_searches', () => {
      renderFlyout({
        ...cancelling,
        _querySource: 'PPL',
        _queryText: pplText,
        _childSearches: { count: 1, searches: [childSearch(['orders'])] },
      });

      expect(screen.getByText('No searches running at this moment.')).toBeInTheDocument();
      expect(screen.queryByText('Child Searches')).not.toBeInTheDocument();
      expect(screen.queryByText(/were recorded/)).not.toBeInTheDocument();
    });
  });
});
