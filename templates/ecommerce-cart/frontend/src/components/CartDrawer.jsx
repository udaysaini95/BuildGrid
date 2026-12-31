import React, { useState } from "react";

export function CartDrawer({
  cart,
  onUpdateQty,
  onRemoveItem,
  onCheckout,
  busy,
}) {
  const [couponCode, setCouponCode] = useState("");
  const items = cart?.items || [];
  const subtotal = ((cart?.subtotalCents || 0) / 100).toFixed(2);

  return (
    <aside
      aria-label="Shopping Cart"
      style={{
        background: "#ffffff",
        border: "1px solid #cbd5e1",
        borderRadius: "12px",
        padding: "16px",
        boxShadow: "0 1px 3px rgba(15, 23, 42, 0.06)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "12px", color: "#0f172a" }}>
        <strong>Cart ({cart?.itemCount || 0})</strong>
        <span data-testid="cart-subtotal" style={{ fontWeight: 700, color: "#1d4ed8" }}>
          ${subtotal}
        </span>
      </div>

      {items.length === 0 ? (
        <p style={{ color: "#64748b", fontSize: "13px" }}>Your cart is empty.</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: "0 0 12px", display: "grid", gap: "8px" }}>
          {items.map((item) => (
            <li
              key={item.productId}
              style={{
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                borderRadius: "8px",
                padding: "8px 10px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <div>
                <div style={{ fontSize: "13px", fontWeight: 600, color: "#0f172a" }}>
                  {item.product?.name || item.productId}
                </div>
                <div style={{ fontSize: "12px", color: "#475569" }}>
                  Qty: {item.quantity} · ${((item.lineTotalCents || 0) / 100).toFixed(2)}
                </div>
              </div>
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Increase ${item.product?.name || item.productId}`}
                  onClick={() => onUpdateQty(item.productId, item.quantity + 1)}
                  style={{ padding: "4px 8px", borderRadius: "6px", border: "1px solid #cbd5e1", background: "#ffffff", color: "#0f172a", cursor: "pointer" }}
                >
                  +
                </button>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Remove ${item.product?.name || item.productId}`}
                  onClick={() => onRemoveItem(item.productId)}
                  style={{ padding: "4px 8px", borderRadius: "6px", border: "1px solid #fecaca", background: "#fef2f2", color: "#dc2626", cursor: "pointer" }}
                >
                  ×
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div style={{ display: "flex", gap: "8px", marginBottom: "10px" }}>
        <input
          aria-label="Coupon code"
          placeholder="Coupon code (e.g. SAVE10)"
          value={couponCode}
          onChange={(e) => setCouponCode(e.target.value)}
          style={{ flex: 1, background: "#ffffff", border: "1px solid #cbd5e1", color: "#0f172a", borderRadius: "8px", padding: "7px 10px", fontSize: "12px" }}
        />
      </div>

      <button
        type="button"
        disabled={busy || items.length === 0}
        onClick={() => onCheckout(couponCode)}
        style={{
          width: "100%",
          padding: "9px 12px",
          borderRadius: "8px",
          border: "none",
          background: "#1d4ed8",
          color: "#ffffff",
          fontWeight: 700,
          cursor: "pointer",
        }}
      >
        Checkout Now
      </button>
    </aside>
  );
}
