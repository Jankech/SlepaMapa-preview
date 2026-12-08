(() => {
  const endpoint = (window.SLEPAMAPA_ANALYTICS_URL || "").replace(/\/+$/, "");
  async function request(path, options = {}) {
    if (!endpoint) throw new Error("Chybí URL analytického Workeru.");
    const response = await fetch(endpoint + (path.startsWith("/") ? path : "/" + path), options);
    let data = null; try { data = await response.json(); } catch {}
    if (!response.ok) throw new Error(data?.error || ("HTTP " + response.status));
    return data;
  }
  const get = (path, options = {}) => request(path, { cache: "no-store", ...options });
  function post(path, data, options = {}) {
    const { adminToken, ...fetchOptions } = options;
    const headers = { "Content-Type": "application/json", ...(fetchOptions.headers || {}) };
    if (adminToken) headers["X-Admin-Token"] = adminToken;
    return request(path, { ...fetchOptions, method: "POST", headers, body: JSON.stringify(data) });
  }
  window.SlepaMapaApi = Object.freeze({ isConfigured: () => Boolean(endpoint), request, get, post });
})();
