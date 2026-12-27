'use strict';
/** Test end-to-end: prawdziwy serwer HTTP + SQLite w pamięci. */
const assert = require('node:assert');
const { SqliteStore } = require('../src/db');
const { createApp, seedDemo, bootstrapAdmin } = require('../src/app');
const crypto = require('node:crypto');
const { createStripeClient, formEncode } = require('../src/stripe');

async function main() {
  const env = {
    JWT_SECRET: 'test-secret-test-secret-123456',
    ADMIN_EMAIL: 'admin@example.com',
    ADMIN_PASSWORD: 'admin-haslo-123',
    ADMIN_USERNAME: 'Dawid84',
    ADMIN_CITY: 'Bracknell',
    CORS_ORIGINS: '*',
  };
  const store = new SqliteStore(':memory:');
  await bootstrapAdmin(store, env);
  await seedDemo(store);
  const server = createApp({ store, env });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let passed = 0;
  const ok = (name, cond) => { assert.ok(cond, name); passed++; console.log(`  ✓ ${name}`); };

  async function call(method, path, { token, body } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  try {
    console.log('KOPciuszek UK — test end-to-end');
    let r = await call('GET', '/health');
    ok('health odpowiada', r.status === 200 && r.data.ok === true);

    // Rejestracja dwóch użytkowników
    r = await call('POST', '/api/auth/register', { body: { email: 'kasia@example.com', password: 'haslo-kasi-1', username: 'KasiaPL', city: 'Londyn' } });
    ok('rejestracja Kasi (201 + token)', r.status === 201 && !!r.data.token);
    const kasia = r.data.token;
    r = await call('POST', '/api/auth/register', { body: { email: 'marek@example.com', password: 'haslo-marka-1', username: 'MarekUK', city: 'Manchester' } });
    ok('rejestracja Marka', r.status === 201 && !!r.data.token);
    const marek = r.data.token;

    r = await call('POST', '/api/auth/register', { body: { email: 'kasia@example.com', password: 'inne-haslo-1', username: 'InnaKasia' } });
    ok('duplikat emaila odrzucony', r.status === 400);
    r = await call('POST', '/api/auth/login', { body: { email: 'kasia@example.com', password: 'zle-haslo' } });
    ok('złe hasło odrzucone (401)', r.status === 401);
    r = await call('POST', '/api/auth/login', { body: { email: 'kasia@example.com', password: 'haslo-kasi-1' } });
    ok('logowanie Kasi działa', r.status === 200 && !!r.data.token);

    // Ogłoszenie ze zdjęciem (1x1 PNG)
    const png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    r = await call('POST', '/api/listings', { body: { title: 'Sukienka testowa', category: 'damskie', condition: 'dobry', pricePence: 2000 } });
    ok('wystawianie bez logowania odrzucone (401)', r.status === 401);
    r = await call('POST', '/api/listings', {
      token: kasia,
      body: {
        title: 'Sukienka w kwiaty', category: 'damskie', condition: 'bardzo_dobry', brand: 'Reserved',
        size: 'M', pricePence: 2500, city: 'Londyn', description: 'Założona dwa razy.', delivery: 'oba',
        images: [{ mimeType: 'image/png', dataBase64: png1x1 }],
      },
    });
    ok('Kasia wystawia ogłoszenie ze zdjęciem (201)', r.status === 201 && r.data.listing.images.length === 1);
    const listingId = r.data.listing.id;
    const imageId = r.data.listing.images[0].id;
    ok('zdjęcie w odpowiedzi jako URL (stary klient dostaje też base64)',
      r.data.listing.images[0].url === `/api/images/${imageId}` && !!r.data.listing.images[0].dataBase64);
    {
      const imgRes = await fetch(`${base}/api/images/${imageId}`);
      const imgBuf = Buffer.from(await imgRes.arrayBuffer());
      ok('endpoint zdjęcia zwraca plik binarny PNG z długim cache',
        imgRes.status === 200 && imgBuf.length > 0
        && (imgRes.headers.get('content-type') || '').includes('image/png')
        && (imgRes.headers.get('cache-control') || '').includes('immutable')
        && !!imgRes.headers.get('etag'));
      const img304 = await fetch(`${base}/api/images/${imageId}`,
        { headers: { 'If-None-Match': imgRes.headers.get('etag') } });
      ok('zdjęcie z ETag zwraca 304', img304.status === 304);
      const listRes = await fetch(`${base}/api/listings`, { headers: { 'x-kop-images': 'url' } });
      const listText = await listRes.text();
      ok('lista ogłoszeń bez base64 zdjęć (nowy frontend)', !listText.includes('dataBase64') && listText.length < 20000);
      const oldList = await (await fetch(`${base}/api/listings`)).json();
      const oldListing = oldList.listings.find((l) => l.id === listingId);
      ok('stara aplikacja nadal dostaje pierwsze zdjęcie base64 na liście',
        oldListing.images.length === 1 && !!oldListing.images[0].dataBase64);
      const gzRes = await fetch(`${base}/app.js?v=5`, { headers: { 'Accept-Encoding': 'gzip' } });
      ok('app.js skompresowany gzip z cache immutable',
        gzRes.headers.get('content-encoding') === 'gzip'
        && (gzRes.headers.get('cache-control') || '').includes('immutable'));
      await gzRes.text();
    }

    r = await call('POST', '/api/listings', {
      token: kasia,
      body: { title: 'Za dużo zdjęć', category: 'damskie', condition: 'dobry', pricePence: 1000,
        images: Array.from({ length: 6 }, () => ({ mimeType: 'image/png', dataBase64: png1x1 })) },
    });
    ok('więcej niż 5 zdjęć odrzucone', r.status === 400);

    // Drugi użytkownik widzi ogłoszenie + filtry
    r = await call('GET', '/api/listings', { token: marek });
    ok('Marek widzi ogłoszenie Kasi na liście', r.data.listings.some((l) => l.id === listingId));
    ok('ogłoszenia przykładowe oznaczone isDemo', r.data.listings.some((l) => l.isDemo));
    r = await call('GET', '/api/listings?q=sukienka&category=damskie');
    ok('wyszukiwanie i filtr kategorii', r.data.listings.length >= 1 && r.data.listings.every((l) => l.category === 'damskie'));
    r = await call('GET', '/api/sellers/KasiaPL');
    ok('profil sprzedawcy Kasi', r.status === 200 && r.data.listings.some((l) => l.id === listingId));

    // Cudza edycja zablokowana, własna działa
    r = await call('PUT', `/api/listings/${listingId}`, { token: marek, body: { title: 'Przejęta sukienka', category: 'damskie', condition: 'dobry', pricePence: 100 } });
    ok('Marek nie może edytować cudzego ogłoszenia (403)', r.status === 403);
    r = await call('PUT', `/api/listings/${listingId}`, { token: kasia, body: { title: 'Sukienka w kwiaty, jak nowa', category: 'damskie', condition: 'bardzo_dobry', brand: 'Reserved', size: 'M', pricePence: 2300, city: 'Londyn', delivery: 'oba' } });
    ok('Kasia edytuje własne ogłoszenie (cena £23)', r.status === 200 && r.data.listing.pricePence === 2300 && r.data.listing.images.length === 1);
    r = await call('PUT', `/api/listings/${listingId}`, { token: kasia, body: { title: 'Sukienka w kwiaty, jak nowa', category: 'damskie', condition: 'bardzo_dobry', brand: 'Reserved', size: 'M', pricePence: 2300, city: 'Londyn', delivery: 'oba', images: [{ id: imageId }] } });
    ok('edycja zachowuje zdjęcie po samym id (bez base64)',
      r.status === 200 && r.data.listing.images.length === 1 && r.data.listing.images[0].id === imageId);

    // Ulubione
    r = await call('POST', `/api/favourites/${listingId}`, { token: marek });
    ok('Marek dodaje do ulubionych', r.status === 200);
    r = await call('GET', '/api/favourites', { token: marek });
    ok('lista ulubionych Marka zawiera sukienkę', r.data.listings.some((l) => l.id === listingId));

    // Czat
    r = await call('POST', '/api/threads', { token: marek, body: { listingId } });
    ok('Marek otwiera czat z Kasią', r.status === 200 && !!r.data.thread.id);
    const threadId = r.data.thread.id;
    r = await call('POST', `/api/threads/${threadId}/messages`, { token: marek, body: { body: 'Cześć! Czy sukienka jest jeszcze dostępna?' } });
    ok('Marek wysyła wiadomość', r.status === 201);
    r = await call('POST', `/api/threads/${threadId}/messages`, { token: kasia, body: { body: 'Tak, zapraszam!' } });
    ok('Kasia odpowiada', r.status === 201);
    r = await call('GET', `/api/threads/${threadId}/messages`, { token: kasia });
    ok('wątek ma 2 wiadomości', r.data.messages.length === 2);

    // Zamówienie testowe z prowizją 10%
    r = await call('POST', '/api/orders', { token: kasia, body: { listingId } });
    ok('nie można kupić własnego ogłoszenia', r.status === 400);
    r = await call('POST', '/api/orders', { token: marek, body: { listingId } });
    ok('Marek kupuje testowo: £23, prowizja £2.30, wypłata £20.70',
      r.status === 201 && r.data.order.commission_pence === 230 && r.data.order.sellerPayoutPence === 2070);
    r = await call('GET', `/api/listings/${listingId}`);
    ok('ogłoszenie oznaczone jako sprzedane', r.data.listing.status === 'sprzedane');
    r = await call('POST', '/api/orders', { token: marek, body: { listingId } });
    ok('ponowny zakup sprzedanej rzeczy odrzucony (409)', r.status === 409);

    // Panel admina
    r = await call('GET', '/api/admin/overview', { token: marek });
    ok('zwykły użytkownik nie wejdzie do panelu (403)', r.status === 403);
    r = await call('POST', '/api/auth/login', { body: { email: 'admin@example.com', password: 'admin-haslo-123' } });
    ok('logowanie admina Dawid84', r.status === 200 && r.data.user.role === 'admin');
    const admin = r.data.token;
    r = await call('GET', '/api/admin/overview', { token: admin });
    ok('panel: użytkownicy, zamówienia, prowizja £2.30',
      r.status === 200 && r.data.users === 3 && r.data.orders === 1 && r.data.commissionPence === 230);
    r = await call('GET', '/api/admin/users', { token: admin });
    ok('panel: lista użytkowników', r.data.users.length === 3);
    r = await call('POST', '/api/admin/remove-demo', { token: admin });
    ok('usuwanie ogłoszeń przykładowych', r.status === 200 && r.data.removed === 3);
    // Restart serwera (ponowny seed przy SEED_DEMO=true) nie odtwarza demo,
    // bo w bazie są już prawdziwe ogłoszenia.
    const reseeded = await seedDemo(store);
    r = await call('GET', '/api/listings');
    ok('po usunięciu demo i restarcie przykładowe nie wracają',
      reseeded === 0 && !r.data.listings.some((l) => l.isDemo));

    // --- Aukcje ---
    r = await call('POST', '/api/auth/register', { body: { email: 'ola@example.com', password: 'haslo-oli-123', username: 'OlaPL', city: 'Gdańsk' } });
    ok('rejestracja Oli (druga licytująca)', r.status === 201 && !!r.data.token);
    const ola = r.data.token;

    r = await call('POST', '/api/listings', {
      token: kasia,
      body: { title: 'Kurtka zimowa aukcja', category: 'damskie', condition: 'bardzo_dobry', brand: 'Reserved', size: 'M', pricePence: 1000, city: 'Londyn', delivery: 'oba', saleType: 'aukcja' },
    });
    ok('aukcja bez czasu trwania odrzucona (400)', r.status === 400);
    r = await call('POST', '/api/listings', {
      token: kasia,
      body: { title: 'Kurtka zimowa aukcja', category: 'damskie', condition: 'bardzo_dobry', brand: 'Reserved', size: 'M', pricePence: 1000, city: 'Londyn', delivery: 'oba', saleType: 'aukcja', auctionDurationDays: 2 },
    });
    ok('aukcja z niedozwolonym czasem (2 dni) odrzucona', r.status === 400);

    const beforeAuction = Date.now();
    r = await call('POST', '/api/listings', {
      token: kasia,
      body: { title: 'Kurtka zimowa aukcja', category: 'damskie', condition: 'bardzo_dobry', brand: 'Reserved', size: 'M', pricePence: 1000, city: 'Londyn', delivery: 'oba', saleType: 'aukcja', auctionDurationDays: 3 },
    });
    const auction = r.data.listing;
    const endsInMs = Date.parse(auction.auctionEndsAt) - beforeAuction;
    ok('Kasia wystawia aukcję 3-dniową (201, pola aukcji)',
      r.status === 201 && auction.saleType === 'aukcja' && auction.currentBidPence === null
      && auction.bidCount === 0 && auction.highestBidderName === null
      && auction.minNextBidPence === 1000 && auction.auctionEnded === false && auction.winnerName === null
      && Math.abs(endsInMs - 3 * 24 * 60 * 60 * 1000) < 60000);
    const auctionId = auction.id;

    r = await call('GET', '/api/listings?saleType=aukcja');
    ok('filtr saleType=aukcja pokazuje aukcję', r.data.listings.some((l) => l.id === auctionId)
      && r.data.listings.every((l) => l.saleType === 'aukcja'));
    r = await call('GET', '/api/listings?saleType=kup_teraz');
    ok('filtr saleType=kup_teraz nie pokazuje aukcji', !r.data.listings.some((l) => l.id === auctionId));

    r = await call('POST', `/api/listings/${auctionId}/bids`, { body: { amountPence: 1000 } });
    ok('licytacja bez logowania odrzucona (401)', r.status === 401);
    r = await call('POST', `/api/listings/${auctionId}/bids`, { token: kasia, body: { amountPence: 1000 } });
    ok('własna licytacja odrzucona (400)', r.status === 400);
    r = await call('POST', `/api/listings/${auctionId}/bids`, { token: marek, body: { amountPence: 900 } });
    ok('pierwsza oferta poniżej wywoławczej odrzucona z minimum £10.00',
      r.status === 400 && /£10\.00/.test(r.data.error));
    r = await call('POST', `/api/listings/${auctionId}/bids`, { token: marek, body: { amountGbp: 12 } });
    ok('Marek licytuje £12 (201, krok £0.50, min £12.50)',
      r.status === 201 && r.data.bid.amountPence === 1200 && r.data.bid.bidderName === 'MarekUK'
      && r.data.listing.currentBidPence === 1200 && r.data.listing.bidCount === 1
      && r.data.listing.highestBidderName === 'MarekUK' && r.data.listing.minNextBidPence === 1250);
    r = await call('POST', `/api/listings/${auctionId}/bids`, { token: ola, body: { amountPence: 1200 } });
    ok('równa oferta odrzucona z minimum £12.50', r.status === 400 && /£12\.50/.test(r.data.error));
    r = await call('POST', `/api/listings/${auctionId}/bids`, { token: ola, body: { amountPence: 1500 } });
    ok('Ola przebija do £15', r.status === 201 && r.data.listing.currentBidPence === 1500
      && r.data.listing.bidCount === 2 && r.data.listing.minNextBidPence === 1550);
    r = await call('POST', `/api/listings/${auctionId}/bids`, { token: marek, body: { amountPence: 100001 } });
    ok('oferta powyżej £1000 odrzucona', r.status === 400);

    r = await call('PUT', `/api/listings/${auctionId}`, {
      token: kasia,
      body: { title: 'Kurtka zimowa aukcja', category: 'damskie', condition: 'bardzo_dobry', brand: 'Reserved', size: 'M', pricePence: 2000, city: 'Londyn', delivery: 'oba', saleType: 'aukcja', auctionDurationDays: 3 },
    });
    ok('zmiana ceny aukcji z ofertami odrzucona (400)', r.status === 400);
    r = await call('POST', '/api/orders', { token: marek, body: { listingId: auctionId } });
    ok('Kup teraz na aukcji odrzucone (400)', r.status === 400 && /aukcja/i.test(r.data.error));

    r = await call('GET', `/api/listings/${auctionId}`);
    ok('szczegóły: historia ofert malejąco',
      r.data.listing.bids.length === 2
      && r.data.listing.bids[0].bidderName === 'OlaPL' && r.data.listing.bids[0].amountPence === 1500
      && r.data.listing.bids[1].bidderName === 'MarekUK' && r.data.listing.bids[1].amountPence === 1200);

    // Ogłoszenie przykładowe nie podlega licytacji
    await store.insert('listings', {
      id: 'demo-auction-1', seller_id: null, seller_name: 'Przykład', title: '[przykład] Aukcja',
      category: 'damskie', condition: 'dobry', brand: '', size: 'M', price_pence: 500, city: 'Londyn',
      description: '', delivery: 'oba', status: 'aktywne', is_demo: true,
      created_at: new Date().toISOString(), sale_type: 'aukcja',
      auction_ends_at: new Date(Date.now() + 86400000).toISOString(),
    });
    r = await call('POST', '/api/listings/demo-auction-1/bids', { token: marek, body: { amountPence: 600 } });
    ok('licytacja ogłoszenia przykładowego odrzucona (400)', r.status === 400);
    await store.remove('listings', 'demo-auction-1');

    // Zakończenie leniwe: koniec w przeszłości -> sprzedane, zwycięzca Ola
    await store.update('listings', auctionId, { auction_ends_at: new Date(Date.now() - 60000).toISOString() });
    r = await call('GET', `/api/listings/${auctionId}`);
    ok('po końcu: status sprzedane, winnerName OlaPL, brak min. oferty',
      r.data.listing.status === 'sprzedane' && r.data.listing.auctionEnded === true
      && r.data.listing.winnerName === 'OlaPL' && r.data.listing.currentBidPence === 1500
      && r.data.listing.minNextBidPence === null);
    r = await call('GET', '/api/orders', { token: ola });
    const auctionOrders = r.data.orders.filter((o) => o.listing_id === auctionId);
    ok('zamówienie aukcyjne u zwyciężczyni: £15, prowizja 10% = £1.50',
      auctionOrders.length === 1 && auctionOrders[0].status === 'aukcja_testowe_oplacone'
      && auctionOrders[0].price_pence === 1500 && auctionOrders[0].commission_pence === 150);
    r = await call('GET', '/api/orders', { token: kasia });
    ok('zamówienie aukcyjne widoczne też u sprzedawczyni',
      r.data.orders.some((o) => o.id === auctionOrders[0].id));
    r = await call('GET', `/api/listings/${auctionId}`);
    r = await call('GET', '/api/orders', { token: ola });
    ok('ponowny odczyt nie duplikuje zamówienia aukcyjnego',
      r.data.orders.filter((o) => o.listing_id === auctionId).length === 1);
    r = await call('POST', `/api/listings/${auctionId}/bids`, { token: marek, body: { amountPence: 2000 } });
    ok('licytacja po końcu odrzucona (409)', r.status === 409);

    // Aukcja bez ofert po końcu -> zakonczone i znika z listy aktywnych
    r = await call('POST', '/api/listings', {
      token: kasia,
      body: { title: 'Buty aukcja bez ofert', category: 'buty', condition: 'dobry', size: '42', pricePence: 500, city: 'Londyn', delivery: 'oba', saleType: 'aukcja', auctionDurationDays: 1 },
    });
    const emptyAuctionId = r.data.listing.id;
    await store.update('listings', emptyAuctionId, { auction_ends_at: new Date(Date.now() - 60000).toISOString() });
    r = await call('GET', '/api/listings?saleType=aukcja');
    ok('aukcja bez ofert po końcu znika z listy aktywnych',
      !r.data.listings.some((l) => l.id === emptyAuctionId));
    r = await call('GET', `/api/listings/${emptyAuctionId}`);
    ok('aukcja bez ofert ma status zakonczone, bez zwycięzcy',
      r.data.listing.status === 'zakonczone' && r.data.listing.winnerName === null
      && r.data.listing.auctionEnded === true && r.data.listing.bidCount === 0);

    // Anty-sniping: oferta w ostatniej minucie przedłuża koniec o 2 minuty
    r = await call('POST', '/api/listings', {
      token: kasia,
      body: { title: 'Bluza aukcja anty-sniping', category: 'meskie', condition: 'dobry', size: 'L', pricePence: 800, city: 'Londyn', delivery: 'oba', saleType: 'aukcja', auctionDurationDays: 1 },
    });
    const snipeId = r.data.listing.id;
    const snipeEnds = Date.now() + 60000;
    await store.update('listings', snipeId, { auction_ends_at: new Date(snipeEnds).toISOString() });
    r = await call('POST', `/api/listings/${snipeId}/bids`, { token: marek, body: { amountPence: 800 } });
    ok('anty-sniping: koniec przedłużony o 2 minuty',
      r.status === 201 && Math.abs(Date.parse(r.data.listing.auctionEndsAt) - (snipeEnds + 120000)) < 5000);

    // Konwersja kup_teraz -> aukcja -> kup_teraz bez ofert (PUT)
    r = await call('POST', '/api/listings', {
      token: kasia,
      body: { title: 'Spodnie do konwersji', category: 'damskie', condition: 'dobry', size: 'M', pricePence: 1500, city: 'Londyn', delivery: 'oba' },
    });
    ok('zwykłe ogłoszenie ma saleType kup_teraz i puste pola aukcji',
      r.status === 201 && r.data.listing.saleType === 'kup_teraz'
      && r.data.listing.auctionEndsAt === null && r.data.listing.currentBidPence === null
      && r.data.listing.bidCount === 0 && r.data.listing.auctionEnded === false);
    const convertId = r.data.listing.id;
    r = await call('PUT', `/api/listings/${convertId}`, {
      token: kasia,
      body: { title: 'Spodnie do konwersji', category: 'damskie', condition: 'dobry', size: 'M', pricePence: 1500, city: 'Londyn', delivery: 'oba', saleType: 'aukcja', auctionDurationDays: 5 },
    });
    ok('PUT zamienia ogłoszenie w aukcję 5-dniową',
      r.status === 200 && r.data.listing.saleType === 'aukcja' && !!r.data.listing.auctionEndsAt);
    r = await call('PUT', `/api/listings/${convertId}`, {
      token: kasia,
      body: { title: 'Spodnie do konwersji', category: 'damskie', condition: 'dobry', size: 'M', pricePence: 1500, city: 'Londyn', delivery: 'oba', saleType: 'kup_teraz' },
    });
    ok('PUT zamienia aukcję bez ofert z powrotem w kup_teraz',
      r.status === 200 && r.data.listing.saleType === 'kup_teraz' && r.data.listing.auctionEndsAt === null);

    // --- Asystent paczek ---
    r = await call('POST', '/api/parcel-assistant', {
      body: {
        description: 'ubrania, buty i telefon z powerbankiem', direction: 'uk_pl',
        weightKg: 2, lengthCm: 40, widthCm: 30, heightCm: 20, valueGbp: 80,
      },
    });
    const parcel = r.data;
    const allTags = (parcel.carriers || []).flatMap((c) => c.tags);
    ok('asystent: wykrywa ubrania, elektronikę i baterie',
      r.status === 200 && parcel.detected.includes('ubrania')
      && parcel.detected.includes('elektronika')
      && parcel.detected.some((d) => /baterie/.test(d)));
    ok('asystent: ostrzeżenie o bateriach litowych',
      parcel.warnings.some((w) => /bater/i.test(w)));
    ok('asystent: waga objętościowa 4.8 kg i rozliczeniowa 4.8 kg',
      parcel.volumetricWeightKg === 4.8 && parcel.chargeableWeightKg === 4.8);
    ok('asystent: 4 przewoźników z tagami najtańsza/najszybsza/najbliższy punkt',
      parcel.carriers.length === 4
      && ['InPost', 'DPD', 'DHL', 'Royal Mail'].every((n) => parcel.carriers.some((c) => c.name === n))
      && allTags.includes('najtańsza') && allTags.includes('najszybsza') && allTags.includes('najbliższy punkt')
      && parcel.carriers.every((c) => typeof c.examplePriceGbp === 'number' && c.examplePriceGbp > 0 && !!c.days && !!c.note));
    ok('asystent: odprawa celna CN22/CN23 i prezent do €45 (UK→PL)',
      parcel.customs.some((c) => /CN22/.test(c) && /CN23/.test(c))
      && parcel.customs.some((c) => /€45/.test(c))
      && parcel.packing.length >= 3 && !!parcel.summary);
    ok('asystent: disclaimer o cenach przykładowych/testowych',
      /przykładowe\/testowe/.test(parcel.disclaimer) && /umowy z przewoźnikiem/.test(parcel.disclaimer));
    r = await call('POST', '/api/parcel-assistant', { body: { description: '', direction: 'uk_pl' } });
    ok('asystent: pusty opis odrzucony (400)', r.status === 400);
    r = await call('POST', '/api/parcel-assistant', { body: { description: 'ubrania', direction: 'xx' } });
    ok('asystent: zły kierunek odrzucony (400)', r.status === 400);
    r = await call('POST', '/api/parcel-assistant', {
      body: { description: 'perfumy, czekolada i wino', direction: 'pl_uk', weightKg: 3 },
    });
    ok('asystent PL→UK: perfumy/żywność/alkohol + prezent do £39',
      r.status === 200 && r.data.detected.some((d) => /kosmetyki/.test(d))
      && r.data.detected.includes('żywność') && r.data.detected.includes('alkohol')
      && r.data.customs.some((c) => /£39/.test(c))
      && r.data.warnings.some((w) => /łatwopaln/i.test(w)));

    r = await call('POST', '/api/parcel-assistant/ask', { body: { question: 'Czy mogę wysłać powerbank do Polski?' } });
    ok('ask o baterie: sensowna odpowiedź', r.status === 200 && /bater|powerbank/i.test(r.data.answer)
      && r.data.answer.length > 80);
    r = await call('POST', '/api/parcel-assistant/ask', { body: { question: 'Czy odbiorca zapłaci cło i VAT za prezent?' } });
    ok('ask o cło/VAT/prezent: sensowna odpowiedź', r.status === 200 && /VAT/.test(r.data.answer)
      && /€45|£39/.test(r.data.answer));
    r = await call('POST', '/api/parcel-assistant/ask', { body: { question: 'Jaka będzie jutro pogoda w Londynie?' } });
    ok('ask poza zakresem: uczciwa odpowiedź', r.status === 200 && /nie wiem/i.test(r.data.answer));


    // --- Płatności Stripe (mock, bez sieci i prawdziwych kluczy) ---
    {
      const encoded = formEncode({ line_items: [{ quantity: 1, price_data: { currency: 'gbp', unit_amount: 2300 } }], metadata: { orderId: 'x' } }).join('&');
      ok('stripe formEncode: zagnieżdżone klucze Checkout',
        encoded.includes('line_items%5B0%5D%5Bprice_data%5D%5Bunit_amount%5D=2300')
        && encoded.includes('metadata%5BorderId%5D=x'));

      const webhookSecret = 'whsec_test_sekret_do_testow';
      const realClient = createStripeClient({
        STRIPE_SECRET_KEY: 'sk_test_mock', STRIPE_PUBLISHABLE_KEY: 'pk_test_mock',
        STRIPE_WEBHOOK_SECRET: webhookSecret,
      });
      const sign = (raw, secret = webhookSecret, t = Math.floor(Date.now() / 1000)) => {
        const sig = crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
        return `t=${t},v1=${sig}`;
      };
      ok('webhook: poprawny podpis przechodzi',
        realClient.verifyWebhookSignature('{"a":1}', sign('{"a":1}')) === true);
      ok('webhook: zły podpis odrzucony',
        realClient.verifyWebhookSignature('{"a":1}', sign('{"a":1}', 'whsec_inny')) === false);
      ok('webhook: stary znacznik czasu odrzucony',
        realClient.verifyWebhookSignature('{"a":1}', sign('{"a":1}', webhookSecret, Math.floor(Date.now() / 1000) - 3600)) === false);

      const sessions = new Map();
      let sessionSeq = 0;
      const mockStripe = {
        ...realClient,
        async createCheckoutSession(args) {
          const session = {
            id: `cs_test_${++sessionSeq}`, url: `https://checkout.stripe.com/c/pay/cs_test_${sessionSeq}`,
            payment_status: 'unpaid', amount_total: args.amountPence, currency: 'gbp',
            metadata: { orderId: args.orderId, listingId: args.listingId, buyerId: args.buyerId, sellerId: args.sellerId },
            _args: args,
          };
          sessions.set(session.id, session);
          return session;
        },
        async retrieveCheckoutSession(sessionId) {
          const session = sessions.get(sessionId);
          if (!session) throw new Error('No such checkout session');
          return session;
        },
      };
      const store2 = new SqliteStore(':memory:');
      const env2 = { ...env, PUBLIC_URL: 'https://example.test' };
      await bootstrapAdmin(store2, env2);
      const server2 = createApp({ store: store2, env: env2, stripe: mockStripe });
      await new Promise((res2) => server2.listen(0, res2));
      const base2 = `http://127.0.0.1:${server2.address().port}`;
      const call2 = async (method, path, { token, body, raw, headers } = {}) => {
        const res = await fetch(base2 + path, {
          method,
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(headers || {}) },
          body: raw !== undefined ? raw : (body === undefined ? undefined : JSON.stringify(body)),
        });
        return { status: res.status, data: await res.json().catch(() => ({})) };
      };
      try {
        r = await call2('GET', '/api/payments/config');
        ok('config: Stripe włączony w trybie testowym',
          r.data.enabled === true && r.data.mode === 'test' && r.data.publishableKey === 'pk_test_mock');

        r = await call2('POST', '/api/auth/register', { body: { email: 'seller2@example.com', password: 'haslo-sprzedawcy', username: 'Seller2', city: 'Londyn' } });
        const seller2 = r.data.token;
        r = await call2('POST', '/api/auth/register', { body: { email: 'buyer2@example.com', password: 'haslo-kupujacego', username: 'Buyer2', city: 'Londyn' } });
        const buyer2 = r.data.token;
        r = await call2('POST', '/api/listings', {
          token: seller2,
          body: { title: 'Płaszcz na sprzedaż', category: 'damskie', condition: 'dobry', size: 'M', pricePence: 4000, city: 'Londyn', delivery: 'oba' },
        });
        const coatId = r.data.listing.id;

        // Kup teraz -> sesja Checkout, ogłoszenie nadal aktywne
        r = await call2('POST', '/api/orders', { token: buyer2, body: { listingId: coatId } });
        ok('kup teraz ze Stripe: zamówienie oczekuje + URL Checkout',
          r.status === 201 && r.data.order.status === 'oczekuje_platnosci'
          && /^https:\/\/checkout\.stripe\.com\//.test(r.data.checkoutUrl)
          && r.data.order.commission_pence === 400 && r.data.order.sellerPayoutPence === 3600);
        const coatOrderId = r.data.order.id;
        const coatSession = [...sessions.values()].find((x) => x.metadata.orderId === coatOrderId);
        ok('sesja Checkout: kwota z bazy £40, GBP, metadata, powroty',
          coatSession._args.amountPence === 4000
          && coatSession._args.successUrl.includes('/#/platnosc/sukces?session_id={CHECKOUT_SESSION_ID}')
          && coatSession._args.cancelUrl.includes('/#/platnosc/anulowana'));
        r = await call2('GET', `/api/listings/${coatId}`);
        ok('przed zapłatą ogłoszenie nadal aktywne', r.data.listing.status === 'aktywne');

        // Webhook ze złym podpisem nie zmienia zamówienia
        const eventRaw = JSON.stringify({ type: 'checkout.session.completed', data: { object: { ...coatSession, payment_status: 'paid' } } });
        r = await call2('POST', '/api/stripe/webhook', { raw: eventRaw, headers: { 'Stripe-Signature': sign(eventRaw, 'whsec_zly') } });
        ok('webhook ze złym podpisem odrzucony (400)', r.status === 400);
        r = await call2('GET', '/api/orders', { token: buyer2 });
        ok('po złym podpisie zamówienie nadal oczekuje',
          r.data.orders.find((o) => o.id === coatOrderId).status === 'oczekuje_platnosci');

        // Webhook z poprawnym podpisem -> opłacone + sprzedane, idempotentnie
        r = await call2('POST', '/api/stripe/webhook', { raw: eventRaw, headers: { 'Stripe-Signature': sign(eventRaw) } });
        ok('webhook poprawny przyjęty', r.status === 200 && r.data.received === true);
        r = await call2('GET', `/api/listings/${coatId}`);
        ok('po zapłacie ogłoszenie sprzedane', r.data.listing.status === 'sprzedane');
        r = await call2('POST', '/api/stripe/webhook', { raw: eventRaw, headers: { 'Stripe-Signature': sign(eventRaw) } });
        ok('webhook idempotentny (drugi raz też 200)', r.status === 200);
        r = await call2('GET', '/api/orders', { token: buyer2 });
        const coatOrders = r.data.orders.filter((o) => o.id === coatOrderId);
        ok('zamówienie opłacone raz, z paid_at i sesją',
          coatOrders.length === 1 && coatOrders[0].status === 'oplacone'
          && !!coatOrders[0].paid_at && coatOrders[0].stripe_session_id === coatSession.id);

        // Weryfikacja przy powrocie (fallback bez webhooka)
        r = await call2('POST', '/api/listings', {
          token: seller2,
          body: { title: 'Buty do weryfikacji', category: 'buty', condition: 'dobry', size: '42', pricePence: 2500, city: 'Londyn', delivery: 'oba' },
        });
        const shoesId = r.data.listing.id;
        r = await call2('POST', '/api/orders', { token: buyer2, body: { listingId: shoesId } });
        const shoesOrderId = r.data.order.id;
        const shoesSession = [...sessions.values()].find((x) => x.metadata.orderId === shoesOrderId);
        r = await call2('POST', '/api/checkout/verify', { token: buyer2, body: { sessionId: shoesSession.id } });
        ok('verify przed zapłatą: paid=false, zamówienie oczekuje',
          r.status === 200 && r.data.paid === false && r.data.order.status === 'oczekuje_platnosci');
        shoesSession.payment_status = 'paid';
        r = await call2('POST', '/api/checkout/verify', { token: buyer2, body: { sessionId: shoesSession.id } });
        ok('verify po zapłacie: paid=true, zamówienie opłacone',
          r.status === 200 && r.data.paid === true && r.data.order.status === 'oplacone');
        r = await call2('GET', `/api/listings/${shoesId}`);
        ok('po verify ogłoszenie sprzedane', r.data.listing.status === 'sprzedane');
        r = await call2('POST', `/api/orders/${shoesOrderId}/checkout`, { token: buyer2, body: {} });
        ok('ponowna zapłata opłaconego zamówienia odrzucona (409)', r.status === 409);

        // Aukcja: zwycięzca dostaje zamówienie oczekujące z terminem 48 h
        r = await call2('POST', '/api/listings', {
          token: seller2,
          body: { title: 'Torebka aukcja Stripe', category: 'akcesoria', condition: 'bardzo_dobry', pricePence: 1000, city: 'Londyn', delivery: 'oba', saleType: 'aukcja', auctionDurationDays: 1 },
        });
        const bagId = r.data.listing.id;
        r = await call2('POST', `/api/listings/${bagId}/bids`, { token: buyer2, body: { amountPence: 1800 } });
        ok('licytacja torebki £18', r.status === 201);
        await store2.update('listings', bagId, { auction_ends_at: new Date(Date.now() - 60000).toISOString() });
        r = await call2('GET', `/api/listings/${bagId}`, { token: buyer2 });
        ok('aukcja zakończona, nie sprzedana, zwycięzca widzi zamówienie oczekujące',
          r.data.listing.status === 'zakonczone' && r.data.listing.winnerName === 'Buyer2'
          && r.data.listing.viewerOrder && r.data.listing.viewerOrder.status === 'oczekuje_platnosci'
          && r.data.listing.viewerOrder.pricePence === 1800
          && Math.abs(Date.parse(r.data.listing.viewerOrder.paymentDueAt) - (Date.now() + 48 * 3600000)) < 120000);
        const bagOrderId = r.data.listing.viewerOrder.id;
        r = await call2('POST', `/api/orders/${bagOrderId}/checkout`, { token: seller2, body: {} });
        ok('sprzedawca nie może opłacić cudzego zamówienia (403)', r.status === 403);
        r = await call2('POST', `/api/orders/${bagOrderId}/checkout`, { token: buyer2, body: {} });
        ok('zwycięzca dostaje Checkout na £18',
          r.status === 200 && /^https:\/\/checkout\.stripe\.com\//.test(r.data.checkoutUrl)
          && r.data.order.price_pence === 1800 && r.data.order.commission_pence === 180);
        const bagSession = [...sessions.values()].find((x) => x.metadata.orderId === bagOrderId);
        bagSession.payment_status = 'paid';
        const bagEventRaw = JSON.stringify({ type: 'checkout.session.completed', data: { object: bagSession } });
        r = await call2('POST', '/api/stripe/webhook', { raw: bagEventRaw, headers: { 'Stripe-Signature': sign(bagEventRaw) } });
        ok('webhook aukcji przyjęty', r.status === 200);
        r = await call2('GET', `/api/listings/${bagId}`, { token: buyer2 });
        ok('po zapłacie aukcji ogłoszenie sprzedane, zamówienie opłacone',
          r.data.listing.status === 'sprzedane' && r.data.listing.viewerOrder.status === 'oplacone');

        // Termin 48 h bez zapłaty -> niezapłacone
        r = await call2('POST', '/api/listings', {
          token: seller2,
          body: { title: 'Czapka aukcja bez zapłaty', category: 'akcesoria', condition: 'dobry', pricePence: 500, city: 'Londyn', delivery: 'oba', saleType: 'aukcja', auctionDurationDays: 1 },
        });
        const capId = r.data.listing.id;
        await call2('POST', `/api/listings/${capId}/bids`, { token: buyer2, body: { amountPence: 700 } });
        await store2.update('listings', capId, { auction_ends_at: new Date(Date.now() - 60000).toISOString() });
        r = await call2('GET', `/api/listings/${capId}`, { token: buyer2 });
        const capOrderId = r.data.listing.viewerOrder.id;
        await store2.update('orders', capOrderId, { payment_due_at: new Date(Date.now() - 60000).toISOString() });
        r = await call2('GET', '/api/orders', { token: buyer2 });
        ok('po terminie 48 h zamówienie niezapłacone',
          r.data.orders.find((o) => o.id === capOrderId).status === 'niezaplacone');
        r = await call2('POST', `/api/orders/${capOrderId}/checkout`, { token: buyer2, body: {} });
        ok('zapłata po terminie odrzucona (409)', r.status === 409);
      } finally {
        server2.close();
      }
    }


    // --- Paczki Parcel2Go (mock, bez sieci i prawdziwych kluczy) ---
    {
      const { createParcel2GoClient } = require('../src/parcel2go');
      const disabled = createParcel2GoClient({});
      ok('parcel2go bez kluczy: wyłączony, marża domyślna £2.50',
        disabled.enabled === false && disabled.markupPence === 250 && disabled.mode === 'sandbox');

      // Podpis webhooka Standard Webhooks (whsec_ + base64)
      const p2gSecret = 'whsec_' + Buffer.from('sekret-testowy-parcel2go').toString('base64');
      const sigClient = createParcel2GoClient({
        PARCEL2GO_CLIENT_ID: 'id', PARCEL2GO_CLIENT_SECRET: 'secret',
        PARCEL2GO_WEBHOOK_SECRET: p2gSecret,
      });
      const signP2g = (raw, idH = 'evt_1', ts = Math.floor(Date.now() / 1000)) => {
        const key = Buffer.from(p2gSecret.slice(6), 'base64');
        const sig = crypto.createHmac('sha256', key).update(`${idH}.${ts}.${raw}`).digest('base64');
        return { 'webhook-id': idH, 'webhook-timestamp': String(ts), 'webhook-signature': `v1,${sig}` };
      };
      ok('parcel2go webhook: poprawny podpis przechodzi',
        sigClient.verifyWebhookSignature('{"a":1}', signP2g('{"a":1}')) === true);
      ok('parcel2go webhook: zmienione body odrzucone',
        sigClient.verifyWebhookSignature('{"a":2}', signP2g('{"a":1}')) === false);

      // Mock klienta Parcel2Go + mock Stripe (metadata paczki)
      const p2gCalls = [];
      const mockP2g = {
        enabled: true, mode: 'sandbox', markupPence: 250, webhookConfigured: true,
        verifyWebhookSignature: sigClient.verifyWebhookSignature,
        async quote(args) {
          p2gCalls.push(['quote', args]);
          return [{
            Service: { Slug: 'dpd-drop-off', Name: 'DPD Drop-off', CourierName: 'DPD', CollectionType: 'Shop', DeliveryType: 'Door' },
            TotalPrice: 12.34, Collection: '2027-01-05T00:00:00',
            EstimatedDeliveryDate: '2027-01-09T00:00:00', RequiresCustoms: true,
            ItemSkuRequirements: { IsRequired: false },
            ManufacturerIdRequirements: { IsRequired: false },
            BarcodeRequirements: { IsRequired: false },
          }];
        },
        async createOrder(body) {
          p2gCalls.push(['createOrder', body]);
          return {
            OrderId: '9001', Hash: 'hash-order',
            Links: { PayWithPrePay: 'https://sandbox.parcel2go.com/api/orders/9001/paywithprepay?hash=abc%3D' },
            OrderlineIdMap: [{ Hash: 'hash-line', OrderLineId: '7001', ItemId: body.Items[0].Id }],
            TotalPrice: 12.34,
          };
        },
        async payWithPrePay(link) {
          p2gCalls.push(['payWithPrePay', link]);
          return { Links: [{ Name: 'labels-a4', Link: 'https://sandbox.parcel2go.com/label/order?media=0&orderid=9001&hash=x' }] };
        },
        async tracking(orderLineId) {
          p2gCalls.push(['tracking', orderLineId]);
          return { Stage: 'InTransit', EstimatedDeliveryDate: '2027-01-09T00:00:00', Results: [] };
        },
      };
      const parcelSessions = new Map();
      let parcelSessionSeq = 0;
      const mockStripe2 = {
        enabled: true, mode: 'test', publishableKey: 'pk_test_mock', webhookConfigured: true,
        verifyWebhookSignature: () => true,
        async createCheckoutSession(args) {
          const session = {
            id: `cs_parcel_${++parcelSessionSeq}`,
            url: `https://checkout.stripe.com/c/pay/cs_parcel_${parcelSessionSeq}`,
            payment_status: 'unpaid', amount_total: args.amountPence, currency: 'gbp',
            metadata: { ...(args.metadata || {}), orderId: args.orderId }, _args: args,
          };
          parcelSessions.set(session.id, session);
          return session;
        },
        async retrieveCheckoutSession(sessionId) { return parcelSessions.get(sessionId); },
      };
      const store3 = new SqliteStore(':memory:');
      const server3 = createApp({ store: store3, env, stripe: mockStripe2, parcel2go: mockP2g });
      await new Promise((res3) => server3.listen(0, res3));
      const base3 = `http://127.0.0.1:${server3.address().port}`;
      const call3 = async (method, path, { token, body, raw, headers } = {}) => {
        const res = await fetch(base3 + path, {
          method,
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(headers || {}) },
          body: raw !== undefined ? raw : (body === undefined ? undefined : JSON.stringify(body)),
        });
        return { status: res.status, data: await res.json().catch(() => ({})) };
      };
      try {
        r = await call3('GET', '/api/parcels/config');
        ok('parcels config: włączone, sandbox, marża 250',
          r.data.enabled === true && r.data.mode === 'sandbox' && r.data.markupPence === 250);

        const quoteBody = {
          fromPostcode: 'RG12 7BD', toPostcode: '89-500', exportReason: 'prezent',
          weightKg: 2, lengthCm: 40, widthCm: 30, heightCm: 20, valueGbp: 30,
        };
        r = await call3('POST', '/api/parcels/quote', { body: quoteBody });
        ok('wycena: cena etykiety + marża = suma, źródło parcel2go',
          r.status === 200 && r.data.source === 'parcel2go'
          && r.data.services[0].labelPricePence === 1234
          && r.data.services[0].markupPence === 250
          && r.data.services[0].totalPence === 1484);

        r = await call3('POST', '/api/auth/register', { body: { email: 'nadawca@example.com', password: 'haslo-nadawcy', username: 'Nadawca', city: 'Bracknell' } });
        const senderToken = r.data.token;
        const orderBody = {
          ...quoteBody, serviceSlug: 'dpd-drop-off', collectionDate: '2027-01-05',
          sender: { name: 'Jan Nadawca', email: 'nadawca@example.com', phone: '07574627677', property: '1A', street: 'Rectory Close', town: 'Bracknell', postcode: 'RG12 7BD' },
          recipient: { name: 'Anna Odbiorca', email: 'anna@example.com', phone: '+48600100200', property: '5', street: 'Zamkowa', town: 'Tuchola', postcode: '89-500' },
          contents: { description: 'used clothes', quantity: 2, tariffCode: '630900', originCountry: 'GBR' },
        };
        r = await call3('POST', '/api/parcels/order', { body: orderBody });
        ok('zamówienie paczki bez logowania odrzucone (401)', r.status === 401);
        r = await call3('POST', '/api/parcels/order', { token: senderToken, body: orderBody });
        ok('zamówienie paczki: oczekuje płatności + Checkout na £14.84',
          r.status === 201 && r.data.parcel.status === 'oczekuje_platnosci'
          && r.data.parcel.totalPence === 1484
          && /^https:\/\/checkout\.stripe\.com\//.test(r.data.checkoutUrl));
        const parcelId = r.data.parcel.id;
        ok('etykieta NIE kupiona przed płatnością',
          !p2gCalls.some((c) => c[0] === 'createOrder' || c[0] === 'payWithPrePay'));
        const parcelSession = [...parcelSessions.values()].find((x) => x.metadata.parcelId === parcelId);
        ok('sesja Stripe paczki: metadata kind=parcel, powrót na #/paczka/sukces',
          parcelSession.metadata.kind === 'parcel'
          && parcelSession._args.successUrl.includes('/#/paczka/sukces?session_id={CHECKOUT_SESSION_ID}'));

        // Verify przed zapłatą: nadal bez etykiety
        r = await call3('POST', '/api/parcels/verify', { token: senderToken, body: { sessionId: parcelSession.id } });
        ok('verify paczki przed zapłatą: paid=false, brak etykiety',
          r.status === 200 && r.data.paid === false && r.data.parcel.status === 'oczekuje_platnosci'
          && !p2gCalls.some((c) => c[0] === 'createOrder'));

        // Zapłata -> webhook Stripe -> dopiero teraz zamówienie + PrePay + etykieta
        parcelSession.payment_status = 'paid';
        const parcelEventRaw = JSON.stringify({ type: 'checkout.session.completed', data: { object: parcelSession } });
        r = await call3('POST', '/api/stripe/webhook', { raw: parcelEventRaw, headers: { 'Stripe-Signature': 'mock' } });
        ok('webhook Stripe paczki przyjęty', r.status === 200);
        r = await call3('GET', `/api/parcels/${parcelId}`, { token: senderToken });
        ok('po zapłacie: etykieta gotowa, link PDF, śledzenie odświeżone',
          r.data.parcel.status === 'etykieta_gotowa'
          && /label\/order/.test(r.data.parcel.labelUrl)
          && r.data.parcel.p2gOrderLineId === '7001'
          && r.data.parcel.trackingStage === 'InTransit');
        const createCall = p2gCalls.find((c) => c[0] === 'createOrder');
        ok('zamówienie Parcel2Go: dane celne Gift, POL, zawartość i wartość',
          createCall[1].Items[0].ExportReason === 'Gift'
          && createCall[1].Items[0].Parcels[0].DeliveryAddress.CountryIsoCode === 'POL'
          && createCall[1].Items[0].Parcels[0].Contents[0].Description === 'used clothes'
          && createCall[1].Items[0].Parcels[0].Contents[0].EstimatedValue === 30);
        // Idempotencja: drugi webhook nie kupuje drugiej etykiety
        r = await call3('POST', '/api/stripe/webhook', { raw: parcelEventRaw, headers: { 'Stripe-Signature': 'mock' } });
        ok('webhook paczki idempotentny (jedno zamówienie Parcel2Go)',
          r.status === 200 && p2gCalls.filter((c) => c[0] === 'createOrder').length === 1
          && p2gCalls.filter((c) => c[0] === 'payWithPrePay').length === 1);

        // Webhook śledzenia Parcel2Go: zły podpis odrzucony, dobry aktualizuje status
        const trackingRaw = JSON.stringify({
          Id: 'evt-track-1', Timestamp: new Date().toISOString(), Type: 'Tracking',
          Payload: { OrderLineId: 7001, TrackingStage: 'Delivered', Dates: { Delivered: '2027-01-09T10:00:00Z' } },
        });
        r = await call3('POST', '/api/parcel2go/webhook', { raw: trackingRaw, headers: signP2g('{"inne":1}') });
        ok('webhook Parcel2Go ze złym podpisem odrzucony (400)', r.status === 400);
        r = await call3('POST', '/api/parcel2go/webhook', { raw: trackingRaw, headers: signP2g(trackingRaw) });
        ok('webhook śledzenia przyjęty', r.status === 200 && r.data.received === true);
        r = await call3('GET', '/api/parcels', { token: senderToken });
        ok('lista paczek: status doręczona po webhooku',
          r.data.parcels.length === 1 && r.data.parcels[0].trackingStage === 'Delivered');
      } finally {
        server3.close();
      }

      // Bez kluczy Parcel2Go: tryb przykładowy, zamówienie odrzucone 503
      const store4 = new SqliteStore(':memory:');
      const server4 = createApp({ store: store4, env, stripe: mockStripe2, parcel2go: disabled });
      await new Promise((res4) => server4.listen(0, res4));
      const base4 = `http://127.0.0.1:${server4.address().port}`;
      try {
        let res4 = await fetch(`${base4}/api/parcels/config`);
        let data4 = await res4.json();
        ok('bez kluczy: config enabled=false', data4.enabled === false && data4.parcel2goEnabled === false);
        res4 = await fetch(`${base4}/api/parcels/quote`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fromPostcode: 'RG12 7BD', toPostcode: '89-500', weightKg: 2, lengthCm: 40, widthCm: 30, heightCm: 20, valueGbp: 30 }),
        });
        data4 = await res4.json();
        ok('bez kluczy: wycena oznaczona jako przykładowa, bez usług',
          data4.enabled === false && data4.source === 'przykladowe' && data4.services.length === 0);
      } finally {
        server4.close();
      }
    }

    // --- Stripe Connect: automatyczne wypłaty (mock, bez sieci) ---
    {
      // formEncode destination charge + application fee
      const enc = formEncode({
        payment_intent_data: {
          application_fee_amount: 400,
          transfer_data: { destination: 'acct_test_1' },
        },
      }).join('&');
      ok('connect formEncode: destination + application_fee_amount',
        enc.includes('payment_intent_data%5Bapplication_fee_amount%5D=400')
        && enc.includes('payment_intent_data%5Btransfer_data%5D%5Bdestination%5D=acct_test_1'));

      const accounts = new Map();
      let acctSeq = 0;
      const connectSessions = new Map();
      let connectSessionSeq = 0;
      const mockConnectStripe = {
        enabled: true, mode: 'test', publishableKey: 'pk_test_mock', webhookConfigured: true,
        verifyWebhookSignature: () => true,
        async createConnectAccount(args) {
          const account = {
            id: `acct_test_${++acctSeq}`, type: 'express', country: 'GB',
            email: args.email, charges_enabled: false, payouts_enabled: false,
            details_submitted: false, requirements: { currently_due: ['individual.verification.document'] },
            _args: args,
          };
          accounts.set(account.id, account);
          return account;
        },
        async createAccountLink(args) {
          return { url: `https://connect.stripe.com/setup/e/${args.accountId}`, _args: args };
        },
        async retrieveAccount(accountId) {
          const account = accounts.get(accountId);
          if (!account) throw new Error('No such account');
          return account;
        },
        async createCheckoutSession(args) {
          const session = {
            id: `cs_connect_${++connectSessionSeq}`,
            url: `https://checkout.stripe.com/c/pay/cs_connect_${connectSessionSeq}`,
            payment_status: 'unpaid', amount_total: args.amountPence, currency: 'gbp',
            metadata: { orderId: args.orderId, listingId: args.listingId, buyerId: args.buyerId, sellerId: args.sellerId },
            _args: args,
          };
          connectSessions.set(session.id, session);
          return session;
        },
        async retrieveCheckoutSession(sessionId) { return connectSessions.get(sessionId); },
      };
      const store5 = new SqliteStore(':memory:');
      const env5 = { ...env, PUBLIC_URL: 'https://example.test' };
      await bootstrapAdmin(store5, env5);
      const server5 = createApp({ store: store5, env: env5, stripe: mockConnectStripe });
      await new Promise((res5) => server5.listen(0, res5));
      const base5 = `http://127.0.0.1:${server5.address().port}`;
      const call5 = async (method, path, { token, body } = {}) => {
        const res = await fetch(base5 + path, {
          method,
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: res.status, data: await res.json().catch(() => ({})) };
      };
      try {
        r = await call5('POST', '/api/auth/register', { body: { email: 'seller3@example.com', password: 'haslo-sprzedawcy', username: 'Seller3', city: 'Bracknell' } });
        const seller3 = r.data.token;
        r = await call5('POST', '/api/auth/register', { body: { email: 'buyer3@example.com', password: 'haslo-kupujacego', username: 'Buyer3', city: 'Londyn' } });
        const buyer3 = r.data.token;

        r = await call5('GET', '/api/connect/status');
        ok('connect status bez logowania odrzucony (401)', r.status === 401);
        r = await call5('GET', '/api/connect/status', { token: seller3 });
        ok('connect status przed połączeniem: connected=false, prowizja 10%',
          r.status === 200 && r.data.connected === false && r.data.commissionPercent === 10);

        // Sprzedaż PRZED połączeniem konta: bez destination, wypłata ręczna
        r = await call5('POST', '/api/listings', {
          token: seller3,
          body: { title: 'Kurtka przed Connect', category: 'damskie', condition: 'dobry', size: 'M', pricePence: 3000, city: 'Bracknell', delivery: 'oba' },
        });
        const jacketId = r.data.listing.id;
        r = await call5('POST', '/api/orders', { token: buyer3, body: { listingId: jacketId } });
        const jacketSession = [...connectSessions.values()].find((x) => x.metadata.orderId === r.data.order.id);
        ok('checkout bez konta Connect: brak destination, payoutType ręczna',
          r.status === 201 && !jacketSession._args.destinationAccountId
          && r.data.order.payoutType === 'reczna');

        // Onboarding: konto Express GB + link, powrót na #/wyplaty/sukces
        r = await call5('POST', '/api/connect/onboard', { token: seller3, body: {} });
        ok('onboard tworzy konto i zwraca link Stripe',
          r.status === 200 && /^https:\/\/connect\.stripe\.com\//.test(r.data.url) && !!r.data.accountId);
        const acctId = r.data.accountId;
        ok('konto Express GB z email sprzedawcy',
          accounts.get(acctId).country === 'GB' && accounts.get(acctId).email === 'seller3@example.com');
        r = await call5('GET', '/api/connect/status', { token: seller3 });
        ok('status po onboardingu: połączone, jeszcze bez wypłat, braki w requirements',
          r.data.connected === true && r.data.payoutsEnabled === false
          && r.data.requirementsDue.length === 1);
        r = await call5('POST', '/api/connect/onboard', { token: seller3, body: {} });
        ok('ponowny onboard używa tego samego konta (bez duplikatu)',
          r.status === 200 && r.data.accountId === acctId && accounts.size === 1);

        // Stripe kończy weryfikację -> webhook account.updated włącza flagi
        const acct = accounts.get(acctId);
        acct.charges_enabled = true; acct.payouts_enabled = true; acct.details_submitted = true;
        acct.requirements = { currently_due: [] };
        r = await call5('POST', '/api/stripe/webhook', {
          body: { type: 'account.updated', data: { object: acct } },
        });
        ok('webhook account.updated przyjęty', r.status === 200 && r.data.received === true);
        const sellerRow = (await store5.find('users', { email: 'seller3@example.com' }))[0];
        ok('webhook account.updated zapisał flagi charges/payouts',
          sellerRow.stripe_account_id === acctId
          && sellerRow.stripe_charges_enabled === true && sellerRow.stripe_payouts_enabled === true);
        r = await call5('GET', '/api/connect/status', { token: seller3 });
        ok('status po weryfikacji: charges i payouts włączone',
          r.data.chargesEnabled === true && r.data.payoutsEnabled === true);

        // Sprzedaż PO połączeniu: destination charge + fee 10%
        r = await call5('POST', '/api/listings', {
          token: seller3,
          body: { title: 'Sukienka po Connect', category: 'damskie', condition: 'bardzo_dobry', size: 'S', pricePence: 4000, city: 'Bracknell', delivery: 'oba' },
        });
        const dressId = r.data.listing.id;
        r = await call5('POST', '/api/orders', { token: buyer3, body: { listingId: dressId } });
        const dressOrderId = r.data.order.id;
        const dressSession = [...connectSessions.values()].find((x) => x.metadata.orderId === dressOrderId);
        ok('checkout z Connect: destination sprzedawcy + application fee £4 (10%)',
          r.status === 201 && dressSession._args.destinationAccountId === acctId
          && dressSession._args.applicationFeePence === 400
          && r.data.order.payoutType === 'automatyczna'
          && r.data.order.sellerPayoutPence === 3600);
        dressSession.payment_status = 'paid';
        r = await call5('POST', '/api/stripe/webhook', {
          body: { type: 'checkout.session.completed', data: { object: dressSession } },
        });
        ok('webhook zapłaty z Connect przyjęty', r.status === 200);

        // Panel właściciela: oznaczenie wypłaty + kwoty ręczne/automatyczne
        r = await call5('POST', '/api/auth/login', { body: { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD } });
        const admin5 = r.data.token;
        r = await call5('GET', '/api/admin/orders', { token: admin5 });
        const dressAdmin = r.data.orders.find((o) => o.id === dressOrderId);
        ok('panel: zamówienie oznaczone wypłata automatyczna',
          !!dressAdmin && dressAdmin.payoutType === 'automatyczna' && dressAdmin.sellerName === 'Seller3');
        r = await call5('GET', '/api/admin/overview', { token: admin5 });
        ok('panel: automatyczne £36 osobno, do ręcznej wypłaty £0',
          r.data.payoutAutomaticPence === 3600 && r.data.payoutDuePence === 0);
        r = await call5('GET', '/api/admin/users', { token: admin5 });
        ok('panel: sprzedawca oznaczony Connect gotowy',
          r.data.users.find((u) => u.username === 'Seller3').connectReady === true);

        // Brak migracji Connect: czytelny 503 tylko dla funkcji Connect
        const brokenStore = new SqliteStore(':memory:');
        const origGet = brokenStore.get.bind(brokenStore);
        brokenStore.get = async (table, rowId) => {
          const row = await origGet(table, rowId);
          if (table === 'users' && row) {
            const copy = { ...row };
            delete copy.stripe_account_id;
            delete copy.stripe_charges_enabled;
            delete copy.stripe_payouts_enabled;
            return copy;
          }
          return row;
        };
        const server6 = createApp({ store: brokenStore, env: env5, stripe: mockConnectStripe });
        await new Promise((res6) => server6.listen(0, res6));
        try {
          const base6 = `http://127.0.0.1:${server6.address().port}`;
          let res6 = await fetch(`${base6}/api/auth/register`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'seller4@example.com', password: 'haslo-sprzedawcy', username: 'Seller4', city: 'Londyn' }),
          });
          const seller4 = (await res6.json()).token;
          res6 = await fetch(`${base6}/api/connect/onboard`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${seller4}` },
            body: '{}',
          });
          const data6 = await res6.json();
          ok('brak migracji Connect: onboard zwraca 503 o migracji SQL',
            res6.status === 503 && /MIGRACJA: Stripe Connect/.test(data6.error || ''));
          res6 = await fetch(`${base6}/api/connect/status`, {
            headers: { Authorization: `Bearer ${seller4}` },
          });
          ok('brak migracji Connect: status zwraca 503', res6.status === 503);
          res6 = await fetch(`${base6}/api/listings`);
          ok('brak migracji Connect: ogłoszenia działają bez zmian', res6.status === 200);
        } finally {
          server6.close();
        }
      } finally {
        server5.close();
      }
    }

    // --- Moderacja: zgłaszanie, blokowanie, usuwanie konta (Google Play) ---
    r = await call('POST', '/api/auth/register', { body: { email: 'zosia@example.com', password: 'haslo-zosi-123', username: 'ZosiaPL', city: 'Londyn' } });
    const zosia = r.data.token; const zosiaId = r.data.user.id;
    r = await call('POST', '/api/auth/register', { body: { email: 'tomek@example.com', password: 'haslo-tomka-123', username: 'TomekUK', city: 'Leeds' } });
    const tomek = r.data.token;
    r = await call('POST', '/api/listings', {
      token: zosia,
      body: { title: 'Kurtka Zosi', category: 'damskie', condition: 'dobry', pricePence: 3000, city: 'Londyn', delivery: 'oba' },
    });
    const zosiaListingId = r.data.listing.id;
    ok('moderacja: ogłoszenie Zosi wystawione', r.status === 201);

    r = await call('POST', '/api/reports', { token: tomek, body: { targetType: 'listing', targetId: zosiaListingId, reason: 'spam', description: 'Test zgłoszenia' } });
    ok('zgłoszenie ogłoszenia przyjęte (201)', r.status === 201 && r.data.report.status === 'nowe');
    const reportId = r.data.report.id;
    r = await call('POST', '/api/reports', { token: zosia, body: { targetType: 'listing', targetId: zosiaListingId, reason: 'spam' } });
    ok('zgłoszenie własnego ogłoszenia odrzucone', r.status === 400);
    r = await call('POST', '/api/reports', { token: tomek, body: { targetType: 'listing', targetId: zosiaListingId, reason: 'nie-ma-takiego' } });
    ok('zgłoszenie ze złym powodem odrzucone', r.status === 400);
    r = await call('POST', '/api/reports', { body: { targetType: 'listing', targetId: zosiaListingId, reason: 'spam' } });
    ok('zgłoszenie bez logowania odrzucone (401)', r.status === 401);

    r = await call('GET', '/api/admin/reports', { token: tomek });
    ok('zgłoszenia w panelu tylko dla admina (403)', r.status === 403);
    r = await call('GET', '/api/admin/reports', { token: admin });
    const adminReport = r.data.reports.find((x) => x.id === reportId);
    ok('zgłoszenie widoczne w Panelu właściciela',
      r.status === 200 && !!adminReport && adminReport.reporterName === 'TomekUK'
      && adminReport.targetUserName === 'ZosiaPL' && adminReport.listingTitle === 'Kurtka Zosi'
      && r.data.newCount >= 1);
    r = await call('GET', '/api/admin/overview', { token: admin });
    ok('panel: licznik nowych zgłoszeń', r.data.reportsNew >= 1);
    r = await call('PUT', `/api/admin/reports/${reportId}`, { token: admin, body: { status: 'zalatwione' } });
    ok('admin oznacza zgłoszenie jako załatwione', r.status === 200 && r.data.report.status === 'zalatwione');

    // Blokowanie: ogłoszenia ukryte, czat i zakup zablokowane w obie strony
    r = await call('POST', '/api/blocks', { token: tomek, body: { userId: zosiaId } });
    ok('Tomek blokuje Zosię', r.status === 200 && r.data.blocked === true);
    r = await call('GET', '/api/blocks', { token: tomek });
    ok('lista zablokowanych zawiera Zosię', r.data.blocks.some((b) => b.userId === zosiaId && b.username === 'ZosiaPL'));
    r = await call('GET', '/api/listings', { token: tomek });
    ok('ogłoszenia zablokowanej Zosi ukryte dla Tomka', !r.data.listings.some((l) => l.id === zosiaListingId));
    r = await call('GET', '/api/listings', { token: zosia });
    ok('Zosia nadal widzi własne ogłoszenie', r.data.listings.some((l) => l.id === zosiaListingId));
    r = await call('GET', `/api/listings/${zosiaListingId}`, { token: tomek });
    ok('szczegóły ogłoszenia zablokowanej ukryte (404)', r.status === 404);
    r = await call('POST', '/api/threads', { token: tomek, body: { listingId: zosiaListingId } });
    ok('czat do zablokowanej odrzucony (403)', r.status === 403);
    r = await call('POST', '/api/orders', { token: tomek, body: { listingId: zosiaListingId } });
    ok('zakup od zablokowanej odrzucony (403)', r.status === 403);
    r = await call('POST', '/api/listings', {
      token: tomek,
      body: { title: 'Bluza Tomka', category: 'meskie', condition: 'dobry', pricePence: 1500, city: 'Leeds', delivery: 'oba' },
    });
    const tomekListingId = r.data.listing.id;
    r = await call('POST', '/api/threads', { token: zosia, body: { listingId: tomekListingId } });
    ok('zablokowana Zosia nie może pisać do blokującego (403)', r.status === 403);
    r = await call('DELETE', `/api/blocks/${zosiaId}`, { token: tomek });
    ok('Tomek odblokowuje Zosię', r.status === 200 && r.data.blocked === false);
    r = await call('GET', '/api/listings', { token: tomek });
    ok('po odblokowaniu ogłoszenie Zosi znów widoczne', r.data.listings.some((l) => l.id === zosiaListingId));

    // Zgłoszenie rozmowy z czatu
    r = await call('POST', '/api/threads', { token: tomek, body: { listingId: zosiaListingId } });
    const modThreadId = r.data.thread.id;
    r = await call('POST', `/api/threads/${modThreadId}/messages`, { token: tomek, body: { body: 'Wiadomość testowa' } });
    ok('wiadomość po odblokowaniu działa', r.status === 201);
    r = await call('GET', `/api/threads/${modThreadId}/messages`, { token: zosia });
    ok('czat pokazuje rozmówcę (otherUser)', r.data.otherUser.username === 'TomekUK' && r.data.blocked === false);
    r = await call('POST', '/api/reports', { token: zosia, body: { targetType: 'thread', targetId: modThreadId, reason: 'obrazliwe_tresci' } });
    ok('zgłoszenie rozmowy z czatu przyjęte', r.status === 201 && r.data.report.targetUserId !== zosiaId);

    // Usuwanie konta
    r = await call('POST', '/api/auth/register', { body: { email: 'usun@example.com', password: 'haslo-usun-123', username: 'UsunMnie', city: 'York' } });
    const usun = r.data.token; const usunId = r.data.user.id;
    r = await call('POST', '/api/listings', {
      token: usun,
      body: { title: 'Sprzedana rzecz UsunMnie', category: 'akcesoria', condition: 'dobry', pricePence: 1000, city: 'York', delivery: 'oba', images: [{ mimeType: 'image/png', dataBase64: png1x1 }] },
    });
    const soldListingId = r.data.listing.id;
    r = await call('POST', '/api/orders', { token: tomek, body: { listingId: soldListingId } });
    ok('zakup przed usunięciem konta (zamówienie do zachowania)', r.status === 201);
    const keptOrderId = r.data.order.id;
    r = await call('POST', '/api/listings', {
      token: usun,
      body: { title: 'Aktywna rzecz UsunMnie', category: 'akcesoria', condition: 'dobry', pricePence: 1200, city: 'York', delivery: 'oba' },
    });
    const activeListingId = r.data.listing.id;
    await call('POST', `/api/favourites/${zosiaListingId}`, { token: usun });
    r = await call('POST', '/api/threads', { token: usun, body: { listingId: zosiaListingId } });
    const usunThreadId = r.data.thread.id;
    await call('POST', `/api/threads/${usunThreadId}/messages`, { token: usun, body: { body: 'Cześć, wiadomość do usunięcia' } });

    r = await call('DELETE', '/api/me', { token: usun, body: { password: 'zle-haslo' } });
    ok('usunięcie konta ze złym hasłem odrzucone (401)', r.status === 401);
    r = await call('DELETE', '/api/me', { token: admin, body: { password: 'admin-haslo-123' } });
    ok('konto właściciela wymaga dodatkowego potwierdzenia (403)', r.status === 403);
    r = await call('DELETE', '/api/me', { token: usun, body: { password: 'haslo-usun-123' } });
    ok('usunięcie konta działa', r.status === 200 && r.data.ok === true);
    r = await call('POST', '/api/auth/login', { body: { email: 'usun@example.com', password: 'haslo-usun-123' } });
    ok('logowanie po usunięciu konta zablokowane (401)', r.status === 401);
    r = await call('GET', '/api/me', { token: usun });
    ok('stary token usuniętego konta nie działa (401)', r.status === 401);
    r = await call('GET', '/api/listings');
    ok('aktywne ogłoszenie usuniętego konta zniknęło', !r.data.listings.some((l) => l.id === activeListingId));
    r = await call('GET', `/api/listings/${soldListingId}`);
    ok('sprzedane ogłoszenie zanonimizowane, zdjęcia usunięte',
      r.status === 200 && r.data.listing.sellerName === 'Konto usunięte'
      && r.data.listing.sellerId === null && r.data.listing.images.length === 0);
    r = await call('GET', '/api/orders', { token: tomek });
    ok('zamówienie zachowane po usunięciu konta sprzedawcy',
      r.data.orders.some((o) => o.id === keptOrderId && o.price_pence === 1000));
    const deletedRow = await store.get('users', usunId);
    ok('konto zanonimizowane w bazie (email/nazwa/deleted_at)',
      deletedRow.email.endsWith('@usuniete.kopciuszek.invalid')
      && deletedRow.username.startsWith('usuniety-') && !!deletedRow.deleted_at && deletedRow.city === '');
    ok('czat usuniętego konta zniknął', (await store.find('threads', { id: usunThreadId })).length === 0);
    ok('ulubione usuniętego konta zniknęły', (await store.find('favourites', { user_id: usunId })).length === 0);

    // Publiczne strony Google Play
    let pageRes = await fetch(`${base}/prywatnosc`);
    let pageText = await pageRes.text();
    ok('strona /prywatnosc działa i opisuje usuwanie konta',
      pageRes.status === 200 && pageText.includes('Polityka prywatności') && pageText.includes('Usuń konto'));
    pageRes = await fetch(`${base}/usun-konto`);
    pageText = await pageRes.text();
    ok('strona /usun-konto działa z instrukcją i kontaktem',
      pageRes.status === 200 && pageText.includes('Usuwanie konta') && pageText.includes('szafiro.ds@gmail.com'));

    // Wylogowanie dostępne na telefonie: przycisk w widoku Moje konto
    // (górna nawigacja jest ukryta w wąskim widoku mobilnym)
    pageRes = await fetch(`${base}/app.js`);
    pageText = await pageRes.text();
    ok('przycisk Wyloguj w widoku Moje konto (widok mobilny)',
      pageRes.status === 200 && pageText.includes('id="logoutBtnMine"')
      && pageText.includes("getElementById('logoutBtnMine').onclick = doLogout"));

    // Brak migracji moderacji: 503 tylko dla zgłaszania/blokowania
    {
      const brokenMod = new SqliteStore(':memory:');
      const origFind = brokenMod.find.bind(brokenMod);
      const origInsert = brokenMod.insert.bind(brokenMod);
      const schemaErr = (table) => new Error(`relation "public.${table}" does not exist (table)`);
      brokenMod.find = async (table, filters) => {
        if (table === 'reports' || table === 'blocks') throw schemaErr(table);
        return origFind(table, filters);
      };
      brokenMod.insert = async (table, row) => {
        if (table === 'reports' || table === 'blocks') throw schemaErr(table);
        return origInsert(table, row);
      };
      const server7 = createApp({ store: brokenMod, env });
      await new Promise((res7) => server7.listen(0, res7));
      try {
        const base7 = `http://127.0.0.1:${server7.address().port}`;
        const reg7 = async (email, username) => {
          const res = await fetch(`${base7}/api/auth/register`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password: 'haslo-test-123', username, city: 'Londyn' }),
          });
          return res.json();
        };
        const u1 = await reg7('mod1@example.com', 'ModJeden');
        const u2 = await reg7('mod2@example.com', 'ModDwa');
        let res7 = await fetch(`${base7}/api/reports`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
          body: JSON.stringify({ targetType: 'user', targetId: u2.user.id, reason: 'spam' }),
        });
        let data7 = await res7.json();
        ok('brak migracji moderacji: zgłoszenie zwraca 503 o migracji SQL',
          res7.status === 503 && /MIGRACJA: moderacja/.test(data7.error || ''));
        res7 = await fetch(`${base7}/api/blocks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
          body: JSON.stringify({ userId: u2.user.id }),
        });
        ok('brak migracji moderacji: blokowanie zwraca 503', res7.status === 503);
        res7 = await fetch(`${base7}/api/listings`, { headers: { Authorization: `Bearer ${u1.token}` } });
        ok('brak migracji moderacji: ogłoszenia działają bez zmian', res7.status === 200);
      } finally {
        server7.close();
      }
    }


    // Język angielski: przełącznik PL/EN, komunikaty serwera i asystent paczek
    {
      pageRes = await fetch(`${base}/`);
      pageText = await pageRes.text();
      ok('przełącznik języka PL/EN w nagłówku strony',
        pageRes.status === 200 && pageText.includes('id="langswitch"'));
      pageRes = await fetch(`${base}/app.js`);
      pageText = await pageRes.text();
      ok('frontend: słownik EN, zapis wyboru w localStorage i nagłówek x-kop-lang',
        pageText.includes('STR_EN') && pageText.includes("localStorage.getItem('kop_lang')")
        && pageText.includes("localStorage.setItem('kop_lang', lang)")
        && pageText.includes("'x-kop-lang': lang")
        && pageText.includes('"Ogłoszenia": "Listings"')
        && pageText.includes('Send a parcel'));
      pageRes = await fetch(`${base}/style.css`);
      pageText = await pageRes.text();
      ok('przełącznik języka ma style (też na mobile)', pageText.includes('.langswitch'));

      // Komunikat błędu serwera po angielsku tylko z nagłówkiem x-kop-lang: en
      let resEn = await fetch(`${base}/api/listings/nie-ma-takiego`, { headers: { 'x-kop-lang': 'en' } });
      let dataEn = await resEn.json();
      ok('błąd API po angielsku z nagłówkiem x-kop-lang: en',
        resEn.status === 404 && /listing does not exist/i.test(dataEn.error || ''));
      resEn = await fetch(`${base}/api/listings/nie-ma-takiego`);
      dataEn = await resEn.json();
      ok('błąd API bez nagłówka nadal po polsku (domyślny)',
        resEn.status === 404 && (dataEn.error || '').includes('Ogłoszenie nie istnieje'));

      // Asystent paczek po angielsku (lang: 'en' w body)
      r = await call('POST', '/api/parcel-assistant', {
        body: {
          lang: 'en', description: 'used clothes, shoes and a power bank', direction: 'uk_pl',
          weightKg: 2, lengthCm: 40, widthCm: 30, heightCm: 20, valueGbp: 30,
        },
      });
      const enText = JSON.stringify(r.data);
      ok('asystent EN: podsumowanie, ostrzeżenia i przewoźnicy po angielsku',
        r.status === 200 && /chargeable weight/i.test(r.data.summary || '')
        && !enText.includes('Baterie litowe') && !enText.includes('najtańsza')
        && r.data.carriers.some((c) => (c.tags || []).includes('cheapest')));
      r = await call('POST', '/api/parcel-assistant/ask', {
        body: { lang: 'en', question: 'Can I send a power bank to Poland?' },
      });
      ok('asystent EN: odpowiedź o powerbanku po angielsku',
        r.status === 200 && /lithium|power bank/i.test(r.data.answer || '')
        && !(r.data.answer || '').includes('Powerbanki i baterie'));
    }

    console.log(`\nWszystkie testy przeszły: ${passed}/${passed}`);
  } finally {
    server.close();
  }
}

main().catch((err) => { console.error('TEST NIEUDANY:', err.message); process.exit(1); });
