import { isEmptyBinding, jsonResponse, textResponse } from './http.js';

export const DASHBOARD_DISABLED_MESSAGE = 'Dashboard is disabled. Please bind a KV namespace to use this feature.';
export const BASIC_AUTH_CHALLENGE = 'Basic realm="my scope", charset="UTF-8"';

export function basicAuthentication(request) {
  const authorization = request.headers.get('Authorization') || '';
  const [scheme, encoded] = authorization.split(' ');

  if (!encoded || scheme !== 'Basic') {
    return badRequestResponse('Malformed authorization header.');
  }

  let value;
  try {
    value = atob(encoded);
  } catch {
    return badRequestResponse('Invalid authorization value.');
  }

  const buffer = Uint8Array.from(value, character => character.charCodeAt(0));
  const decoded = new TextDecoder().decode(buffer).normalize();
  const index = decoded.indexOf(':');

  if (index === -1 || /[\0-\x1F\x7F]/.test(decoded)) {
    return badRequestResponse('Invalid authorization value.');
  }

  return {
    user: decoded.substring(0, index),
    pass: decoded.substring(index + 1),
  };
}

export function dashboardDisabledResponse() {
  return textResponse(DASHBOARD_DISABLED_MESSAGE, { status: 200 });
}

export function basicAuthChallengeResponse() {
  return textResponse('You need to login.', {
    status: 401,
    headers: {
      'WWW-Authenticate': BASIC_AUTH_CHALLENGE,
      'Cache-Control': 'no-store',
    },
  });
}

export function unauthorizedResponse(reason) {
  return textResponse(reason, {
    status: 401,
    statusText: 'Unauthorized',
    headers: plainTextHeaders(reason),
  });
}

function badRequestResponse(reason) {
  return textResponse(reason, {
    status: 400,
    statusText: 'Bad Request',
    headers: plainTextHeaders(reason),
  });
}

function plainTextHeaders(reason) {
  return {
    'Content-Type': 'text/plain;charset=UTF-8',
    'Cache-Control': 'no-store',
    'Content-Length': new TextEncoder().encode(reason).length,
  };
}

export function authenticateUploadRequest(request, env) {
  const hasUser = !isEmptyBinding(env.UPLOAD_BASIC_USER);
  const hasPass = !isEmptyBinding(env.UPLOAD_BASIC_PASS);

  if (!hasUser && !hasPass) {
    return null;
  }

  if (!hasUser || !hasPass) {
    return jsonResponse(
      { error: 'UPLOAD_BASIC_USER and UPLOAD_BASIC_PASS must both be configured to protect uploads' },
      { status: 500 }
    );
  }

  if (!request.headers.has('Authorization')) {
    if (request.headers.get('X-Upload-Client') === 'web') {
      return unauthorizedResponse('Upload credentials required.');
    }
    return basicAuthChallengeResponse();
  }

  const credentials = basicAuthentication(request);
  if (credentials instanceof Response) {
    return credentials;
  }

  const isUploader = env.UPLOAD_BASIC_USER === credentials.user && env.UPLOAD_BASIC_PASS === credentials.pass;
  const isAdmin = !isEmptyBinding(env.BASIC_USER) && !isEmptyBinding(env.BASIC_PASS)
    && env.BASIC_USER === credentials.user && env.BASIC_PASS === credentials.pass;

  if (!isUploader && !isAdmin) {
    return unauthorizedResponse('Invalid upload credentials.');
  }

  return null;
}

export function authenticateManageRequest(request, env) {
  if (isEmptyBinding(env.img_url)) {
    return dashboardDisabledResponse();
  }

  if (isEmptyBinding(env.BASIC_USER)) {
    return null;
  }

  if (!request.headers.has('Authorization')) {
    return basicAuthChallengeResponse();
  }

  const credentials = basicAuthentication(request);
  if (credentials instanceof Response) {
    return credentials;
  }

  if (env.BASIC_USER !== credentials.user || env.BASIC_PASS !== credentials.pass) {
    return unauthorizedResponse('Invalid credentials.');
  }

  return null;
}
