'use strict';
/**
 * Stripe bez SDK (zero zależności): REST API przez fetch + weryfikacja
 * podpisu webhooków HMAC-SHA256.
 *
 * Konfiguracja wyłącznie ze zmiennych środowiskowych:
 *   STRIPE_SECRET_KEY      sk_test_... (test) albo sk_live_... (prawdziwe pieniądze)
 *   STRIPE_PUBLISHABLE_KEY pk_test_... / pk_live_... (opcjonalny, do frontendu)
 *   STRIPE_WEBHOOK_SECRET  whsec_... (podpis webhooków; zalecany)
 * Bez STRIPE_SECRET_KEY płatności Stripe są wyłączone i strona działa
 * jak dotąd (zamówienia testowe).
 */
const crypto = require('node:crypto');

const STRIPE_API_BASE = 'https://api.stripe.com/v1';
const WEBHOOK_TOLERANCE_SEC = 300; // 5 minut, jak zaleca Stripe

function stripeMode(secretKey) {
  if (!secretKey) return null;
  if (secretKey.startsWith('sk_live_') || secretKey.startsWith('rk_live_')) return 'live';
  if (secretKey.startsWith('sk_test_') || secretKey.startsWith('rk_test_')) return 'test';
  return 'test'; // nieznany prefiks traktuj ostrożnie jak test
}

// Stripe API przyjmuje application/x-www-form-urlencoded z zagnieżdżonymi
// kluczami w nawiasach, np. line_items[0][price_data][unit_amount]=2300.
function formEncode(obj, prefix = '', out = []) {
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((item, i) => {
        if (item && typeof item === 'object') formEncode(item, `${name}[${i}]`, out);
        else out.push(`${encodeURIComponent(`${name}[${i}]`)}=${encodeURIComponent(item)}`);
      });
    } else if (typeof value === 'object') {
      formEncode(value, name, out);
    } else {
      out.push(`${encodeURIComponent(name)}=${encodeURIComponent(value)}`);
    }
  }
  return out;
}

class StripeError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code || null; }
}

