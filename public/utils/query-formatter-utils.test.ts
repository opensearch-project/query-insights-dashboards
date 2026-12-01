/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/*
 *   Copyright OpenSearch Contributors
 *
 *   Licensed under the Apache License, Version 2.0 (the "License").
 *   You may not use this file except in compliance with the License.
 *   A copy of the License is located at
 *
 *       http://www.apache.org/licenses/LICENSE-2.0
 *
 *   or in the "license" file accompanying this file. This file is distributed
 *   on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either
 *   express or implied. See the License for the specific language governing
 *   permissions and limitations under the License.
 */

import { formatQueryDisplay, isDslQuery } from './query-formatter-utils';
import { SearchQueryRecord } from '../../types/types';
import { ISearchSource } from 'src/plugins/data/public';

describe('formatQueryDisplay', () => {
  it('handles source as complete JSON string', () => {
    const query: SearchQueryRecord = {
      timestamp: 1234567890,
      measurements: {},
      total_shards: 1,
      node_id: 'node1',
      source:
        '{"query": {"bool": {"must": [{"match": {"title": "opensearch"}}, {"range": {"timestamp": {"gte": "2023-01-01", "lte": "2023-12-31"}}}], "filter": [{"term": {"status": "published"}}]}}}',
      source_truncated: false,
      wlm_group_id: '',
      labels: {},
      search_type: 'query_then_fetch',
      indices: ['index1'],
      phase_latency_map: {},
      task_resource_usages: [],
      id: 'query1',
      group_by: 'similarity',
    };

    const result = formatQueryDisplay(query);

    const expected = [
      '{',
      '  "query": {',
      '    "bool": {',
      '      "must": [',
      '        {',
      '          "match": {',
      '            "title": "opensearch"',
      '          }',
      '        },',
      '        {',
      '          "range": {',
      '            "timestamp": {',
      '              "gte": "2023-01-01",',
      '              "lte": "2023-12-31"',
      '            }',
      '          }',
      '        }',
      '      ],',
      '      "filter": [',
      '        {',
      '          "term": {',
      '            "status": "published"',
      '          }',
      '        }',
      '      ]',
      '    }',
      '  }',
      '}',
    ].join('\n');

    expect(result).toBe(expected);
  });

  it('handles source as incomplete JSON string', () => {
    const query: SearchQueryRecord = {
      timestamp: 1234567890,
      measurements: {},
      total_shards: 1,
      node_id: 'node1',
      source:
        '{"query": {"bool": {"must": [{"match": {"title": "opensearch"}}, {"range": {"timestamp": {"gte": "2023-01-01"',
      source_truncated: true,
      wlm_group_id: '',
      labels: {},
      search_type: 'query_then_fetch',
      indices: ['index1'],
      phase_latency_map: {},
      task_resource_usages: [],
      id: 'query1',
      group_by: 'similarity',
    };

    const result = formatQueryDisplay(query);

    expect(result).toBe(query.source + '\n...');
  });

  it('handles source as object (old format)', () => {
    const query: SearchQueryRecord = {
      timestamp: 1234567890,
      measurements: {},
      total_shards: 1,
      node_id: 'node1',
      source: {
        query: {
          match: { title: 'opensearch' },
        },
      } as unknown as ISearchSource,
      source_truncated: false,
      labels: {},
      search_type: 'query_then_fetch',
      indices: ['index1'],
      phase_latency_map: {},
      task_resource_usages: [],
      id: 'query1',
      group_by: 'similarity',
    };

    const result = formatQueryDisplay(query);

    const expected = [
      '{',
      '  "query": {',
      '    "match": {',
      '      "title": "opensearch"',
      '    }',
      '  }',
      '}',
    ].join('\n');

    expect(result).toBe(expected);
  });

  it('handles null query input', () => {
    const result = formatQueryDisplay(null);
    expect(result).toBe('');
  });

  it('handles empty object source', () => {
    const query: SearchQueryRecord = {
      timestamp: 1234567890,
      measurements: {},
      total_shards: 1,
      node_id: 'node1',
      source: {} as unknown as ISearchSource,
      source_truncated: false,
      labels: {},
      search_type: 'query_then_fetch',
      indices: ['index1'],
      phase_latency_map: {},
      task_resource_usages: [],
      id: 'query1',
      group_by: 'similarity',
    };

    const result = formatQueryDisplay(query);
    expect(result).toBe('{}');
  });

  it('handles empty string source', () => {
    const query: SearchQueryRecord = {
      timestamp: 1234567890,
      measurements: {},
      total_shards: 1,
      node_id: 'node1',
      source: '{}',
      source_truncated: false,
      labels: {},
      search_type: 'query_then_fetch',
      indices: ['index1'],
      phase_latency_map: {},
      task_resource_usages: [],
      id: 'query1',
      group_by: 'similarity',
    };

    const result = formatQueryDisplay(query);
    expect(result).toBe('{}');
  });

  // A SQL or PPL record from query-insights 3.11+ has a null source and its text in query_text.
  const pplRecord = (overrides: Partial<SearchQueryRecord> = {}): SearchQueryRecord => ({
    timestamp: 1234567890,
    measurements: {},
    total_shards: 2,
    node_id: 'node1',
    source: null,
    source_truncated: false,
    labels: {},
    search_type: 'query_then_fetch',
    indices: ['logs'],
    phase_latency_map: {},
    task_resource_usages: [],
    id: 'ppl1',
    group_by: 'none',
    query_source: 'PPL',
    query_text: 'source=logs | where status = 500 | head 5',
    ...overrides,
  });

  it('shows the query text of a PPL record instead of its null source', () => {
    expect(formatQueryDisplay(pplRecord())).toBe('source=logs | where status = 500 | head 5');
  });

  it('shows the query text of a SQL record whose source is missing', () => {
    const query = pplRecord({ query_source: 'SQL', query_text: 'SELECT * FROM logs' });
    delete (query as Partial<SearchQueryRecord>).source;
    expect(formatQueryDisplay(query)).toBe('SELECT * FROM logs');
  });

  it('marks a PPL text cut to the max source length as a cut DSL source is marked', () => {
    const query = pplRecord({
      query_text: 'source=logs | where status = 5',
      source_truncated: true,
    });
    expect(formatQueryDisplay(query)).toBe('source=logs | where status = 5\n...');
  });

  it('prefers query_text over a source on a non-DSL record', () => {
    expect(formatQueryDisplay(pplRecord({ source: '{"size":0}' }))).toBe(
      'source=logs | where status = 500 | head 5'
    );
  });

  it('returns an empty string instead of null when a record has neither source nor text', () => {
    expect(formatQueryDisplay(pplRecord({ query_text: undefined }))).toBe('');
    expect(formatQueryDisplay(pplRecord({ query_source: undefined, query_text: undefined }))).toBe(
      ''
    );
  });

  it('keeps formatting the source of a record marked DSL', () => {
    expect(formatQueryDisplay(pplRecord({ query_source: 'DSL', source: '{"size":0}' }))).toBe(
      '{\n  "size": 0\n}'
    );
  });
});

describe('isDslQuery', () => {
  it('treats a record without query_source as DSL', () => {
    expect(isDslQuery({ query_source: undefined } as SearchQueryRecord)).toBe(true);
    expect(isDslQuery({ query_source: 'DSL' } as SearchQueryRecord)).toBe(true);
  });

  it('treats SQL and PPL records as not DSL', () => {
    expect(isDslQuery({ query_source: 'PPL' } as SearchQueryRecord)).toBe(false);
    expect(isDslQuery({ query_source: 'SQL' } as SearchQueryRecord)).toBe(false);
  });

  it('treats a missing record as DSL', () => {
    expect(isDslQuery(null)).toBe(true);
  });
});
