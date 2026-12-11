/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import {
  DynamicSearchBar,
  evaluateExpression,
  FieldDef,
  parseExpression,
} from './DynamicSearchBar';
import { parseBytes } from '../../common/utils/MetricUtils';
import { SearchQueryRecord } from '../../types/types';

const GB = 1024 ** 3;

const FIELDS: FieldDef[] = [
  {
    label: 'Memory',
    key: 'memory',
    accessor: (q) => q.measurements?.memory?.number,
    type: 'number',
    unit: 'B',
    parse: parseBytes,
  },
  {
    label: 'Latency',
    key: 'latency',
    accessor: (q) => q.measurements?.latency?.number,
    type: 'number',
    unit: 'ms',
  },
];

const fieldMap = new Map(FIELDS.map((f) => [f.key, f]));

const record = (memoryBytes: number, latencyMillis: number) =>
  ({
    measurements: {
      memory: { number: memoryBytes, count: 1 },
      latency: { number: latencyMillis, count: 1 },
    },
  }) as unknown as SearchQueryRecord;

// 50 GB and 1 KB of memory.
const big = record(50 * GB, 40);
const small = record(1024, 120);

const matches = (expression: string, query: SearchQueryRecord) =>
  evaluateExpression(query, parseExpression(expression), fieldMap);

describe('parseExpression', () => {
  it('drops one pair of quotes around a value', () => {
    expect(parseExpression('search_type = "query then fetch"').conditions).toEqual([
      { field: 'search_type', operator: '=', value: 'query then fetch' },
    ]);
    expect(parseExpression("index = 'logs-a, logs-b'").conditions[0].value).toBe('logs-a, logs-b');
    expect(parseExpression('search_type="query then fetch"').conditions[0].value).toBe(
      'query then fetch'
    );
  });

  it('keeps quotes that do not wrap the whole value', () => {
    expect(parseExpression('index = "logs').conditions[0].value).toBe('"logs');
    expect(parseExpression('index = ""x""').conditions[0].value).toBe('"x"');
  });
});

describe('evaluateExpression', () => {
  describe('a number field that reads units', () => {
    it('compares a value with a unit as bytes', () => {
      // Read as 40 bytes, both would match.
      expect(matches('memory > 40GB', big)).toBe(true);
      expect(matches('memory > 40GB', small)).toBe(false);
      expect(matches('memory < 512KB', small)).toBe(true);
      expect(matches('memory <= 1 KB', small)).toBe(true);
    });

    it('still reads a bare number as bytes', () => {
      expect(matches('memory > 1023', small)).toBe(true);
      expect(matches('memory > 1024', small)).toBe(false);
      expect(matches('memory = 1024', small)).toBe(true);
    });

    it('reads units in both bounds of a between', () => {
      for (const range of ['(40GB, 60GB)', '(40 GB, 60 GB)', '40GB..60GB', '40GB 60GB']) {
        expect(matches(`memory between ${range}`, big)).toBe(true);
        expect(matches(`memory between ${range}`, small)).toBe(false);
      }
    });

    it('matches nothing for a value it cannot read', () => {
      expect(matches('memory > lots', big)).toBe(false);
      expect(matches('memory between (40GB, lots)', big)).toBe(false);
    });
  });

  it('reads a between the same way for a field without units', () => {
    for (const range of ['(100, 200)', '100..200', '100,200', '100 200']) {
      expect(matches(`latency between ${range}`, small)).toBe(true);
      expect(matches(`latency between ${range}`, big)).toBe(false);
    }
    expect(matches('latency > 100', small)).toBe(true);
  });
});

describe('DynamicSearchBar suggestions', () => {
  const SearchBar = () => {
    const [value, setValue] = useState('');
    return (
      <DynamicSearchBar fields={FIELDS} queries={[big, small]} value={value} onChange={setValue} />
    );
  };

  const type = (text: string) =>
    fireEvent.change(screen.getByLabelText('Dynamic search bar'), { target: { value: text } });

  it('offers AND and OR once both bounds of a between with units are typed', () => {
    render(<SearchBar />);

    type('memory between (40GB, 60GB)');

    expect(screen.getByText('AND')).toBeInTheDocument();
    expect(screen.getByText('OR')).toBeInTheDocument();
  });

  it('offers values while a between has one bound', () => {
    render(<SearchBar />);

    type('memory between (40GB, ');

    expect(screen.queryByText('AND')).not.toBeInTheDocument();
    expect(screen.getByText('1024')).toBeInTheDocument();
  });
});

describe('DynamicSearchBar picked values', () => {
  const OPAQUE_FIELDS: FieldDef[] = [
    {
      label: 'X-Opaque-Id',
      key: 'opaque_id',
      accessor: (q) => (q as unknown as { opaque_id?: string }).opaque_id,
      type: 'string',
    },
  ];
  const opaqueMap = new Map(OPAQUE_FIELDS.map((f) => [f.key, f]));
  const quoted = { opaque_id: '"nightly-job"' } as unknown as SearchQueryRecord;
  const plain = { opaque_id: 'nightly-job' } as unknown as SearchQueryRecord;

  const SearchBar = () => {
    const [value, setValue] = useState('');
    return (
      <DynamicSearchBar
        fields={OPAQUE_FIELDS}
        queries={[quoted, plain]}
        value={value}
        onChange={setValue}
      />
    );
  };

  const pick = (label: string) => {
    const option = screen
      .getAllByRole('option')
      .find((o) => o.querySelector('span')?.textContent === label) as HTMLElement;
    expect(option).toBeTruthy();
    fireEvent.mouseDown(option);
  };

  it('keeps the quotes that are part of a picked value', () => {
    render(<SearchBar />);
    const input = screen.getByLabelText('Dynamic search bar') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'opaque_id = ' } });
    pick('"nightly-job"');

    expect(input.value).toBe('opaque_id = ""nightly-job"" ');
    const parsed = parseExpression(input.value);
    expect(parsed.conditions[0].value).toBe('"nightly-job"');
    expect(evaluateExpression(quoted, parsed, opaqueMap)).toBe(true);
    expect(evaluateExpression(plain, parsed, opaqueMap)).toBe(false);
  });

  it('leaves a picked value without spaces or quotes as it is', () => {
    render(<SearchBar />);
    const input = screen.getByLabelText('Dynamic search bar') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'opaque_id = ' } });
    pick('nightly-job');

    expect(input.value).toBe('opaque_id = nightly-job ');
    expect(evaluateExpression(plain, parseExpression(input.value), opaqueMap)).toBe(true);
  });
});
