import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../frontend/src/App.jsx";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ShopGrid React Storefront & Cart Synchronization", () => {
  it("Avoids repeated useEffect search API calls on React mount", async () => {
    const fetchSpy = vi.fn(async (url) => {
      if (String(url).startsWith("/api/cart")) {
        return jsonResponse({ items: [], subtotalCents: 0, itemCount: 0 });
      }
      return jsonResponse({
        items: [
          {
            _id: "p1",
            name: "Mechanical Keyboard",
            description: "Tactile",
            category: "Electronics",
            priceCents: 10000,
            stock: 5,
          },
        ],
      });
    });
    vi.stubGlobal("fetch", fetchSpy);

    render(<App initialToken="valid-token" />);
    await screen.findByText("Mechanical Keyboard");
    await new Promise((r) => setTimeout(r, 80));

    const productCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).startsWith("/api/products")
    );
    expect(productCalls.length).toBe(1);
  });

  it("Synchronizes React cart drawer totals with backend response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url, init = {}) => {
        const u = String(url);
        if (u.startsWith("/api/products")) {
          return jsonResponse({
            items: [{ _id: "p1", name: "Keyboard", category: "Electronics", priceCents: 5000, stock: 5 }],
          });
        }
        if (u === "/api/cart") {
          return jsonResponse({ items: [], subtotalCents: 0, itemCount: 0 });
        }
        if (u === "/api/cart/items" && init.method === "POST") {
          // Server applies bundle/verified subtotal cleanly
          return jsonResponse({
            items: [{ productId: "p1", product: { _id: "p1", name: "Keyboard" }, quantity: 2, lineTotalCents: 10000 }],
            subtotalCents: 10000,
            itemCount: 2,
          });
        }
        return jsonResponse({ error: "Not mocked" }, 404);
      })
    );

    render(<App initialToken="valid-token" />);
    const addBtn = await screen.findByRole("button", { name: "Add to Cart" });
    fireEvent.click(addBtn);

    await waitFor(() => {
      expect(screen.getByTestId("cart-subtotal")).toHaveTextContent("$100.00");
    });
  });

  it("Rolls back optimistic cart UI and renders error on API failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url, init = {}) => {
        const u = String(url);
        if (u.startsWith("/api/products")) {
          return jsonResponse({
            items: [{ _id: "p1", name: "Scarce Mouse", category: "Electronics", priceCents: 4000, stock: 1 }],
          });
        }
        if (u === "/api/cart") {
          return jsonResponse({ items: [], subtotalCents: 0, itemCount: 0 });
        }
        if (u === "/api/cart/items" && init.method === "POST") {
          return jsonResponse({ error: "Insufficient stock available" }, 409);
        }
        return jsonResponse({}, 404);
      })
    );

    render(<App initialToken="valid-token" />);
    const addBtn = await screen.findByRole("button", { name: "Add to Cart" });
    fireEvent.click(addBtn);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Insufficient stock/i);
    expect(screen.getByTestId("cart-subtotal")).toHaveTextContent("$0.00");
  });
});
