import React, { useEffect, useState } from "react";
import {
  cancelBookingApi,
  createBookingApi,
  fetchEvents,
  fetchMyBookings,
  loginDemo,
} from "./api/client.js";

export function App({ initialToken = null }) {
  const [token, setToken] = useState(initialToken);
  const [events, setEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState(null);
  const [selectedSeats, setSelectedSeats] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  async function refreshData(authToken) {
    const [evRes, bkRes] = await Promise.all([
      fetchEvents(),
      authToken ? fetchMyBookings(authToken) : Promise.resolve({ bookings: [] }),
    ]);
    const list = evRes.events || [];
    setEvents(list);
    setSelectedEventId((prev) => prev || list[0]?._id || null);
    setBookings(bkRes.bookings || []);
  }

  useEffect(() => {
    if (!token) {
      loginDemo("demo@seatvault.local", "DemoPass123!")
        .then((res) => {
          if (res.token) setToken(res.token);
        })
        .catch(() => {});
      return;
    }
    refreshData(token).catch((err) => setError(err.message));
  }, [token]);

  const activeEvent = events.find((e) => e._id === selectedEventId) || null;

  function handleSelectEvent(eventId) {
    // BUG 1: Does NOT clear selectedSeats when switching events, carrying stale seat IDs into new event!
    setSelectedEventId(eventId);
    setError(null);
  }

  function toggleSeat(label) {
    setSelectedSeats((prev) =>
      prev.includes(label) ? prev.filter((s) => s !== label) : [...prev, label]
    );
  }

  async function handleCheckout() {
    if (!activeEvent || selectedSeats.length === 0 || !token) return;
    // BUG 2: Does not set `submitting` true to disable submit button during in-flight POST!
    // BUG 3: Applies optimistic seat decrement without refreshing events/bookings on payment failure!
    setError(null);
    void submitting;
    void setSubmitting;

    setEvents((prev) =>
      prev.map((ev) =>
        ev._id === activeEvent._id
          ? { ...ev, availableSeats: Math.max(0, ev.availableSeats - selectedSeats.length) }
          : ev
      )
    );

    try {
      await createBookingApi(token, {
        eventId: activeEvent._id,
        seats: selectedSeats,
        idempotencyKey: `ui-${activeEvent._id}-${selectedSeats.join("-")}`,
        confirmImmediately: true,
        paymentToken: "tok_visa_ui",
      });
      setSelectedSeats([]);
      await refreshData(token);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleCancel(bookingId) {
    if (!token) return;
    setError(null);
    try {
      await cancelBookingApi(token, bookingId);
      // BUG 4: Refetches bookings WITHOUT refreshing events inventory in UI!
      const bkRes = await fetchMyBookings(token);
      setBookings(bkRes.bookings || []);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div style={{ maxWidth: "1020px", margin: "0 auto", padding: "20px" }}>
      <header style={{ marginBottom: "18px", paddingBottom: "12px", borderBottom: "1px solid #27272a" }}>
        <h1 style={{ margin: 0, fontSize: "20px", color: "#facc15" }}>SeatVault</h1>
        <p style={{ margin: "4px 0 0", fontSize: "12px", color: "#a1a1aa" }}>
          Transactional Event Ticketing &amp; Idempotent Payments
        </p>
      </header>

      {error && (
        <div role="alert" style={{ marginBottom: "14px", padding: "10px 14px", borderRadius: "8px", background: "rgba(239,68,68,0.14)", border: "1px solid rgba(239,68,68,0.45)", color: "#fca5a5", fontSize: "13px" }}>
          {error}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 340px", gap: "18px", alignItems: "start" }}>
        <main style={{ display: "grid", gap: "12px" }}>
          <section aria-label="Events">
            <div style={{ display: "grid", gap: "10px" }}>
              {events.map((ev) => (
                <div
                  key={ev._id}
                  onClick={() => handleSelectEvent(ev._id)}
                  role="button"
                  tabIndex={0}
                  style={{
                    background: "#141417",
                    border: ev._id === selectedEventId ? "1px solid #facc15" : "1px solid #27272a",
                    borderRadius: "12px",
                    padding: "14px",
                    cursor: "pointer",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong style={{ color: "#fafafa" }}>{ev.title}</strong>
                    <span data-testid={`seats-${ev._id}`} style={{ fontSize: "12px", color: "#fde047", fontWeight: 600 }}>
                      {ev.availableSeats} seats left
                    </span>
                  </div>
                  <div style={{ fontSize: "12px", color: "#a1a1aa", marginTop: "4px" }}>
                    {ev.venue} · ${(ev.priceCents / 100).toFixed(2)}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {activeEvent && (
            <section aria-label="Seat Selector" style={{ background: "#141417", border: "1px solid #27272a", borderRadius: "12px", padding: "14px" }}>
              <h2 style={{ margin: "0 0 10px", fontSize: "14px", color: "#fafafa" }}>Select Seats — {activeEvent.title}</h2>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "12px" }}>
                {(activeEvent.seatLabels || []).map((label) => {
                  const taken = (activeEvent.takenSeats || []).includes(label);
                  const chosen = selectedSeats.includes(label);
                  return (
                    <button
                      key={label}
                      type="button"
                      disabled={taken}
                      aria-pressed={chosen}
                      onClick={() => toggleSeat(label)}
                      style={{
                        padding: "6px 12px",
                        borderRadius: "8px",
                        border: chosen ? "1px solid #facc15" : "1px solid #27272a",
                        background: taken ? "#27272a" : chosen ? "#facc15" : "#0a0a0c",
                        color: taken ? "#71717a" : chosen ? "#09090b" : "#fafafa",
                        fontWeight: chosen ? 700 : 500,
                        cursor: taken ? "not-allowed" : "pointer",
                        fontSize: "12px",
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={submitting || selectedSeats.length === 0 || !token}
                onClick={() => void handleCheckout()}
                style={{
                  padding: "8px 14px",
                  borderRadius: "8px",
                  border: "none",
                  background: "#facc15",
                  color: "#09090b",
                  fontWeight: 700,
                  fontSize: "13px",
                  cursor: "pointer",
                }}
              >
                {submitting ? "Processing..." : `Book Selected (${selectedSeats.length})`}
              </button>
            </section>
          )}
        </main>

        <aside aria-label="Booking History" style={{ background: "#141417", border: "1px solid #27272a", borderRadius: "12px", padding: "14px" }}>
          <h2 style={{ margin: "0 0 10px", fontSize: "14px", color: "#fafafa" }}>Your Bookings</h2>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "8px" }}>
            {bookings.map((b) => (
              <li key={b._id} data-testid={`booking-${b._id}`} style={{ padding: "10px", borderRadius: "8px", background: "#0a0a0c", border: "1px solid #27272a", fontSize: "12px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
                  <span>Seats: {(b.seats || []).join(", ")}</span>
                  <span style={{ fontWeight: 700, color: b.status === "CONFIRMED" ? "#facc15" : b.status === "CANCELLED" ? "#71717a" : "#fb923c" }}>
                    {b.status}
                  </span>
                </div>
                {b.status !== "CANCELLED" && (
                  <button
                    type="button"
                    onClick={() => void handleCancel(b._id)}
                    style={{ marginTop: "6px", padding: "4px 8px", borderRadius: "6px", border: "1px solid #27272a", background: "#18181b", color: "#e4e4e7", fontSize: "11px", cursor: "pointer" }}
                  >
                    Cancel Booking
                  </button>
                )}
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
