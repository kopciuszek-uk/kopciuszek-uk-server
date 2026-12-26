'use strict';
/**
 * Parcel2Go Shipping API bez SDK (zero zależności): OAuth2 client
 * credentials + REST przez fetch. Dokumentacja: https://www.parcel2go.com/api/docs/
 *
 * Konfiguracja wyłącznie ze zmiennych środowiskowych:
 *   PARCEL2GO_CLIENT_ID       id klienta API (My Account -> API Clients)
 *   PARCEL2GO_CLIENT_SECRET   sekret klienta (pokazywany raz przy tworzeniu)
 *   PARCEL2GO_ENV             'sandbox' (domyślnie) albo 'live'
 *   PARCEL2GO_MARKUP_PENCE    marża KOPciuszka na paczce w pensach (domyślnie 250 = £2.50)
 *   PARCEL2GO_WEBHOOK_SECRET  sekret podpisów webhooków (whsec_..., z ustawień klienta API)
 * Bez CLIENT_ID/SECRET integracja jest wyłączona i strona działa jak dotąd
 * (asystent paczek z cenami przykładowymi).
 *
 * Przepływ wg dokumentacji: token -> POST /api/quotes -> POST /api/orders
 * (zamówienie nieopłacone) -> POST link PayWithPrePay (saldo PrePay) ->
 * linki etykiet w odpowiedzi -> GET /api/labels/{ref} (base64 PDF/PNG) ->
 * GET /api/tracking/{orderLineId} + webhooki (OrderComplete/Booking/Tracking).
 */
const crypto = require('node:crypto');

const HOSTS = {
  sandbox: 'https://sandbox.parcel2go.com',
  live: 'https://www.parcel2go.com',
};
const WEBHOOK_TOLERANCE_SEC = 300; // 5 minut, jak zaleca Parcel2Go

class Parcel2GoError extends Error {
  constructor(message, status) { super(message); this.status = status; this.expose = true; }
}

