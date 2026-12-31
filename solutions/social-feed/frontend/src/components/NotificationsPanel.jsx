import React, { useCallback, useEffect, useState } from "react";
import {
  fetchNotifications,
  fetchUnreadCount,
  markAllReadApi,
} from "../api/client.js";

export function NotificationsPanel({ token, pollIntervalMs = 5000 }) {
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [busy, setBusy] = useState(false);

  const refreshAll = useCallback(async () => {
    if (!token) return;
    const [listRes, countRes] = await Promise.all([
      fetchNotifications(token),
      fetchUnreadCount(token),
    ]);
    setItems(listRes.notifications || []);
    setUnreadCount(Number(countRes.unreadCount ?? 0));
  }, [token]);

  useEffect(() => {
    if (!token) return undefined;
    let active = true;

    const poll = async () => {
      try {
        const [listRes, countRes] = await Promise.all([
          fetchNotifications(token),
          fetchUnreadCount(token),
        ]);
        if (!active) return;
        setItems(listRes.notifications || []);
        setUnreadCount(Number(countRes.unreadCount ?? 0));
      } catch {
        // Ignore transient poll errors
      }
    };

    void poll();
    const id = setInterval(() => {
      void poll();
    }, pollIntervalMs);

    return () => {
      active = false;
      clearInterval(id);
    };
  }, [token, pollIntervalMs, refreshAll]);

  async function handleMarkAllRead() {
    if (!token || busy) return;
    setBusy(true);
    try {
      await markAllReadApi(token);
      setItems((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Notifications"
      style={{
        background: "#ffffff",
        border: "1px solid #e2e8f0",
        borderRadius: "12px",
        padding: "14px",
        boxShadow: "0 1px 2px rgba(15, 23, 42, 0.04)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
        <strong style={{ color: "#0f172a" }}>
          Notifications{" "}
          <span
            data-testid="unread-badge"
            style={{ marginLeft: "6px", padding: "2px 8px", borderRadius: "999px", background: "#eef2ff", color: "#4f46e5", fontSize: "12px", fontWeight: 700 }}
          >
            {unreadCount}
          </span>
        </strong>
        <button
          type="button"
          disabled={busy || !token}
          onClick={() => void handleMarkAllRead()}
          style={{ padding: "5px 9px", fontSize: "11px", borderRadius: "6px", border: "1px solid #cbd5e1", background: "#f8fafc", color: "#334155", cursor: "pointer" }}
        >
          Mark all read
        </button>
      </div>

      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "6px", fontSize: "12px" }}>
        {items.length === 0 ? (
          <li style={{ color: "#64748b" }}>No notifications</li>
        ) : (
          items.map((n) => (
            <li
              key={n._id}
              data-read={String(Boolean(n.read))}
              style={{
                padding: "8px",
                borderRadius: "8px",
                border: "1px solid #e2e8f0",
                background: n.read ? "#f8fafc" : "#eef2ff",
                color: "#0f172a",
              }}
            >
              <span>{n.actorId?.username || "someone"}</span>{" "}
              <span style={{ color: "#64748b" }}>{n.type}</span>
              {!n.read && <span style={{ marginLeft: "6px", color: "#4f46e5", fontWeight: 600 }}>• unread</span>}
            </li>
          ))
        )}
      </ul>
    </section>
  );
}
