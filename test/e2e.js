'use strict';
/** Test end-to-end: prawdziwy serwer HTTP + SQLite w pamięci. */
const assert = require('node:assert');
const { SqliteStore } = require('../src/db');
const { createApp, seedDemo, bootstrapAdmin } = require('../src/app');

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

    console.log(`\nWszystkie testy przeszły: ${passed}/${passed}`);
  } finally {
    server.close();
  }
}

main().catch((err) => { console.error('TEST NIEUDANY:', err.message); process.exit(1); });
