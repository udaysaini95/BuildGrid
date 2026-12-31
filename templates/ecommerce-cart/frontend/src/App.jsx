import React, { useEffect, useState } from "react";
import {
  addCartItem,
  fetchCart,
  loginDemo,
  removeCartItem,
  submitCheckout,
  updateCartItem,
} from "./api/client.js";
import { CartDrawer } from "./components/CartDrawer.jsx";
import { useProductSearch } from "./hooks/useProductSearch.js";

export function App({ initialToken = null }) {
  const [token, setToken] = useState(initialToken);
  const [cart, setCart] = useState({ items: [], subtotalCents: 0, itemCount: 0 });
  const [cartError, setCartError] = useState(null);
  const [orderNotice, setOrderNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  const { query, setQuery, category, setCategory, products, loading, error } =
    useProductSearch();

  useEffect(() => {
    if (!token) {
      loginDemo("demo@shopgrid.local", "DemoPass123!")
        .then((res) => {
          if (res.token) setToken(res.token);
        })
        .catch(() => {});
      return;
    }
    fetchCart(token)
      .then((res) => setCart(res))
      .catch(() => {});
  }, [token]);

  async function handleAdd(product) {
    if (!token) return;
    setCartError(null);
    setOrderNotice(null);

    // BUG 1: Mutates local cart totals optimistically and does not overwrite with backend-computed totals!
    // BUG 2: Swallows API failure without rolling back local state or setting cartError!
    setCart((prev) => ({
      items: [
        ...prev.items,
        {
          productId: product._id,
          product,
          quantity: 1,
          lineTotalCents: product.priceCents,
        },
      ],
      subtotalCents: prev.subtotalCents + product.priceCents,
      itemCount: prev.itemCount + 1,
    }));

    try {
      await addCartItem(token, product._id, 1);
    } catch {
      // Missing rollback + error banner
    }
  }

  async function handleUpdateQty(productId, quantity) {
    if (!token) return;
    setBusy(true);
    setCartError(null);
    try {
      const updated = await updateCartItem(token, productId, quantity);
      setCart(updated);
    } catch (err) {
      setCartError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(productId) {
    if (!token) return;
    setBusy(true);
    setCartError(null);
    try {
      const updated = await removeCartItem(token, productId);
      setCart(updated);
    } catch (err) {
      setCartError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckout(couponCode) {
    if (!token) return;
    setBusy(true);
    setCartError(null);
    try {
      const res = await submitCheckout(token, couponCode);
      setCart({ items: [], subtotalCents: 0, itemCount: 0 });
      setOrderNotice(
        `Order confirmed! Total $${((res.order?.totalCents || 0) / 100).toFixed(2)}`
      );
    } catch (err) {
      setCartError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ maxWidth: "1060px", margin: "0 auto", padding: "20px" }}>
      <header style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "12px", marginBottom: "20px", paddingBottom: "14px", borderBottom: "1px solid #e2e8f0" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "20px", color: "#1d4ed8" }}>ShopGrid Store</h1>
          <p style={{ margin: "4px 0 0", fontSize: "12px", color: "#475569" }}>
            Full-Stack Express + MongoDB + React Cart &amp; Checkout
          </p>
        </div>

        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          <input
            aria-label="Search products"
            placeholder="Search products..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ background: "#ffffff", border: "1px solid #cbd5e1", color: "#0f172a", borderRadius: "8px", padding: "8px 12px", fontSize: "13px" }}
          />
          <select
            aria-label="Filter category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            style={{ background: "#ffffff", border: "1px solid #cbd5e1", color: "#0f172a", borderRadius: "8px", padding: "8px 10px", fontSize: "13px" }}
          >
            <option value="">All Categories</option>
            <option value="Electronics">Electronics</option>
            <option value="Books">Books</option>
            <option value="Accessories">Accessories</option>
          </select>
        </div>
      </header>

      {(error || cartError) && (
        <div role="alert" style={{ marginBottom: "14px", padding: "10px 14px", borderRadius: "8px", background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", fontSize: "13px" }}>
          {cartError || error}
        </div>
      )}

      {orderNotice && (
        <div role="status" style={{ marginBottom: "14px", padding: "10px 14px", borderRadius: "8px", background: "#eff6ff", border: "1px solid #bfdbfe", color: "#1e40af", fontSize: "13px" }}>
          {orderNotice}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 310px", gap: "20px", alignItems: "start" }}>
        <div>
          {loading && <div style={{ color: "#475569", fontSize: "13px", marginBottom: "8px" }}>Loading catalog...</div>}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "12px" }}>
            {products.map((p) => (
              <article key={p._id} style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "10px", padding: "14px", display: "flex", flexDirection: "column", gap: "8px", boxShadow: "0 1px 2px rgba(15, 23, 42, 0.04)" }}>
                <span style={{ fontSize: "11px", color: "#2563eb", fontFamily: "monospace", fontWeight: 600 }}>{p.category}</span>
                <h2 style={{ margin: 0, fontSize: "15px", color: "#0f172a" }}>{p.name}</h2>
                <p style={{ margin: 0, fontSize: "12px", color: "#64748b" }}>{p.description}</p>
                <div style={{ marginTop: "auto", display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: "8px" }}>
                  <strong style={{ fontSize: "14px", color: "#0f172a" }}>${(p.priceCents / 100).toFixed(2)}</strong>
                  <span style={{ fontSize: "11px", color: "#64748b" }}>Stock: {p.stock}</span>
                </div>
                <button
                  type="button"
                  disabled={!token || p.stock <= 0}
                  onClick={() => void handleAdd(p)}
                  style={{
                    padding: "7px 10px",
                    borderRadius: "8px",
                    border: "1px solid #2563eb",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Add to Cart
                </button>
              </article>
            ))}
          </div>
        </div>

        <CartDrawer
          cart={cart}
          busy={busy}
          onUpdateQty={(pid, q) => void handleUpdateQty(pid, q)}
          onRemoveItem={(pid) => void handleRemove(pid)}
          onCheckout={(code) => void handleCheckout(code)}
        />
      </div>
    </div>
  );
}