function createParcel2GoClient(env = process.env, fetchImpl = globalThis.fetch) {
  const clientId = (env.PARCEL2GO_CLIENT_ID || '').trim();
  const clientSecret = (env.PARCEL2GO_CLIENT_SECRET || '').trim();
  const webhookSecret = (env.PARCEL2GO_WEBHOOK_SECRET || '').trim();
  const mode = (env.PARCEL2GO_ENV || 'sandbox').trim().toLowerCase() === 'live' ? 'live' : 'sandbox';
  const host = HOSTS[mode];
  const markupParsed = Number.parseInt(env.PARCEL2GO_MARKUP_PENCE, 10);
  const markupPence = Number.isInteger(markupParsed) && markupParsed >= 0 ? markupParsed : 250;
  const enabled = !!(clientId && clientSecret);

  let tokenCache = null; // { value, expiresAtMs }
  async function accessToken() {
    if (!enabled) throw new Parcel2GoError('Paczki Parcel2Go nie są jeszcze podpięte.', 503);
    if (tokenCache && tokenCache.expiresAtMs > Date.now() + 60 * 1000) return tokenCache.value;
    let res;
    try {
      res = await fetchImpl(`${host}/auth/connect/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          scope: 'public-api payment',
          client_id: clientId,
          client_secret: clientSecret,
        }).toString(),
      });
    } catch {
      throw new Parcel2GoError('Nie udało się połączyć z Parcel2Go. Spróbuj ponownie.', 502);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Parcel2GoError('Parcel2Go odrzucił logowanie API. Sprawdź klucze w Railway.', 502);
    }
    tokenCache = {
      value: data.access_token,
      expiresAtMs: Date.now() + (Number(data.expires_in) || 7200) * 1000,
    };
    return tokenCache.value;
  }

  async function apiRequest(method, url, body) {
    const token = await accessToken();
    let res;
    try {
      res = await fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new Parcel2GoError('Nie udało się połączyć z Parcel2Go. Spróbuj ponownie.', 502);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const errors = Array.isArray(data && data.Errors)
        ? data.Errors.map((e) => e && e.Error).filter(Boolean) : [];
      const msg = errors.length
        ? `Parcel2Go: ${errors.join(' ')}`
        : (data && data.Message ? `Parcel2Go: ${data.Message}` : 'Parcel2Go odrzucił zapytanie.');
      throw new Parcel2GoError(msg, res.status >= 500 ? 502 : 400);
    }
    return data;
  }

  return {
    enabled,
    mode,
    markupPence,
    webhookConfigured: !!webhookSecret,

    /** Wycena UK -> Polska. Zwraca surowe Quotes z Parcel2Go. */
    async quote({ fromPostcode, toPostcode, weightKg, lengthCm, widthCm, heightCm, valueGbp, exportReason }) {
      const data = await apiRequest('POST', `${host}/api/quotes`, {
        CollectionAddress: { Country: 'GBR', Postcode: fromPostcode, VatStatus: 'Individual' },
        DeliveryAddress: { Country: 'POL', Postcode: toPostcode, VatStatus: 'Individual' },
        ExportReason: exportReason || 'Gift',
        Parcels: [{
          Weight: weightKg, Length: lengthCm, Width: widthCm, Height: heightCm,
          Value: valueGbp,
        }],
      });
      return Array.isArray(data.Quotes) ? data.Quotes : [];
    },

    /** Utworzenie (nieopłaconego) zamówienia Parcel2Go z danymi celnymi. */
    createOrder(orderBody) {
      return apiRequest('POST', `${host}/api/orders`, orderBody);
    },

    /** Zapłata z salda PrePay linkiem z odpowiedzi createOrder. */
    payWithPrePay(payLink) {
      // Link z odpowiedzi API; hash bywa niezakodowany — URLSearchParams
      // zakoduje go poprawnie przy odbudowie adresu.
      const u = new URL(payLink);
      const hash = u.searchParams.get('hash');
      const url = `${u.origin}${u.pathname}${hash ? `?hash=${encodeURIComponent(hash)}` : ''}`;
      return apiRequest('POST', url);
    },

    /** Etykieta PDF (base64) dla linii zamówienia. */
    async getLabelPdf(orderLineId, hash) {
      const url = `${host}/api/labels/${encodeURIComponent(orderLineId)}`
        + `?referenceType=OrderLineId&detailLevel=Labels&labelMedia=A4&labelFormat=PDF`
        + (hash ? `&hash=${encodeURIComponent(hash)}` : '');
      const data = await apiRequest('GET', url);
      const labels = Array.isArray(data.Base64EncodedLabels) ? data.Base64EncodedLabels : [];
      return labels[0] || null;
    },

    /** Śledzenie po OrderLineId. */
    tracking(orderLineId) {
      return apiRequest('GET', `${host}/api/tracking/${encodeURIComponent(orderLineId)}`);
    },

    /**
     * Weryfikacja podpisu webhooka (Standard Webhooks): nagłówki
     * webhook-id / webhook-timestamp / webhook-signature ("v1,<base64>"),
     * HMAC-SHA256 z "{id}.{timestamp}.{rawBody}", klucz = base64 po whsec_.
     */
    verifyWebhookSignature(rawBody, headers, toleranceSec = WEBHOOK_TOLERANCE_SEC, nowSec = Math.floor(Date.now() / 1000)) {
      if (!webhookSecret || !headers || typeof rawBody !== 'string') return false;
      const idH = headers['webhook-id'];
      const ts = headers['webhook-timestamp'];
      const signatures = headers['webhook-signature'];
      if (!idH || !ts || !signatures) return false;
      if (Math.abs(nowSec - Number(ts)) > toleranceSec) return false;
      const key = webhookSecret.startsWith('whsec_')
        ? Buffer.from(webhookSecret.slice(6), 'base64')
        : Buffer.from(webhookSecret, 'utf8');
      const expected = crypto.createHmac('sha256', key)
        .update(Buffer.concat([Buffer.from(`${idH}.${ts}.`, 'utf8'), Buffer.from(rawBody, 'utf8')]))
        .digest();
      return String(signatures).split(' ').some((entry) => {
        const [version, value] = entry.split(',');
        if (version !== 'v1' || !value) return false;
        const given = Buffer.from(value, 'base64');
        return given.length === expected.length && crypto.timingSafeEqual(given, expected);
      });
    },
  };
}

module.exports = { createParcel2GoClient, Parcel2GoError, HOSTS };
