export class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
async function request(method, path, body, { headers = {}, raw = false } = {}) {
  const bytes = body instanceof Uint8Array;
  let res;
  try {
    res = await fetch(`api${path}`, {
      method, credentials: 'same-origin',
      headers: { 'x-icod': '1', ...(body !== undefined && { 'content-type': bytes ? 'application/octet-stream' : 'application/json' }), ...headers },
      body: body === undefined ? undefined : bytes ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Le serveur ne répond pas. Vérifie ta connexion.');
  }
  if (res.ok && raw) return new Uint8Array(await res.arrayBuffer());
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 401 && !path.startsWith('/auth')) dispatchEvent(new Event('icod:signed-out'));
  throw new ApiError(res.status, data.error || `Le serveur a répondu ${res.status}.`, data.code);
}
export const api = {
  get: (p, o) => request('GET', p, undefined, o),
  post: (p, b = {}, o) => request('POST', p, b, o),
  put: (p, b = {}, o) => request('PUT', p, b, o),
  patch: (p, b = {}) => request('PATCH', p, b),
  del: (p, b) => request('DELETE', p, b),
};
