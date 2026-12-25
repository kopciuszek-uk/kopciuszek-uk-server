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

    console.log(`\nWszystkie testy przeszły: ${passed}/${passed}`);
  } finally {
    server.close();
  }
}

main().catch((err) => { console.error('TEST NIEUDANY:', err.message); process.exit(1); });
