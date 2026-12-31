'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const zlib = require('node:zlib');
const path = require('node:path');
const { hashPassword, verifyPassword, signToken, verifyToken } = require('./auth');
const { analyzeParcel, answerQuestion } = require('./parcel');
const { createStripeClient } = require('./stripe');
const { createParcel2GoClient } = require('./parcel2go');
const { translateServerMessage } = require('./i18n');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.webp': 'image/webp',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const CATEGORIES = ['damskie', 'meskie', 'dzieciece', 'buty', 'akcesoria', 'elektronika', 'kosmetyki', 'dom', 'sport', 'inne'];
const CONDITIONS = ['nowy_z_metka', 'nowy_bez_metki', 'bardzo_dobry', 'dobry', 'dostateczny'];
const DELIVERY = ['wysylka', 'odbior', 'oba'];
const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB na zdjęcie (po dekodowaniu)
const MAX_IMAGES = 5;
const MAX_BODY_BYTES = 12 * 1024 * 1024;
const COMMISSION_RATE = 0.10;
const SALE_TYPES = ['kup_teraz', 'aukcja'];
const AUCTION_DURATIONS_DAYS = [1, 3, 5, 7];
const MAX_BID_PENCE = 100000; // £1000
const ANTI_SNIPING_MS = 2 * 60 * 1000;
const AUCTION_PAYMENT_DUE_MS = 48 * 60 * 60 * 1000; // zwycięzca aukcji płaci w 48 h
const CHECKOUT_SESSION_MS = 30 * 60 * 1000; // sesja Stripe Checkout ważna 30 min
const PAID_ORDER_STATUSES = ['oplacone', 'testowe_oplacone', 'aukcja_testowe_oplacone'];

// Tłumaczenie komunikatów serwera (nagłówek x-kop-lang: en): w odpowiedziach
// JSON tłumaczymy WYŁĄCZNIE pola error/message/errorMessage (także
// zagnieżdżone, np. parcel.errorMessage). Treści użytkowników (tytuły i opisy
// ogłoszeń, wiadomości czatu w polu body, nazwy użytkowników, bio, adresy)
// oraz pozostałe pola zostają bez zmian. Dla polskiego (brak nagłówka albo
// inna wartość niż 'en') odpowiedź jest identyczna jak wcześniej.
const TRANSLATABLE_FIELDS = new Set(['error', 'message', 'errorMessage']);
function translateResponseMessages(value, lang) {
  if (lang !== 'en' || !value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    for (const item of value) translateResponseMessages(item, lang);
    return value;
  }
  for (const [key, val] of Object.entries(value)) {
    if (TRANSLATABLE_FIELDS.has(key) && typeof val === 'string') {
      value[key] = translateServerMessage(val, lang);
    } else if (val && typeof val === 'object') {
      translateResponseMessages(val, lang);
    }
  }
  return value;
}

const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; this.expose = true; }
}
const bad = (m) => new HttpError(400, m);
const unauth = (m = 'Zaloguj się, aby kontynuować.') => new HttpError(401, m);
const forbidden = (m = 'Nie masz uprawnień do tej operacji.') => new HttpError(403, m);
const notFound = (m = 'Nie znaleziono.') => new HttpError(404, m);

// Baza produkcyjna (Supabase) przed migracją aukcji nie ma kolumn
// sale_type/auction_ends_at ani tabeli bids. Zwykłe ogłoszenia nie wysyłają
// nowych kolumn i nie odpytują bids, więc działają jak dotąd; próba aukcji
// albo licytacji przed migracją zwraca czytelny błąd 503 zamiast 500.
function isSchemaMissingError(err) {
  const msg = String((err && err.message) || err || '');
  return /sale_type|auction_ends_at|stripe_session_id|paid_at|payment_due_at|stripe_account_id|stripe_charges_enabled|stripe_payouts_enabled|payout_type|deleted_at|\bbids\b|\bparcels\b|\breports\b|\bblocks\b|PGRST204|PGRST205|42703|42P01|schema cache|listings_status_check|listings_sale_type_check/i.test(msg)
    && /column|relation|table|schema|constraint|does not exist|not find|check/i.test(msg);
}
const paymentsSchemaUnavailable = () => new HttpError(503,
  'Płatności Stripe wymagają aktualizacji bazy danych. Administrator musi uruchomić migrację SQL w Supabase '
  + '(sekcja „MIGRACJA: płatności Stripe” w pliku db/schema.sql), a potem spróbować ponownie. '
  + 'Ogłoszenia, czat i licytacje działają bez zmian.');
const parcelsSchemaUnavailable = () => new HttpError(503,
  'Prawdziwe paczki wymagają aktualizacji bazy danych. Administrator musi uruchomić migrację SQL w Supabase '
  + '(sekcja „MIGRACJA: paczki Parcel2Go” w pliku db/schema.sql), a potem spróbować ponownie. '
  + 'Ogłoszenia, płatności i asystent paczek działają bez zmian.');
async function withParcelsSchemaGuard(fn) {
  try { return await fn(); } catch (err) {
    if (isSchemaMissingError(err)) throw parcelsSchemaUnavailable();
    throw err;
  }
}
async function withPaymentsSchemaGuard(fn) {
  try { return await fn(); } catch (err) {
    if (isSchemaMissingError(err)) throw paymentsSchemaUnavailable();
    throw err;
  }
}
const connectSchemaUnavailable = () => new HttpError(503,
  'Automatyczne wypłaty (Stripe Connect) wymagają aktualizacji bazy danych. Administrator musi uruchomić migrację SQL w Supabase '
  + '(sekcja „MIGRACJA: Stripe Connect” w pliku db/schema.sql), a potem spróbować ponownie. '
  + 'Sprzedaż i płatności działają bez zmian, wypłaty są na razie ręczne.');
async function withConnectSchemaGuard(fn) {
  try { return await fn(); } catch (err) {
    if (isSchemaMissingError(err)) throw connectSchemaUnavailable();
    throw err;
  }
}
const schemaUnavailable = () => new HttpError(503,
  'Aukcje wymagają aktualizacji bazy danych. Administrator musi uruchomić migrację SQL w Supabase '
  + '(sekcja „MIGRACJA: aukcje” w pliku db/schema.sql), a potem spróbować ponownie. '
  + 'Zwykłe ogłoszenia działają bez zmian.');
async function withSchemaGuard(fn) {
  try { return await fn(); } catch (err) {
    if (isSchemaMissingError(err)) throw schemaUnavailable();
    throw err;
  }
}
const moderationSchemaUnavailable = () => new HttpError(503,
  'Zgłaszanie i blokowanie wymagają aktualizacji bazy danych. Administrator musi uruchomić migrację SQL w Supabase '
  + '(sekcja „MIGRACJA: moderacja i usuwanie konta” w pliku db/schema.sql), a potem spróbować ponownie. '
  + 'Ogłoszenia, czat i płatności działają bez zmian.');
async function withModerationSchemaGuard(fn) {
  try { return await fn(); } catch (err) {
    if (isSchemaMissingError(err)) throw moderationSchemaUnavailable();
    throw err;
  }
}

const formatGbp = (pence) => `£${(pence / 100).toFixed(2)}`;
const saleTypeOf = (l) => (l && l.sale_type === 'aukcja' ? 'aukcja' : 'kup_teraz');
const isAuction = (l) => saleTypeOf(l) === 'aukcja';
function isoOrNull(value) {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
function auctionEnded(l, atMs = Date.now()) {
  if (!isAuction(l)) return false;
  if (l.status !== 'aktywne') return true;
  const ends = Date.parse(l.auction_ends_at || '');
  return Number.isFinite(ends) && ends <= atMs;
}
const sortBids = (bids) => [...bids].sort((a, b) =>
  b.amount_pence - a.amount_pence || String(b.created_at).localeCompare(String(a.created_at)));
function minNextBidPence(l, bids) {
  if (!isAuction(l) || auctionEnded(l)) return null;
  if (!bids.length) return l.price_pence;
  const current = sortBids(bids)[0].amount_pence;
  return current + (current < 2000 ? 50 : 100); // krok £0.50 poniżej £20, inaczej £1
}
function publicBid(b) {
  return { bidderName: b.bidder_name || '', amountPence: b.amount_pence, createdAt: isoOrNull(b.created_at) || b.created_at };
}

function publicUser(u) {
  if (!u) return null;
  return { id: u.id, username: u.username, city: u.city || '', bio: u.bio || '', role: u.role, memberSince: u.created_at };
}
function publicListing(l, images = [], favourite = false, bids = [], inlineImages = false) {
  const saleType = saleTypeOf(l);
  const sorted = saleType === 'aukcja' ? sortBids(bids) : [];
  const top = sorted[0] || null;
  const ended = auctionEnded(l);
  return {
    id: l.id, sellerId: l.seller_id, sellerName: l.seller_name, title: l.title,
    category: l.category, condition: l.condition, brand: l.brand || '', size: l.size || '',
    pricePence: l.price_pence, priceGbp: (l.price_pence / 100).toFixed(2), city: l.city || '',
    description: l.description || '', delivery: l.delivery, status: l.status,
    isDemo: !!l.is_demo, favourite, createdAt: l.created_at,
    saleType,
    auctionEndsAt: saleType === 'aukcja' ? isoOrNull(l.auction_ends_at) : null,
    currentBidPence: top ? top.amount_pence : null,
    bidCount: sorted.length,
    highestBidderName: top ? (top.bidder_name || null) : null,
    minNextBidPence: minNextBidPence(l, sorted),
    auctionEnded: ended,
    winnerName: saleType === 'aukcja' && (l.status === 'sprzedane' || l.status === 'zakonczone') && top ? (top.bidder_name || null) : null,
    // Zdjęcia jako osobne adresy URL z długim cache przeglądarki — wcześniej
    // każde ogłoszenie niosło wszystkie zdjęcia base64 w JSON-ie (1,5 MB przy
    // jednym ogłoszeniu), więc każde kliknięcie trwało kilka sekund.
    images: [...images].sort((a, b) => a.position - b.position)
      .map((im) => (inlineImages && im.data_base64
        ? { id: im.id, mimeType: im.mime_type, url: `/api/images/${im.id}`, dataBase64: im.data_base64 }
        : { id: im.id, mimeType: im.mime_type, url: `/api/images/${im.id}` })),
  };
}

function validateListingInput(body) {
  const title = clean(body.title, 80);
  if (title.length < 3) throw bad('Tytuł musi mieć co najmniej 3 znaki.');
  if (!CATEGORIES.includes(body.category)) throw bad('Wybierz kategorię: damskie, męskie, dziecięce, buty, akcesoria, elektronika, kosmetyki, dom, sport albo inne.');
  if (!CONDITIONS.includes(body.condition)) throw bad('Wybierz stan rzeczy.');
  const pricePence = Number.isInteger(body.pricePence) ? body.pricePence
    : (typeof body.priceGbp === 'number' ? Math.round(body.priceGbp * 100) : NaN);
  if (!Number.isInteger(pricePence) || pricePence < 50 || pricePence > 100000) {
    throw bad('Cena musi być między £0.50 a £1000.');
  }
  const delivery = DELIVERY.includes(body.delivery) ? body.delivery : 'oba';
  return {
    title, category: body.category, condition: body.condition, price_pence: pricePence,
    brand: clean(body.brand, 40), size: clean(body.size, 20), city: clean(body.city, 40),
    description: clean(body.description, 1000), delivery,
  };
}

// saleType/auctionDurationDays z body; undefined = nie podano (PUT może pomijać).
function parseSaleInput(body) {
  let saleType;
  if (body.saleType !== undefined) {
    if (!SALE_TYPES.includes(body.saleType)) throw bad('Typ sprzedaży musi być „kup_teraz” albo „aukcja”.');
    saleType = body.saleType;
  }
  let durationDays;
  if (body.auctionDurationDays !== undefined && body.auctionDurationDays !== null) {
    durationDays = Number(body.auctionDurationDays);
    if (!AUCTION_DURATIONS_DAYS.includes(durationDays)) {
      throw bad('Czas trwania aukcji wybierz spośród: 1, 3, 5 albo 7 dni.');
    }
  }
  return { saleType, durationDays };
}
const auctionEndsFromNow = (days) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

function validateImages(images) {
  if (images === undefined || images === null) return [];
  if (!Array.isArray(images)) throw bad('Zdjęcia muszą być listą.');
  if (images.length > MAX_IMAGES) throw bad(`Możesz dodać maksymalnie ${MAX_IMAGES} zdjęć.`);
  return images.map((im, i) => {
    const mime = clean(im && im.mimeType, 60);
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) throw bad('Zdjęcie musi być w formacie JPG, PNG albo WebP.');
    const data = typeof im.dataBase64 === 'string' ? im.dataBase64.replace(/^data:[^;]+;base64,/, '') : '';
    if (!/^[A-Za-z0-9+/=]+$/.test(data) || data.length === 0) throw bad('Nieprawidłowe dane zdjęcia.');
    const bytes = Math.floor((data.length * 3) / 4);
    if (bytes > MAX_IMAGE_BYTES) throw bad('Jedno zdjęcie może mieć maksymalnie 2 MB. Zmniejsz je przed wysyłką.');
    return { id: id(), mime_type: mime, data_base64: data, position: i, created_at: now() };
  });
}

async function seedDemo(store) {
  // Tylko pierwszy start na pustej bazie: jeśli istnieją jakiekolwiek
  // ogłoszenia (prawdziwe albo przykładowe), nie seedujemy ponownie.
  // Dzięki temu po usunięciu przykładowych przez właściciela nie wracają
  // przy restarcie serwera, nawet przy SEED_DEMO=true.
  const existing = await store.all('listings');
  if (existing.length) return 0;
  const demo = [
    ['Sukienka w kwiaty na lato', 'damskie', 'bardzo_dobry', 'Reserved', 'M', 1200, 'Londyn', 'Ania z Londynu'],
    ['Białe sneakersy, prawie nowe', 'buty', 'nowy_bez_metki', 'Nike', '42', 3500, 'Bracknell', 'Kasia z Bracknell'],
    ['Bluza z kapturem, szary melanż', 'meskie', 'dobry', '4F', 'M', 1000, 'Manchester', 'Marek z Manchesteru'],
  ];
  for (const [title, category, condition, brand, size, price, city, seller] of demo) {
    await store.insert('listings', {
      id: id(), seller_id: null, seller_name: seller, title: `[przykład] ${title}`,
      category, condition, brand, size, price_pence: price, city,
      description: 'Ogłoszenie przykładowe — właściciel może je usunąć w panelu.',
      delivery: 'oba', status: 'aktywne', is_demo: true, created_at: now(),
    });
  }
  return demo.length;
}

