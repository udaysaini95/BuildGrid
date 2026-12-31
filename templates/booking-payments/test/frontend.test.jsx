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

describe("SeatVault React Frontend", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Disables submit button during checkout to prevent duplicate booking requests", async () => {
    let resolveBooking;
    const deferredBooking = new Promise((res) => {
      resolveBooking = res;
    });
    let bookingPostCount = 0;

    globalThis.fetch = vi.fn((url, opts = {}) => {
      const target = String(url);
      if (target.includes("/api/bookings") && opts.method === "POST") {
        bookingPostCount += 1;
        return deferredBooking;
      }
      if (target.includes("/api/events")) {
        return jsonResponse({
          events: [
            {
              _id: "ev1",
              title: "Live Concert",
              venue: "Arena",
              seatLabels: ["B1", "B2"],
              takenSeats: [],
              availableSeats: 2,
              priceCents: 3000,
            },
          ],
        });
      }
      if (target.includes("/api/bookings")) return jsonResponse({ bookings: [] });
      return jsonResponse({});
    });

    render(<App initialToken="tok-ui-2" />);
    const seatBtn = await screen.findByRole("button", { name: "B1" });
    fireEvent.click(seatBtn);

    const submitBtn = screen.getByRole("button", { name: /Book Selected/i });
    fireEvent.click(submitBtn);
    expect(submitBtn).toBeDisabled();
    fireEvent.click(submitBtn);

    expect(bookingPostCount).toBe(1);

    await act(async () => {
      resolveBooking({
        ok: true,
        status: 201,
        json: () => Promise.resolve({ booking: { _id: "bk-new", seats: ["B1"], status: "CONFIRMED" } }),
      });
    });
  });

  it("Updates booking status badge and remaining seats accurately after payment failure", async () => {
    globalThis.fetch = vi.fn((url, opts = {}) => {
      const target = String(url);
      if (target.includes("/api/bookings") && opts.method === "POST") {
        return jsonResponse({ error: "Card declined by issuing bank" }, 402);
      }
      if (target.includes("/api/events")) {
        return jsonResponse({
          events: [
            {
              _id: "ev1",
              title: "Fintech Conf",
              venue: "Hall B",
              seatLabels: ["C1", "C2"],
              takenSeats: [],
              availableSeats: 2,
              priceCents: 5000,
            },
          ],
        });
      }
      if (target.includes("/api/bookings")) return jsonResponse({ bookings: [] });
      return jsonResponse({});
    });

    render(<App initialToken="tok-ui-3" />);
    fireEvent.click(await screen.findByRole("button", { name: "C1" }));
    fireEvent.click(screen.getByRole("button", { name: /Book Selected/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Card declined/i);
    expect(screen.getByTestId("seats-ev1")).toHaveTextContent("2 seats left");
  });

  it("Refreshes event inventory and booking status immediately upon cancellation", async () => {
    let cancelled = false;
    globalThis.fetch = vi.fn((url, opts = {}) => {
      const target = String(url);
      if (target.includes("/api/bookings/bk1/cancel") && opts.method === "POST") {
        cancelled = true;
        return jsonResponse({ booking: { _id: "bk1", status: "CANCELLED" }, refundCents: 5000 });
      }
      if (target.includes("/api/events")) {
        return jsonResponse({
          events: [
            {
              _id: "ev1",
              title: "Refresh Check Event",
              venue: "Hall C",
              seatLabels: ["A1", "A2"],
              takenSeats: cancelled ? [] : ["A1"],
              availableSeats: cancelled ? 2 : 1,
              priceCents: 5000,
            },
          ],
        });
      }
      if (target.includes("/api/bookings")) {
        return jsonResponse({
          bookings: [
            { _id: "bk1", seats: ["A1"], status: cancelled ? "CANCELLED" : "CONFIRMED" },
          ],
        });
      }
      return jsonResponse({});
    });

    render(<App initialToken="tok-ui-4" />);
    expect(await screen.findByTestId("seats-ev1")).toHaveTextContent("1 seats left");

    fireEvent.click(screen.getByRole("button", { name: /Cancel Booking/i }));

    await waitFor(() => {
      expect(screen.getByTestId("seats-ev1")).toHaveTextContent("2 seats left");
      expect(screen.getByTestId("booking-bk1")).toHaveTextContent("CANCELLED");
    });
  });

  it("Clears stale seat selection when switching between events", async () => {
    globalThis.fetch = vi.fn((url) => {
      const target = String(url);
      if (target.includes("/api/events")) {
        return jsonResponse({
          events: [
            {
              _id: "ev1",
              title: "First Event",
              venue: "Hall 1",
              seatLabels: ["A1", "A2"],
              takenSeats: [],
              availableSeats: 2,
              priceCents: 2000,
            },
            {
              _id: "ev2",
              title: "Second Event",
              venue: "Hall 2",
              seatLabels: ["B1", "B2"],
              takenSeats: [],
              availableSeats: 2,
              priceCents: 3000,
            },
          ],
        });
      }
      if (target.includes("/api/bookings")) return jsonResponse({ bookings: [] });
      return jsonResponse({});
    });

    render(<App initialToken="tok-ui-6" />);
    fireEvent.click(await screen.findByRole("button", { name: "A1" }));
    expect(screen.getByRole("button", { name: /Book Selected \(1\)/i })).toBeInTheDocument();

    fireEvent.click(screen.getByText("Second Event"));

    expect(screen.getByRole("button", { name: /Book Selected \(0\)/i })).toBeDisabled();
  });
});
