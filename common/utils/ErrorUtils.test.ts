/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { ApiResponse, errors } from '@opensearch-project/opensearch';
import { errors as LegacyErrors } from 'elasticsearch';
import { HttpFetchError } from '../../../../src/core/public/http/http_fetch_error';
import { QUERY_INSIGHTS_ACCESS_DENIED_TITLE } from '../constants';
import {
  getErrorMessage,
  getErrorStatusCode,
  getMissingPermissions,
  isFailedResponse,
  isForbiddenError,
  isSecurityExceptionError,
} from './ErrorUtils';

const createErrorBody = (type: string, reason: string, status: number) => ({
  error: { root_cause: [{ type, reason }], type, reason },
  status,
});

const userClause = 'User [name=alice, backend_roles=[analyst], requestedTenant=null]';
const denial = (actions: string) => `no permissions for [${actions}] and ${userClause}`;
const securityMessage = `[security_exception] ${denial('cluster:monitor/state')}`;
const securityBody = createErrorBody('security_exception', denial('cluster:monitor/state'), 403);
const dataSourceFailure = { ok: false, response: `Data Source Error: ${securityMessage}` };
const blockReason = 'blocked by: [FORBIDDEN/6/cluster read-only (api)];';
const blockMessage = `[cluster_block_exception] ${blockReason}`;
const blockBody = createErrorBody('cluster_block_exception', blockReason, 403);

// What the opensearch-js client rejects with on the server.
const createResponseError = (statusCode: number, body: unknown) =>
  new errors.ResponseError({
    body: body as ApiResponse['body'],
    statusCode,
    headers: {},
    warnings: null,
    meta: {} as ApiResponse['meta'],
  });

const LegacyStatusErrors = LegacyErrors as unknown as Record<
  number,
  new (error: unknown, metadata: { statusCode: number; response?: string }) => Error
>;

