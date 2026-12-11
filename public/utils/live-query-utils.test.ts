/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  PPL_ACTION,
  SEARCH_ACTION,
  finishedPplIndices,
  formatIndices,
  liveQuerySource,
  pplIndices,
  pplQueryText,
  pplSourceIndices,
} from './live-query-utils';

const search = (description: string) => ({ action: SEARCH_ACTION, description });

describe('formatIndices', () => {
  it('joins indices with a comma and a space', () => {
    expect(formatIndices('logs,metrics')).toBe('logs, metrics');
    expect(formatIndices(' logs , metrics ,')).toBe('logs, metrics');
    expect(formatIndices(['logs', 'metrics'])).toBe('logs, metrics');
  });

  it('shows a placeholder when there is no index', () => {
    expect(formatIndices(undefined)).toBe('-');
    expect(formatIndices('')).toBe('-');
    expect(formatIndices([])).toBe('-');
  });
});

describe('liveQuerySource', () => {
  it('is PPL only for a PPL task', () => {
    expect(liveQuerySource(PPL_ACTION)).toBe('PPL');
    expect(liveQuerySource(SEARCH_ACTION)).toBe('DSL');
    expect(liveQuerySource(undefined)).toBe('DSL');
  });
});

describe('pplQueryText', () => {
  it('drops the PPL task description prefix', () => {
    expect(pplQueryText('PPL: source=logs | head 5')).toBe('source=logs | head 5');
  });

  it('drops the prefix that carries a query id', () => {
    expect(pplQueryText('PPL [queryId=q-123]: source=logs | head 5')).toBe('source=logs | head 5');
  });
  it('drops the prefix when the query id contains ]', () => {
    expect(pplQueryText('PPL [queryId=q]1]: source=logs | head 5')).toBe('source=logs | head 5');
  });

  it('leaves text without the prefix as it is', () => {
    expect(pplQueryText('source=logs')).toBe('source=logs');
    expect(pplQueryText(undefined)).toBe('');
  });
});

describe('pplSourceIndices', () => {
  it.each([
    ['index=logs | head 5', ['logs']],
    ['| source=logs', ['logs']],
    ['/* note */ source=logs', ['logs']],
    ['search status=500 source=logs', ['logs']],
    ['source=[ source=logs | where a > 1 ] as t', ['logs']],
  ])('reads %s', (query, expected) => {
    expect(pplSourceIndices(query)).toEqual(expected);
  });

  it('ignores comments, including a line comment before the next command', () => {
    expect(pplSourceIndices('// all logs\nsource=logs // the index\n| head 5')).toEqual(['logs']);
    expect(pplSourceIndices('source=/* old */ logs')).toEqual(['logs']);
  });

  it('does not read source= inside a quoted string', () => {
    expect(pplSourceIndices('search message="source=fake [ source=other ]" source=logs')).toEqual([
      'logs',
    ]);
  });

  it('keeps cluster prefixes, dots and backticked names', () => {
    expect(pplSourceIndices('SOURCE = remote:logs.2026, `my index` as t')).toEqual([
      'remote:logs.2026',
      'my index',
    ]);
  });

  it('reads the sources of nested subsearches', () => {
    expect(
      pplSourceIndices(
        'source=a | where id in [ source=b | where x in [ index=c | fields x ] | fields id ]'
      )
    ).toEqual(['a', 'b', 'c']);
  });

  it('names no index for a table function or a bracketed source list', () => {
    expect(pplSourceIndices("source=prometheus.query_range('up', 1, 2, 3)")).toEqual([]);
    expect(pplSourceIndices('source=[logs-*, metrics]')).toEqual([]);
  });

  it('reads only the command that starts each pipeline', () => {
    expect(pplSourceIndices('source=logs | eval index = 1 | where source = "x"')).toEqual(['logs']);
  });
  it.each([
    ['source=logs | appendcol [ eval index = 1 ]'],
    ['source=logs | appendcol override=true [ stats count() by index ]'],
    ['source=logs | appendpipe [ | where index = 1 ]'],
    ['source=logs | append [ | eval source = x ]'],
    ['source=logs | foreach [ eval index = 1 ]'],
  ])('reads no index from brackets that hold commands: %s', (query) => {
    expect(pplSourceIndices(query)).toEqual(['logs']);
  });
  it('reads the source of an append that searches', () => {
    expect(pplSourceIndices('source=logs | append [ search source=other | head 1 ]')).toEqual([
      'logs',
      'other',
    ]);
  });
  it('keeps a name that is partly backticked', () => {
    expect(pplSourceIndices('source=logs.`2024`')).toEqual(['logs.2024']);
    expect(pplSourceIndices('source=`logs`.`2024`.archive, other')).toEqual([
      'logs.2024.archive',
      'other',
    ]);
  });
});

describe('finishedPplIndices', () => {
  it('adds the indices of the searches a PPL query ran to the ones its text names', () => {
    expect(
      finishedPplIndices('source=logs | join left=a right=b ON a.k = b.k hosts', [
        { indices: ['logs'] },
        { indices: ['hosts', 'logs'] },
      ])
    ).toEqual(['logs', 'hosts']);
  });

  it('reads the text alone when no searches are listed', () => {
    expect(finishedPplIndices('source=logs, metrics | head 5')).toEqual(['logs', 'metrics']);
    expect(finishedPplIndices('source=logs', [{ indices: undefined as any }])).toEqual(['logs']);
  });

  it('names what the searches read when the text was cut before its source', () => {
    expect(finishedPplIndices('', [{ indices: ['logs'] }])).toEqual(['logs']);
  });
});

describe('pplIndices', () => {
  it('reads the source index', () => {
    expect(pplIndices('source=qibig | stats count() by grp')).toEqual(['qibig']);
    expect(pplIndices('search source = qibig | head 3')).toEqual(['qibig']);
  });

  it('splits an index list and drops backticks', () => {
    expect(pplIndices('source=logs-a, `logs-b`,logs-* | head 1')).toEqual([
      'logs-a',
      'logs-b',
      'logs-*',
    ]);
  });

  it('reads the source of a subsearch', () => {
    expect(
      pplIndices('source=orders | join left=o right=c ON o.id = c.id [ source=customers ]')
    ).toEqual(['orders', 'customers']);
  });

  it('does not read a field named source', () => {
    expect(pplIndices("source=logs | where source = 'app1' | fields source")).toEqual(['logs']);
  });

  it('adds the indices of running searches that the text does not name', () => {
    expect(
      pplIndices('source=orders | join left=o right=c ON o.id = c.id customers', [
        search('indices[orders], search_type[QUERY_THEN_FETCH], source[{}]'),
        search('indices[customers], search_type[QUERY_THEN_FETCH], source[{}]'),
        { action: 'indices:data/read/search[phase/query]', description: 'shardId[[other][0]]' },
      ])
    ).toEqual(['orders', 'customers']);
  });

  it('is empty when nothing names an index', () => {
    expect(pplIndices('describe accounts')).toEqual([]);
  });
  it('names a partly backticked index once when its search is running', () => {
    expect(
      pplIndices('source=logs.`2024` | head 5', [
        search('indices[logs.2024], search_type[QUERY_THEN_FETCH], source[{}]'),
      ])
    ).toEqual(['logs.2024']);
  });
});
