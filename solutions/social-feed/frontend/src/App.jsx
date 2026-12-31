import React, { useEffect, useState } from "react";
import { fetchFeed, likePostApi, loginDemo } from "./api/client.js";
import { NotificationsPanel } from "./components/NotificationsPanel.jsx";
import { SearchUsersPanel } from "./components/SearchUsersPanel.jsx";

export function App({ initialToken = null, pollIntervalMs = 5000, searchDebounceMs = 150 }) {
  const [token, setToken] = useState(initialToken);
  const [posts, setPosts] = useState([]);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!token) {
      loginDemo("demo@pulsefeed.local", "DemoPass123!")
        .then((res) => {
          if (res.token) setToken(res.token);
        })
        .catch(() => {});
      return;
    }

    fetchFeed(token)
      .then((res) => setPosts(res.items || []))
      .catch((err) => setError(err.message));
  }, [token]);

  async function handleLike(post) {
    if (!token) return;
    setError(null);
    const previousLikes = post.likeCount ?? 0;

    setPosts((prev) =>
      prev.map((p) =>
        p._id === post._id ? { ...p, likeCount: previousLikes + 1 } : p
      )
    );

    try {
      const updated = await likePostApi(token, post._id);
      if (updated?.post) {
        setPosts((prev) =>
          prev.map((p) =>
            p._id === post._id ? { ...p, likeCount: updated.post.likeCount } : p
          )
        );
      }
    } catch (err) {
      setPosts((prev) =>
        prev.map((p) =>
          p._id === post._id ? { ...p, likeCount: previousLikes } : p
        )
      );
      setError(err?.message || "Failed to like post");
    }
  }

  return (
    <div style={{ maxWidth: "980px", margin: "0 auto", padding: "20px" }}>
      <header style={{ marginBottom: "18px", paddingBottom: "12px", borderBottom: "1px solid #e2e8f0" }}>
        <h1 style={{ margin: 0, fontSize: "20px", color: "#4f46e5" }}>PulseFeed</h1>
        <p style={{ margin: "4px 0 0", fontSize: "12px", color: "#64748b" }}>
          Social Graph, Aggregation Feeds &amp; Live Notifications
        </p>
      </header>

      {error && (
        <div role="alert" style={{ marginBottom: "14px", padding: "10px 14px", borderRadius: "8px", background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", fontSize: "13px" }}>
          {error}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 310px", gap: "18px", alignItems: "start" }}>
        <main style={{ display: "grid", gap: "12px" }}>
          {posts.map((post) => (
            <article key={post._id} style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "12px", padding: "14px", boxShadow: "0 1px 2px rgba(15, 23, 42, 0.04)" }}>
              <div style={{ fontSize: "12px", color: "#4f46e5", fontWeight: 600, marginBottom: "6px" }}>
                @{post.authorId?.username || "user"}
              </div>
              <p style={{ margin: "0 0 10px", fontSize: "14px", color: "#0f172a" }}>{post.content}</p>
              <button
                type="button"
                onClick={() => void handleLike(post)}
                style={{ padding: "5px 12px", borderRadius: "999px", border: "1px solid #c7d2fe", background: "#eef2ff", color: "#4338ca", fontSize: "12px", fontWeight: 600, cursor: "pointer" }}
              >
                Like ({post.likeCount ?? 0})
              </button>
            </article>
          ))}
        </main>

        <div>
          <SearchUsersPanel debounceMs={searchDebounceMs} />
          <NotificationsPanel token={token} pollIntervalMs={pollIntervalMs} />
        </div>
      </div>
    </div>
  );
}
