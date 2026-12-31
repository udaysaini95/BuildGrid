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

export function fetchEvents() {
  return requestJson("/api/events");
}

export function fetchMyBookings(token) {
  return requestJson("/api/bookings", { token });
}

export function createBookingApi(token, payload) {
  return requestJson("/api/bookings", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function cancelBookingApi(token, bookingId) {
  return requestJson(`/api/bookings/${bookingId}/cancel`, {
    method: "POST",
    token,
    body: JSON.stringify({}),
  });
}
