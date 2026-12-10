/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

type ErrorRecord = Record<string, unknown>;

const asErrorRecord = (value: unknown): ErrorRecord | undefined =>
  typeof value === 'object' && value !== null ? (value as ErrorRecord) : undefined;

const getProperty = (value: unknown, property: string): unknown => asErrorRecord(value)?.[property];

const getErrorContainers = (error: unknown, includeRawBodies = true): unknown[] => {
  const meta = getProperty(error, 'meta');
  const response = getProperty(error, 'response');
  // A string body is the raw response, such as a proxy's HTML error page. It can help identify
  // an error but is not a message to show.
  const getBody = (container: unknown) => {
    const body = getProperty(container, 'body');
    return includeRawBodies || typeof body !== 'string' ? body : undefined;
  };

  return [
    error,
    meta,
    getBody(meta),
    getBody(error),
    response,
    getBody(response),
    getProperty(response, 'response'),
  ].filter((container) => container != null);
};

const getSecurityExceptionType = (error: unknown): string | undefined => {
  for (const container of getErrorContainers(error)) {
    const type =
      getProperty(getProperty(container, 'error'), 'type') ?? getProperty(container, 'type');
    if (typeof type === 'string') return type;
  }
};

const getErrorMessages = (error: unknown, includeRawBodies = true): string[] => {
  const messages: string[] = [];

  for (const container of getErrorContainers(error, includeRawBodies)) {
    if (typeof container === 'string') {
      messages.push(container);
      continue;
    }

    for (const message of [
      getProperty(container, 'message'),
      getProperty(container, 'reason'),
      getProperty(container, 'error'),
      getProperty(getProperty(container, 'error'), 'reason'),
    ]) {
      if (typeof message === 'string') messages.push(message);
    }
  }

  return messages;
};

// Some errors carry only a generic top-level message. In the browser, core.http rejects with an
// HttpFetchError whose message is the HTTP status text, while body.message holds the server's
// message. On the server, an opensearch-js ResponseError keeps the OpenSearch reason in meta.body.
const getBackendMessages = (error: unknown): unknown[] => [
  getProperty(getProperty(error, 'body'), 'message'),
  getProperty(getProperty(getProperty(getProperty(error, 'meta'), 'body'), 'error'), 'reason'),
];

const hasText = (message: unknown): message is string =>
  typeof message === 'string' && message.trim() !== '';

export const getErrorMessage = (error: unknown): string | undefined =>
  [...getBackendMessages(error), ...getErrorMessages(error, false)].find(hasText);

export const getErrorStatusCode = (error: unknown): number | undefined => {
  for (const container of getErrorContainers(error)) {
    const statusCode = getProperty(container, 'statusCode') ?? getProperty(container, 'status');
    if (typeof statusCode === 'number') return statusCode;
  }
};

export const isFailedResponse = (response: unknown): boolean =>
  getProperty(response, 'ok') === false;

export const isSecurityExceptionError = (error: unknown): boolean =>
  getSecurityExceptionType(error) === 'security_exception' ||
  getErrorMessages(error).some((message) => message.includes('[security_exception]'));

// The security plugin lists the denied actions before the user, as in
// 'no permissions for [cluster:monitor/state] and User [name=...]'. Only the actions are returned.
export const getMissingPermissions = (error: unknown): string | undefined => {
  for (const message of getErrorMessages(error)) {
    const permissions = message.match(/no permissions for \[([^\]]+)\]/)?.[1];
    if (permissions) return permissions;
  }
};

const CLUSTER_BLOCK_EXCEPTION = 'cluster_block_exception';

const getErrorTypes = (container: unknown): unknown[] => {
  const error = getProperty(container, 'error');
  const rootCause = getProperty(error, 'root_cause');
  return [
    getProperty(container, 'type'),
    getProperty(error, 'type'),
    ...(Array.isArray(rootCause) ? rootCause.map((cause) => getProperty(cause, 'type')) : []),
  ];
};

// OpenSearch also returns 403 for cluster blocks, such as cluster.blocks.read_only, which are not
// permission errors. In the browser only the passed-through block message is available.
const isClusterBlockError = (error: unknown): boolean =>
  !isSecurityExceptionError(error) &&
  (getErrorContainers(error).some((container) =>
    getErrorTypes(container).includes(CLUSTER_BLOCK_EXCEPTION)
  ) ||
    getErrorMessages(error).some(
      (message) =>
        message.includes(CLUSTER_BLOCK_EXCEPTION) || message.includes('blocked by: [FORBIDDEN/')
    ));

export const isForbiddenError = (error: unknown): boolean => {
  if (isClusterBlockError(error)) return false;
  const statusCode = getErrorStatusCode(error);
  return statusCode === undefined ? isSecurityExceptionError(error) : statusCode === 403;
};
