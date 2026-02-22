(function setupSaasRuntime() {
  const defaultApiBase = "http://127.0.0.1:3301";
  const saved = localStorage.getItem("saas_api_base");
  let apiBase = saved || defaultApiBase;

  function sanitizeBase(url) {
    return String(url || "")
      .trim()
      .replace(/\/+$/, "");
  }

  function setApiBase(url) {
    const value = sanitizeBase(url);
    if (!value) {
      throw new Error("API base URL is required");
    }
    apiBase = value;
    localStorage.setItem("saas_api_base", value);
    return apiBase;
  }

  async function request(path, options = {}) {
    const method = options.method || "GET";
    const headers = new Headers(options.headers || {});
    let body = options.body;

    if (body && typeof body === "object" && !(body instanceof FormData)) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(body);
    }

    const res = await fetch(`${apiBase}${path}`, {
      method,
      headers,
      body
    });

    const contentType = res.headers.get("content-type") || "";
    const payload = contentType.includes("application/json")
      ? await res.json()
      : await res.text();

    if (!res.ok) {
      const message =
        (payload && typeof payload === "object" && (payload.error || payload.detail)) ||
        `HTTP ${res.status}`;
      throw new Error(message);
    }

    return payload;
  }

  function formatNumber(value) {
    return Number(value || 0).toLocaleString("en-US");
  }

  function formatCurrency(value) {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 0
    }).format(Number(value || 0));
  }

  function escapeHtml(input) {
    return String(input || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  window.SAAS = {
    getApiBase: () => apiBase,
    setApiBase,
    request,
    formatNumber,
    formatCurrency,
    escapeHtml
  };
})();
