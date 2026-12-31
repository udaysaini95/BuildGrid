import crypto from "node:crypto";

/**
 * Deterministic in-process mock payment gateway (locked during assessment).
 *
 * Payment token behaviors:
 * - "tok_decline..."            -> non-retryable 402 card decline (retryable: false)
 * - "tok_flaky_<N>_..."         -> fails transiently N times with 503 retryable error, then succeeds
 * - "tok_always_transient..."   -> always fails transiently with 503 retryable error
 * - any other token             -> succeeds deterministically
 */
class MockPaymentGateway {
  constructor() {
    this.chargeCalls = [];
    this.refundCalls = [];
    this._flakyCounters = new Map();
  }

  reset() {
    this.chargeCalls = [];
    this.refundCalls = [];
    this._flakyCounters.clear();
  }

  async charge({ amountCents, currency = "USD", paymentToken = "tok_visa", idempotencyKey }) {
    this.chargeCalls.push({ amountCents, currency, paymentToken, idempotencyKey });

    if (!paymentToken || typeof paymentToken !== "string") {
      const err = new Error("Missing payment token");
      err.statusCode = 400;
      err.retryable = false;
      throw err;
    }

    if (paymentToken.startsWith("tok_decline")) {
      const err = new Error("Card declined by issuing bank");
      err.statusCode = 402;
      err.code = "CARD_DECLINED";
      err.retryable = false;
      throw err;
    }

    if (paymentToken.startsWith("tok_always_transient")) {
      const err = new Error("Gateway temporary timeout");
      err.statusCode = 503;
      err.code = "GATEWAY_TIMEOUT";
      err.retryable = true;
      throw err;
    }

    const flakyMatch = /^tok_flaky_(\d+)/.exec(paymentToken);
    if (flakyMatch) {
      const failLimit = Number.parseInt(flakyMatch[1], 10);
      const key = `${paymentToken}:${idempotencyKey || "none"}`;
      const attempts = (this._flakyCounters.get(key) || 0) + 1;
      this._flakyCounters.set(key, attempts);

      if (attempts <= failLimit) {
        const err = new Error("Transient upstream payment gateway error");
        err.statusCode = 503;
        err.code = "GATEWAY_TRANSIENT";
        err.retryable = true;
        throw err;
      }
    }

    return {
      providerTxId: `gw_tx_${crypto.randomBytes(6).toString("hex")}`,
      status: "SUCCEEDED",
      amountCents,
      currency,
    };
  }

  async refund({ providerTxId, amountCents }) {
    this.refundCalls.push({ providerTxId, amountCents });
    return {
      providerRefundId: `gw_rf_${crypto.randomBytes(6).toString("hex")}`,
      status: "REFUNDED",
      amountCents,
    };
  }
}

export const mockPaymentGateway = new MockPaymentGateway();
