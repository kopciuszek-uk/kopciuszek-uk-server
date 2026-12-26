'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { hashPassword, verifyPassword, signToken, verifyToken } = require('./auth');
const { analyzeParcel, answerQuestion } = require('./parcel');
const { createStripeClient } = require('./stripe');
const { createParcel2GoClient } = require('./parcel2go');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.webp': 'image/webp',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const CATEGORIES = ['damskie', 'meskie', 'dzieciece', 'buty', 'akcesoria'];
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
  return /sale_type|auction_ends_at|stripe_session_id|paid_at|payment_due_at|stripe_account_id|stripe_charges_enabled|stripe_payouts_enabled|payout_type|\bbids\b|\bparcels\b|PGRST204|PGRST205|42703|42P01|schema cache|listings_status_check|listings_sale_type_check/i.test(msg)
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
function publicListing(l, images = [], favourite = false, bids = []) {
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
    images: images.sort((a, b) => a.position - b.position)
      .map((im) => ({ id: im.id, mimeType: im.mime_type, dataBase64: im.data_base64 })),
  };
}

function validateListingInput(body) {
  const title = clean(body.title, 80);
  if (title.length < 3) throw bad('Tytuł musi mieć co najmniej 3 znaki.');
  if (!CATEGORIES.includes(body.category)) throw bad('Wybierz kategorię: damskie, męskie, dziecięce, buty albo akcesoria.');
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
  const existing = await store.find('listings', { is_demo: true });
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

  async function currentUser(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    const payload = verifyToken(token, jwtSecret);
    if (!payload || !payload.sub) return null;
    return store.get('users', payload.sub);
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

  async function imagesFor(listingIds) {
    if (!listingIds.length) return new Map();
    const all = await store.all('listing_images');
    const map = new Map();
    for (const im of all) {
      if (!listingIds.includes(im.listing_id)) continue;
      if (!map.has(im.listing_id)) map.set(im.listing_id, []);
      map.get(im.listing_id).push(im);
    }
    return map;
  }
  async function favouriteIds(userId) {
    if (!userId) return new Set();
    const favs = await store.find('favourites', { user_id: userId });
    return new Set(favs.map((f) => f.listing_id));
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

  // Ogłoszenia + oferty. Tabelę bids odpytujemy TYLKO, gdy istnieje jakaś
  // aukcja — przed migracją aukcji nie ma, więc zwykłe odczyty działają.
  async function auctionState() {
    const listings = await store.all('listings');
    const bidsByListing = new Map();
    if (!listings.some(isAuction)) return { listings, bidsByListing, bidsAvailable: true };
    try {
      for (const b of await store.all('bids')) {
        if (!bidsByListing.has(b.listing_id)) bidsByListing.set(b.listing_id, []);
        bidsByListing.get(b.listing_id).push(b);
      }
      return { listings, bidsByListing, bidsAvailable: true };
    } catch (err) {
      if (isSchemaMissingError(err)) return { listings, bidsByListing, bidsAvailable: false };
      throw err;
    }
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
  async function expireUnpaidOrders() {
    if (!stripeClient.enabled) return;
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

  function finalizeExpiredAuctions() {
    return withAuctionLock(async () => {
      await expireUnpaidOrders();
      const state = await auctionState();
      if (!state.bidsAvailable) return state; // częściowa migracja: nie zgadujemy wyniku
      const atMs = Date.now();
      for (let i = 0; i < state.listings.length; i++) {
        const l = state.listings[i];
        if (isAuction(l) && l.status === 'aktywne' && auctionEnded(l, atMs)) {
          try {
            state.listings[i] = await finalizeOneAuction(l, state.bidsByListing.get(l.id) || []);
          } catch (err) {
            // Brak migracji nie może wywracać zwykłych odczytów.
            if (!isSchemaMissingError(err)) throw err;
          }
        }
      }
      return state;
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
    const sameName = (await store.all('users')).some((u) => u.username.toLowerCase() === username.toLowerCase());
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
      const clash = (await store.all('users')).some((u) => u.id !== user.id && u.username.toLowerCase() === username.toLowerCase());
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

  // --- Ogłoszenia ---
  route('GET', '/api/listings', async (req, body, params, query) => {
    const viewer = await currentUser(req);
    const state = await finalizeExpiredAuctions();
    let listings = state.listings.filter((l) => l.status === 'aktywne');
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
    const images = await imagesFor(listings.map((l) => l.id));
    const favs = await favouriteIds(viewer && viewer.id);
    return {
      listings: listings.map((l) => publicListing(l, images.get(l.id) || [], favs.has(l.id), state.bidsByListing.get(l.id) || [])),
      total: listings.length,
      viewer: publicUser(viewer),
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
    return { status: 201, data: { listing: publicListing(listing, images) } };
  });

  route('GET', '/api/listings/:id', async (req, body, params) => {
    const state = await finalizeExpiredAuctions();
    const listing = state.listings.find((l) => l.id === params.id) || await store.get('listings', params.id);
    if (!listing) throw notFound('Ogłoszenie nie istnieje.');
    const viewer = await currentUser(req);
    const images = await imagesFor([listing.id]);
    const favs = await favouriteIds(viewer && viewer.id);
    const bids = isAuction(listing) ? (state.bidsByListing.get(listing.id) || []) : [];
    const out = publicListing(listing, images.get(listing.id) || [], favs.has(listing.id), bids);
    out.bids = sortBids(bids).map(publicBid);
    out.viewerOrder = null;
    if (viewer) {
      const mine = (await store.find('orders', { listing_id: listing.id, buyer_id: viewer.id }))
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      if (mine.length) {
        const o = mine[0];
        out.viewerOrder = {
          id: o.id, status: o.status, pricePence: o.price_pence,
          paymentDueAt: o.payment_due_at || null, paidAt: o.paid_at || null,
        };
      }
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
      const images = (await imagesFor([listing.id])).get(listing.id) || [];
      const favs = await favouriteIds(user.id);
      return {
        status: 201,
        data: {
          bid: { id: bid.id, bidderName: bid.bidder_name, amountPence: bid.amount_pence, createdAt: bid.created_at },
          listing: publicListing(updated, images, favs.has(listing.id), [...bids, bid]),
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
      images = validateImages(body.images);
      for (const old of await store.find('listing_images', { listing_id: listing.id })) {
        await store.remove('listing_images', old.id);
      }
      for (const im of images) await store.insert('listing_images', { ...im, listing_id: listing.id });
    } else {
      images = (await imagesFor([listing.id])).get(listing.id) || [];
    }
    if (isAuction(updated) && !bids.length) {
      try { bids = await bidsForListing(listing.id); } catch (err) {
        if (!(err instanceof HttpError && err.status === 503)) throw err;
      }
    }
    return { listing: publicListing(updated, images, false, bids) };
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
    const seller = (await store.all('users')).find((u) => u.username.toLowerCase() === username.toLowerCase());
    const state = await finalizeExpiredAuctions();
    const listings = state.listings
      .filter((l) => l.status === 'aktywne' && l.seller_name.toLowerCase() === username.toLowerCase());
    if (!seller && !listings.length) throw notFound('Sprzedawca nie istnieje.');
    const images = await imagesFor(listings.map((l) => l.id));
    const sold = state.listings
      .filter((l) => l.status === 'sprzedane' && l.seller_name.toLowerCase() === username.toLowerCase()).length;
    return {
      seller: seller ? publicUser(seller) : { username, city: listings[0] ? listings[0].city : '', bio: '' },
      soldCount: sold,
      listings: listings.map((l) => publicListing(l, images.get(l.id) || [], false, state.bidsByListing.get(l.id) || [])),
    };
  });

  // --- Ulubione ---
  route('GET', '/api/favourites', async (req) => {
    const user = await requireUser(req);
    const state = await finalizeExpiredAuctions();
    const favs = await store.find('favourites', { user_id: user.id });
    const byId = new Map(state.listings.map((l) => [l.id, l]));
    const listings = favs.map((f) => byId.get(f.listing_id)).filter(Boolean);
    const images = await imagesFor(listings.map((l) => l.id));
    return {
      listings: listings.map((l) => publicListing(l, images.get(l.id) || [], true, state.bidsByListing.get(l.id) || [])),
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

  // --- Czat ---
  route('POST', '/api/threads', async (req, body) => {
    const user = await requireUser(req);
    const listing = await store.get('listings', clean(body.listingId, 80));
    if (!listing) throw notFound('Ogłoszenie nie istnieje.');
    if (!listing.seller_id) throw bad('To ogłoszenie przykładowe — czat jest niedostępny.');
    if (listing.seller_id === user.id) throw bad('To Twoje ogłoszenie.');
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
    const threads = (await store.all('threads')).filter((t) => t.buyer_id === user.id || t.seller_id === user.id);
    const out = [];
    for (const t of threads) {
      const listing = await store.get('listings', t.listing_id);
      const messages = (await store.find('messages', { thread_id: t.id }))
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      out.push({ ...t, listingTitle: listing ? listing.title : '', lastMessage: messages[messages.length - 1] || null });
    }
    return { threads: out };
  });
  route('GET', '/api/threads/:id/messages', async (req, body, params) => {
    const { thread } = await threadFor(req, params.id);
    const messages = (await store.find('messages', { thread_id: thread.id }))
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    return { thread, messages };
  });
  route('POST', '/api/threads/:id/messages', async (req, body, params) => {
    rateLimit(req, 'message', 120, 60 * 60 * 1000);
    const { user, thread } = await threadFor(req, params.id);
    const text = clean(body.body, 2000);
    if (!text) throw bad('Wiadomość nie może być pusta.');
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
    await finalizeExpiredAuctions();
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
    await finalizeExpiredAuctions();
    const orders = (await store.all('orders')).filter((o) => o.buyer_id === user.id || o.seller_id === user.id);
    const titles = new Map();
    for (const o of orders) {
      if (!titles.has(o.listing_id)) {
        const l = await store.get('listings', o.listing_id);
        titles.set(o.listing_id, l ? l.title : null);
      }
    }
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
    const state = await finalizeExpiredAuctions();
    const [users, orders] = await Promise.all([store.all('users'), store.all('orders')]);
    const listings = state.listings;
    return {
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
    const users = await store.all('users');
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
    const orders = await store.all('orders');
    const users = new Map((await store.all('users')).map((u) => [u.id, u.username]));
    const titles = new Map();
    for (const o of orders) {
      if (!titles.has(o.listing_id)) {
        const l = await store.get('listings', o.listing_id);
        titles.set(o.listing_id, l ? l.title : null);
      }
    }
    const sorted = [...orders].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return {
      orders: sorted.map((o) => ({
        ...publicOrder(o, titles.get(o.listing_id)),
        buyerName: users.get(o.buyer_id) || '',
        sellerName: users.get(o.seller_id) || '',
      })),
    };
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

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const corsOrigin = corsOrigins.includes('*') ? '*' : (corsOrigins.includes(origin) ? origin : corsOrigins[0]);
    const send = (status, data) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': corsOrigin || '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(data));
    };
    try {
      if (req.method === 'OPTIONS') return send(204, {});
      const url = new URL(req.url, 'http://localhost');
      // Strona internetowa (public/): / pokazuje aplikację, /api/* i /health bez zmian.
      if (req.method === 'GET' && url.pathname !== '/health' && !url.pathname.startsWith('/api/')) {
        const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
        const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
        if (filePath.startsWith(PUBLIC_DIR + path.sep) && STATIC_TYPES[path.extname(filePath)]
            && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          res.writeHead(200, {
            'Content-Type': STATIC_TYPES[path.extname(filePath)],
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer',
            'Cache-Control': 'no-cache',
          });
          return res.end(fs.readFileSync(filePath));
        }
        // Nieznana ścieżka strony -> aplikacja (routing po stronie przeglądarki).
        const indexPath = path.join(PUBLIC_DIR, 'index.html');
        if (fs.existsSync(indexPath)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
          return res.end(fs.readFileSync(indexPath));
        }
        throw notFound('Nie ma takiej ścieżki.');
      }
      const matched = routes.find((r) => r.method === req.method && r.regex.test(url.pathname));
      if (!matched) throw notFound('Nie ma takiej ścieżki API.');
      const params = {};
      matched.regex.exec(url.pathname).slice(1).forEach((v, i) => { params[matched.keys[i]] = v; });
      let body = {};
      let rawBodyText = '';
      if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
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