function createStripeClient(env = process.env, fetchImpl = globalThis.fetch) {
  const secretKey = (env.STRIPE_SECRET_KEY || '').trim();
  const publishableKey = (env.STRIPE_PUBLISHABLE_KEY || '').trim();
  const webhookSecret = (env.STRIPE_WEBHOOK_SECRET || '').trim();
  // Zdarzenia kont połączonych (account.updated) Stripe wysyła osobnym
  // endpointem Connect z własnym sekretem — obsługujemy oba sekrety.
  const connectWebhookSecret = (env.STRIPE_CONNECT_WEBHOOK_SECRET || '').trim();
  const webhookSecrets = [webhookSecret, connectWebhookSecret].filter(Boolean);
  const mode = stripeMode(secretKey);
  const enabled = !!secretKey;

  async function apiRequest(method, path, params) {
    if (!enabled) throw new StripeError('Płatności Stripe nie są skonfigurowane.', 503);
    let res;
    try {
      res = await fetchImpl(STRIPE_API_BASE + path, {
        method,
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params ? formEncode(params).join('&') : undefined,
      });
    } catch {
      throw new StripeError('Nie udało się połączyć ze Stripe. Spróbuj ponownie.', 502);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data && data.error && data.error.message
        ? `Stripe: ${data.error.message}` : 'Stripe odrzucił zapytanie.';
      const code = data && data.error ? (data.error.code || data.error.type || null) : null;
      throw new StripeError(msg, res.status >= 500 ? 502 : 400, code);
    }
    return data;
  }

  return {
    enabled,
    mode,
    publishableKey: publishableKey || null,
    webhookConfigured: webhookSecrets.length > 0,
    connectWebhookConfigured: !!connectWebhookSecret,

    /** Hostowana strona płatności Stripe (karta, Apple Pay, Google Pay).
     *  Gdy sprzedawca ma konto Connect: destination charge — całość minus
     *  application fee (prowizja KOPciuszka) trafia na konto sprzedawcy,
     *  opłatę Stripe ponosi platforma (konto Dawida). */
    createCheckoutSession({ orderId, listingId, buyerId, sellerId, title, amountPence, successUrl, cancelUrl, customerEmail, expiresAtSec, metadata: extraMetadata, destinationAccountId, applicationFeePence }) {
      const metadata = { orderId, listingId, buyerId, sellerId, ...(extraMetadata || {}) };
      const paymentIntentData = { metadata };
      if (destinationAccountId) {
        paymentIntentData.transfer_data = { destination: destinationAccountId };
        if (Number.isInteger(applicationFeePence) && applicationFeePence > 0) {
          paymentIntentData.application_fee_amount = applicationFeePence;
        }
      }
      return apiRequest('POST', '/checkout/sessions', {
        mode: 'payment',
        success_url: successUrl,
        cancel_url: cancelUrl,
        customer_email: customerEmail || undefined,
        expires_at: expiresAtSec || undefined,
        // Bez payment_method_types Stripe pokazuje metody włączone w panelu
        // (karta, a na zgodnych urządzeniach Apple Pay / Google Pay).
        line_items: [{
          quantity: 1,
          price_data: {
            currency: 'gbp',
            unit_amount: amountPence,
            product_data: { name: title.slice(0, 120), description: 'KOPciuszek UK' },
          },
        }],
        metadata,
        payment_intent_data: paymentIntentData,
      });
    },

    /** Konto Express sprzedawcy (GB). Wymaga włączonego Connect w panelu
     *  Stripe platformy oraz klucza z uprawnieniami do kont Connect. */
    createConnectAccount({ email, userId, username }) {
      return apiRequest('POST', '/accounts', {
        type: 'express',
        country: 'GB',
        email: email || undefined,
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
        },
        business_profile: {
          product_description: 'Sprzedaż używanych ubrań przez KOPciuszek UK',
        },
        metadata: { kopciuszekUserId: userId || '', kopciuszekUsername: username || '' },
      });
    },

    /** Jednorazowy link do hostowanego onboardingu Stripe (dane, bank, KYC). */
    createAccountLink({ accountId, refreshUrl, returnUrl }) {
      return apiRequest('POST', '/account_links', {
        account: accountId,
        refresh_url: refreshUrl,
        return_url: returnUrl,
        type: 'account_onboarding',
        collect: 'currently_due',
      });
    },

    retrieveAccount(accountId) {
      return apiRequest('GET', `/accounts/${encodeURIComponent(accountId)}`);
    },

    retrieveCheckoutSession(sessionId) {
      return apiRequest('GET', `/checkout/sessions/${encodeURIComponent(sessionId)}`);
    },

    /**
     * Weryfikacja podpisu webhooka: nagłówek Stripe-Signature
     * "t=<unix>,v1=<hmac hex>[,v1=...]"; podpis liczony z "<t>.<rawBody>".
     * Zwraca true/false; porównanie w stałym czasie, tolerancja czasu.
     */
    verifyWebhookSignature(rawBody, signatureHeader, toleranceSec = WEBHOOK_TOLERANCE_SEC, nowSec = Math.floor(Date.now() / 1000)) {
      if (!webhookSecrets.length || !signatureHeader || typeof rawBody !== 'string') return false;
      let timestamp = null;
      const signatures = [];
      for (const part of String(signatureHeader).split(',')) {
        const eq = part.indexOf('=');
        if (eq === -1) continue;
        const k = part.slice(0, eq).trim();
        const v = part.slice(eq + 1).trim();
        if (k === 't') timestamp = Number(v);
        else if (k === 'v1') signatures.push(v);
      }
      if (!Number.isFinite(timestamp) || !signatures.length) return false;
      if (Math.abs(nowSec - timestamp) > toleranceSec) return false;
      const expectedList = webhookSecrets.map((secret) => crypto.createHmac('sha256', secret)
        .update(`${timestamp}.${rawBody}`, 'utf8').digest());
      return signatures.some((sig) => {
        let given;
        try { given = Buffer.from(sig, 'hex'); } catch { return false; }
        return expectedList.some((expected) =>
          given.length === expected.length && crypto.timingSafeEqual(given, expected));
      });
    },
  };
}

module.exports = { createStripeClient, stripeMode, formEncode, StripeError };
