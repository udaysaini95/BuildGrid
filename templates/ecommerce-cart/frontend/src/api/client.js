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

export function fetchProducts({ q = "", category = "" } = {}, signal) {
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (category.trim()) params.set("category", category.trim());
  const qs = params.toString();
  return requestJson(qs ? `/api/products?${qs}` : "/api/products", { signal });
}

export function fetchCart(token) {
  return requestJson("/api/cart", { token });
}

export function addCartItem(token, productId, quantity = 1) {
  return requestJson("/api/cart/items", {
    method: "POST",
    token,
    body: JSON.stringify({ productId, quantity }),
  });
}

export function updateCartItem(token, productId, quantity) {
  return requestJson(`/api/cart/items/${productId}`, {
    method: "PATCH",
    token,
    body: JSON.stringify({ quantity }),
  });
}

export function removeCartItem(token, productId) {
  return requestJson(`/api/cart/items/${productId}`, {
    method: "DELETE",
    token,
  });
}

export function submitCheckout(token, couponCode) {
  return requestJson("/api/checkout", {
    method: "POST",
    token,
    body: JSON.stringify({ couponCode: couponCode || undefined }),
  });
}
