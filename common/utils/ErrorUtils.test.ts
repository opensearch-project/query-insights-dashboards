/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { ApiResponse, errors } from '@opensearch-project/opensearch';
import { HttpFetchError } from '../../../../src/core/public/http/http_fetch_error';
import {
  getErrorMessage,
  getErrorStatusCode,
  getMissingPermissions,
  isFailedResponse,
  isForbiddenError,
  isSecurityExceptionError,
} from './ErrorUtils';

const createErrorBody = (type: string, reason: string, status: number) => ({
  error: {
    root_cause: [{ type, reason }],
    type,
    reason,
  },
  status,
});

// What the opensearch-js client rejects with on the server.
const createResponseError = (statusCode: number, body: unknown) =>
  new errors.ResponseError({
    body: body as ApiResponse['body'],
    statusCode,
    headers: {},
    warnings: null,
    meta: {} as ApiResponse['meta'],
  });

// What core.http rejects with in the browser when a route returns an error response.
const createHttpFetchError = (statusCode: number, statusText: string, body?: unknown) =>
  new HttpFetchError(
    statusText,
    'Error',
    {} as Request,
    { status: statusCode, statusText } as Response,
    body
  );

describe('ErrorUtils', () => {
  it.each([
    [{ statusCode: 403 }],
    [{ meta: { statusCode: 403 } }],
    [{ response: { status: 403 } }],
    [{ response: { statusCode: 403 } }],
    [{ body: { statusCode: 403 } }],
    [{ body: { status: 403 } }],
  ])('recognizes a 403 status from supported error shapes', (error) => {
    expect(isForbiddenError(error)).toBe(true);
  });

  it('recognizes an OpenSearch security exception', () => {
    expect(
      isForbiddenError({
        meta: {
          body: {
            error: {
              type: 'security_exception',
            },
          },
        },
      })
    ).toBe(true);
  });

  it.each([400, 401])('preserves an explicit %i status on a security exception', (statusCode) => {
    const error = {
      statusCode,
      body: {
        error: {
          type: 'security_exception',
        },
      },
    };

    expect(isSecurityExceptionError(error)).toBe(true);
    expect(isForbiddenError(error)).toBe(false);
  });

  it('recognizes a direct security exception type', () => {
    expect(isSecurityExceptionError({ type: 'security_exception' })).toBe(true);
  });

  it('recognizes a security exception in a top-level error string', () => {
    expect(
      isForbiddenError({
        ok: false,
        error: '[security_exception] no permissions for live queries',
      })
    ).toBe(true);
  });

  it('recognizes the legacy data source failure envelope', () => {
    expect(
      isForbiddenError({
        ok: false,
        response: 'Data Source Error: [security_exception] no permissions for top queries',
      })
    ).toBe(true);
  });

  it('recognizes a nested legacy data source failure envelope', () => {
    expect(
      isForbiddenError({
        ok: true,
        response: {
          ok: false,
          response: 'Data Source Error: [security_exception] no permissions for top queries',
        },
      })
    ).toBe(true);
  });

  it('does not classify an unrelated error as forbidden', () => {
    expect(isForbiddenError(new Error('Service unavailable'))).toBe(false);
  });

  describe('cluster blocks', () => {
    const readOnlyReason = 'blocked by: [FORBIDDEN/6/cluster read-only (api)];';
    const readOnlyAllowDeleteReason =
      'blocked by: [FORBIDDEN/13/cluster read-only / allow delete (api)];';

    it.each([
      [
        'a legacy client error',
        {
          statusCode: 403,
          message: `[cluster_block_exception] ${readOnlyReason}`,
          body: createErrorBody('cluster_block_exception', readOnlyReason, 403),
        },
      ],
      [
        'an opensearch-js response error',
        createResponseError(
          403,
          createErrorBody('cluster_block_exception', readOnlyAllowDeleteReason, 403)
        ),
      ],
      [
        'a block in the root cause',
        {
          statusCode: 403,
          body: {
            error: {
              root_cause: [{ type: 'cluster_block_exception', reason: readOnlyReason }],
              type: 'exception',
              reason: 'failed to update settings',
            },
          },
        },
      ],
      [
        'a data source error message',
        {
          statusCode: 403,
          message: `Data Source Error: [cluster_block_exception] ${readOnlyAllowDeleteReason}`,
        },
      ],
      [
        "the server's response with a passed-through block message",
        createHttpFetchError(403, 'Forbidden', {
          statusCode: 403,
          error: 'Forbidden',
          message: `[cluster_block_exception] ${readOnlyReason}`,
        }),
      ],
      [
        "the server's response with only the block reason",
        createHttpFetchError(403, 'Forbidden', {
          statusCode: 403,
          error: 'Forbidden',
          message: readOnlyReason,
        }),
      ],
    ])('does not classify %s as forbidden', (_description, error) => {
      expect(isForbiddenError(error)).toBe(false);
    });

    it.each([
      [
        'a security exception',
        createResponseError(
          403,
          createErrorBody(
            'security_exception',
            'no permissions for [cluster:admin/settings/update] and User [name=alice, backend_roles=[], requestedTenant=null]',
            403
          )
        ),
      ],
      [
        'an AWS authorization error',
        createResponseError(403, {
          Message:
            'User: arn:aws:iam::123456789012:user/example is not authorized to perform: es:ESHttpPut',
        }),
      ],
      ['a bare 403 response error', createResponseError(403, undefined)],
      ['a bare 403 response in the browser', createHttpFetchError(403, 'Forbidden')],
      [
        "the server's sanitized access-denied response",
        createHttpFetchError(403, 'Forbidden', {
          statusCode: 403,
          error: 'Forbidden',
          message: "You don't have permission to update Query Insights settings.",
        }),
      ],
      [
        'a security exception for a user named like a block',
        {
          statusCode: 403,
          message:
            '[security_exception] no permissions for [cluster:admin/settings/update] and User [name=cluster_block_exception]',
        },
      ],
    ])('still classifies %s as forbidden', (_description, error) => {
      expect(isForbiddenError(error)).toBe(true);
    });
  });

  it('returns undefined when an error has no numeric status', () => {
    expect(getErrorStatusCode({ statusCode: '403' })).toBeUndefined();
  });

  it('recognizes a resolved failure envelope', () => {
    expect(isFailedResponse({ ok: false, response: 'Failed' })).toBe(true);
    expect(isFailedResponse({ ok: true, response: {} })).toBe(false);
  });

  describe('getErrorMessage', () => {
    const serverMessage = '[illegal_argument_exception] window size is invalid';

    it.each([
      [400, 'Bad Request'],
      [500, 'Internal Server Error'],
      // HTTP/2 responses have no status text.
      [400, ''],
    ])('prefers the server message over the %i status text %j', (statusCode, statusText) => {
      const error = createHttpFetchError(statusCode, statusText, {
        statusCode,
        error: 'Bad Request',
        message: serverMessage,
      });

      expect(getErrorMessage(error)).toBe(serverMessage);
    });

    it('falls back to the status text when the server sent no message', () => {
      expect(getErrorMessage(createHttpFetchError(502, 'Bad Gateway'))).toBe('Bad Gateway');
    });

    // A response that is not JSON, such as a proxy's error page, leaves the raw text as the body.
    it.each([
      [
        'an HTML',
        '<html>\r\n<head><title>504 Gateway Time-out</title></head>\r\n<body>\r\n<center><h1>504 Gateway Time-out</h1></center>\r\n</body>\r\n</html>\r\n',
      ],
      ['a text', 'upstream request timeout'],
    ])('does not return %s response body as the message', (_kind, body) => {
      // HTTP/2 responses have no status text, so the caller's fallback applies.
      expect(getErrorMessage(createHttpFetchError(504, '', body))).toBeUndefined();
      expect(getErrorMessage(createHttpFetchError(504, 'Gateway Time-out', body))).toBe(
        'Gateway Time-out'
      );
    });

    it.each([
      ['with', createErrorBody('illegal_argument_exception', 'window size is invalid', 400)],
      [
        'without',
        { error: { type: 'illegal_argument_exception', reason: 'window size is invalid' } },
      ],
    ])('prefers the OpenSearch reason of a response error %s a root cause', (_kind, body) => {
      expect(getErrorMessage(createResponseError(400, body))).toBe('window size is invalid');
    });

    it.each([
      [
        'a legacy client error',
        {
          statusCode: 400,
          message: serverMessage,
          body: createErrorBody('illegal_argument_exception', 'window size is invalid', 400),
        },
        serverMessage,
      ],
      [
        'a data source error',
        {
          statusCode: 400,
          message: `Data Source Error: ${serverMessage}`,
          body: createErrorBody('illegal_argument_exception', 'window size is invalid', 400),
        },
        `Data Source Error: ${serverMessage}`,
      ],
      [
        'a failure envelope',
        { ok: false, error: 'Live queries unavailable' },
        'Live queries unavailable',
      ],
      [
        'a failure envelope with a string response',
        { ok: false, response: 'Unable to update settings' },
        'Unable to update settings',
      ],
      ['a plain error', new Error('Service unavailable'), 'Service unavailable'],
    ])('keeps the message of %s', (_description, error, expectedMessage) => {
      expect(getErrorMessage(error)).toBe(expectedMessage);
    });

    it.each(['', '   '])('skips the blank message %j', (message) => {
      expect(getErrorMessage({ message, error: 'Service unavailable' })).toBe(
        'Service unavailable'
      );
      expect(getErrorMessage(new Error(message))).toBeUndefined();
    });

    it('still detects a security exception whose reason is preferred', () => {
      const error = createResponseError(
        403,
        createErrorBody(
          'security_exception',
          'no permissions for [cluster:monitor/state] and User [name=alice, backend_roles=[], requestedTenant=null]',
          403
        )
      );

      expect(isSecurityExceptionError(error)).toBe(true);
      expect(isForbiddenError(error)).toBe(true);
    });
  });

  describe('getMissingPermissions', () => {
    const userClause = 'User [name=alice, backend_roles=[analyst], requestedTenant=null]';

    it.each([
      [
        'a legacy client error',
        {
          statusCode: 403,
          message: `[security_exception] no permissions for [cluster:monitor/state] and ${userClause}`,
        },
        'cluster:monitor/state',
      ],
      [
        'an opensearch-js response error',
        createResponseError(
          403,
          createErrorBody(
            'security_exception',
            `no permissions for [indices:data/read/search, indices:data/read/msearch] and ${userClause}`,
            403
          )
        ),
        'indices:data/read/search, indices:data/read/msearch',
      ],
      [
        'a data source error',
        {
          statusCode: 403,
          message: `Data Source Error: [security_exception] no permissions for [cluster:admin/opensearch/insights/top_queries] and ${userClause}`,
        },
        'cluster:admin/opensearch/insights/top_queries',
      ],
    ])('returns the denied actions of %s', (_description, error, expectedPermissions) => {
      expect(getMissingPermissions(error)).toBe(expectedPermissions);
    });

    it.each([
      ['an empty action list', `[security_exception] no permissions for [] and ${userClause}`],
      ['a message without an action list', '[security_exception] no permissions for top queries'],
      ['an unrelated message', 'Service unavailable'],
    ])('returns nothing for %s', (_description, message) => {
      expect(getMissingPermissions({ statusCode: 403, message })).toBeUndefined();
    });
  });
});