async function bootstrapAdmin(store, env) {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) return null;
  const email = env.ADMIN_EMAIL.toLowerCase();
  const found = await store.find('users', { email });
  if (found.length) return found[0];
  const admin = {
    id: id(), email, password_hash: hashPassword(env.ADMIN_PASSWORD),
    username: clean(env.ADMIN_USERNAME || 'Dawid84', 30) || 'Dawid84',
    city: clean(env.ADMIN_CITY || 'Bracknell', 40), bio: '', role: 'admin', created_at: now(),
  };
  await store.insert('users', admin);
  return admin;
}

function createApp({ store, env = process.env, stripe = null, parcel2go = null }) {
  const stripeClient = stripe || createStripeClient(env);
  const p2g = parcel2go || createParcel2GoClient(env);
  const jwtSecret = env.JWT_SECRET;
  if (!jwtSecret || jwtSecret.length < 16) {
    throw new Error('Ustaw JWT_SECRET (min. 16 znaków) w zmiennych środowiskowych.');
  }
  const corsOrigins = (env.CORS_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean);
  const rateBuckets = new Map();

  function rateLimit(req, key, limit, windowMs) {
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').toString().split(',')[0].trim();
    const bucketKey = `${key}:${ip}`;
    const t = Date.now();
    const arr = (rateBuckets.get(bucketKey) || []).filter((ts) => t - ts < windowMs);
    if (arr.length >= limit) throw new HttpError(429, 'Za dużo prób. Poczekaj chwilę i spróbuj ponownie.');
    arr.push(t);
    rateBuckets.set(bucketKey, arr);
  }

  // Id użytkownika z tokenu (weryfikacja HMAC jest lokalna, bez bazy) —
  // pozwala odpalić zapytania zależne od widza (blokady, ulubione)
  // równolegle z pobraniem samego użytkownika, zamiast sekwencyjnie.
  function tokenUserId(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    const payload = verifyToken(token, jwtSecret);
    return payload && payload.sub ? payload.sub : null;
  }
  async function currentUser(req) {
    const userId = tokenUserId(req);
    if (!userId) return null;
    const user = await store.get('users', userId);
    // Konto usunięte (zanonimizowane) — stary token przestaje działać.
    if (!user || user.deleted_at || String(user.email || '').endsWith('@usuniete.kopciuszek.invalid')) return null;
    return user;
  }
  async function requireUser(req) {
    const user = await currentUser(req);
    if (!user) throw unauth();
    return user;
  }
  async function requireAdmin(req) {
    const user = await requireUser(req);
    if (user.role !== 'admin') throw forbidden('Panel właściciela jest tylko dla administratora.');
    return user;
  }

  // Stara aplikacja Android (<=1.6.1) nie zna adresów URL zdjęć i oczekuje
  // dataBase64; nowy frontend wysyła nagłówek x-kop-images: url i dostaje
  // lekką odpowiedź bez base64. Bez nagłówka zachowujemy zgodność wsteczną.
  const inlineImagesFor = (req) => req.headers['x-kop-images'] !== 'url';
  // Metadane zdjęć (BEZ data_base64) tylko dla wskazanych ogłoszeń.
  // firstOnly=true: na listach zwracamy tylko pierwsze zdjęcie (miniaturkę).
  async function imagesFor(listingIds, { firstOnly = false, withData = false } = {}) {
    const map = new Map();
    const ids = [...new Set(listingIds.filter(Boolean))];
    if (!ids.length) return map;
    const rows = await store.query('listing_images', {
      inFilters: { listing_id: ids },
      // firstOnly: filtr position=0 w bazie, zamiast pobierać metadane
      // wszystkich zdjęć i odcinać je dopiero w pamięci.
      filters: firstOnly ? { position: 0 } : {},
      select: withData ? ['id', 'listing_id', 'mime_type', 'position', 'data_base64'] : ['id', 'listing_id', 'mime_type', 'position'],
      order: { column: 'position', ascending: true },
    });
    for (const im of rows) {
      if (!map.has(im.listing_id)) map.set(im.listing_id, []);
      const arr = map.get(im.listing_id);
      if (!firstOnly || arr.length === 0) arr.push(im);
    }
    return map;
  }
  // Metadane pierwszych zdjęć (position=0, BEZ base64) pobierane równolegle
  // z listą ogłoszeń: id strony znamy dopiero po filtrach w pamięci, a osobna
  // fala zapytań do Supabase kosztuje ~0,4 s (Railway -> Londyn). Wiersz to
  // ~150 B, więc przy obecnej skali to tańsze niż kolejna fala; docelowo
  // (setki ogłoszeń) zastąpić osadzaniem PostgREST albo RPC.
  async function firstImagesMetadata() {
    const rows = await store.query('listing_images', {
      filters: { position: 0 },
      select: ['id', 'listing_id', 'mime_type', 'position'],
    });
    const map = new Map();
    for (const im of rows) if (!map.has(im.listing_id)) map.set(im.listing_id, [im]);
    return map;
  }
  // Oferty tylko dla wskazanych aukcji (bez pobierania całej tabeli bids).
  async function bidsForListings(listingIds) {
    const map = new Map();
    const ids = [...new Set(listingIds.filter(Boolean))];
    if (!ids.length) return map;
    try {
      const rows = await store.query('bids', { inFilters: { listing_id: ids } });
      for (const b of rows) {
        if (!map.has(b.listing_id)) map.set(b.listing_id, []);
        map.get(b.listing_id).push(b);
      }
    } catch (err) {
      if (!isSchemaMissingError(err)) throw err; // przed migracją: brak ofert
    }
    return map;
  }
  async function favouriteIds(userId) {
    if (!userId) return new Set();
    const favs = await store.find('favourites', { user_id: userId });
    return new Set(favs.map((f) => f.listing_id));
  }

  // --- Blokowanie użytkowników (moderacja UGC) ---
  // Przed migracją tabeli blocks nie ma: odczyty działają bez blokad,
  // a same funkcje zgłaszania/blokowania zwracają czytelny 503.
  async function blockedIdsFor(userId) {
    if (!userId) return new Set();
    try {
      const rows = await store.find('blocks', { blocker_id: userId });
      return new Set(rows.map((b) => b.blocked_id));
    } catch (err) {
      if (isSchemaMissingError(err)) return new Set();
      throw err;
    }
  }
  async function blockBetween(aId, bId) {
    if (!aId || !bId || aId === bId) return false;
    try {
      const [ab, ba] = await Promise.all([
        store.find('blocks', { blocker_id: aId, blocked_id: bId }),
        store.find('blocks', { blocker_id: bId, blocked_id: aId }),
      ]);
      return ab.length > 0 || ba.length > 0;
    } catch (err) {
      if (isSchemaMissingError(err)) return false;
      throw err;
    }
  }
  async function assertNotBlocked(aId, bId, message) {
    if (await blockBetween(aId, bId)) throw forbidden(message);
  }

  // --- Aukcje ---
  // Jedna kolejka w procesie serializuje finalizowanie i składanie ofert,
  // żeby równoległe odczyty nie utworzyły dwóch zamówień dla jednej aukcji.
  let auctionQueue = Promise.resolve();
  function withAuctionLock(fn) {
    const run = () => fn();
    const p = auctionQueue.then(run, run);
    auctionQueue = p.catch(() => {});
    return p;
  }

  async function finalizeOneAuction(listing, bids) {
    const sorted = sortBids(bids);
    if (sorted.length) {
      const winner = sorted[0];
      const existing = await store.find('orders', { listing_id: listing.id });
      if (!existing.length) {
        if (stripeClient.enabled) {
          // Zwycięzca płaci przez Stripe w 48 h; do zapłaty ogłoszenie ma
          // status 'zakonczone' (nie sprzedane), zamówienie oczekuje płatności.
          await withPaymentsSchemaGuard(() => store.insert('orders', {
            id: id(), listing_id: listing.id, buyer_id: winner.bidder_id, seller_id: listing.seller_id,
            price_pence: winner.amount_pence,
            commission_pence: Math.round(winner.amount_pence * COMMISSION_RATE),
            status: 'oczekuje_platnosci',
            stripe_session_id: null, paid_at: null,
            payment_due_at: new Date(Date.now() + AUCTION_PAYMENT_DUE_MS).toISOString(),
            created_at: now(),
          }));
          const updated = await store.update('listings', listing.id, { status: 'zakonczone' });
          return updated || { ...listing, status: 'zakonczone' };
        }
        await store.insert('orders', {
          id: id(), listing_id: listing.id, buyer_id: winner.bidder_id, seller_id: listing.seller_id,
          price_pence: winner.amount_pence,
          commission_pence: Math.round(winner.amount_pence * COMMISSION_RATE),
          status: 'aukcja_testowe_oplacone', // płatność testowa, jak przy Kup teraz
          created_at: now(),
        });
      }
      const alreadyPaid = existing.some((o) => PAID_ORDER_STATUSES.includes(o.status));
      const target = alreadyPaid || !stripeClient.enabled ? 'sprzedane' : 'zakonczone';
      const updated = await store.update('listings', listing.id, { status: target });
      return updated || { ...listing, status: target };
    }
    const updated = await store.update('listings', listing.id, { status: 'zakonczone' });
    return updated || { ...listing, status: 'zakonczone' };
  }

  // Leniwe zakończenie (bez crona): aktywna aukcja po czasie końca jest
  // finalizowana przy odczytach i przy próbie licytacji.
  // Zamówienia oczekujące płatności po terminie -> 'niezaplacone'
  // (aukcja: 48 h; Kup teraz: wygaśnięcie sesji Checkout). Bez automatycznej
  // odsprzedaży — sprzedawca może wystawić rzecz ponownie ręcznie.
  let lastExpireCheckMs = 0;
  async function expireUnpaidOrders(force = false) {
    if (!stripeClient.enabled) return;
    // Najwyżej raz na minutę przy zwykłych odczytach (widok zamówień wymusza).
    const t = Date.now();
    if (!force && t - lastExpireCheckMs < 60 * 1000) return;
    lastExpireCheckMs = t;
    let orders;
    try { orders = await store.find('orders', { status: 'oczekuje_platnosci' }); }
    catch (err) { if (isSchemaMissingError(err)) return; throw err; }
    const atMs = Date.now();
    for (const o of orders) {
      const due = Date.parse(o.payment_due_at || '');
      if (Number.isFinite(due) && due <= atMs) {
        try { await store.update('orders', o.id, { status: 'niezaplacone' }); }
        catch (err) { if (!isSchemaMissingError(err)) throw err; }
      }
    }
  }

  // Finalizujemy TYLKO rzeczywiście wygasłe aktywne aukcje (zapytanie z
  // filtrami), zamiast pobierać wszystkie ogłoszenia i oferty przy każdym
  // odczycie. Przed migracją aukcji zapytanie zwraca błąd schematu — wtedy
  // zwykłe odczyty działają bez zmian.
  function finalizeExpiredAuctions({ forceExpire = false } = {}) {
    return withAuctionLock(async () => {
      // Wygaszanie zamówień i szukanie wygasłych aukcji są niezależne —
      // równolegle, żeby nie dokładać kolejnej fali zapytań do Supabase.
      // Nowo utworzone zamówienie zwycięzcy ma termin +48 h, więc równoległe
      // wygaszanie nie może go ruszyć.
      const [, expired] = await Promise.all([
        expireUnpaidOrders(forceExpire),
        store.query('listings', {
          filters: { status: 'aktywne', sale_type: 'aukcja' },
          ltFilters: { auction_ends_at: new Date().toISOString() },
        }).catch((err) => {
          if (isSchemaMissingError(err)) return [];
          throw err;
        }),
      ]);
      for (const l of expired) {
        try {
          const bids = await bidsForListing(l.id);
          await finalizeOneAuction(l, bids);
        } catch (err) {
          if (!isSchemaMissingError(err)) throw err;
        }
      }
    });
  }

  async function bidsForListing(listingId) {
    return withSchemaGuard(() => store.find('bids', { listing_id: listingId }));
  }

  const routes = [];
  const route = (method, pattern, handler) => {
    const keys = [];
    const regex = new RegExp('^' + pattern.replace(/:[^/]+/g, (m) => { keys.push(m.slice(1)); return '([^/]+)'; }) + '$');
    routes.push({ method, regex, keys, handler });
  };

  route('GET', '/health', async () => ({ ok: true, service: 'kopciuszek-uk-server', db: store.kind }));

  // --- Konta ---
  route('POST', '/api/auth/register', async (req, body) => {
    rateLimit(req, 'register', 10, 60 * 60 * 1000);
    const email = clean(body.email, 120).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const username = clean(body.username, 30);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Podaj prawidłowy adres email.');
    if (password.length < 8) throw bad('Hasło musi mieć co najmniej 8 znaków.');
    if (username.length < 3) throw bad('Nazwa użytkownika musi mieć co najmniej 3 znaki.');
    if ((await store.find('users', { email })).length) throw bad('Konto z tym emailem już istnieje. Zaloguj się.');
    const sameName = (await store.query('users', { select: ['username'] })).some((u) => u.username.toLowerCase() === username.toLowerCase());
    if (sameName) throw bad('Ta nazwa użytkownika jest zajęta. Wybierz inną.');
    const user = {
      id: id(), email, password_hash: hashPassword(password), username,
      city: clean(body.city, 40), bio: clean(body.bio, 300), role: 'user', created_at: now(),
    };
    await store.insert('users', user);
    return { status: 201, data: { token: signToken({ sub: user.id, role: user.role }, jwtSecret), user: publicUser(user) } };
  });

  route('POST', '/api/auth/login', async (req, body) => {
    rateLimit(req, 'login', 20, 15 * 60 * 1000);
    const email = clean(body.email, 120).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const [user] = await store.find('users', { email });
    if (!user || !verifyPassword(password, user.password_hash)) {
      throw unauth('Nieprawidłowy email albo hasło.');
    }
    return { token: signToken({ sub: user.id, role: user.role }, jwtSecret), user: publicUser(user) };
  });

  route('GET', '/api/me', async (req) => ({ user: publicUser(await requireUser(req)) }));

  route('PUT', '/api/me', async (req, body) => {
    const user = await requireUser(req);
    const patch = {};
    if (body.username !== undefined) {
      const username = clean(body.username, 30);
      if (username.length < 3) throw bad('Nazwa użytkownika musi mieć co najmniej 3 znaki.');
      const clash = (await store.query('users', { select: ['id', 'username'] })).some((u) => u.id !== user.id && u.username.toLowerCase() === username.toLowerCase());
      if (clash) throw bad('Ta nazwa użytkownika jest zajęta.');
      patch.username = username;
    }
    if (body.city !== undefined) patch.city = clean(body.city, 40);
    if (body.bio !== undefined) patch.bio = clean(body.bio, 300);
    const updated = await store.update('users', user.id, patch);
    // Nazwa sprzedawcy na ogłoszeniach ma iść za profilem.
    if (patch.username) {
      for (const l of await store.find('listings', { seller_id: user.id })) {
        await store.update('listings', l.id, { seller_name: patch.username });
      }
    }
    return { user: publicUser(updated) };
  });

  // --- Usuwanie konta (wymóg Google Play) ---
  // Konto jest anonimizowane, a nie kasowane wierszem, bo zamówienia muszą
  // zostać zachowane księgowo bez danych osobowych. Ogłoszenia bez zamówień,
  // zdjęcia, ulubione, czaty i oferty na aktywnych aukcjach znikają;
  // ogłoszenia z zamówieniami są anonimizowane i zamykane.
  async function deleteAccount(user) {
    const orders = await store.all('orders');
    const listingsWithOrders = new Set(orders.map((o) => o.listing_id));
    const ignoreSchema = async (fn) => {
      try { return await fn(); } catch (err) { if (!isSchemaMissingError(err)) throw err; return null; }
    };
    const deleteThreadCascade = async (thread) => {
      for (const m of await store.find('messages', { thread_id: thread.id })) await store.remove('messages', m.id);
      await store.remove('threads', thread.id);
    };

    for (const listing of await store.find('listings', { seller_id: user.id })) {
      for (const t of await store.find('threads', { listing_id: listing.id })) await deleteThreadCascade(t);
      for (const f of await store.find('favourites', { listing_id: listing.id })) await store.remove('favourites', f.id);
      await ignoreSchema(async () => {
        for (const rep of await store.find('reports', { listing_id: listing.id })) {
          await store.update('reports', rep.id, { listing_id: null, thread_id: null });
        }
      });
      if (listingsWithOrders.has(listing.id)) {
        for (const im of await store.find('listing_images', { listing_id: listing.id })) {
          await store.remove('listing_images', im.id);
        }
        await store.update('listings', listing.id, {
          seller_id: null, seller_name: 'Konto usunięte', description: '', city: '',
          status: listing.status === 'aktywne' ? 'zakonczone' : listing.status,
        });
      } else {
        await removeListingCascade(listing);
      }
    }
    // Pozostałe rozmowy (jako kupujący na cudzych ogłoszeniach).
    for (const t of await store.all('threads')) {
      if (t.buyer_id === user.id || t.seller_id === user.id) await deleteThreadCascade(t);
    }
    for (const f of await store.find('favourites', { user_id: user.id })) await store.remove('favourites', f.id);
    await ignoreSchema(async () => {
      for (const b of await store.find('bids', { bidder_id: user.id })) {
        const l = await store.get('listings', b.listing_id);
        if (!l || l.status === 'aktywne') await store.remove('bids', b.id);
        else await store.update('bids', b.id, { bidder_name: 'Konto usunięte' });
      }
    });
    // Paczki: kwoty/status zostają księgowo, adresy znikają.
    await ignoreSchema(async () => {
      for (const p of await store.find('parcels', { user_id: user.id })) {
        await store.update('parcels', p.id, {
          sender_json: '{}', recipient_json: '{}', contents_json: '{}',
          label_url: null, error_message: null, updated_at: now(),
        });
      }
    });
    await ignoreSchema(async () => {
      for (const rep of await store.find('reports', { reporter_id: user.id })) await store.remove('reports', rep.id);
      for (const b of await store.find('blocks', { blocker_id: user.id })) await store.remove('blocks', b.id);
      for (const b of await store.find('blocks', { blocked_id: user.id })) await store.remove('blocks', b.id);
    });
    const patch = {
      email: `usuniete-${user.id}@usuniete.kopciuszek.invalid`,
      username: `usuniety-${String(user.id).slice(0, 8)}`,
      password_hash: hashPassword(crypto.randomBytes(32).toString('hex')),
      city: '', bio: '', role: 'user',
      stripe_account_id: null, stripe_charges_enabled: false, stripe_payouts_enabled: false,
    };
    try {
      await store.update('users', user.id, { ...patch, deleted_at: now() });
    } catch (err) {
      if (!isSchemaMissingError(err)) throw err;
      await store.update('users', user.id, patch); // baza przed migracją: bez deleted_at
    }
  }

  route('DELETE', '/api/me', async (req, body) => {
    rateLimit(req, 'deleteAccount', 5, 60 * 60 * 1000);
    const user = await requireUser(req);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password || !verifyPassword(password, user.password_hash)) {
      throw new HttpError(401, 'Hasło jest nieprawidłowe. Konto nie zostało usunięte.');
    }
    // Konto właściciela wymaga dodatkowego potwierdzenia nazwą użytkownika.
    if (user.role === 'admin' && clean(body.confirmUsername, 30) !== user.username) {
      throw forbidden('To konto właściciela. Aby je usunąć, wpisz dodatkowo dokładnie nazwę użytkownika jako potwierdzenie.');
    }
    await deleteAccount(user);
    return {
      ok: true,
      message: 'Konto zostało usunięte. Ogłoszenia, zdjęcia, ulubione i wiadomości zniknęły, '
        + 'a zamówienia zachowaliśmy w formie zanonimizowanej ze względów księgowych.',
    };
  });

  // --- Ogłoszenia ---
  route('GET', '/api/listings', async (req, body, params, query) => {
    // Jedna fala zapytań do Supabase: każde kolejne sekwencyjne zapytanie
    // kosztuje ~0,4 s (Railway -> eu-west-2). Id widza bierzemy z tokenu
    // (lokalnie), więc blokady/ulubione nie czekają na pobranie użytkownika.
    // Finalizacja aukcji biegnie równolegle z listą; wygasłe aukcje i tak
    // odfiltrowujemy w pamięci, więc wynik jest taki sam jak przy kolejności
    // sekwencyjnej, a zamówienie zwycięzcy powstaje przed odpowiedzią.
    const viewerId = tokenUserId(req);
    const inline = inlineImagesFor(req);
    const [viewer, , blockedRaw, favsRaw, active, firstImages] = await Promise.all([
      currentUser(req),
      finalizeExpiredAuctions(),
      blockedIdsFor(viewerId),
      favouriteIds(viewerId),
      store.query('listings', { filters: { status: 'aktywne' }, order: { column: 'created_at', ascending: false } }),
      // Stary klient (base64) dostaje zdjęcia dopiero dla strony wyników —
      // pobieranie base64 wszystkich pierwszych zdjęć byłoby za ciężkie.
      inline ? Promise.resolve(null) : firstImagesMetadata(),
    ]);
    // Konto usunięte/brak tokenu: blokady i ulubione pobrane dla id z tokenu
    // nie mogą wpływać na odpowiedź gościa.
    const blocked = viewer ? blockedRaw : new Set();
    const favs = viewer ? favsRaw : new Set();
    let listings = active.filter((l) => !blocked.has(l.seller_id) && !auctionEnded(l));
    const saleType = query.get('saleType');
    if (SALE_TYPES.includes(saleType)) listings = listings.filter((l) => saleTypeOf(l) === saleType);
    const q = clean(query.get('q') || '', 80).toLowerCase();
    if (q) listings = listings.filter((l) => `${l.title} ${l.brand} ${l.description}`.toLowerCase().includes(q));
    for (const [param, field] of [['category', 'category'], ['city', 'city'], ['size', 'size']]) {
      const v = query.get(param);
      if (v) listings = listings.filter((l) => String(l[field] || '').toLowerCase() === v.toLowerCase());
    }
    const min = Number(query.get('minPricePence')); const max = Number(query.get('maxPricePence'));
    if (Number.isFinite(min) && query.get('minPricePence')) listings = listings.filter((l) => l.price_pence >= min);
    if (Number.isFinite(max) && query.get('maxPricePence')) listings = listings.filter((l) => l.price_pence <= max);
    const sort = query.get('sort') || 'newest';
    listings.sort((a, b) => sort === 'priceAsc' ? a.price_pence - b.price_pence
      : sort === 'priceDesc' ? b.price_pence - a.price_pence
      : String(b.created_at).localeCompare(String(a.created_at)));
    const total = listings.length;
    const limitRaw = Number(query.get('limit'));
    const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 100;
    const offsetRaw = Number(query.get('offset'));
    const offset = Number.isInteger(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0;
    const page = listings.slice(offset, offset + limit);
    // Druga fala tylko, gdy naprawdę potrzebna: base64 dla starego klienta
    // albo oferty aukcji widocznych na stronie.
    const auctionIds = page.filter(isAuction).map((l) => l.id);
    const [images, bidsByListing] = await Promise.all([
      firstImages || imagesFor(page.map((l) => l.id), { firstOnly: true, withData: inline }),
      auctionIds.length ? bidsForListings(auctionIds) : Promise.resolve(new Map()),
    ]);
    return {
      listings: page.map((l) => publicListing(l, images.get(l.id) || [], favs.has(l.id), bidsByListing.get(l.id) || [], inline)),
      total,
      viewer: publicUser(viewer),
    };
  });

  // Pojedyncze zdjęcie ogłoszenia jako plik binarny z długim cache.
  // Treść zdjęcia pod danym id nigdy się nie zmienia (nowe zdjęcie = nowe id),
  // więc immutable + ETag są bezpieczne.
  route('GET', '/api/images/:id', async (req, body, params) => {
    const im = await store.get('listing_images', params.id);
    if (!im || !im.data_base64) throw notFound('Zdjęcie nie istnieje.');
    const etag = `"img-${im.id}"`;
    if ((req.headers['if-none-match'] || '') === etag) {
      return { status: 304, raw: { buffer: Buffer.alloc(0), contentType: im.mime_type, etag } };
    }
    return {
      status: 200,
      raw: { buffer: Buffer.from(im.data_base64, 'base64'), contentType: im.mime_type, etag },
    };
  });

  route('POST', '/api/listings', async (req, body) => {
    rateLimit(req, 'createListing', 30, 60 * 60 * 1000);
    const user = await requireUser(req);
    const fields = validateListingInput(body);
    const { saleType = 'kup_teraz', durationDays } = parseSaleInput(body);
    if (saleType === 'aukcja' && !durationDays) {
      throw bad('Wybierz czas trwania aukcji: 1, 3, 5 albo 7 dni.');
    }
    const images = validateImages(body.images);
    const listing = {
      id: id(), seller_id: user.id, seller_name: user.username, ...fields,
      city: fields.city || user.city || '', status: 'aktywne', is_demo: false, created_at: now(),
    };
    // Nowe kolumny wysyłamy tylko dla aukcji — przed migracją zwykłe
    // ogłoszenia działają na starej bazie bez zmian.
    if (saleType === 'aukcja') {
      listing.sale_type = 'aukcja';
      listing.auction_ends_at = auctionEndsFromNow(durationDays);
      await withSchemaGuard(() => store.insert('listings', listing));
    } else {
      await store.insert('listings', listing);
    }
    for (const im of images) await store.insert('listing_images', { ...im, listing_id: listing.id });
    return { status: 201, data: { listing: publicListing(listing, images, false, [], inlineImagesFor(req)) } };
  });

  route('GET', '/api/listings/:id', async (req, body, params) => {
    // Jedna fala zapytań: id ogłoszenia znamy z adresu, id widza z tokenu,
    // więc zdjęcia/blokady/ulubione/oferty/zamówienie nie czekają na wiersz
    // ogłoszenia ani użytkownika (każda fala to ~0,4 s do Supabase).
    const viewerId = tokenUserId(req);
    const [, listing, viewer, images, favsRaw, blockedRaw, bidsRaw, mineRaw] = await Promise.all([
      finalizeExpiredAuctions(),
      store.get('listings', params.id),
      currentUser(req),
      imagesFor([params.id], { withData: inlineImagesFor(req) }),
      favouriteIds(viewerId),
      blockedIdsFor(viewerId),
      bidsForListing(params.id).catch((err) => {
        if (err instanceof HttpError && err.status === 503) return [];
        throw err;
      }),
      viewerId ? store.find('orders', { listing_id: params.id, buyer_id: viewerId }) : Promise.resolve([]),
    ]);
    // Finalizacja mogła zmienić status tej aukcji — odśwież wiersz, jeśli trzeba.
    const wasExpired = !!(listing && isAuction(listing) && listing.status === 'aktywne' && auctionEnded(listing));
    const fresh = wasExpired
      ? (await store.get('listings', params.id)) || listing : listing;
    if (!fresh) throw notFound('Ogłoszenie nie istnieje.');
    if (viewer && fresh.seller_id && blockedRaw.has(fresh.seller_id)) {
      throw notFound('Ogłoszenie nie istnieje.'); // zablokowany sprzedawca: ogłoszenie ukryte
    }
    const favs = viewer ? favsRaw : new Set();
    const bids = isAuction(fresh) ? bidsRaw : [];
    // Zamówienie zwycięzcy powstaje dopiero w finalizacji, więc dla właśnie
    // wygasłej aukcji pobieramy zamówienia widza jeszcze raz (rzadka ścieżka).
    const mine = !viewer ? []
      : wasExpired ? await store.find('orders', { listing_id: fresh.id, buyer_id: viewer.id })
      : mineRaw;
    const out = publicListing(fresh, images.get(fresh.id) || [], favs.has(fresh.id), bids, inlineImagesFor(req));
    out.bids = sortBids(bids).map(publicBid);
    out.viewerOrder = null;
    const sortedMine = [...mine].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    if (sortedMine.length) {
      const o = sortedMine[0];
      out.viewerOrder = {
        id: o.id, status: o.status, pricePence: o.price_pence,
        paymentDueAt: o.payment_due_at || null, paidAt: o.paid_at || null,
      };
    }
    return { listing: out };
  });

  route('POST', '/api/listings/:id/bids', async (req, body, params) => {
    rateLimit(req, 'bid', 120, 60 * 60 * 1000);
    const user = await requireUser(req);
    await finalizeExpiredAuctions();
    return withAuctionLock(async () => {
      const listing = await store.get('listings', params.id);
      if (!listing) throw notFound('Ogłoszenie nie istnieje.');
      if (listing.is_demo || !listing.seller_id) throw bad('To ogłoszenie przykładowe — licytacja jest niedostępna.');
      if (listing.seller_id === user.id) throw bad('Nie możesz licytować własnej aukcji.');
      await assertNotBlocked(user.id, listing.seller_id, 'Nie możesz licytować ogłoszeń tego użytkownika (blokada).');
      if (!isAuction(listing)) throw bad('To ogłoszenie nie jest aukcją — możesz je kupić przez „Kup teraz”.');
      if (listing.status !== 'aktywne' || auctionEnded(listing)) {
        throw new HttpError(409, 'Ta aukcja jest już zakończona.');
      }
      let amountPence;
      if (Number.isInteger(body.amountPence)) amountPence = body.amountPence;
      else if (body.amountGbp !== undefined && body.amountGbp !== null && body.amountGbp !== '') {
        const gbp = typeof body.amountGbp === 'string'
          ? Number(body.amountGbp.replace(',', '.')) : Number(body.amountGbp);
        amountPence = Number.isFinite(gbp) ? Math.round(gbp * 100) : NaN;
      }
      if (!Number.isInteger(amountPence) || amountPence < 50) {
        throw bad('Podaj kwotę oferty (minimum £0.50).');
      }
      if (amountPence > MAX_BID_PENCE) throw bad('Maksymalna oferta to £1000.');
      const bids = await bidsForListing(listing.id);
      const minNext = minNextBidPence(listing, bids);
      if (amountPence < minNext) {
        throw bad(`Oferta jest za niska. Minimalna oferta to ${formatGbp(minNext)}.`);
      }
      const bid = {
        id: id(), listing_id: listing.id, bidder_id: user.id, bidder_name: user.username,
        amount_pence: amountPence, created_at: now(),
      };
      await withSchemaGuard(() => store.insert('bids', bid));
      // Anty-sniping: oferta w ostatnich 2 minutach przedłuża koniec o 2 minuty.
      let updated = listing;
      const endsMs = Date.parse(listing.auction_ends_at || '');
      if (Number.isFinite(endsMs) && endsMs - Date.now() <= ANTI_SNIPING_MS) {
        updated = await withSchemaGuard(() => store.update('listings', listing.id, {
          auction_ends_at: new Date(endsMs + ANTI_SNIPING_MS).toISOString(),
        })) || listing;
      }
      const images = (await imagesFor([listing.id], { withData: inlineImagesFor(req) })).get(listing.id) || [];
      const favs = await favouriteIds(user.id);
      return {
        status: 201,
        data: {
          bid: { id: bid.id, bidderName: bid.bidder_name, amountPence: bid.amount_pence, createdAt: bid.created_at },
          listing: publicListing(updated, images, favs.has(listing.id), [...bids, bid], inlineImagesFor(req)),
        },
      };
    });
  });

  async function ownListing(req, listingId) {
    const user = await requireUser(req);
    const listing = await store.get('listings', listingId);
    if (!listing) throw notFound('Ogłoszenie nie istnieje.');
    if (listing.seller_id !== user.id && user.role !== 'admin') {
      throw forbidden('Możesz edytować tylko własne ogłoszenia.');
    }
    return { user, listing };
  }

  route('PUT', '/api/listings/:id', async (req, body, params) => {
    const { listing } = await ownListing(req, params.id);
    const fields = validateListingInput(body);
    const { saleType, durationDays } = parseSaleInput(body);
    const existingType = saleTypeOf(listing);
    const targetType = saleType || existingType;
    const patch = { ...fields };
    if (body.status !== undefined) {
      if (!['aktywne', 'sprzedane', 'zakonczone'].includes(body.status)) {
        throw bad('Status może być: aktywne, sprzedane albo zakonczone.');
      }
      patch.status = body.status;
    }
    // Aukcja z ofertami: cena, typ sprzedaży i czas zakończenia są zamrożone.
    const restrictedChange = fields.price_pence !== listing.price_pence
      || targetType !== existingType || durationDays !== undefined;
    let bids = [];
    if (existingType === 'aukcja' && restrictedChange) {
      bids = await bidsForListing(listing.id);
      if (bids.length) {
        throw bad('Aukcja ma już oferty — nie możesz zmienić ceny, typu sprzedaży ani czasu zakończenia.');
      }
    }
    if (targetType === 'aukcja') {
      if (existingType !== 'aukcja' && !durationDays) {
        throw bad('Wybierz czas trwania aukcji: 1, 3, 5 albo 7 dni.');
      }
      if (existingType !== 'aukcja') patch.sale_type = 'aukcja';
      if (durationDays !== undefined) patch.auction_ends_at = auctionEndsFromNow(durationDays);
    } else if (existingType === 'aukcja') {
      patch.sale_type = 'kup_teraz';
      patch.auction_ends_at = null;
    }
    // Zwykłe ogłoszenie kup_teraz nie wysyła nowych kolumn (baza przed migracją).
    const touchesAuctionSchema = patch.sale_type !== undefined
      || patch.auction_ends_at !== undefined || patch.status === 'zakonczone';
    const updated = touchesAuctionSchema
      ? await withSchemaGuard(() => store.update('listings', listing.id, patch))
      : await store.update('listings', listing.id, patch);
    let images;
    if (body.images !== undefined) {
      // Istniejące zdjęcia frontend odsyła samym {id} (bez base64) — zostają
      // w bazie bez ponownego przesyłania; nowe przychodzą z dataBase64.
      if (!Array.isArray(body.images) || body.images.length > MAX_IMAGES) {
        throw bad(`Możesz dodać maksymalnie ${MAX_IMAGES} zdjęć.`);
      }
      const oldRows = await store.query('listing_images', {
        filters: { listing_id: listing.id },
        select: ['id', 'listing_id', 'mime_type', 'position'],
      });
      const oldById = new Map(oldRows.map((im) => [im.id, im]));
      const fresh = validateImages(body.images.filter((im) => !(im && im.id && !im.dataBase64)));
      let freshIdx = 0;
      images = body.images.map((im, i) => {
        if (im && im.id && !im.dataBase64) {
          const kept = oldById.get(im.id);
          if (!kept) throw bad('Nieprawidłowe zdjęcie ogłoszenia.');
          return { ...kept, position: i, _kept: true };
        }
        const created = fresh[freshIdx++];
        return { ...created, position: i };
      });
      const keepIds = new Set(images.filter((im) => im._kept).map((im) => im.id));
      for (const old of oldRows) {
        if (!keepIds.has(old.id)) await store.remove('listing_images', old.id);
      }
      for (const im of images) {
        if (im._kept) {
          if (oldById.get(im.id).position !== im.position) {
            await store.update('listing_images', im.id, { position: im.position });
          }
        } else {
          const { _kept, ...row } = im;
          await store.insert('listing_images', { ...row, listing_id: listing.id });
        }
      }
    } else {
      images = (await imagesFor([listing.id], { withData: inlineImagesFor(req) })).get(listing.id) || [];
    }
    if (isAuction(updated) && !bids.length) {
      try { bids = await bidsForListing(listing.id); } catch (err) {
        if (!(err instanceof HttpError && err.status === 503)) throw err;
      }
    }
    return { listing: publicListing(updated, images, false, bids, inlineImagesFor(req)) };
  });

  async function removeListingCascade(listing) {
    for (const im of await store.find('listing_images', { listing_id: listing.id })) {
      await store.remove('listing_images', im.id);
    }
    if (isAuction(listing)) {
      // Lokalnie SQLite nie ma FK; w Supabase bids usuwa cascade.
      try {
        for (const b of await store.find('bids', { listing_id: listing.id })) {
          await store.remove('bids', b.id);
        }
      } catch (err) {
        if (!isSchemaMissingError(err)) throw err;
      }
    }
    await store.remove('listings', listing.id);
  }

  route('DELETE', '/api/listings/:id', async (req, body, params) => {
    const { listing } = await ownListing(req, params.id);
    await removeListingCascade(listing);
    return { ok: true };
  });

  route('GET', '/api/sellers/:username', async (req, body, params) => {
    const username = decodeURIComponent(params.username);
    const [, users, viewer, rows] = await Promise.all([
      finalizeExpiredAuctions(),
      store.query('users', { select: ['id', 'username', 'city', 'bio', 'role', 'created_at', 'deleted_at'] }),
      currentUser(req),
      store.query('listings', { inFilters: { status: ['aktywne', 'sprzedane'] } }),
    ]);
    const seller = users.find((u) => u.username.toLowerCase() === username.toLowerCase());
    const sellerBlocked = !!(viewer && seller && (await blockedIdsFor(viewer.id)).has(seller.id));
    const mine = rows.filter((l) => l.seller_name.toLowerCase() === username.toLowerCase());
    const listings = sellerBlocked ? [] : mine.filter((l) => l.status === 'aktywne');
    if (!seller && !listings.length) throw notFound('Sprzedawca nie istnieje.');
    const [images, bidsByListing] = await Promise.all([
      imagesFor(listings.map((l) => l.id), { firstOnly: true, withData: inlineImagesFor(req) }),
      bidsForListings(listings.filter(isAuction).map((l) => l.id)),
    ]);
    const sold = mine.filter((l) => l.status === 'sprzedane').length;
    return {
      seller: seller ? publicUser(seller) : { username, city: listings[0] ? listings[0].city : '', bio: '' },
      blocked: sellerBlocked,
      soldCount: sold,
      listings: listings.map((l) => publicListing(l, images.get(l.id) || [], false, bidsByListing.get(l.id) || [], inlineImagesFor(req))),
    };
  });

  // --- Ulubione ---
  route('GET', '/api/favourites', async (req) => {
    const user = await requireUser(req);
    const [, favs] = await Promise.all([
      finalizeExpiredAuctions(),
      store.find('favourites', { user_id: user.id }),
    ]);
    const ids = favs.map((f) => f.listing_id);
    const rows = ids.length
      ? await store.query('listings', { inFilters: { id: ids } }) : [];
    const byId = new Map(rows.map((l) => [l.id, l]));
    const listings = ids.map((listingId) => byId.get(listingId)).filter(Boolean);
    const [images, bidsByListing] = await Promise.all([
      imagesFor(listings.map((l) => l.id), { firstOnly: true, withData: inlineImagesFor(req) }),
      bidsForListings(listings.filter(isAuction).map((l) => l.id)),
    ]);
    return {
      listings: listings.map((l) => publicListing(l, images.get(l.id) || [], true, bidsByListing.get(l.id) || [], inlineImagesFor(req))),
    };
  });
  route('POST', '/api/favourites/:listingId', async (req, body, params) => {
    const user = await requireUser(req);
    const listing = await store.get('listings', params.listingId);
    if (!listing) throw notFound('Ogłoszenie nie istnieje.');
    const existing = await store.find('favourites', { user_id: user.id, listing_id: listing.id });
    if (!existing.length) {
      await store.insert('favourites', { id: id(), user_id: user.id, listing_id: listing.id, created_at: now() });
    }
    return { ok: true, favourite: true };
  });
  route('DELETE', '/api/favourites/:listingId', async (req, body, params) => {
    const user = await requireUser(req);
    for (const f of await store.find('favourites', { user_id: user.id, listing_id: params.listingId })) {
      await store.remove('favourites', f.id);
    }
    return { ok: true, favourite: false };
  });

  // --- Zgłaszanie i blokowanie (moderacja treści użytkowników) ---
  const REPORT_REASONS = ['oszustwo', 'nieodpowiednie_zdjecia', 'spam', 'obrazliwe_tresci', 'zakazany_towar', 'inne'];
  const publicReport = (rep, names = {}, listingTitle = null) => ({
    id: rep.id, targetType: rep.target_type, targetId: rep.target_id,
    targetUserId: rep.target_user_id || null, listingId: rep.listing_id || null,
    threadId: rep.thread_id || null, reason: rep.reason,
    description: rep.description || '', status: rep.status,
    createdAt: rep.created_at, resolvedAt: rep.resolved_at || null,
    reporterName: names[rep.reporter_id] || 'Konto usunięte',
    targetUserName: names[rep.target_user_id] || '',
    listingTitle,
  });

  route('POST', '/api/reports', async (req, body) => {
    rateLimit(req, 'report', 30, 60 * 60 * 1000);
    const user = await requireUser(req);
    const targetType = clean(body.targetType, 20);
    const targetId = clean(body.targetId, 80);
    const reason = clean(body.reason, 40);
    const description = clean(body.description, 1000);
    if (!['listing', 'user', 'thread', 'message'].includes(targetType)) {
      throw bad('Wybierz, co zgłaszasz: ogłoszenie, użytkownika albo rozmowę.');
    }
    if (!REPORT_REASONS.includes(reason)) throw bad('Wybierz powód zgłoszenia.');
    let targetUserId = null; let listingId = null; let threadId = null;
    if (targetType === 'listing') {
      const listing = await store.get('listings', targetId);
      if (!listing) throw notFound('Ogłoszenie nie istnieje.');
      targetUserId = listing.seller_id; listingId = listing.id;
    } else if (targetType === 'user') {
      const target = await store.get('users', targetId);
      if (!target) throw notFound('Użytkownik nie istnieje.');
      targetUserId = target.id;
    } else if (targetType === 'thread') {
      const thread = await store.get('threads', targetId);
      if (!thread) throw notFound('Rozmowa nie istnieje.');
      if (thread.buyer_id !== user.id && thread.seller_id !== user.id) throw forbidden('Ta rozmowa nie należy do Ciebie.');
      targetUserId = thread.buyer_id === user.id ? thread.seller_id : thread.buyer_id;
      listingId = thread.listing_id; threadId = thread.id;
    } else {
      const message = await store.get('messages', targetId);
      if (!message) throw notFound('Wiadomość nie istnieje.');
      const thread = await store.get('threads', message.thread_id);
      if (!thread || (thread.buyer_id !== user.id && thread.seller_id !== user.id)) {
        throw forbidden('Ta rozmowa nie należy do Ciebie.');
      }
      targetUserId = message.sender_id; listingId = thread.listing_id; threadId = thread.id;
    }
    if (targetUserId && targetUserId === user.id) throw bad('Nie możesz zgłosić samego/samej siebie ani własnego ogłoszenia.');
    const report = await withModerationSchemaGuard(() => store.insert('reports', {
      id: id(), reporter_id: user.id, target_type: targetType, target_id: targetId,
      target_user_id: targetUserId, listing_id: listingId, thread_id: threadId,
      reason, description, status: 'nowe', created_at: now(), resolved_at: null,
    }));
    return {
      status: 201,
      data: { ok: true, report: publicReport(report), message: 'Dziękujemy za zgłoszenie. Właściciel KOPciuszka sprawdzi je w panelu.' },
    };
  });

  route('GET', '/api/blocks', async (req) => {
    const user = await requireUser(req);
    const rows = await withModerationSchemaGuard(() => store.find('blocks', { blocker_id: user.id }));
    const blocks = [];
    for (const b of rows) {
      const target = await store.get('users', b.blocked_id);
      blocks.push({
        userId: b.blocked_id,
        username: target && !target.deleted_at ? target.username : 'Konto usunięte',
        createdAt: b.created_at,
      });
    }
    return { blocks };
  });

  route('POST', '/api/blocks', async (req, body) => {
    rateLimit(req, 'block', 60, 60 * 60 * 1000);
    const user = await requireUser(req);
    let target = null;
    const userId = clean(body.userId, 80);
    const username = clean(body.username, 30);
    if (userId) target = await store.get('users', userId);
    else if (username) {
      target = (await store.query('users', { select: ['id', 'username', 'deleted_at'] })).find((u) => u.username.toLowerCase() === username.toLowerCase()) || null;
    }
    if (!target || target.deleted_at) throw notFound('Użytkownik nie istnieje.');
    if (target.id === user.id) throw bad('Nie możesz zablokować samego/samej siebie.');
    const existing = await withModerationSchemaGuard(
      () => store.find('blocks', { blocker_id: user.id, blocked_id: target.id }));
    if (!existing.length) {
      await withModerationSchemaGuard(() => store.insert('blocks', {
        id: id(), blocker_id: user.id, blocked_id: target.id, created_at: now(),
      }));
    }
    return {
      ok: true, blocked: true, userId: target.id, username: target.username,
      message: `Zablokowano użytkownika ${target.username}. Nie zobaczysz jego/jej ogłoszeń i nie będzie mógł/mogła do Ciebie pisać.`,
    };
  });

  route('DELETE', '/api/blocks/:userId', async (req, body, params) => {
    const user = await requireUser(req);
    const rows = await withModerationSchemaGuard(
      () => store.find('blocks', { blocker_id: user.id, blocked_id: params.userId }));
    for (const b of rows) await store.remove('blocks', b.id);
    return { ok: true, blocked: false };
  });

  // --- Czat ---
  route('POST', '/api/threads', async (req, body) => {
    const user = await requireUser(req);
    const listing = await store.get('listings', clean(body.listingId, 80));
    if (!listing) throw notFound('Ogłoszenie nie istnieje.');
    if (!listing.seller_id) throw bad('To ogłoszenie przykładowe — czat jest niedostępny.');
    if (listing.seller_id === user.id) throw bad('To Twoje ogłoszenie.');
    await assertNotBlocked(user.id, listing.seller_id, 'Nie możesz napisać do tego użytkownika (blokada).');
    let [thread] = await store.find('threads', { listing_id: listing.id, buyer_id: user.id });
    if (!thread) {
      thread = { id: id(), listing_id: listing.id, buyer_id: user.id, seller_id: listing.seller_id, created_at: now() };
      await store.insert('threads', thread);
    }
    return { thread };
  });
  async function threadFor(req, threadId) {
    const user = await requireUser(req);
    const thread = await store.get('threads', threadId);
    if (!thread) throw notFound('Rozmowa nie istnieje.');
    if (thread.buyer_id !== user.id && thread.seller_id !== user.id && user.role !== 'admin') {
      throw forbidden('Ta rozmowa nie należy do Ciebie.');
    }
    return { user, thread };
  }
  route('GET', '/api/threads', async (req) => {
    const user = await requireUser(req);
    const [asBuyer, asSeller] = await Promise.all([
      store.find('threads', { buyer_id: user.id }),
      store.find('threads', { seller_id: user.id }),
    ]);
    const byId = new Map();
    for (const t of [...asBuyer, ...asSeller]) byId.set(t.id, t);
    const threads = [...byId.values()];
    const listingIds = [...new Set(threads.map((t) => t.listing_id).filter(Boolean))];
    const otherIds = [...new Set(threads.map((t) => (t.buyer_id === user.id ? t.seller_id : t.buyer_id)).filter(Boolean))];
    const [listingRows, userRows, messageRows] = await Promise.all([
      listingIds.length ? store.query('listings', { inFilters: { id: listingIds }, select: ['id', 'title'] }) : [],
      otherIds.length ? store.query('users', { inFilters: { id: otherIds }, select: ['id', 'username', 'deleted_at'] }) : [],
      threads.length ? store.query('messages', {
        inFilters: { thread_id: threads.map((t) => t.id) },
        order: { column: 'created_at', ascending: true },
      }) : [],
    ]);
    const titleById = new Map(listingRows.map((l) => [l.id, l.title]));
    const userById = new Map(userRows.map((u) => [u.id, u]));
    const lastByThread = new Map();
    for (const m of messageRows) lastByThread.set(m.thread_id, m);
    return {
      threads: threads.map((t) => {
        const otherId = t.buyer_id === user.id ? t.seller_id : t.buyer_id;
        const other = userById.get(otherId);
        return {
          ...t, listingTitle: titleById.get(t.listing_id) || '',
          otherUser: { id: otherId, username: other && !other.deleted_at ? other.username : 'Konto usunięte' },
          lastMessage: lastByThread.get(t.id) || null,
        };
      }),
    };
  });
  route('GET', '/api/threads/:id/messages', async (req, body, params) => {
    const { user, thread } = await threadFor(req, params.id);
    const messages = (await store.find('messages', { thread_id: thread.id }))
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    const otherId = thread.buyer_id === user.id ? thread.seller_id : thread.buyer_id;
    const other = await store.get('users', otherId);
    const listing = await store.get('listings', thread.listing_id);
    return {
      thread, messages,
      listingTitle: listing ? listing.title : '',
      otherUser: { id: otherId, username: other && !other.deleted_at ? other.username : 'Konto usunięte' },
      blocked: await blockBetween(user.id, otherId),
    };
  });
  route('POST', '/api/threads/:id/messages', async (req, body, params) => {
    rateLimit(req, 'message', 120, 60 * 60 * 1000);
    const { user, thread } = await threadFor(req, params.id);
    const text = clean(body.body, 2000);
    if (!text) throw bad('Wiadomość nie może być pusta.');
    const otherId = thread.buyer_id === user.id ? thread.seller_id : thread.buyer_id;
    await assertNotBlocked(user.id, otherId, 'Nie możesz pisać w tej rozmowie (blokada).');
    const message = { id: id(), thread_id: thread.id, sender_id: user.id, body: text, created_at: now() };
    await store.insert('messages', message);
    return { status: 201, data: { message } };
  });

  // --- Zamówienia i płatności Stripe ---
  // Bez kluczy Stripe: zamówienia testowe jak dotąd. Z kluczami: Stripe
  // Checkout, zamówienie 'oczekuje_platnosci', a sprzedane dopiero po
  // potwierdzeniu płatności (webhook albo weryfikacja sesji przy powrocie).
  // Pieniądze trafiają na konto Stripe właściciela; sprzedawca z aktywnym
  // kontem Connect dostaje swoją część automatycznie (destination charge,
  // prowizja 10% jako application fee), bez konta wypłata jest ręczna.
  const publicOrder = (o, listingTitle) => ({
    ...o,
    listingTitle: listingTitle || null,
    sellerPayoutPence: o.price_pence - o.commission_pence,
    payoutType: o.payout_type === 'automatyczna' ? 'automatyczna' : 'reczna',
    testPayment: !stripeClient.enabled || stripeClient.mode === 'test'
      || ['testowe_oplacone', 'aukcja_testowe_oplacone'].includes(o.status),
  });

  function siteBaseUrl(req) {
    const fromEnv = clean(env.PUBLIC_URL || '', 300).replace(/\/$/, '');
    if (fromEnv) return fromEnv;
    const proto = (req.headers['x-forwarded-proto'] || 'https').toString().split(',')[0].trim();
    const host = req.headers.host || 'kopciuszek-uk-server-production.up.railway.app';
    return `${proto}://${host}`;
  }

  // Sprzedawca gotowy na automatyczną wypłatę: konto Connect istnieje
  // i Stripe potwierdził charges+payouts. Brak kolumn (przed migracją)
  // albo brak konta = sprzedaż jak dotąd, wypłata ręczna.
  const sellerConnectReady = (seller) => !!(seller && seller.stripe_account_id
    && seller.stripe_charges_enabled && seller.stripe_payouts_enabled);

  async function createCheckoutForOrder(req, order, listing, buyer) {
    const base = siteBaseUrl(req);
    const seller = listing.seller_id ? await store.get('users', listing.seller_id).catch(() => null) : null;
    const connectReady = sellerConnectReady(seller);
    const session = await stripeClient.createCheckoutSession({
      orderId: order.id, listingId: listing.id, buyerId: buyer.id, sellerId: listing.seller_id,
      title: listing.title, amountPence: order.price_pence,
      successUrl: `${base}/#/platnosc/sukces?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${base}/#/platnosc/anulowana?listingId=${encodeURIComponent(listing.id)}`,
      customerEmail: buyer.email,
      expiresAtSec: Math.floor((Date.now() + CHECKOUT_SESSION_MS) / 1000),
      // Destination charge: sprzedawca dostaje cenę minus prowizję 10%.
      destinationAccountId: connectReady ? seller.stripe_account_id : undefined,
      applicationFeePence: connectReady ? order.commission_pence : undefined,
    });
    if (!session || !session.id || !session.url) {
      throw new HttpError(502, 'Stripe nie utworzył sesji płatności. Spróbuj ponownie.');
    }
    const updated = await withPaymentsSchemaGuard(() => store.update('orders', order.id, {
      stripe_session_id: session.id,
      // Aukcja: termin 48 h zostaje; Kup teraz: termin = wygaśnięcie sesji.
      payment_due_at: isAuction(listing) && order.payment_due_at
        ? order.payment_due_at
        : new Date(Date.now() + CHECKOUT_SESSION_MS + 5 * 60 * 1000).toISOString(),
    }));
    // Oznacz rodzaj wypłaty przy zamówieniu (panel właściciela). Przed
    // migracją Connect kolumny nie ma — wtedy pomijamy, sprzedaż działa.
    let finalOrder = updated || { ...order, stripe_session_id: session.id };
    try {
      const marked = await store.update('orders', order.id, {
        payout_type: connectReady ? 'automatyczna' : 'reczna',
      });
      if (marked) finalOrder = marked;
    } catch (err) {
      if (!isSchemaMissingError(err)) throw err;
      finalOrder = { ...finalOrder, payout_type: connectReady ? 'automatyczna' : 'reczna' };
    }
    return { order: finalOrder, url: session.url, sessionId: session.id };
  }

  // Potwierdzenie opłaconej sesji Checkout (webhook albo powrót kupującego).
  // Idempotentne: drugie wywołanie dla opłaconego zamówienia nic nie zmienia.
  async function completePaidOrder(session) {
    const orderId = session && session.metadata && session.metadata.orderId;
    if (!orderId) return null;
    const order = await store.get('orders', orderId);
    if (!order) return null;
    if (order.status === 'oplacone' || order.status === 'oplacone_wymaga_zwrotu') return order;
    if (session.payment_status !== 'paid') return order;
    if (session.amount_total !== order.price_pence || session.currency !== 'gbp') {
      console.error('Stripe: kwota/waluta sesji nie zgadza się z zamówieniem', order.id);
      return order;
    }
    const listing = await store.get('listings', order.listing_id);
    let status = 'oplacone';
    if (listing && listing.status === 'sprzedane') {
      // Ktoś inny zapłacił pierwszy — ta wpłata wymaga ręcznego zwrotu w Stripe.
      const others = await store.find('orders', { listing_id: listing.id });
      if (others.some((o) => o.id !== order.id && o.status === 'oplacone')) status = 'oplacone_wymaga_zwrotu';
    }
    const updated = await withPaymentsSchemaGuard(() => store.update('orders', order.id, {
      status, stripe_session_id: session.id, paid_at: now(),
    }));
    if (listing && status === 'oplacone' && listing.status !== 'sprzedane') {
      await store.update('listings', listing.id, { status: 'sprzedane' });
    }
    return updated || { ...order, status };
  }

  route('GET', '/api/payments/config', async () => ({
    enabled: stripeClient.enabled,
    mode: stripeClient.mode,
    publishableKey: stripeClient.publishableKey,
    webhookConfigured: stripeClient.webhookConfigured,
  }));

  // --- Stripe Connect: automatyczne wypłaty sprzedawcom ---
  // Konto Express (GB) + hostowany onboarding Stripe. Dopóki Dawid nie
  // włączy Connect w panelu Stripe, onboarding zwraca czytelny błąd,
  // a sprzedaż działa jak dotąd (wypłata ręczna).
  const connectStatusView = (user, account) => ({
    connected: !!user.stripe_account_id,
    chargesEnabled: !!(account ? account.charges_enabled : user.stripe_charges_enabled),
    payoutsEnabled: !!(account ? account.payouts_enabled : user.stripe_payouts_enabled),
    detailsSubmitted: account ? !!account.details_submitted : null,
    requirementsDue: account && account.requirements
      ? (account.requirements.currently_due || []) : [],
    commissionPercent: Math.round(COMMISSION_RATE * 100),
    mode: stripeClient.mode,
  });

  async function saveConnectFlags(userId, account) {
    return withConnectSchemaGuard(() => store.update('users', userId, {
      stripe_account_id: account.id,
      stripe_charges_enabled: !!account.charges_enabled,
      stripe_payouts_enabled: !!account.payouts_enabled,
    }));
  }

  function connectUnavailable(err) {
    if (err && err.expose) return err;
    const msg = String((err && err.message) || '');
    // Dokładny powód ze Stripe (kod + wiadomość, bez sekretów) — bez tego
    // nie da się odróżnić braku profilu platformy od uprawnień klucza.
    console.error('Stripe Connect onboard błąd:', (err && err.code) || '', msg);
    const detail = msg ? ` Powód Stripe: ${msg.replace(/^Stripe:\s*/, '')}` : '';
    if (/connect|platform|express|account.*permission|permission.*account|liabilit|responsibilit/i.test(msg)) {
      return new HttpError(503,
        'Automatyczne wypłaty nie są jeszcze włączone. Właściciel musi dokończyć konfigurację Stripe Connect '
        + '(Settings → Connect → Platform profile: kwestionariusz i odpowiedzialność za straty) '
        + 'i upewnić się, że klucz API ma uprawnienia do kont Connect. '
        + 'Sprzedaż działa bez zmian, wypłaty są na razie ręczne.' + detail);
    }
    return err;
  }

  route('POST', '/api/connect/onboard', async (req) => {
    const user = await requireUser(req);
    if (!stripeClient.enabled) throw new HttpError(503, 'Płatności Stripe nie są jeszcze podpięte.');
    rateLimit(req, 'connectOnboard', 10, 60 * 60 * 1000);
    if (!('stripe_account_id' in user)) throw connectSchemaUnavailable();
    let accountId = user.stripe_account_id || null;
    try {
      if (!accountId) {
        const account = await stripeClient.createConnectAccount({
          email: user.email, userId: user.id, username: user.username,
        });
        if (!account || !account.id) throw new HttpError(502, 'Stripe nie utworzył konta wypłat. Spróbuj ponownie.');
        accountId = account.id;
        await saveConnectFlags(user.id, account);
      }
      const base = siteBaseUrl(req);
      const link = await stripeClient.createAccountLink({
        accountId,
        refreshUrl: `${base}/#/moje`,
        returnUrl: `${base}/#/wyplaty/sukces`,
      });
      if (!link || !link.url) throw new HttpError(502, 'Stripe nie utworzył linku do onboardingu. Spróbuj ponownie.');
      return { url: link.url, accountId };
    } catch (err) {
      throw connectUnavailable(err);
    }
  });

  route('GET', '/api/connect/status', async (req) => {
    const user = await requireUser(req);
    if (!('stripe_account_id' in user)) throw connectSchemaUnavailable();
    if (!user.stripe_account_id || !stripeClient.enabled) {
      return { ...connectStatusView(user, null), paymentsEnabled: stripeClient.enabled };
    }
    try {
      const account = await stripeClient.retrieveAccount(user.stripe_account_id);
      const updated = await saveConnectFlags(user.id, account);
      return { ...connectStatusView(updated || user, account), paymentsEnabled: true };
    } catch (err) {
      // Connect jeszcze niewłączony / chwilowy błąd: pokaż zapisany stan.
      if (err && err.expose) throw err;
      return { ...connectStatusView(user, null), paymentsEnabled: true, refreshFailed: true };
    }
  });

  route('POST', '/api/orders', async (req, body) => {
    const user = await requireUser(req);
    const listing = await store.get('listings', clean(body.listingId, 80));
    if (!listing) throw notFound('Ogłoszenie nie istnieje.');
    if (listing.is_demo || !listing.seller_id) throw bad('Ogłoszenia przykładowe nie są na sprzedaż.');
    if (isAuction(listing)) throw bad('To jest aukcja — zamiast „Kup teraz” złóż ofertę (licytuj).');
    if (listing.seller_id === user.id) throw bad('Nie możesz kupić własnego ogłoszenia.');
    await assertNotBlocked(user.id, listing.seller_id, 'Nie możesz kupić ogłoszeń tego użytkownika (blokada).');
    if (listing.status !== 'aktywne') throw new HttpError(409, 'Ta rzecz jest już sprzedana.');
    const commission = Math.round(listing.price_pence * COMMISSION_RATE);
    if (!stripeClient.enabled) {
      const order = {
        id: id(), listing_id: listing.id, buyer_id: user.id, seller_id: listing.seller_id,
        price_pence: listing.price_pence, commission_pence: commission,
        status: 'testowe_oplacone', created_at: now(),
      };
      await store.insert('orders', order);
      await store.update('listings', listing.id, { status: 'sprzedane' });
      return {
        status: 201,
        data: {
          order: publicOrder(order, listing.title),
          message: 'Zamówienie testowe — prawdziwa płatność Stripe zostanie podpięta w kolejnym kroku.',
        },
      };
    }
    // Stripe: zamówienie oczekujące + sesja Checkout. Ogłoszenie zostaje
    // aktywne do potwierdzenia płatności; ponowny klik używa tego samego
    // zamówienia oczekującego tego kupującego.
    await expireUnpaidOrders();
    let [order] = (await store.find('orders', { listing_id: listing.id, buyer_id: user.id }))
      .filter((o) => o.status === 'oczekuje_platnosci');
    if (!order) {
      order = await withPaymentsSchemaGuard(() => store.insert('orders', {
        id: id(), listing_id: listing.id, buyer_id: user.id, seller_id: listing.seller_id,
        price_pence: listing.price_pence, commission_pence: commission,
        status: 'oczekuje_platnosci', stripe_session_id: null, paid_at: null,
        payment_due_at: new Date(Date.now() + CHECKOUT_SESSION_MS + 5 * 60 * 1000).toISOString(),
        created_at: now(),
      }));
    }
    const checkout = await createCheckoutForOrder(req, order, listing, user);
    return {
      status: 201,
      data: {
        order: publicOrder(checkout.order, listing.title),
        checkoutUrl: checkout.url,
        message: stripeClient.mode === 'live'
          ? 'Przekierowanie do bezpiecznej płatności Stripe.'
          : 'Płatność testowa Stripe — użyj karty testowej 4242 4242 4242 4242.',
      },
    };
  });

  // Zapłata za istniejące zamówienie oczekujące (wygrana aukcja / ponowna próba).
  route('POST', '/api/orders/:id/checkout', async (req, body, params) => {
    const user = await requireUser(req);
    if (!stripeClient.enabled) throw new HttpError(503, 'Płatności Stripe nie są jeszcze podpięte.');
    await finalizeExpiredAuctions({ forceExpire: true });
    const order = await store.get('orders', params.id);
    if (!order) throw notFound('Zamówienie nie istnieje.');
    if (order.buyer_id !== user.id) throw forbidden('To zamówienie nie należy do Ciebie.');
    if (order.status === 'oplacone') throw new HttpError(409, 'To zamówienie jest już opłacone.');
    if (order.status !== 'oczekuje_platnosci') {
      throw new HttpError(409, 'Tego zamówienia nie można już opłacić (termin minął albo zostało zamknięte).');
    }
    const listing = await store.get('listings', order.listing_id);
    if (!listing) throw notFound('Ogłoszenie nie istnieje.');
    if (!isAuction(listing) && listing.status !== 'aktywne') {
      throw new HttpError(409, 'Ta rzecz jest już sprzedana.');
    }
    const checkout = await createCheckoutForOrder(req, order, listing, user);
    return { order: publicOrder(checkout.order, listing.title), checkoutUrl: checkout.url };
  });

  // Powrót ze Stripe: weryfikacja sesji przez API (działa też bez webhooka).
  route('POST', '/api/checkout/verify', async (req, body) => {
    const user = await requireUser(req);
    if (!stripeClient.enabled) throw new HttpError(503, 'Płatności Stripe nie są jeszcze podpięte.');
    const sessionId = clean(body.sessionId, 200);
    if (!sessionId) throw bad('Brak identyfikatora sesji płatności.');
    const session = await stripeClient.retrieveCheckoutSession(sessionId);
    const orderId = session && session.metadata && session.metadata.orderId;
    const existing = orderId ? await store.get('orders', orderId) : null;
    if (!existing || existing.buyer_id !== user.id) throw notFound('Zamówienie nie istnieje.');
    const order = await completePaidOrder(session);
    const listing = await store.get('listings', order.listing_id);
    return { order: publicOrder(order, listing && listing.title), paid: order.status === 'oplacone' };
  });

  // Webhook Stripe: surowe body + weryfikacja podpisu (gdy secret ustawiony).
  route('POST', '/api/stripe/webhook', async (req, body, params, query, rawBody) => {
    if (!stripeClient.enabled) throw new HttpError(503, 'Płatności Stripe nie są jeszcze podpięte.');
    if (stripeClient.webhookConfigured) {
      const ok = stripeClient.verifyWebhookSignature(rawBody || '', req.headers['stripe-signature']);
      if (!ok) throw new HttpError(400, 'Nieprawidłowy podpis webhooka Stripe.');
    }
    const event = body || {};
    if (event.type === 'checkout.session.completed' && event.data && event.data.object) {
      const session = event.data.object;
      if (session.metadata && session.metadata.kind === 'parcel') await completePaidParcel(session);
      else await completePaidOrder(session);
    }
    // Konto Connect sprzedawcy zmieniło status (np. ukończony onboarding).
    // Zdarzenie przychodzi z endpointu Connect (osobny sekret) albo —
    // jeśli Dawid doda je do istniejącego webhooka — z tego samego URL.
    if (event.type === 'account.updated' && event.data && event.data.object) {
      const account = event.data.object;
      const [seller] = await store.find('users', { stripe_account_id: account.id }).catch(() => []);
      if (seller) {
        await store.update('users', seller.id, {
          stripe_charges_enabled: !!account.charges_enabled,
          stripe_payouts_enabled: !!account.payouts_enabled,
        }).catch((err) => { if (!isSchemaMissingError(err)) throw err; });
      }
    }
    return { received: true };
  });

  route('GET', '/api/orders', async (req) => {
    const user = await requireUser(req);
    await finalizeExpiredAuctions({ forceExpire: true });
    const [asBuyer, asSeller] = await Promise.all([
      store.find('orders', { buyer_id: user.id }),
      store.find('orders', { seller_id: user.id }),
    ]);
    const byId = new Map();
    for (const o of [...asBuyer, ...asSeller]) byId.set(o.id, o);
    const orders = [...byId.values()];
    const listingIds = [...new Set(orders.map((o) => o.listing_id).filter(Boolean))];
    const titleRows = listingIds.length
      ? await store.query('listings', { inFilters: { id: listingIds }, select: ['id', 'title'] }) : [];
    const titles = new Map(titleRows.map((l) => [l.id, l.title]));
    return { orders: orders.map((o) => publicOrder(o, titles.get(o.listing_id))) };
  });

  // --- Prawdziwe paczki UK -> Polska (Parcel2Go) ---
  // Bez kluczy Parcel2Go: config enabled=false, frontend pokazuje asystenta
  // z cenami przykładowymi. Z kluczami: wycena Parcel2Go + marża, płatność
  // Stripe, a etykieta kupowana z salda PrePay DOPIERO po potwierdzeniu
  // płatności (webhook Stripe albo weryfikacja przy powrocie).
  const EXPORT_REASONS = { prezent: 'Gift', sprzedaz: 'Sale', dokumenty: 'Documents' };
  const publicParcel = (p) => ({
    id: p.id, status: p.status, serviceSlug: p.service_slug, serviceName: p.service_name,
    collectionDate: p.collection_date, labelPricePence: p.label_price_pence,
    markupPence: p.markup_pence, totalPence: p.total_pence,
    weightKg: Number(p.weight_kg), lengthCm: Number(p.length_cm),
    widthCm: Number(p.width_cm), heightCm: Number(p.height_cm),
    valuePence: p.value_pence, exportReason: p.export_reason,
    sender: JSON.parse(p.sender_json || '{}'), recipient: JSON.parse(p.recipient_json || '{}'),
    contents: JSON.parse(p.contents_json || '{}'),
    paidAt: p.paid_at || null, p2gOrderId: p.p2g_order_id || null,
    p2gOrderLineId: p.p2g_order_line_id || null, labelUrl: p.label_url || null,
    trackingStage: p.tracking_stage || null,
    tracking: p.tracking_json ? JSON.parse(p.tracking_json) : null,
    errorMessage: p.error_message || null, createdAt: p.created_at,
  });

  function validateParcelDims(body) {
    const num = (v) => Number(String(v ?? '').replace(',', '.'));
    const dims = {
      weightKg: num(body.weightKg), lengthCm: num(body.lengthCm),
      widthCm: num(body.widthCm), heightCm: num(body.heightCm),
      valueGbp: num(body.valueGbp),
    };
    if (!(dims.weightKg > 0 && dims.weightKg <= 100)) throw bad('Podaj wagę paczki w kg (do 100 kg).');
    for (const k of ['lengthCm', 'widthCm', 'heightCm']) {
      if (!(dims[k] > 0 && dims[k] <= 300)) throw bad('Podaj wymiary paczki w cm.');
    }
    if (!(dims.valueGbp > 0 && dims.valueGbp <= 10000)) throw bad('Podaj wartość zawartości w funtach (potrzebna do odprawy celnej).');
    return dims;
  }
  const cleanPostcode = (v, label) => {
    const pc = clean(v, 12).toUpperCase();
    if (pc.length < 3) throw bad(`Podaj kod pocztowy: ${label}.`);
    return pc;
  };

  async function quoteParcelServices(body) {
    const dims = validateParcelDims(body);
    const fromPostcode = cleanPostcode(body.fromPostcode, 'nadawcy w UK');
    const toPostcode = cleanPostcode(body.toPostcode, 'odbiorcy w Polsce');
    const exportReason = EXPORT_REASONS[clean(body.exportReason, 20)] || 'Gift';
    const quotes = await p2g.quote({ fromPostcode, toPostcode, ...dims, exportReason });
    const services = quotes
      .filter((q) => q && q.Service && q.Service.Slug && Number.isFinite(Number(q.TotalPrice)))
      .map((q) => {
        const labelPricePence = Math.round(Number(q.TotalPrice) * 100);
        return {
          slug: q.Service.Slug,
          name: q.Service.Name || q.Service.Slug,
          courierName: q.Service.CourierName || '',
          collectionType: q.Service.CollectionType || '',
          deliveryType: q.Service.DeliveryType || '',
          collectionDate: q.Collection ? String(q.Collection).slice(0, 10) : null,
          estimatedDeliveryDate: q.EstimatedDeliveryDate ? String(q.EstimatedDeliveryDate).slice(0, 10) : null,
          labelPricePence,
          markupPence: p2g.markupPence,
          totalPence: labelPricePence + p2g.markupPence,
          requiresCustoms: !!q.RequiresCustoms,
          itemSkuRequired: !!(q.ItemSkuRequirements && q.ItemSkuRequirements.IsRequired),
          manufacturerIdRequired: !!(q.ManufacturerIdRequirements && q.ManufacturerIdRequirements.IsRequired),
          barcodeRequired: !!(q.BarcodeRequirements && q.BarcodeRequirements.IsRequired),
        };
      })
      .sort((a, b) => a.totalPence - b.totalPence);
    return { dims, fromPostcode, toPostcode, exportReason, services };
  }

  route('GET', '/api/parcels/config', async () => ({
    enabled: p2g.enabled && stripeClient.enabled,
    parcel2goEnabled: p2g.enabled,
    stripeEnabled: stripeClient.enabled,
    mode: p2g.mode,
    markupPence: p2g.markupPence,
    webhookConfigured: p2g.webhookConfigured,
  }));

  route('POST', '/api/parcels/quote', async (req, body) => {
    if (!p2g.enabled) {
      return { enabled: false, source: 'przykladowe', services: [],
        message: 'Prawdziwe ceny paczek nie są jeszcze podpięte — asystent pokazuje ceny przykładowe.' };
    }
    rateLimit(req, 'parcelQuote', 60, 60 * 60 * 1000);
    const { services } = await quoteParcelServices(body);
    return { enabled: true, source: 'parcel2go', mode: p2g.mode, services };
  });

  function validateAddress(raw, label) {
    const a = raw && typeof raw === 'object' ? raw : {};
    const addr = {
      name: clean(a.name, 80), email: clean(a.email, 120), phone: clean(a.phone, 30),
      property: clean(a.property, 40), street: clean(a.street, 100),
      town: clean(a.town, 60), county: clean(a.county, 60),
      postcode: clean(a.postcode, 12).toUpperCase(),
    };
    if (addr.name.length < 3) throw bad(`Podaj imię i nazwisko: ${label}.`);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr.email)) throw bad(`Podaj prawidłowy email: ${label}.`);
    if (addr.phone.replace(/\D/g, '').length < 7) throw bad(`Podaj numer telefonu: ${label}.`);
    if (!addr.property || !addr.street || !addr.town) throw bad(`Podaj adres (numer domu, ulicę, miasto): ${label}.`);
    if (addr.postcode.length < 3) throw bad(`Podaj kod pocztowy: ${label}.`);
    return addr;
  }

  // Rezerwacja etykiety po opłaceniu Stripe. Idempotentna: jeśli zamówienie
  // Parcel2Go już istnieje, nie tworzy drugiego; błąd rezerwacji zapisuje
  // status 'blad_rezerwacji' (pieniądze u Dawida, zwrot ręczny w Stripe).
  async function bookParcelLabel(parcel) {
    if (parcel.status === 'etykieta_gotowa' || parcel.p2g_order_id) return parcel;
    const sender = JSON.parse(parcel.sender_json);
    const recipient = JSON.parse(parcel.recipient_json);
    const contents = JSON.parse(parcel.contents_json);
    const itemId = id();
    const orderBody = {
      Items: [{
        Id: itemId,
        CollectionDate: parcel.collection_date,
        Service: parcel.service_slug,
        Reference: parcel.id,
        ExportReason: EXPORT_REASONS[parcel.export_reason] || 'Gift',
        VatStatus: 'Individual',
        RecipientVatStatus: 'Individual',
        Parcels: [{
          Id: '00000000-0000-0000-0000-000000000000',
          Height: Number(parcel.height_cm), Length: Number(parcel.length_cm),
          Width: Number(parcel.width_cm), Weight: Number(parcel.weight_kg),
          EstimatedValue: parcel.value_pence / 100,
          ContentsSummary: contents.description,
          DeliveryAddress: {
            ContactName: recipient.name, Email: recipient.email, Phone: recipient.phone,
            Property: recipient.property, Street: recipient.street, Town: recipient.town,
            County: recipient.county || '', Postcode: recipient.postcode, CountryIsoCode: 'POL',
          },
          Contents: [{
            Description: contents.description,
            Quantity: contents.quantity || 1,
            EstimatedValue: parcel.value_pence / 100,
            ...(contents.tariffCode ? { TariffCode: contents.tariffCode } : {}),
            OriginCountry: contents.originCountry || 'GBR',
            ...(contents.itemSku ? { ItemSku: contents.itemSku } : {}),
            ...(contents.manufacturerId ? { ManufacturerId: contents.manufacturerId } : {}),
            ...(contents.barcode ? { Barcode: contents.barcode } : {}),
          }],
        }],
        CollectionAddress: {
          ContactName: sender.name, Email: sender.email, Phone: sender.phone,
          Property: sender.property, Street: sender.street, Town: sender.town,
          County: sender.county || '', Postcode: sender.postcode, CountryIsoCode: 'GBR',
        },
      }],
      CustomerDetails: {
        Email: sender.email,
        Forename: sender.name.split(' ')[0],
        Surname: sender.name.split(' ').slice(1).join(' ') || sender.name,
        Reference: parcel.id,
      },
    };
    try {
      const created = await p2g.createOrder(orderBody);
      const line = Array.isArray(created.OrderlineIdMap) ? created.OrderlineIdMap[0] : null;
      const payLink = created.Links && created.Links.PayWithPrePay;
      if (!created.OrderId || !payLink) throw new Error('Parcel2Go nie zwrócił linku płatności PrePay.');
      const paid = await p2g.payWithPrePay(payLink);
      const links = Array.isArray(paid.Links) ? paid.Links : [];
      const labelLink = (links.find((l) => l.Name === 'labels-a4') || links.find((l) => l.Name === 'Labels') || {}).Link || null;
      const updated = await withParcelsSchemaGuard(() => store.update('parcels', parcel.id, {
        status: 'etykieta_gotowa',
        p2g_order_id: String(created.OrderId),
        p2g_order_line_id: line ? String(line.OrderLineId) : null,
        p2g_hash: line ? line.Hash : (created.Hash || null),
        label_url: labelLink,
        tracking_stage: 'OrderPlaced',
        error_message: null,
        updated_at: now(),
      }));
      return updated || parcel;
    } catch (err) {
      console.error('Parcel2Go: rezerwacja etykiety nieudana', parcel.id, err.message);
      const updated = await withParcelsSchemaGuard(() => store.update('parcels', parcel.id, {
        status: 'blad_rezerwacji',
        error_message: 'Nie udało się kupić etykiety po płatności. Skontaktuj się z obsługą KOPciuszek UK — zwrot albo ponowna rezerwacja.',
        updated_at: now(),
      })).catch(() => null);
      return updated || parcel;
    }
  }

  // Potwierdzenie opłaconej sesji Stripe za paczkę (webhook / powrót).
  async function completePaidParcel(session) {
    const parcelId = session && session.metadata && session.metadata.parcelId;
    if (!parcelId) return null;
    const parcel = await withParcelsSchemaGuard(() => store.get('parcels', parcelId));
    if (!parcel) return null;
    if (parcel.status === 'etykieta_gotowa') return parcel;
    if (session.payment_status !== 'paid') return parcel;
    if (session.amount_total !== parcel.total_pence || session.currency !== 'gbp') {
      console.error('Stripe: kwota/waluta sesji paczki nie zgadza się', parcel.id);
      return parcel;
    }
    let current = parcel;
    if (current.status === 'oczekuje_platnosci') {
      current = await withParcelsSchemaGuard(() => store.update('parcels', parcel.id, {
        status: 'oplacona', stripe_session_id: session.id, paid_at: now(), updated_at: now(),
      })) || { ...parcel, status: 'oplacona' };
    }
    // Etykieta kupowana dopiero teraz, po potwierdzeniu płatności.
    return bookParcelLabel(current);
  }

  route('POST', '/api/parcels/order', async (req, body) => {
    const user = await requireUser(req);
    if (!p2g.enabled) throw new HttpError(503, 'Prawdziwe paczki nie są jeszcze podpięte. Asystent pokazuje ceny przykładowe.');
    if (!stripeClient.enabled) throw new HttpError(503, 'Płatności Stripe nie są podpięte, więc nie można zamówić paczki.');
    rateLimit(req, 'parcelOrder', 20, 60 * 60 * 1000);
    const sender = validateAddress(body.sender, 'nadawca');
    const recipient = validateAddress(body.recipient, 'odbiorca');
    const contentsRaw = body.contents && typeof body.contents === 'object' ? body.contents : {};
    const contents = {
      description: clean(contentsRaw.description, 200),
      quantity: Math.min(100, Math.max(1, Number.parseInt(contentsRaw.quantity, 10) || 1)),
      tariffCode: clean(contentsRaw.tariffCode, 12),
      originCountry: clean(contentsRaw.originCountry, 3).toUpperCase() || 'GBR',
      itemSku: clean(contentsRaw.itemSku, 64),
      manufacturerId: clean(contentsRaw.manufacturerId, 32),
      barcode: clean(contentsRaw.barcode, 32),
    };
    if (contents.description.length < 3) throw bad('Opisz zawartość paczki do deklaracji celnej (po angielsku, np. „used clothes”).');
    // Cena zawsze z ponownej wyceny serwerowej — klient nie ustala kwoty.
    const { dims, services } = await quoteParcelServices({
      ...body, fromPostcode: sender.postcode, toPostcode: recipient.postcode,
    });
    const service = services.find((s) => s.slug === clean(body.serviceSlug, 120));
    if (!service) throw new HttpError(409, 'Wybrana usługa jest już niedostępna. Pobierz wycenę jeszcze raz.');
    if (service.itemSkuRequired && !contents.itemSku) throw bad('Ta usługa wymaga kodu produktu (ItemSku) do odprawy celnej w UE.');
    if (service.manufacturerIdRequired && !contents.manufacturerId) throw bad('Ta usługa wymaga kodu producenta (ManufacturerId) do odprawy celnej w UE.');
    if (service.barcodeRequired && !contents.barcode) throw bad('Ta usługa wymaga kodu kreskowego (Barcode) do odprawy celnej w UE.');
    const collectionDate = /^\d{4}-\d{2}-\d{2}$/.test(clean(body.collectionDate, 10))
      ? clean(body.collectionDate, 10) : service.collectionDate;
    if (!collectionDate) throw bad('Brak daty nadania. Pobierz wycenę jeszcze raz.');
    const parcel = await withParcelsSchemaGuard(() => store.insert('parcels', {
      id: id(), user_id: user.id, status: 'oczekuje_platnosci',
      service_slug: service.slug, service_name: service.name,
      collection_date: collectionDate,
      label_price_pence: service.labelPricePence, markup_pence: service.markupPence,
      total_pence: service.totalPence,
      weight_kg: String(dims.weightKg), length_cm: String(dims.lengthCm),
      width_cm: String(dims.widthCm), height_cm: String(dims.heightCm),
      value_pence: Math.round(dims.valueGbp * 100),
      export_reason: EXPORT_REASONS[clean(body.exportReason, 20)] ? clean(body.exportReason, 20) : 'prezent',
      sender_json: JSON.stringify(sender), recipient_json: JSON.stringify(recipient),
      contents_json: JSON.stringify(contents),
      stripe_session_id: null, paid_at: null, p2g_order_id: null,
      p2g_order_line_id: null, p2g_hash: null, label_url: null,
      tracking_stage: null, tracking_json: null, error_message: null,
      created_at: now(), updated_at: now(),
    }));
    const base = siteBaseUrl(req);
    const session = await stripeClient.createCheckoutSession({
      orderId: parcel.id, listingId: null, buyerId: user.id, sellerId: null,
      title: `Paczka UK → Polska (${service.name})`,
      amountPence: parcel.total_pence,
      successUrl: `${base}/#/paczka/sukces?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${base}/#/paczka`,
      customerEmail: user.email,
      expiresAtSec: Math.floor((Date.now() + CHECKOUT_SESSION_MS) / 1000),
      metadata: { kind: 'parcel', parcelId: parcel.id },
    });
    if (!session || !session.id || !session.url) {
      throw new HttpError(502, 'Stripe nie utworzył sesji płatności. Spróbuj ponownie.');
    }
    const updated = await withParcelsSchemaGuard(() => store.update('parcels', parcel.id, {
      stripe_session_id: session.id, updated_at: now(),
    }));
    return {
      status: 201,
      data: {
        parcel: publicParcel(updated || parcel),
        checkoutUrl: session.url,
        message: 'Przekierowanie do bezpiecznej płatności Stripe. Etykietę kupimy dopiero po zapłacie.',
      },
    };
  });

  // Powrót ze Stripe za paczkę: weryfikacja sesji + rezerwacja etykiety.
  route('POST', '/api/parcels/verify', async (req, body) => {
    const user = await requireUser(req);
    if (!stripeClient.enabled) throw new HttpError(503, 'Płatności Stripe nie są jeszcze podpięte.');
    const sessionId = clean(body.sessionId, 200);
    if (!sessionId) throw bad('Brak identyfikatora sesji płatności.');
    const session = await stripeClient.retrieveCheckoutSession(sessionId);
    const parcelId = session && session.metadata && session.metadata.parcelId;
    const existing = parcelId ? await withParcelsSchemaGuard(() => store.get('parcels', parcelId)) : null;
    if (!existing || existing.user_id !== user.id) throw notFound('Paczka nie istnieje.');
    const parcel = await completePaidParcel(session);
    return { parcel: publicParcel(parcel), paid: ['oplacona', 'etykieta_gotowa', 'blad_rezerwacji'].includes(parcel.status) };
  });

  route('GET', '/api/parcels', async (req) => {
    const user = await requireUser(req);
    if (!p2g.enabled) return { enabled: false, parcels: [] };
    const parcels = (await withParcelsSchemaGuard(() => store.find('parcels', { user_id: user.id })))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return { enabled: true, parcels: parcels.map(publicParcel) };
  });

  route('GET', '/api/parcels/:id', async (req, body, params) => {
    const user = await requireUser(req);
    const parcel = await withParcelsSchemaGuard(() => store.get('parcels', params.id));
    if (!parcel || parcel.user_id !== user.id) throw notFound('Paczka nie istnieje.');
    let current = parcel;
    // Odśwież śledzenie przy otwarciu (webhooki aktualizują na bieżąco).
    if (p2g.enabled && parcel.p2g_order_line_id && parcel.tracking_stage !== 'Delivered') {
      try {
        const t = await p2g.tracking(parcel.p2g_order_line_id);
        current = await withParcelsSchemaGuard(() => store.update('parcels', parcel.id, {
          tracking_stage: t.Stage && t.Stage !== 'Null' ? t.Stage : parcel.tracking_stage,
          tracking_json: JSON.stringify({ stage: t.Stage || null, estimatedDeliveryDate: t.EstimatedDeliveryDate || null, events: (t.Results || []).slice(0, 20) }),
          updated_at: now(),
        })) || parcel;
      } catch { /* śledzenie opcjonalne — pokaż ostatni znany status */ }
    }
    return { parcel: publicParcel(current) };
  });

  // Webhook Parcel2Go: podpis Standard Webhooks + aktualizacje śledzenia.
  route('POST', '/api/parcel2go/webhook', async (req, body, params, query, rawBody) => {
    if (!p2g.enabled) throw new HttpError(503, 'Paczki Parcel2Go nie są jeszcze podpięte.');
    if (p2g.webhookConfigured) {
      const ok = p2g.verifyWebhookSignature(rawBody || '', req.headers);
      if (!ok) throw new HttpError(400, 'Nieprawidłowy podpis webhooka Parcel2Go.');
    }
    const event = body || {};
    const payload = event.Payload || {};
    if (!event.IsTest && payload.OrderLineId) {
      const found = await withParcelsSchemaGuard(
        () => store.find('parcels', { p2g_order_line_id: String(payload.OrderLineId) })).catch(() => []);
      const parcel = found[0];
      if (parcel) {
        const patch = { updated_at: now() };
        if (event.Type === 'Tracking' && payload.TrackingStage) {
          patch.tracking_stage = payload.TrackingStage;
          patch.tracking_json = JSON.stringify({ stage: payload.TrackingStage, dates: payload.Dates || null, webhookAt: payload.Timestamp || null });
        }
        if (event.Type === 'Booking') {
          if (payload.LabelUrl) patch.label_url = payload.LabelUrl;
          patch.tracking_json = JSON.stringify({ parcelNumbers: payload.ParcelNumbers || [], printInStoreBarcode: payload.PrintInStoreBarcode || null });
        }
        await withParcelsSchemaGuard(() => store.update('parcels', parcel.id, patch)).catch(() => {});
      }
    }
    return { received: true };
  });

  // --- Asystent AI do paczek (publiczny, regułowy) ---
  route('POST', '/api/parcel-assistant', async (req, body) => {
    rateLimit(req, 'parcelAssistant', 60, 60 * 60 * 1000);
    return analyzeParcel(body);
  });
  route('POST', '/api/parcel-assistant/ask', async (req, body) => {
    rateLimit(req, 'parcelAsk', 60, 60 * 60 * 1000);
    return answerQuestion(body);
  });

  // --- Panel właściciela ---
  route('GET', '/api/admin/overview', async (req) => {
    await requireAdmin(req);
    await finalizeExpiredAuctions();
    const [users, orders, listings] = await Promise.all([
      store.query('users', { select: ['id'] }),
      store.query('orders', { select: ['id', 'status', 'price_pence', 'commission_pence', 'payout_type'] }),
      store.query('listings', { select: ['id', 'status', 'is_demo', 'sale_type'] }),
    ]);
    let reportsNew = null;
    try { reportsNew = (await store.find('reports', { status: 'nowe' })).length; }
    catch (err) { if (!isSchemaMissingError(err)) throw err; }
    return {
      reportsNew,
      users: users.length,
      listingsActive: listings.filter((l) => l.status === 'aktywne' && !l.is_demo).length,
      auctionsActive: listings.filter((l) => l.status === 'aktywne' && isAuction(l)).length,
      listingsDemo: listings.filter((l) => l.is_demo).length,
      orders: orders.length,
      ordersPending: orders.filter((o) => o.status === 'oczekuje_platnosci').length,
      ordersPaid: orders.filter((o) => PAID_ORDER_STATUSES.includes(o.status)).length,
      turnoverPence: orders.filter((o) => PAID_ORDER_STATUSES.includes(o.status))
        .reduce((s, o) => s + o.price_pence, 0),
      commissionPence: orders.filter((o) => PAID_ORDER_STATUSES.includes(o.status))
        .reduce((s, o) => s + o.commission_pence, 0),
      // Do ręcznej wypłaty tylko zamówienia bez automatycznego przelewu
      // Connect (sprzedawca bez aktywnego konta wypłat).
      payoutDuePence: orders.filter((o) => o.status === 'oplacone' && o.payout_type !== 'automatyczna')
        .reduce((s, o) => s + (o.price_pence - o.commission_pence), 0),
      payoutAutomaticPence: orders.filter((o) => o.status === 'oplacone' && o.payout_type === 'automatyczna')
        .reduce((s, o) => s + (o.price_pence - o.commission_pence), 0),
      paymentsEnabled: stripeClient.enabled,
      paymentsMode: stripeClient.mode,
    };
  });
  route('GET', '/api/admin/users', async (req) => {
    await requireAdmin(req);
    const users = await store.query('users', {
      select: ['id', 'email', 'username', 'city', 'bio', 'role', 'created_at', 'stripe_account_id', 'stripe_charges_enabled', 'stripe_payouts_enabled'],
    });
    return {
      users: users.map((u) => ({
        ...publicUser(u), email: u.email,
        connectConnected: !!u.stripe_account_id,
        connectReady: sellerConnectReady(u),
      })),
    };
  });
  route('GET', '/api/admin/orders', async (req) => {
    await requireAdmin(req);
    const [orders, userRows] = await Promise.all([
      store.all('orders'),
      store.query('users', { select: ['id', 'username'] }),
    ]);
    const users = new Map(userRows.map((u) => [u.id, u.username]));
    const listingIds = [...new Set(orders.map((o) => o.listing_id).filter(Boolean))];
    const titleRows = listingIds.length
      ? await store.query('listings', { inFilters: { id: listingIds }, select: ['id', 'title'] }) : [];
    const titles = new Map(titleRows.map((l) => [l.id, l.title]));
    const sorted = [...orders].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return {
      orders: sorted.map((o) => ({
        ...publicOrder(o, titles.get(o.listing_id)),
        buyerName: users.get(o.buyer_id) || '',
        sellerName: users.get(o.seller_id) || '',
      })),
    };
  });
  route('GET', '/api/admin/reports', async (req) => {
    await requireAdmin(req);
    const reports = await withModerationSchemaGuard(() => store.all('reports'));
    const names = {};
    for (const u of await store.query('users', { select: ['id', 'username', 'deleted_at'] })) {
      names[u.id] = u.deleted_at ? 'Konto usunięte' : u.username;
    }
    const sorted = [...reports].sort((a, b) =>
      (a.status === b.status ? 0 : a.status === 'nowe' ? -1 : 1)
      || String(b.created_at).localeCompare(String(a.created_at)));
    const repListingIds = [...new Set(sorted.map((rep) => rep.listing_id).filter(Boolean))];
    const repTitleRows = repListingIds.length
      ? await store.query('listings', { inFilters: { id: repListingIds }, select: ['id', 'title'] }) : [];
    const repTitles = new Map(repTitleRows.map((l) => [l.id, l.title]));
    const out = sorted.map((rep) => publicReport(rep, names, repTitles.get(rep.listing_id) || null));
    return { reports: out, newCount: out.filter((r) => r.status === 'nowe').length };
  });
  route('PUT', '/api/admin/reports/:id', async (req, body, params) => {
    await requireAdmin(req);
    const status = clean(body.status, 20);
    if (!['nowe', 'zalatwione'].includes(status)) throw bad('Status zgłoszenia: nowe albo zalatwione.');
    const report = await withModerationSchemaGuard(() => store.get('reports', params.id));
    if (!report) throw notFound('Zgłoszenie nie istnieje.');
    const updated = await withModerationSchemaGuard(() => store.update('reports', report.id, {
      status, resolved_at: status === 'zalatwione' ? now() : null,
    }));
    return { ok: true, report: publicReport(updated || { ...report, status }) };
  });
  route('DELETE', '/api/admin/listings/:id', async (req, body, params) => {
    await requireAdmin(req);
    const listing = await store.get('listings', params.id);
    if (!listing) throw notFound('Ogłoszenie nie istnieje.');
    await removeListingCascade(listing);
    return { ok: true };
  });
  route('POST', '/api/admin/remove-demo', async (req) => {
    await requireAdmin(req);
    const demo = await store.find('listings', { is_demo: true });
    for (const l of demo) await store.remove('listings', l.id);
    return { ok: true, removed: demo.length };
  });

  const staticCache = new Map();
  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const corsOrigin = corsOrigins.includes('*') ? '*' : (corsOrigins.includes(origin) ? origin : corsOrigins[0]);
    // Język komunikatów: tylko dokładne 'en' włącza angielski, brak/inna
    // wartość nagłówka = polski jak dotychczas.
    const lang = req.headers['x-kop-lang'] === 'en' ? 'en' : 'pl';
    const acceptsGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    const send = (status, data) => {
      const text = JSON.stringify(translateResponseMessages(data, lang));
      const headers = {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': corsOrigin || '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Kop-Lang, X-Kop-Images',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
        Vary: 'Accept-Encoding',
      };
      if (acceptsGzip && text.length > 1024) {
        headers['Content-Encoding'] = 'gzip';
        res.writeHead(status, headers);
        return res.end(zlib.gzipSync(text));
      }
      res.writeHead(status, headers);
      return res.end(text);
    };
    const sendRaw = (status, raw) => {
      res.writeHead(status, {
        'Content-Type': raw.contentType || 'application/octet-stream',
        'Access-Control-Allow-Origin': corsOrigin || '*',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=31536000, immutable',
        ETag: raw.etag,
      });
      return res.end(raw.buffer);
    };
    // Pliki statyczne: kopia w pamięci + gotowy gzip + ETag (304 bez treści).
    const sendStatic = (filePath, url) => {
      const stat = fs.statSync(filePath);
      const cacheKey = `${filePath}:${stat.mtimeMs}:${stat.size}`;
      let entry = staticCache.get(cacheKey);
      if (!entry) {
        const body = fs.readFileSync(filePath);
        const type = STATIC_TYPES[path.extname(filePath)] || 'application/octet-stream';
        const compressible = /^(text\/|application\/json|image\/svg)/.test(type);
        entry = {
          body, type,
          gz: compressible && body.length > 1024 ? zlib.gzipSync(body) : null,
          etag: `"${crypto.createHash('sha1').update(body).digest('hex').slice(0, 16)}"`,
        };
        staticCache.clear();
        staticCache.set(cacheKey, entry);
      }
      const versioned = url.searchParams.has('v');
      const cacheControl = versioned
        ? 'public, max-age=31536000, immutable'
        : path.extname(filePath) === '.html'
          ? 'no-cache'
          : 'public, max-age=86400, stale-while-revalidate=604800';
      const headers = {
        'Content-Type': entry.type,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': cacheControl,
        ETag: entry.etag,
        Vary: 'Accept-Encoding',
      };
      if ((req.headers['if-none-match'] || '') === entry.etag) {
        res.writeHead(304, headers);
        return res.end();
      }
      if (acceptsGzip && entry.gz) {
        headers['Content-Encoding'] = 'gzip';
        res.writeHead(200, headers);
        return res.end(entry.gz);
      }
      res.writeHead(200, headers);
      return res.end(entry.body);
    };
    try {
      if (req.method === 'OPTIONS') return send(204, {});
      const url = new URL(req.url, 'http://localhost');
      // Strona internetowa (public/): / pokazuje aplikację, /api/* i /health bez zmian.
      if (req.method === 'GET' && url.pathname !== '/health' && !url.pathname.startsWith('/api/')) {
        // Publiczne strony wymagane przez Google Play (bez rozszerzenia).
        const pageAliases = { '/prywatnosc': 'prywatnosc.html', '/usun-konto': 'usun-konto.html' };
        const rel = url.pathname === '/' ? 'index.html'
          : pageAliases[url.pathname] || decodeURIComponent(url.pathname.slice(1));
        const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
        if (filePath.startsWith(PUBLIC_DIR + path.sep) && STATIC_TYPES[path.extname(filePath)]
            && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          return sendStatic(filePath, url);
        }
        // Nieznana ścieżka strony -> aplikacja (routing po stronie przeglądarki).
        const indexPath = path.join(PUBLIC_DIR, 'index.html');
        if (fs.existsSync(indexPath)) return sendStatic(indexPath, url);
        throw notFound('Nie ma takiej ścieżki.');
      }
      const matched = routes.find((r) => r.method === req.method && r.regex.test(url.pathname));
      if (!matched) throw notFound('Nie ma takiej ścieżki API.');
      const params = {};
      matched.regex.exec(url.pathname).slice(1).forEach((v, i) => { params[matched.keys[i]] = v; });
      let body = {};
      let rawBodyText = '';
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Zapytanie jest za duże. Zmniejsz zdjęcia.');
          chunks.push(chunk);
        }
        const raw = Buffer.concat(chunks).toString('utf8');
        rawBodyText = raw;
        if (raw) {
          try { body = JSON.parse(raw); } catch { throw bad('Nieprawidłowy JSON.'); }
        }
      }
      const result = await matched.handler(req, body, params, url.searchParams, rawBodyText);
      if (result && result.raw) return sendRaw(result.status || 200, result.raw);
      if (result && result.status && result.data) return send(result.status, result.data);
      return send(200, result || {});
    } catch (err) {
      const status = err && err.expose && Number.isInteger(err.status) ? err.status : 500;
      if (status === 500) console.error(err);
      return send(status, { error: status === 500 ? 'Błąd serwera. Spróbuj ponownie.' : err.message });
    }
  });

  return server;
}

module.exports = { createApp, seedDemo, bootstrapAdmin, COMMISSION_RATE };
