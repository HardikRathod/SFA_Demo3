async function apiRequest(path, method, payload, signal) {
  const response = await fetch(path, {
    method,
    signal,
    headers: payload === undefined ? undefined : {'Content-Type': 'application/json'},
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  if (response.status === 204) return;
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const problem = new Error(typeof result?.detail === 'string' ? result.detail : 'Fieldline is unavailable.');
    problem.status = response.status;
    throw problem;
  }
  return result;
}

export async function adminRequest(path = '', method = 'GET', payload, signal) {
  try {
    return await apiRequest('/api/admin' + path, method, payload, signal);
  } catch (problem) {
    if (problem.status === 401 && !signal?.aborted) window.dispatchEvent(new Event('fieldline-session-expired'));
    throw problem;
  }
}

export function authRequest(path, method = 'GET', payload, signal) {
  return apiRequest('/api/auth' + path, method, payload, signal);
}
