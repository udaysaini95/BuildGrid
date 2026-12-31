import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../frontend/src/App.jsx";

function jsonResponse(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  });
}

describe("PulseFeed React Frontend", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("Refreshes unread notification badge without stale interval closure", async () => {
    vi.useFakeTimers();
    let pollRound = 0;

    globalThis.fetch = vi.fn((url) => {
      const target = String(url);
      if (target.includes("/api/feed")) {
        return jsonResponse({ items: [] });
      }
      if (target.includes("/api/notifications/unread-count")) {
        pollRound += 1;
        return jsonResponse({ unreadCount: pollRound === 1 ? 1 : 4 });
      }
      if (target.includes("/api/notifications")) {
        return jsonResponse({ notifications: [] });
      }
      return jsonResponse({});
    });

    render(<App initialToken="tok-poll" pollIntervalMs={200} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(screen.getByTestId("unread-badge")).toHaveTextContent("1");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(220);
    });
    expect(screen.getByTestId("unread-badge")).toHaveTextContent("4");
  });

  it("Prevents slower earlier social search responses from overwriting newer ones", async () => {
    let resolveSlow;
    const slowPromise = new Promise((res) => {
      resolveSlow = res;
    });

    globalThis.fetch = vi.fn((url) => {
      const target = String(url);
      if (target.includes("/api/search?q=alpha")) {
        return slowPromise.then(() => ({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ users: [{ _id: "old", username: "alpha_stale", displayName: "Old Alpha" }] }),
        }));
      }
      if (target.includes("/api/search?q=beta")) {
        return jsonResponse({ users: [{ _id: "new", username: "beta_fresh", displayName: "Fresh Beta" }] });
      }
      if (target.includes("/api/feed")) return jsonResponse({ items: [] });
      if (target.includes("/api/notifications/unread-count")) return jsonResponse({ unreadCount: 0 });
      if (target.includes("/api/notifications")) return jsonResponse({ notifications: [] });
      return jsonResponse({});
    });

    render(<App initialToken="tok-race" searchDebounceMs={20} />);
    const input = screen.getByLabelText("Search users and posts");

    fireEvent.change(input, { target: { value: "alpha" } });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining("q=alpha"), expect.anything()));

    fireEvent.change(input, { target: { value: "beta" } });
    expect(await screen.findByText("@beta_fresh")).toBeInTheDocument();

    await act(async () => {
      resolveSlow();
    });

    expect(screen.getByText("@beta_fresh")).toBeInTheDocument();
    expect(screen.queryByText("@alpha_stale")).not.toBeInTheDocument();
  });

  it("Rolls back optimistic like toggle and displays alert when API fails", async () => {
    globalThis.fetch = vi.fn((url, opts = {}) => {
      const target = String(url);
      if (target.includes("/api/feed")) {
        return jsonResponse({
          items: [{ _id: "p1", content: "Optimistic post", likeCount: 3, authorId: { username: "alice" } }],
        });
      }
      if (target.includes("/api/posts/p1/like") && opts.method === "POST") {
        return jsonResponse({ error: "Database write rejected" }, 500);
      }
      if (target.includes("/api/notifications/unread-count")) return jsonResponse({ unreadCount: 0 });
      if (target.includes("/api/notifications")) return jsonResponse({ notifications: [] });
      return jsonResponse({});
    });

    render(<App initialToken="tok-fail" />);
    expect(await screen.findByText("Optimistic post")).toBeInTheDocument();

    const likeBtn = screen.getByRole("button", { name: /Like \(3\)/i });
    fireEvent.click(likeBtn);

    expect(await screen.findByRole("alert")).toHaveTextContent(/Database write rejected/i);
    expect(screen.getByRole("button", { name: /Like \(3\)/i })).toBeInTheDocument();
  });

  it("Marks all notifications read in React UI and sets unread badge to zero", async () => {
    globalThis.fetch = vi.fn((url, opts = {}) => {
      const target = String(url);
      if (target.includes("/api/feed")) return jsonResponse({ items: [] });
      if (target.includes("/api/notifications/read-all") && opts.method === "PATCH") {
        return jsonResponse({ updatedCount: 1 });
      }
      if (target.includes("/api/notifications/unread-count")) {
        return jsonResponse({ unreadCount: 2 });
      }
      if (target.includes("/api/notifications")) {
        return jsonResponse({
          notifications: [{ _id: "n1", actorId: { username: "bob" }, type: "LIKE", read: false }],
        });
      }
      return jsonResponse({});
    });

    render(<App initialToken="tok-read-all" />);
    expect(await screen.findByTestId("unread-badge")).toHaveTextContent("2");

    fireEvent.click(screen.getByRole("button", { name: /Mark all read/i }));

    await waitFor(() => {
      expect(screen.getByTestId("unread-badge")).toHaveTextContent("0");
    });
    const listItem = screen.getByText(/LIKE/i).closest("li");
    expect(listItem).toHaveAttribute("data-read", "true");
  });
});