// The legacy client rejects with a '[type] reason' message, the raw response and its parsed body.
const createLegacyError = (statusCode: number, body: unknown) =>
  Object.assign(
    new LegacyStatusErrors[statusCode]((body as { error?: unknown } | undefined)?.error, {
      statusCode,
      response: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { body, status: statusCode }
  );

// What core.http rejects with in the browser when a route returns an error response.
const createHttpFetchError = (statusCode: number, statusText: string, body?: unknown) =>
  new HttpFetchError(
    statusText,
    'Error',
    {} as Request,
    { status: statusCode, statusText } as Response,
    body
  );

// What the browser gets for a 403 response from this plugin's server.
const createServerForbiddenError = (message: string) =>
  createHttpFetchError(403, 'Forbidden', { statusCode: 403, error: 'Forbidden', message });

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

  it.each([
    ['a security exception in meta', { meta: { body: { error: { type: 'security_exception' } } } }],
    ['a direct security exception type', { type: 'security_exception' }],
    ['a security exception in a top-level error string', { ok: false, error: securityMessage }],
    ['the legacy data source failure envelope', dataSourceFailure],
    ['a nested legacy data source failure envelope', { ok: true, response: dataSourceFailure }],
  ])('recognizes %s without a status as forbidden', (_description, error) => {
    expect(isForbiddenError(error)).toBe(true);
  });

  it.each([400, 401])('preserves an explicit %i status on a security exception', (statusCode) => {
    const error = { statusCode, body: { error: { type: 'security_exception' } } };

    expect(isSecurityExceptionError(error)).toBe(true);
    expect(isForbiddenError(error)).toBe(false);
  });

  it('does not classify an unrelated error as forbidden', () => {
    expect(isForbiddenError(new Error('Service unavailable'))).toBe(false);
  });

  // The same OpenSearch response as each client rejects with it. This plugin's server sanitizes a
  // denial before the browser sees it and passes a cluster block through.
  it.each([
    ['a legacy client denial', createLegacyError(403, securityBody), true, true],
    ['an opensearch-js denial', createResponseError(403, securityBody), true, true],
    [
      'a browser denial',
      createServerForbiddenError(QUERY_INSIGHTS_ACCESS_DENIED_TITLE),
      true,
      false,
    ],
    ['a legacy client cluster block', createLegacyError(403, blockBody), false, false],
    ['an opensearch-js cluster block', createResponseError(403, blockBody), false, false],
    ['a browser cluster block', createServerForbiddenError(blockMessage), false, false],
  ])('classifies %s', (_description, error, forbidden, securityException) => {
    expect(getErrorStatusCode(error)).toBe(403);
    expect(isForbiddenError(error)).toBe(forbidden);
    expect(isSecurityExceptionError(error)).toBe(securityException);
    expect(getMissingPermissions(error)).toBe(
      securityException ? 'cluster:monitor/state' : undefined
    );
  });

  describe('cluster blocks', () => {
    it.each([
      ['a legacy error', { statusCode: 403, message: blockMessage, body: blockBody }],
      ['an opensearch-js response error', createResponseError(403, blockBody)],
      [
        'a block in the root cause',
        {
          statusCode: 403,
          body: { error: { type: 'exception', root_cause: [{ type: 'cluster_block_exception' }] } },
        },
      ],
      ['a data source error', { statusCode: 403, message: `Data Source Error: ${blockMessage}` }],
      ["the server's passed-through block message", createServerForbiddenError(blockMessage)],
      ["the server's block reason alone", createServerForbiddenError(blockReason)],
    ])('does not classify %s as forbidden', (_description, error) => {
      expect(isForbiddenError(error)).toBe(false);
    });

    it.each([
      ['a security exception', createResponseError(403, securityBody)],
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
        createServerForbiddenError("You don't have permission to update Query Insights settings."),
      ],
      [
        'a security exception for a user named like a block',
        {
          statusCode: 403,
          message: '[security_exception] no permissions and User [name=cluster_block_exception]',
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
    const reason = 'window size is invalid';
    const serverMessage = `[illegal_argument_exception] ${reason}`;
    const invalidBody = createErrorBody('illegal_argument_exception', reason, 400);

    // HTTP/2 responses have no status text.
    it.each([
      [400, 'Bad Request'],
      [500, 'Internal Server Error'],
      [400, ''],
    ])('prefers the server message over the %i status text %j', (statusCode, statusText) => {
      const body = { statusCode, error: 'Bad Request', message: serverMessage };
      const error = createHttpFetchError(statusCode, statusText, body);

      expect(getErrorMessage(error)).toBe(serverMessage);
    });

    it('falls back to the status text when the server sent no message', () => {
      expect(getErrorMessage(createHttpFetchError(502, 'Bad Gateway'))).toBe('Bad Gateway');
    });

    // A response that is not JSON, such as a proxy's error page, leaves the raw text as the body.
    it.each([
      ['an HTML', '<html><body><h1>504 Gateway Time-out</h1></body></html>'],
      ['a text', 'upstream request timeout'],
    ])('does not return %s response body as the message', (_kind, body) => {
      expect(getErrorMessage(createHttpFetchError(504, '', body))).toBeUndefined();
      expect(getErrorMessage(createHttpFetchError(504, 'Gateway Time-out', body))).toBe(
        'Gateway Time-out'
      );
    });

    it.each([
      ['with', invalidBody],
      ['without', { error: { type: 'illegal_argument_exception', reason } }],
    ])('prefers the OpenSearch reason of a response error %s a root cause', (_kind, body) => {
      expect(getErrorMessage(createResponseError(400, body))).toBe(reason);
    });

    it.each([
      ['a legacy error', { message: serverMessage, body: invalidBody }, serverMessage],
      ['a failure envelope', { ok: false, error: 'Unavailable' }, 'Unavailable'],
      ['a failure envelope with a string response', { ok: false, response: 'Failed' }, 'Failed'],
      ['a plain error', new Error('Service unavailable'), 'Service unavailable'],
    ])('keeps the message of %s', (_description, error, expectedMessage) => {
      expect(getErrorMessage(error)).toBe(expectedMessage);
    });

    it.each(['', '   '])('skips the blank message %j', (message) => {
      expect(getErrorMessage({ message, error: 'Unavailable' })).toBe('Unavailable');
      expect(getErrorMessage(new Error(message))).toBeUndefined();
    });
  });

  describe('getMissingPermissions', () => {
    const searchActions = 'indices:data/read/search, indices:data/read/msearch';

    // Detection must not depend on getErrorMessage, which prefers the bare reason.
    it.each([
      ['a legacy error', { statusCode: 403, message: securityMessage }, 'cluster:monitor/state'],
      [
        'an opensearch-js response error',
        createResponseError(403, createErrorBody('security_exception', denial(searchActions), 403)),
        searchActions,
      ],
      [
        'a data source error',
        { statusCode: 403, message: `Data Source Error: ${securityMessage}` },
        'cluster:monitor/state',
      ],
    ])('recognizes %s and returns its denied actions', (_description, error, permissions) => {
      expect(isSecurityExceptionError(error)).toBe(true);
      expect(getMissingPermissions(error)).toBe(permissions);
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
