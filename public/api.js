(function apiModule(root, factory) {
  const exported = factory();
  if (typeof module === 'object' && module.exports) module.exports = exported;
  else root.PanelApi = exported;
}(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  class ApiError extends Error {
    constructor(status, code, message) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
    }
  }

  function createApiClient(fetchImpl) {
    async function request(method, url, body) {
      const options = { method, credentials: 'same-origin', headers: {} };
      if (body !== undefined) {
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(body);
      }

      const response = await fetchImpl(url, options);
      const contentType = response.headers.get('content-type') || '';
      const payload = contentType.includes('application/json')
        ? await response.json()
        : null;
      if (!response.ok) {
        throw new ApiError(
          response.status,
          payload?.error?.code || 'REQUEST_FAILED',
          payload?.error?.message || 'Request failed',
        );
      }
      return response.status === 204 ? null : payload;
    }

    return {
      get: (url) => request('GET', url),
      post: (url, body) => request('POST', url, body),
      put: (url, body) => request('PUT', url, body),
      delete: (url) => request('DELETE', url),
      async download(url) {
        const response = await fetchImpl(url, { method: 'GET', credentials: 'same-origin' });
        if (!response.ok) {
          throw new ApiError(response.status, 'DOWNLOAD_FAILED', 'Download failed');
        }
        return response.blob();
      },
    };
  }

  return { ApiError, createApiClient };
}));
