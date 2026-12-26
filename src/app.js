'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { hashPassword, verifyPassword, signToken, verifyToken } = require('./auth');
const { analyzeParcel, answerQuestion } = require('./parcel');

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
  return /sale_type|auction_ends_at|\bbids\b|PGRST204|PGRST205|42703|42P01|schema cache|listings_status_check|listings_sale_type_check/i.test(msg)
    && /column|relation|table|schema|constraint|does not exist|not find|check/i.test(msg);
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
    winnerName: saleType === 'aukcja' && l.status === 'sprzedane' && top ? (top.bidder_name || null) : null,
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

function createApp({ store, env = process.env }) {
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
        await store.insert('orders', {
          id: id(), listing_id: listing.id, buyer_id: winner.bidder_id, seller_id: listing.seller_id,
          price_pence: winner.amount_pence,
          commission_pence: Math.round(winner.amount_pence * COMMISSION_RATE),
          status: 'aukcja_testowe_oplacone', // płatność testowa, jak przy Kup teraz
          created_at: now(),
        });
      }
      const updated = await store.update('listings', listing.id, { status: 'sprzedane' });
      return updated || { ...listing, status: 'sprzedane' };
    }
    const updated = await store.update('listings', listing.id, { status: 'zakonczone' });
    return updated || { ...listing, status: 'zakonczone' };
  }

  // Leniwe zakończenie (bez crona): aktywna aukcja po czasie końca jest
  // finalizowana przy odczytach i przy próbie licytacji.
  function finalizeExpiredAuctions() {
    return withAuctionLock(async () => {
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

  // --- Zamówienia testowe (miejsce pod Stripe) ---
  route('POST', '/api/orders', async (req, body) => {
    const user = await requireUser(req);
    const listing = await store.get('listings', clean(body.listingId, 80));
    if (!listing) throw notFound('Ogłoszenie nie istnieje.');
    if (listing.is_demo || !listing.seller_id) throw bad('Ogłoszenia przykładowe nie są na sprzedaż.');
    if (isAuction(listing)) throw bad('To jest aukcja — zamiast „Kup teraz” złóż ofertę (licytuj).');
    if (listing.seller_id === user.id) throw bad('Nie możesz kupić własnego ogłoszenia.');
    if (listing.status !== 'aktywne') throw new HttpError(409, 'Ta rzecz jest już sprzedana.');
    const commission = Math.round(listing.price_pence * COMMISSION_RATE);
    const order = {
      id: id(), listing_id: listing.id, buyer_id: user.id, seller_id: listing.seller_id,
      price_pence: listing.price_pence, commission_pence: commission,
      status: 'testowe_oplacone', // TODO Stripe: PaymentIntent + webhook zmieni status na 'oplacone'
      created_at: now(),
    };
    await store.insert('orders', order);
    await store.update('listings', listing.id, { status: 'sprzedane' });
    return {
      status: 201,
      data: {
        order: { ...order, sellerPayoutPence: order.price_pence - commission, testPayment: true },
        message: 'Zamówienie testowe — prawdziwa płatność Stripe zostanie podpięta w kolejnym kroku.',
      },
    };
  });
  route('GET', '/api/orders', async (req) => {
    const user = await requireUser(req);
    await finalizeExpiredAuctions();
    const orders = (await store.all('orders')).filter((o) => o.buyer_id === user.id || o.seller_id === user.id);
    return { orders };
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
      turnoverPence: orders.reduce((s, o) => s + o.price_pence, 0),
      commissionPence: orders.reduce((s, o) => s + o.commission_pence, 0),
    };
  });
  route('GET', '/api/admin/users', async (req) => {
    await requireAdmin(req);
    const users = await store.all('users');
    return { users: users.map((u) => ({ ...publicUser(u), email: u.email })) };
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
            'Cache-Control': path.extname(filePath) === '.html' ? 'no-cache' : 'public, max-age=3600',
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
      if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Zapytanie jest za duże. Zmniejsz zdjęcia.');
          chunks.push(chunk);
        }
        const raw = Buffer.concat(chunks).toString('utf8');
        if (raw) {
          try { body = JSON.parse(raw); } catch { throw bad('Nieprawidłowy JSON.'); }
        }
      }
      const result = await matched.handler(req, body, params, url.searchParams);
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
