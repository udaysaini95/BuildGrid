import React, { useEffect, useState } from "react";
import { searchPlatformApi } from "../api/client.js";
import { useDebounce } from "../hooks/useDebounce.js";

export function SearchUsersPanel({ debounceMs = 150 }) {
  const [rawQuery, setRawQuery] = useState("");
  const debouncedQuery = useDebounce(rawQuery, debounceMs);
  const [results, setResults] = useState([]);

  useEffect(() => {
    const trimmed = debouncedQuery.trim();
    if (!trimmed) {
      setResults([]);
      return undefined;
    }

    let cancelled = false;
    const controller = new AbortController();

    searchPlatformApi(trimmed, controller.signal)
      .then((res) => {
        if (!cancelled) {
          setResults(res.users || []);
        }
      })
      .catch((err) => {
        if (!cancelled && err?.name !== "AbortError") {
          setResults([]);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [debouncedQuery]);

  return (
    <section
      aria-label="Search Users"
      style={{
        background: "#ffffff",
        border: "1px solid #e2e8f0",
        borderRadius: "12px",
        padding: "14px",
        marginBottom: "14px",
        boxShadow: "0 1px 2px rgba(15, 23, 42, 0.04)",
      }}
    >
      <input
        aria-label="Search users and posts"
        placeholder="Search users..."
        value={rawQuery}
        onChange={(e) => setRawQuery(e.target.value)}
        style={{ width: "100%", background: "#f8fafc", border: "1px solid #cbd5e1", color: "#0f172a", borderRadius: "8px", padding: "8px 10px", fontSize: "13px" }}
      />
      {results.length > 0 && (
        <ul style={{ listStyle: "none", padding: 0, margin: "10px 0 0", display: "grid", gap: "6px", fontSize: "12px" }}>
          {results.map((u) => (
            <li key={u._id} style={{ padding: "6px 8px", borderRadius: "6px", background: "#f8fafc", border: "1px solid #e2e8f0", color: "#0f172a" }}>
              <strong>@{u.username}</strong> — <span style={{ color: "#64748b" }}>{u.displayName}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
