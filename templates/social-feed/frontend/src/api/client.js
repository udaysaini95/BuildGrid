function resolveApiUrl(path) {
  if (
    typeof document !== "undefined" &&
    document.baseURI &&
    document.baseURI.includes("/p/")
  ) {
    return new URL(path.replace(/^\//, ""), document.baseURI).toString();
  }
  return path;
}

async function requestJson(path, options = {}) {
  const res = await fetch(resolveApiUrl(path), {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export function loginDemo(email, password) {
  return requestJson("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function fetchFeed(token) {
  return requestJson("/api/feed", { token });
}

export function likePostApi(token, postId) {
  return requestJson(`/api/posts/${postId}/like`, { method: "POST", token });
}

export function fetchNotifications(token) {
  return requestJson("/api/notifications", { token });
}

export function fetchUnreadCount(token) {
  return requestJson("/api/notifications/unread-count", { token });
}

export function markAllReadApi(token) {
  return requestJson("/api/notifications/read-all", { method: "PATCH", token });
}

export function searchPlatformApi(q, signal) {
  const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
  return requestJson(`/api/search${qs}`, { signal });
}
