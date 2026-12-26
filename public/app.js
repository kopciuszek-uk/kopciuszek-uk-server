'use strict';
/* KOPciuszek UK — frontend połączony z API serwera (ten sam adres co strona).
   Token JWT w localStorage. Płatności Stripe Checkout, gdy serwer ma klucze;
   bez kluczy zamówienia testowe jak dotąd. */
const API = new URLSearchParams(location.search).get('api')
  || (location.protocol.startsWith('http') ? '' : 'https://kopciuszek-uk-server-production.up.railway.app');
const app = document.getElementById('app');
const CATEGORIES = { damskie: 'Damskie', meskie: 'Męskie', dzieciece: 'Dziecięce', buty: 'Buty', akcesoria: 'Akcesoria' };
const CONDITIONS = { nowy_z_metka: 'Nowy z metką', nowy_bez_metki: 'Nowy bez metki', bardzo_dobry: 'Bardzo dobry', dobry: 'Dobry', dostateczny: 'Dostateczny' };
const DELIVERY = { wysylka: 'Wysyłka', odbior: 'Odbiór osobisty', oba: 'Wysyłka lub odbiór' };
/* Wysyłka sprzedanych ubrań: na razie sprzedawca nadaje sam (poczta z kartką
   i znaczkami albo etykieta kurierska); etykiety w aplikacji po Parcel2Go. */
const SHIPPING_NOTE_SELLER = '📦 Wysyłkę organizujesz sam/sama: możesz nadać paczkę na poczcie z kartką z adresem i znaczkami albo kupić etykietę kurierską za niewielką opłatę. Koszt wysyłki dolicz do ceny albo ustal z kupującym na czacie. Etykiety prosto w aplikacji — wkrótce.';
const SHIPPING_NOTE_BUYER = '📦 Wysyłkę organizuje sprzedawca: na poczcie z kartką z adresem i znaczkami albo etykietą kurierską za niewielką opłatą. Koszt wysyłki ustal ze sprzedawcą na czacie — cena ogłoszenia może go nie zawierać. Etykiety prosto w aplikacji — wkrótce.';
const SIZES = ['', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46'];

let token = localStorage.getItem('kop_token') || '';
let me = null;
try { me = JSON.parse(localStorage.getItem('kop_user') || 'null'); } catch { me = null; }
let chatTimer = null;
let auctionTimer = null;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gbp = (pence) => '£' + (Number(pence || 0) / 100).toFixed(2).replace('.', ',');
const imgSrc = (im) => im ? `data:${im.mimeType};base64,${im.dataBase64}` : '';
const datePl = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'short', year: 'numeric' }); };
const timePl = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };

/* ---------- Aukcje: helpery ---------- */
const isAuction = (l) => !!l && l.saleType === 'aukcja';
const auctionEndedNow = (l) => isAuction(l) && (!!l.auctionEnded || l.status === 'zakonczone'
  || (!!l.auctionEndsAt && Date.parse(l.auctionEndsAt) <= Date.now()));
function bidsLabel(n) {
  n = Number(n || 0);
  if (n === 1) return '1 oferta';
  const d = n % 10, h = n % 100;
  return n + ((d >= 2 && d <= 4 && (h < 12 || h > 14)) ? ' oferty' : ' ofert');
}
function timeLeftText(iso) {
  const ms = Date.parse(iso) - Date.now();
  if (!iso || isNaN(ms) || ms <= 0) return 'zakończona';
  const min = Math.ceil(ms / 60000);
  if (min < 60) return 'za ' + min + ' min';
  const hours = Math.floor(min / 60), mins = min % 60;
  if (hours < 24) return 'za ' + hours + ' godz.' + (mins ? ' ' + mins + ' min' : '');
  const days = Math.floor(hours / 24), restH = hours % 24;
  return 'za ' + days + (days === 1 ? ' dzień' : ' dni') + (restH ? ' ' + restH + ' godz.' : '');
}
function countdownText(iso) {
  const ms = Date.parse(iso) - Date.now();
  if (!iso || isNaN(ms) || ms <= 0) return 'aukcja zakończona';
  const sec = Math.floor(ms / 1000);
  if (sec < 3600) {
    const m = Math.floor(sec / 60), ss = sec % 60;
    return 'kończy się za ' + m + ' min ' + String(ss).padStart(2, '0') + ' s';
  }
  return 'kończy się ' + timeLeftText(iso);
}

function toast(text) {
  const t = document.getElementById('toast');
  t.textContent = text; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3400);
}

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  let res;
  try {
    res = await fetch(API + path, { method: opts.method || 'GET', headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  } catch {
    throw new Error('Brak połączenia z serwerem. Sprawdź internet i spróbuj ponownie.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith('/api/auth/')) { setAuth('', null); }
    throw new Error(data.error || 'Coś poszło nie tak. Spróbuj ponownie.');
  }
  return data;
}
let paymentsCfg = null;
async function paymentsConfig() {
  if (paymentsCfg) return paymentsCfg;
  try { paymentsCfg = await api('/api/payments/config'); }
  catch { paymentsCfg = { enabled: false, mode: null }; }
  return paymentsCfg;
}
const paymentsNote = (cfg) => !cfg || !cfg.enabled
  ? '⚠ Zakup testowy — nie pobieramy prawdziwych pieniędzy i nic nie jest wysyłane.'
  : cfg.mode === 'live'
    ? '🔒 Bezpieczna płatność Stripe (karta, Apple Pay, Google Pay).'
    : '🧪 Płatność testowa Stripe — użyj karty 4242 4242 4242 4242, prawdziwe pieniądze nie są pobierane.';
async function startCheckout(orderId, btn) {
  const r = await api('/api/orders/' + encodeURIComponent(orderId) + '/checkout', { method: 'POST', body: {} });
  if (r.checkoutUrl) { location.href = r.checkoutUrl; return true; }
  if (btn) { btn.disabled = false; }
  return false;
}

function setAuth(newToken, user) {
  token = newToken || ''; me = user || null;
  if (token) { localStorage.setItem('kop_token', token); localStorage.setItem('kop_user', JSON.stringify(me)); }
  else { localStorage.removeItem('kop_token'); localStorage.removeItem('kop_user'); }
  renderNav();
}
function requireLogin(next) {
  if (me) return true;
  toast('Zaloguj się albo załóż konto, żeby kontynuować.');
  location.hash = '#/konto' + (next ? '?next=' + encodeURIComponent(next) : '');
  return false;
}

/* ---------- Nawigacja ---------- */
function doLogout() {
  setAuth('', null);
  toast('Wylogowano. Do zobaczenia!');
  location.hash = '#/';
  route();
}
function renderNav() {
  const hash = location.hash || '#/';
  const on = (p) => (hash.startsWith(p) ? ' class="on"' : '');
  const top = [
    `<a href="#/"${on('#/')}>Ogłoszenia</a>`,
    `<a href="#/paczka"${on('#/paczka')}>📦 Wyślij paczkę</a>`,
    `<a href="#/wystaw">＋ Wystaw</a>`,
  ];
  if (me) {
    top.push(`<a href="#/ulubione">♥ Ulubione</a>`, `<a href="#/czat">Czat</a>`,
      `<a href="#/moje">Moje konto (${esc(me.username)})</a>`,
      me.role === 'admin' ? `<a href="#/panel">Panel właściciela</a>` : '',
      `<button id="logoutBtn" type="button">Wyloguj</button>`);
  } else {
    top.push(`<a href="#/konto">Zaloguj / Załóż konto</a>`);
  }
  document.getElementById('topnav').innerHTML = top.join('');
  const lo = document.getElementById('logoutBtn');
  if (lo) lo.onclick = doLogout;

  document.getElementById('bottomnav').innerHTML = [
    `<a href="#/"${hash === '#/' || hash === '' ? ' class="on"' : ''}><span>⌂</span>Start</a>`,
    `<a href="#/paczka"${on('#/paczka')}><span>📦</span>Paczka</a>`,
    `<a href="#/wystaw"${on('#/wystaw')}><span>＋</span>Wystaw</a>`,
    `<a href="#/czat"${on('#/czat')}><span>✉</span>Czat</a>`,
    `<a href="#/${me ? 'moje' : 'konto'}"${on(me ? '#/moje' : '#/konto')}><span>◉</span>${me ? esc(me.username) : 'Konto'}</a>`,
  ].join('');
}

/* ---------- Karty ogłoszeń ---------- */
function cardHtml(l) {
  const ph = l.images && l.images[0]
    ? `<img src="${imgSrc(l.images[0])}" alt="${esc(l.title)}" loading="lazy">` : '👕';
  const auction = isAuction(l);
  const ended = auctionEndedNow(l);
  const priceHtml = auction
    ? (l.currentBidPence != null ? gbp(l.currentBidPence) : 'od ' + gbp(l.pricePence))
    : gbp(l.pricePence);
  const auctionMeta = auction ? `<span class="meta auction-meta">🔨 ${bidsLabel(l.bidCount)} · ${
    ended ? 'zakończona' + (l.winnerName ? ' · wygrał(a): ' + esc(l.winnerName) : '')
      : 'kończy się ' + timeLeftText(l.auctionEndsAt)}</span>` : '';
  return `<article class="card">
    <div class="ph">${ph}
      <button class="favbtn ${l.favourite ? 'on' : ''}" data-fav="${l.id}" aria-label="Ulubione" title="Dodaj do ulubionych">${l.favourite ? '♥' : '♡'}</button>
    </div>
    <div class="body">
      <a class="title" href="#/ogloszenie/${l.id}">${esc(l.title)}</a>
      <span class="price">${priceHtml}</span>
      ${auctionMeta}
      <span class="meta">${[l.brand, l.size ? 'rozmiar ' + l.size : '', l.city].filter(Boolean).map(esc).join(' · ')}</span>
      <span class="meta">${esc(CATEGORIES[l.category] || l.category)} · ${esc(CONDITIONS[l.condition] || '')}</span>
      ${(auction || l.isDemo || l.status === 'sprzedane' || l.status === 'zakonczone') ? `<span>${
        auction ? '<span class="badge auction">🔨 Aukcja</span> ' : ''}${
        l.isDemo ? '<span class="badge">przykład</span> ' : ''}${
        l.status === 'sprzedane' ? '<span class="badge sold">sprzedane</span>' : ''}${
        ended ? '<span class="badge ended">zakończona</span>' : ''}</span>` : ''}
    </div></article>`;
}
function bindFavs(root) {
  root.querySelectorAll('[data-fav]').forEach((btn) => {
    btn.onclick = async (e) => {
      e.preventDefault();
      if (!requireLogin(location.hash)) return;
      const id = btn.dataset.fav;
      const isOn = btn.classList.contains('on');
      try {
        await api('/api/favourites/' + id, { method: isOn ? 'DELETE' : 'POST' });
        btn.classList.toggle('on', !isOn);
        btn.textContent = !isOn ? '♥' : '♡';
        toast(!isOn ? 'Dodano do ulubionych ♥' : 'Usunięto z ulubionych.');
        if (location.hash.startsWith('#/ulubione')) route();
      } catch (err) { toast(err.message); }
    };
  });
}
const errBox = (msg) => msg ? `<div class="err">${esc(msg)}</div>` : '';
const loading = () => { app.innerHTML = '<p class="muted center pad">Ładowanie…</p>'; };

/* ---------- Zgłaszanie i blokowanie (moderacja) ---------- */
const REPORT_REASONS = {
  oszustwo: 'Oszustwo / próba wyłudzenia',
  nieodpowiednie_zdjecia: 'Nieodpowiednie zdjęcia',
  spam: 'Spam / reklama',
  obrazliwe_tresci: 'Obraźliwe treści',
  zakazany_towar: 'Zakazany towar',
  inne: 'Inne',
};
const moderationHtml = (blockName) => `
  <div class="actions">
    <button class="btn small ghost" id="reportBtn" type="button">⚠ Zgłoś</button>
    ${blockName ? `<button class="btn small ghost" id="blockBtn" type="button">🚫 Zablokuj ${esc(blockName)}</button>` : ''}
  </div>
  <form id="reportForm" hidden>
    <label>Powód zgłoszenia
      <select name="reason" required>
        ${Object.entries(REPORT_REASONS).map(([v, label]) => `<option value="${v}">${esc(label)}</option>`).join('')}
      </select>
    </label>
    <label>Opis (opcjonalnie)
      <textarea name="description" rows="3" maxlength="1000" placeholder="Co jest nie tak?"></textarea>
    </label>
    <div id="reportMsg"></div>
    <p><button class="btn coral" type="submit">Wyślij zgłoszenie</button>
    <button class="btn ghost" type="button" id="reportCancel">Anuluj</button></p>
  </form>`;
function bindModeration({ targetType, targetId, blockUserId, blockName, onBlocked }) {
  const reportBtn = document.getElementById('reportBtn');
  const form = document.getElementById('reportForm');
  if (reportBtn && form) {
    reportBtn.onclick = () => {
      if (!requireLogin(location.hash)) return;
      form.hidden = !form.hidden;
    };
    document.getElementById('reportCancel').onclick = () => { form.hidden = true; };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api('/api/reports', {
          method: 'POST',
          body: { targetType, targetId, reason: fd.get('reason'), description: fd.get('description') },
        });
        form.hidden = true;
        toast('⚠ ' + (r.message || 'Zgłoszenie wysłane. Dziękujemy!'));
      } catch (err) {
        document.getElementById('reportMsg').innerHTML = errBox(err.message);
      }
    };
  }
  const blockBtn = document.getElementById('blockBtn');
  if (blockBtn && blockUserId) {
    blockBtn.onclick = async () => {
      if (!requireLogin(location.hash)) return;
      if (!confirm(`Zablokować użytkownika ${blockName}?\n\nNie zobaczysz jego/jej ogłoszeń i nie będzie mógł/mogła do Ciebie pisać. Blokadę cofniesz w Moje konto.`)) return;
      try {
        const r = await api('/api/blocks', { method: 'POST', body: { userId: blockUserId } });
        toast('🚫 ' + (r.message || 'Użytkownik zablokowany.'));
        if (onBlocked) onBlocked();
      } catch (err) { toast(err.message); }
    };
  }
}

/* ---------- Strona główna ---------- */
async function viewHome(params) {
  const f = {
    q: params.get('q') || '', category: params.get('category') || '', size: params.get('size') || '',
    city: params.get('city') || '', min: params.get('min') || '', max: params.get('max') || '',
    sort: params.get('sort') || 'newest', saleType: params.get('saleType') || '',
  };
  app.innerHTML = `
    <section class="hero">
      <h1>Polskie ciuchy w UK.<br><span class="accent">Znajdź swój ciuszek.</span></h1>
      <p>Kupuj i sprzedawaj własne ubrania, buty i akcesoria — po polsku, bez prowizji na start dla kupujących. Możesz też licytować na aukcjach 🔨 albo zapytać asystenta AI o wysyłkę paczki UK ⇄ Polska 📦.</p>
    </section>
    <form class="filters" id="filters">
      <input class="search" name="q" placeholder="Szukaj: sukienka, Nike, bluza…" value="${esc(f.q)}">
      <select name="category"><option value="">Wszystkie kategorie</option>
        ${Object.entries(CATEGORIES).map(([v, t]) => `<option value="${v}" ${f.category === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <select name="size"><option value="">Rozmiar</option>
        ${SIZES.filter(Boolean).map((s) => `<option ${f.size === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <input name="city" placeholder="Miasto" value="${esc(f.city)}">
      <div class="row2">
        <input name="min" type="number" min="0" step="1" placeholder="Cena od (£)" value="${esc(f.min)}">
        <input name="max" type="number" min="0" step="1" placeholder="Cena do (£)" value="${esc(f.max)}">
        <select name="saleType" aria-label="Typ sprzedaży">
          <option value="" ${f.saleType === '' ? 'selected' : ''}>Wszystkie</option>
          <option value="kup_teraz" ${f.saleType === 'kup_teraz' ? 'selected' : ''}>Kup teraz</option>
          <option value="aukcja" ${f.saleType === 'aukcja' ? 'selected' : ''}>🔨 Aukcje</option>
        </select>
        <select name="sort">
          <option value="newest" ${f.sort === 'newest' ? 'selected' : ''}>Najnowsze</option>
          <option value="priceAsc" ${f.sort === 'priceAsc' ? 'selected' : ''}>Cena: od najniższej</option>
          <option value="priceDesc" ${f.sort === 'priceDesc' ? 'selected' : ''}>Cena: od najwyższej</option>
        </select>
        <button class="btn" type="submit">Szukaj</button>
      </div>
    </form>
    <div id="results"><p class="muted center pad">Ładowanie ogłoszeń…</p></div>`;
  document.getElementById('filters').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const p = new URLSearchParams();
    for (const [k, v] of fd.entries()) if (String(v).trim()) p.set(k, String(v).trim());
    location.hash = '#/?' + p.toString();
  };
  const qs = new URLSearchParams();
  if (f.q) qs.set('q', f.q);
  if (f.category) qs.set('category', f.category);
  if (f.size) qs.set('size', f.size);
  if (f.city) qs.set('city', f.city);
  if (f.min) qs.set('minPricePence', Math.round(Number(f.min) * 100));
  if (f.max) qs.set('maxPricePence', Math.round(Number(f.max) * 100));
  if (f.saleType) qs.set('saleType', f.saleType);
  qs.set('sort', f.sort);
  try {
    const data = await api('/api/listings?' + qs.toString());
    const box = document.getElementById('results');
    if (!data.listings.length) {
      box.innerHTML = `<div class="panel center"><h2>Brak ogłoszeń</h2>
        <p class="muted">Nic tu jeszcze nie ma dla tych filtrów. Bądź pierwszą osobą i wystaw coś swojego!</p>
        <p><a class="btn" href="#/wystaw">＋ Wystaw ogłoszenie</a></p></div>`;
      return;
    }
    box.innerHTML = `<p class="muted">Ogłoszeń: ${data.total}</p><div class="grid">${data.listings.map(cardHtml).join('')}</div>`;
    bindFavs(box);
  } catch (err) {
    document.getElementById('results').innerHTML = errBox(err.message);
  }
}

/* ---------- Szczegóły ogłoszenia ---------- */
async function viewListing(id) {
  if (auctionTimer) { clearInterval(auctionTimer); auctionTimer = null; }
  loading();
  let l;
  const payCfg = await paymentsConfig();
  try { l = (await api('/api/listings/' + encodeURIComponent(id))).listing; }
  catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}<p><a href="#/">← Wróć do ogłoszeń</a></p></div>`; return; }
  const mine = me && l.sellerId === me.id;
  const sold = l.status === 'sprzedane';
  const auction = isAuction(l);
  const ended = auctionEndedNow(l);
  const images = l.images || [];
  const bids = Array.isArray(l.bids) ? l.bids : [];
  const hasBid = l.currentBidPence != null;
  const priceHtml = auction
    ? (hasBid ? gbp(l.currentBidPence) : 'od ' + gbp(l.pricePence))
    : gbp(l.pricePence);
  const priceSub = auction
    ? (ended ? (hasBid ? 'końcowa oferta' : 'cena wywoławcza — brak ofert')
      : (hasBid ? 'aktualna oferta' : 'cena wywoławcza — brak ofert, bądź pierwszą osobą!'))
    : '';

  /* Panel aukcji: licytacja / wynik / informacje */
  let auctionPanel = '';
  if (auction && ended) {
    const vo = l.viewerOrder;
    const iWon = vo && ['oczekuje_platnosci', 'oplacone', 'niezaplacone'].includes(vo.status);
    auctionPanel = `<div class="auction-panel ended">
      <h2>🔨 Aukcja zakończona</h2>
      ${l.winnerName && hasBid
        ? `<p class="auction-result">🏆 Aukcję wygrał(a) <strong>${esc(l.winnerName)}</strong> za <strong>${gbp(l.currentBidPence)}</strong>.</p>`
        : '<p class="auction-result">Aukcja zakończyła się bez ofert — nikt nie licytował.</p>'}
      ${iWon && vo.status === 'oczekuje_platnosci' ? `
        <p>🎉 Wygrałeś/wygrałaś tę aukcję! Zapłać <strong>${gbp(vo.pricePence)}</strong>${vo.paymentDueAt ? ' do <strong>' + timePl(vo.paymentDueAt) + '</strong> (48 godzin od zakończenia)' : ''}.</p>
        <div id="payMsg"></div>
        <p><button class="btn coral" id="payAuctionBtn">Zapłać kartą ${gbp(vo.pricePence)}</button></p>
        <p class="testnote">${paymentsNote(payCfg)}</p>`
      : iWon && vo.status === 'oplacone' ? '<p class="okbox">✅ Opłacone — dziękujemy! Sprzedawca wyśle rzecz po ustaleniu na czacie.</p>'
      : iWon && vo.status === 'niezaplacone' ? '<p class="err">Termin zapłaty minął, zamówienie oznaczono jako niezapłacone.</p>'
      : `<p class="testnote">${payCfg.enabled
          ? 'Zwycięzca aukcji płaci przez Stripe w ciągu 48 godzin od zakończenia.'
          : '⚠ Płatność za wygraną aukcję jest na razie TESTOWA — nie pobieramy prawdziwych pieniędzy i nic nie jest wysyłane.'}</p>`}
    </div>`;
  } else if (auction && mine) {
    auctionPanel = `<div class="auction-panel">
      <h2>🔨 To Twoja aukcja</h2>
      <p class="muted">Nie możesz licytować własnego ogłoszenia. ${hasBid
        ? `Aktualnie prowadzi <strong>${esc(l.highestBidderName || '—')}</strong> z ofertą ${gbp(l.currentBidPence)}.`
        : 'Na razie brak ofert — udostępnij ogłoszenie znajomym!'}</p>
      <p class="testnote">${payCfg.enabled ? 'Zwycięzca zapłaci przez Stripe w 48 godzin; wypłatę otrzymasz od właściciela po zapłacie.' : '⚠ Płatność po zakończeniu aukcji jest na razie testowa.'}</p>
    </div>`;
  } else if (auction && l.isDemo) {
    auctionPanel = `<div class="auction-panel">
      <h2>🔨 Aukcja przykładowa</h2>
      <p class="muted">To ogłoszenie przykładowe — nie można na nie licytować. Wystaw własną aukcję, żeby zobaczyć, jak działa.</p>
    </div>`;
  } else if (auction && !me) {
    auctionPanel = `<div class="auction-panel">
      <h2>🔨 Chcesz licytować?</h2>
      <p class="muted">Zaloguj się albo załóż konto, żeby złożyć ofertę. Aktualna oferta: <strong>${hasBid ? gbp(l.currentBidPence) : 'brak — cena wywoławcza ' + gbp(l.pricePence)}</strong>.</p>
      <p><a class="btn coral" href="#/konto?next=${encodeURIComponent(location.hash)}">Zaloguj się i licytuj</a></p>
      <p class="testnote">${payCfg.enabled ? 'Wygrywając, płacisz przez Stripe w ciągu 48 godzin.' : '⚠ Licytacja i płatność są na razie testowe — bez prawdziwych pieniędzy.'}</p>
    </div>`;
  } else if (auction) {
    const minNext = l.minNextBidPence != null ? l.minNextBidPence : l.pricePence;
    auctionPanel = `<div class="auction-panel">
      <h2>🔨 Licytuj</h2>
      <p class="muted">${hasBid
        ? `Prowadzi <strong>${esc(l.highestBidderName || '—')}</strong> z ofertą <strong>${gbp(l.currentBidPence)}</strong>.`
        : `Brak ofert — cena wywoławcza to <strong>${gbp(l.pricePence)}</strong>.`}
        Minimalna oferta: <strong>${gbp(minNext)}</strong>.</p>
      <div id="bidMsg"></div>
      <form class="bidform" id="bidForm">
        <label>Twoja oferta (£)
          <input name="amount" type="number" required min="${(minNext / 100).toFixed(2)}" step="0.01"
            value="${(minNext / 100).toFixed(2)}" inputmode="decimal">
        </label>
        <button class="btn coral" type="submit" id="bidBtn">Licytuj 🔨</button>
      </form>
      <p class="testnote">${payCfg.enabled ? 'Wygrywając, płacisz przez Stripe w ciągu 48 godzin od zakończenia aukcji.' : '⚠ Licytacja testowa — wygrywając, nie płacisz prawdziwych pieniędzy.'}</p>
    </div>`;
  }

  const historyHtml = auction ? `
  <section class="panel wide auction-history">
    <h2>Historia ofert (${bids.length})</h2>
    ${bids.length ? `<div class="bidlist">${bids.map((b, i) => `
      <div class="bidrow${i === 0 ? ' leading' : ''}">
        <span class="bidder">${i === 0 ? '🏆 ' : ''}${esc(b.bidderName)}</span>
        <strong>${gbp(b.amountPence)}</strong>
        <span class="meta">${timePl(b.createdAt)}</span>
      </div>`).join('')}</div>`
      : '<p class="muted">Brak ofert. Pierwsza oferta może być Twoja!</p>'}
  </section>` : '';

  const actionsHtml = mine
    ? `<a class="btn" href="#/edytuj/${l.id}">Edytuj ogłoszenie</a>
       <button class="btn danger" id="delBtn">Usuń</button>`
    : auction
      ? `<button class="btn ghost" id="chatBtn">Napisz do sprzedawcy</button>
         <button class="btn ghost" id="favBtn">${l.favourite ? '♥ W ulubionych' : '♡ Do ulubionych'}</button>`
      : sold ? '<button class="btn" disabled>Sprzedane</button>'
      : l.isDemo ? '<button class="btn" disabled>Przykład — nie na sprzedaż</button>'
      : `<button class="btn coral" id="buyBtn">${payCfg.enabled ? 'Zapłać kartą ' + gbp(l.pricePence) : 'Kup teraz (test)'}</button>
         <button class="btn ghost" id="chatBtn">Napisz do sprzedawcy</button>
         <button class="btn ghost" id="favBtn">${l.favourite ? '♥ W ulubionych' : '♡ Do ulubionych'}</button>`;

  app.innerHTML = `
  <p><a href="#/">← Wszystkie ogłoszenia</a></p>
  <section class="detail">
    <div class="gallery">
      <div class="main" id="mainPh">${images[0] ? `<img src="${imgSrc(images[0])}" alt="${esc(l.title)}">` : '👕'}</div>
      ${images.length > 1 ? `<div class="thumbs">${images.map((im, i) =>
        `<button data-thumb="${i}" class="${i === 0 ? 'on' : ''}"><img src="${imgSrc(im)}" alt="Zdjęcie ${i + 1}"></button>`).join('')}</div>` : ''}
    </div>
    <div>
      <h1>${esc(l.title)}</h1>
      ${auction ? '<span class="badge auction">🔨 Aukcja</span> ' : ''}
      ${l.isDemo ? '<span class="badge">ogłoszenie przykładowe</span> ' : ''}
      ${sold ? '<span class="badge sold">sprzedane</span>' : ''}
      ${ended ? '<span class="badge ended">zakończona</span>' : ''}
      <p class="price">${priceHtml}</p>
      ${priceSub ? `<p class="meta price-sub">${priceSub}</p>` : ''}
      ${auction && !ended && l.auctionEndsAt
        ? `<p class="countdown" id="auctionCountdown">⏳ ${countdownText(l.auctionEndsAt)}</p>` : ''}
      <dl class="kv">
        ${auction ? `<dt>Cena wywoławcza</dt><dd>${gbp(l.pricePence)}</dd>
        <dt>Aktualna oferta</dt><dd>${hasBid ? gbp(l.currentBidPence) : 'brak ofert'}</dd>
        ${hasBid && l.highestBidderName ? `<dt>Prowadzi</dt><dd>${esc(l.highestBidderName)}</dd>` : ''}
        <dt>Liczba ofert</dt><dd>${bidsLabel(l.bidCount != null ? l.bidCount : bids.length)}</dd>
        ${l.auctionEndsAt ? `<dt>Koniec aukcji</dt><dd>${timePl(l.auctionEndsAt)}</dd>` : ''}` : ''}
        <dt>Kategoria</dt><dd>${esc(CATEGORIES[l.category] || l.category)}</dd>
        <dt>Stan</dt><dd>${esc(CONDITIONS[l.condition] || l.condition)}</dd>
        ${l.brand ? `<dt>Marka</dt><dd>${esc(l.brand)}</dd>` : ''}
        ${l.size ? `<dt>Rozmiar</dt><dd>${esc(l.size)}</dd>` : ''}
        <dt>Miasto</dt><dd>${esc(l.city || '—')}</dd>
        <dt>Dostawa</dt><dd>${esc(DELIVERY[l.delivery] || l.delivery)}</dd>
        <dt>Sprzedawca</dt><dd><a href="#/sprzedawca/${encodeURIComponent(l.sellerName)}">${esc(l.sellerName)}</a></dd>
        <dt>Dodano</dt><dd>${datePl(l.createdAt)}</dd>
      </dl>
      ${l.description ? `<p>${esc(l.description).replace(/\n/g, '<br>')}</p>` : ''}
      ${auctionPanel}
      <div class="actions">
        ${actionsHtml}
        ${me && me.role === 'admin' && !mine ? '<button class="btn danger" id="adminDelBtn">Usuń (admin)</button>' : ''}
      </div>
      ${!mine && l.sellerId ? moderationHtml(l.sellerName) : ''}
      ${!mine && !sold && !l.isDemo ? `<p class="testnote">${SHIPPING_NOTE_BUYER}</p>` : ''}
      ${!auction && !mine && !sold && !l.isDemo ? `<p class="testnote">${paymentsNote(payCfg)}</p>` : ''}
      <div id="detailMsg"></div>
    </div>
  </section>
  ${historyHtml}`;
  app.querySelectorAll('[data-thumb]').forEach((b) => {
    b.onclick = () => {
      app.querySelectorAll('[data-thumb]').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      document.getElementById('mainPh').innerHTML = `<img src="${imgSrc(images[Number(b.dataset.thumb)])}" alt="${esc(l.title)}">`;
    };
  });
  const msg = (html) => { document.getElementById('detailMsg').innerHTML = html; };

  /* Odliczanie na żywo; po upływie czasu odśwież widok (wynik aukcji). */
  if (auction && !ended && l.auctionEndsAt) {
    const cd = document.getElementById('auctionCountdown');
    if (cd) {
      auctionTimer = setInterval(() => {
        if (Date.parse(l.auctionEndsAt) <= Date.now()) {
          clearInterval(auctionTimer); auctionTimer = null;
          if (location.hash.startsWith('#/ogloszenie/')) viewListing(id);
          return;
        }
        cd.textContent = '⏳ ' + countdownText(l.auctionEndsAt);
      }, 1000);
    }
  }

  const bidForm = document.getElementById('bidForm');
  if (bidForm) bidForm.onsubmit = async (e) => {
    e.preventDefault();
    const amount = Number(String(new FormData(e.target).get('amount')).replace(',', '.'));
    const bidMsg = document.getElementById('bidMsg');
    if (!amount || amount <= 0) { bidMsg.innerHTML = errBox('Podaj kwotę oferty w funtach.'); return; }
    const btn = document.getElementById('bidBtn');
    btn.disabled = true; btn.textContent = 'Składam ofertę…';
    try {
      const r = await api('/api/listings/' + encodeURIComponent(l.id) + '/bids',
        { method: 'POST', body: { amountGbp: amount } });
      const placed = r.bid && r.bid.amountPence != null ? gbp(r.bid.amountPence) : gbp(Math.round(amount * 100));
      toast('🔨 Oferta ' + placed + ' przyjęta — prowadzisz w aukcji!');
      await viewListing(id);
    } catch (err) {
      bidMsg.innerHTML = errBox(err.message);
      btn.disabled = false; btn.textContent = 'Licytuj 🔨';
    }
  };

  const payAuction = document.getElementById('payAuctionBtn');
  if (payAuction) payAuction.onclick = async () => {
    if (!requireLogin(location.hash)) return;
    payAuction.disabled = true; payAuction.textContent = 'Przekierowanie do Stripe…';
    try { await startCheckout(l.viewerOrder.id, payAuction); }
    catch (err) {
      document.getElementById('payMsg').innerHTML = errBox(err.message);
      payAuction.disabled = false; payAuction.textContent = 'Zapłać kartą ' + gbp(l.viewerOrder.pricePence);
    }
  };

  const buy = document.getElementById('buyBtn');
  if (buy) buy.onclick = async () => {
    if (!requireLogin(location.hash)) return;
    const confirmText = payCfg.enabled && payCfg.mode === 'live'
      ? `Kupujesz „${l.title}” za ${gbp(l.pricePence)}.\n\nPrzejdziesz do bezpiecznej płatności Stripe. Kontynuować?`
      : payCfg.enabled
        ? `Kupujesz testowo „${l.title}” za ${gbp(l.pricePence)} przez Stripe (karta testowa 4242 4242 4242 4242).\n\nPrawdziwe pieniądze nie zostaną pobrane. Kontynuować?`
        : `Kupujesz testowo „${l.title}” za ${gbp(l.pricePence)}.\n\nTo zakup TESTOWY: pieniądze nie zostaną pobrane, a rzecz nie zostanie wysłana. Kontynuować?`;
    if (!confirm(confirmText)) return;
    const label = buy.textContent;
    buy.disabled = true; buy.textContent = 'Przetwarzanie…';
    try {
      const r = await api('/api/orders', { method: 'POST', body: { listingId: l.id } });
      if (r.checkoutUrl) { location.href = r.checkoutUrl; return; }
      msg(`<div class="okbox">✅ Zamówienie testowe przyjęte (${gbp(r.order.price_pence)}). ${esc(r.message || '')}
        <br><a href="#/zamowienia">Zobacz moje zamówienia</a></div>`);
      buy.textContent = 'Kupione (test)';
    } catch (err) { msg(errBox(err.message)); buy.disabled = false; buy.textContent = label; }
  };
  const chat = document.getElementById('chatBtn');
  if (chat) chat.onclick = async () => {
    if (!requireLogin(location.hash)) return;
    try {
      const r = await api('/api/threads', { method: 'POST', body: { listingId: l.id } });
      location.hash = '#/czat/' + r.thread.id;
    } catch (err) { msg(errBox(err.message)); }
  };
  const fav = document.getElementById('favBtn');
  if (fav) fav.onclick = async () => {
    if (!requireLogin(location.hash)) return;
    try {
      const on = fav.textContent.includes('♥');
      await api('/api/favourites/' + l.id, { method: on ? 'DELETE' : 'POST' });
      fav.textContent = on ? '♡ Do ulubionych' : '♥ W ulubionych';
      toast(on ? 'Usunięto z ulubionych.' : 'Dodano do ulubionych ♥');
    } catch (err) { toast(err.message); }
  };
  const del = document.getElementById('delBtn') || document.getElementById('adminDelBtn');
  if (del) del.onclick = async () => {
    if (!confirm('Na pewno usunąć to ogłoszenie? Tej operacji nie da się cofnąć.')) return;
    try {
      await api((me.role === 'admin' && !mine ? '/api/admin/listings/' : '/api/listings/') + l.id, { method: 'DELETE' });
      toast('Ogłoszenie usunięte.');
      location.hash = '#/';
    } catch (err) { msg(errBox(err.message)); }
  };
  if (!mine && l.sellerId) {
    bindModeration({
      targetType: 'listing', targetId: l.id,
      blockUserId: l.sellerId, blockName: l.sellerName,
      onBlocked: () => { location.hash = '#/'; },
    });
  }
}

/* ---------- Konto: logowanie / rejestracja ---------- */
function viewAuth(params) {
  if (me) { location.hash = '#/moje'; return; }
  const next = params.get('next') || '#/';
  app.innerHTML = `
  <section class="panel">
    <h1>Twoje konto</h1>
    <p class="muted">Przeglądać ogłoszenia możesz bez konta. Konto jest potrzebne, żeby wystawiać, pisać do sprzedawców i kupować.</p>
    <div id="authMsg"></div>
    <h2>Zaloguj się</h2>
    <form id="loginForm">
      <label>Email<input name="email" type="email" autocomplete="email" required></label>
      <label>Hasło<input name="password" type="password" autocomplete="current-password" required></label>
      <p><button class="btn" type="submit" style="width:100%">Zaloguj się</button></p>
    </form>
    <hr style="border-color:var(--line)">
    <h2>Nie masz konta? Załóż je</h2>
    <form id="registerForm">
      <label>Nazwa użytkownika (widoczna przy ogłoszeniach)<input name="username" minlength="3" maxlength="30" required placeholder="np. AniaZLondynu"></label>
      <label>Miasto<input name="city" maxlength="40" placeholder="np. Bracknell"></label>
      <label>Email<input name="email" type="email" autocomplete="email" required></label>
      <label>Hasło (min. 8 znaków)<input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
      <p><button class="btn coral" type="submit" style="width:100%">Załóż konto</button></p>
    </form>
  </section>`;
  const msg = (html) => { document.getElementById('authMsg').innerHTML = html; window.scrollTo(0, 0); };
  const submit = (formId, path, build, okText) => {
    document.getElementById(formId).onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        const r = await api(path, { method: 'POST', body: build(new FormData(e.target)) });
        setAuth(r.token, r.user);
        toast(okText + ' Cześć, ' + r.user.username + '!');
        location.hash = next.startsWith('#') ? next : '#/';
        route();
      } catch (err) { msg(errBox(err.message)); btn.disabled = false; }
    };
  };
  submit('loginForm', '/api/auth/login',
    (fd) => ({ email: fd.get('email'), password: fd.get('password') }), 'Zalogowano.');
  submit('registerForm', '/api/auth/register',
    (fd) => ({ username: fd.get('username'), city: fd.get('city'), email: fd.get('email'), password: fd.get('password') }), 'Konto założone.');
}

/* ---------- Zdjęcia: zmniejszanie w przeglądarce ---------- */
function resizeImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const max = 1200;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      resolve({ mimeType: 'image/jpeg', dataBase64: dataUrl.split(',')[1], preview: dataUrl });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Nie udało się wczytać zdjęcia „' + file.name + '”. Wybierz inne zdjęcie (JPG/PNG).')); };
    img.src = url;
  });
}

/* ---------- Wystawianie / edycja ---------- */
async function viewSell(editId) {
  if (!requireLogin(location.hash)) return;
  let existing = null;
  if (editId) {
    loading();
    try { existing = (await api('/api/listings/' + encodeURIComponent(editId))).listing; }
    catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}</div>`; return; }
    if (existing.sellerId !== me.id && me.role !== 'admin') {
      app.innerHTML = '<div class="panel"><div class="err">Możesz edytować tylko własne ogłoszenia.</div></div>'; return;
    }
  }
  const v = existing || {};
  const initialSaleType = v.saleType === 'aukcja' ? 'aukcja' : 'kup_teraz';
  const remainingDays = v.auctionEndsAt
    ? Math.ceil((Date.parse(v.auctionEndsAt) - Date.now()) / 86400000) : null;
  const initialDuration = remainingDays != null && remainingDays > 0
    ? ([1, 3, 5, 7].find((d) => d >= remainingDays) || 7) : 3;
  let photos = (existing ? existing.images : []).map((im) => ({ mimeType: im.mimeType, dataBase64: im.dataBase64, preview: imgSrc(im) }));
  app.innerHTML = `
  <section class="panel wide">
    <h1>${editId ? 'Edytuj ogłoszenie' : 'Wystaw ogłoszenie'}</h1>
    <div id="sellMsg"></div>
    <form id="sellForm">
      <label>Tytuł *<input name="title" required minlength="3" maxlength="80" value="${esc(v.title || '')}" placeholder="np. Dresy Diesel, szerokie nogawki"></label>
      <label>Kategoria *<select name="category" required>
        ${Object.entries(CATEGORIES).map(([k, t]) => `<option value="${k}" ${v.category === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>Stan *<select name="condition" required>
        ${Object.entries(CONDITIONS).map(([k, t]) => `<option value="${k}" ${v.condition === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>Marka<input name="brand" maxlength="40" value="${esc(v.brand || '')}" placeholder="np. Diesel"></label>
      <label>Rozmiar<input name="size" maxlength="20" value="${esc(v.size || '')}" placeholder="np. L albo 42" list="sizes">
        <datalist id="sizes">${SIZES.filter(Boolean).map((s) => `<option value="${s}">`).join('')}</datalist></label>
      <span class="fieldlabel">Typ sprzedaży *</span>
      <div class="saletype">
        <label class="radio-card"><input type="radio" name="saleType" value="kup_teraz" ${initialSaleType === 'kup_teraz' ? 'checked' : ''}>
          <span><strong>Kup teraz</strong><small>stała cena</small></span></label>
        <label class="radio-card"><input type="radio" name="saleType" value="aukcja" ${initialSaleType === 'aukcja' ? 'checked' : ''}>
          <span><strong>🔨 Aukcja</strong><small>licytacja</small></span></label>
      </div>
      <div id="auctionFields" ${initialSaleType === 'aukcja' ? '' : 'hidden'}>
        <label>Czas trwania aukcji<select name="auctionDurationDays" id="durationSelect">
          ${[1, 3, 5, 7].map((d) => `<option value="${d}" ${initialDuration === d ? 'selected' : ''}>${d} ${d === 1 ? 'dzień' : 'dni'}</option>`).join('')}
        </select></label>
        <p class="muted auction-note">Wygrywa najwyższa oferta złożona przed końcem aukcji. ${payCfg.enabled ? 'Zwycięzca płaci kartą przez Stripe w ciągu 48 godzin.' : 'Płatność za wygraną aukcję jest na razie testowa (bez prawdziwych pieniędzy).'}${editId && initialSaleType === 'aukcja' ? ' Zmiana czasu trwania ustawi koniec aukcji od nowa — przy złożonych ofertach serwer odrzuci zmianę ceny, typu i czasu.' : ''}</p>
      </div>
      <label><span id="priceLabel">${initialSaleType === 'aukcja' ? 'Cena wywoławcza (£) *' : 'Cena (£) *'}</span><input name="price" type="number" required min="0.5" max="1000" step="0.01"
        value="${v.pricePence ? (v.pricePence / 100).toFixed(2) : ''}" placeholder="np. 28"></label>
      <label>Miasto<input name="city" maxlength="40" value="${esc(v.city || me.city || '')}"></label>
      <label>Dostawa<select name="delivery">
        ${Object.entries(DELIVERY).map(([k, t]) => `<option value="${k}" ${v.delivery === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>Opis<textarea name="description" rows="4" maxlength="1000" placeholder="Stan, wymiary, powód sprzedaży…">${esc(v.description || '')}</textarea></label>
      ${editId ? `<label>Status<select name="status">
        <option value="aktywne" ${v.status === 'aktywne' ? 'selected' : ''}>Aktywne</option>
        <option value="sprzedane" ${v.status === 'sprzedane' ? 'selected' : ''}>Sprzedane</option>
        ${v.status === 'zakonczone' ? '<option value="zakonczone" selected>Zakończone (aukcja)</option>' : ''}</select></label>` : ''}
      <label>Zdjęcia (maks. 5)</label>
      <div class="filebox">
        Dodaj zdjęcia z telefonu lub komputera — zmniejszymy je automatycznie przed wysyłką.
        <input id="photoInput" type="file" accept="image/*" multiple>
      </div>
      <div class="previews" id="previews"></div>
      <p class="muted" id="photoInfo"></p>
      <p><button class="btn coral" type="submit" id="sellBtn" style="width:100%">${editId ? 'Zapisz zmiany' : 'Wystaw ogłoszenie'}</button></p>
      <p class="muted">${SHIPPING_NOTE_SELLER}</p>
    </form>
  </section>`;
  const msg = (html) => { document.getElementById('sellMsg').innerHTML = html; if (html) window.scrollTo(0, 0); };
  const renderPhotos = () => {
    document.getElementById('previews').innerHTML = photos.map((p, i) =>
      `<figure><img src="${p.preview}" alt="Zdjęcie ${i + 1}"><button type="button" data-rm="${i}" aria-label="Usuń zdjęcie">×</button></figure>`).join('');
    document.getElementById('photoInfo').textContent = photos.length ? `Zdjęć: ${photos.length} / 5` : 'Brak zdjęć — ogłoszenie ze zdjęciem sprzedaje się dużo lepiej.';
    document.querySelectorAll('[data-rm]').forEach((b) => { b.onclick = () => { photos.splice(Number(b.dataset.rm), 1); renderPhotos(); }; });
  };
  renderPhotos();
  let durationChanged = false;
  const durationSelect = document.getElementById('durationSelect');
  if (durationSelect) durationSelect.onchange = () => { durationChanged = true; };
  const updateSaleTypeUi = () => {
    const chosen = document.querySelector('input[name="saleType"]:checked');
    const isAuc = chosen && chosen.value === 'aukcja';
    document.getElementById('auctionFields').hidden = !isAuc;
    document.getElementById('priceLabel').textContent = isAuc ? 'Cena wywoławcza (£) *' : 'Cena (£) *';
  };
  document.querySelectorAll('input[name="saleType"]').forEach((r) => { r.onchange = updateSaleTypeUi; });
  updateSaleTypeUi();
  document.getElementById('photoInput').onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    if (photos.length + files.length > 5) { msg(errBox('Możesz dodać maksymalnie 5 zdjęć. Usuń któreś zdjęcie albo wybierz mniej plików.')); return; }
    msg('<div class="okbox">Przygotowuję zdjęcia…</div>');
    try {
      for (const file of files) {
        if (!file.type.startsWith('image/')) throw new Error('Plik „' + file.name + '” nie jest zdjęciem.');
        photos.push(await resizeImage(file));
      }
      msg(''); renderPhotos();
    } catch (err) { msg(errBox(err.message)); renderPhotos(); }
  };
  document.getElementById('sellForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const btn = document.getElementById('sellBtn');
    btn.disabled = true; btn.textContent = 'Wysyłanie…';
    const body = {
      title: fd.get('title'), category: fd.get('category'), condition: fd.get('condition'),
      brand: fd.get('brand'), size: fd.get('size'), city: fd.get('city'),
      delivery: fd.get('delivery'), description: fd.get('description'),
      priceGbp: Number(String(fd.get('price')).replace(',', '.')),
      images: photos.map((p) => ({ mimeType: p.mimeType, dataBase64: p.dataBase64 })),
    };
    body.saleType = fd.get('saleType') || 'kup_teraz';
    if (body.saleType === 'aukcja'
      && (!editId || initialSaleType !== 'aukcja' || durationChanged)) {
      body.auctionDurationDays = Number(fd.get('auctionDurationDays'));
    }
    if (editId) body.status = fd.get('status');
    try {
      const r = editId
        ? await api('/api/listings/' + editId, { method: 'PUT', body })
        : await api('/api/listings', { method: 'POST', body });
      toast(editId ? 'Zapisano zmiany.' : 'Ogłoszenie wystawione! 🎉');
      location.hash = '#/ogloszenie/' + r.listing.id;
    } catch (err) {
      msg(errBox(err.message));
      btn.disabled = false; btn.textContent = editId ? 'Zapisz zmiany' : 'Wystaw ogłoszenie';
    }
  };
}

/* ---------- Ulubione ---------- */
async function viewFavourites() {
  if (!requireLogin(location.hash)) return;
  loading();
  try {
    const data = await api('/api/favourites');
    app.innerHTML = `<section class="hero"><h1>♥ Ulubione</h1></section>` + (data.listings.length
      ? `<div class="grid">${data.listings.map(cardHtml).join('')}</div>`
      : '<div class="panel center"><p class="muted">Nie masz jeszcze ulubionych. Kliknij serduszko przy ogłoszeniu.</p><p><a class="btn" href="#/">Przeglądaj ogłoszenia</a></p></div>');
    bindFavs(app);
  } catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}</div>`; }
}

/* ---------- Moje konto / moje ogłoszenia / zamówienia ---------- */
async function viewMine() {
  if (!requireLogin(location.hash)) return;
  loading();
  let mineListings = [], orders = [];
  try {
    const [seller, ord, profile] = await Promise.all([
      api('/api/sellers/' + encodeURIComponent(me.username)).catch(() => ({ listings: [] })),
      api('/api/orders').catch(() => ({ orders: [] })),
      api('/api/me'),
    ]);
    mineListings = seller.listings; orders = ord.orders;
    me = profile.user; localStorage.setItem('kop_user', JSON.stringify(me)); renderNav();
  } catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}</div>`; return; }
  app.innerHTML = `
  <section class="hero"><h1>Cześć, ${esc(me.username)}!</h1>
    <p>${esc(me.city || '')}${me.role === 'admin' ? ' · konto właściciela' : ''} · na KOPciuszku od ${datePl(me.memberSince)}</p></section>
  <div class="actions">
    <a class="btn coral" href="#/wystaw">＋ Wystaw ogłoszenie</a>
    <a class="btn ghost" href="#/ulubione">♥ Ulubione</a>
    <a class="btn ghost" href="#/czat">Czat</a>
    <a class="btn ghost" href="#/zamowienia">Zamówienia (${orders.length})</a>
    ${me.role === 'admin' ? '<a class="btn ghost" href="#/panel">Panel właściciela</a>' : ''}
    <button class="btn ghost" id="logoutBtnMine" type="button">Wyloguj</button>
  </div>
  <h2>Moje aktywne ogłoszenia (${mineListings.length})</h2>
  ${mineListings.length ? `<div class="grid">${mineListings.map(cardHtml).join('')}</div>`
    : '<p class="muted">Nie masz aktywnych ogłoszeń.</p>'}
  <section class="panel" style="margin-left:0">
    <h2>💸 Wypłaty za sprzedaż</h2>
    <div id="payoutsBox"><p class="muted">Sprawdzam status konta wypłat…</p></div>
  </section>
  <section class="panel" style="margin-left:0">
    <h2>Profil</h2><div id="profileMsg"></div>
    <form id="profileForm">
      <label>Nazwa użytkownika<input name="username" minlength="3" maxlength="30" value="${esc(me.username)}"></label>
      <label>Miasto<input name="city" maxlength="40" value="${esc(me.city || '')}"></label>
      <label>O mnie<textarea name="bio" rows="3" maxlength="300" placeholder="Kilka słów o Tobie…">${esc(me.bio || '')}</textarea></label>
      <p><button class="btn" type="submit">Zapisz profil</button></p>
    </form>
  </section>
  <section class="panel" style="margin-left:0">
    <h2>🚫 Zablokowani użytkownicy</h2>
    <div id="blocksBox"><p class="muted">Ładowanie…</p></div>
  </section>
  <section class="panel" style="margin-left:0">
    <h2>🗑 Usuń konto</h2>
    <p class="muted">Usunięcie konta jest <strong>nieodwracalne</strong>. Znikną: Twoje konto,
    ogłoszenia ze zdjęciami, ulubione i wiadomości czatu, a logowanie przestanie działać.
    Zamówienia zachowamy wyłącznie w formie zanonimizowanej (bez danych osobowych)
    ze względów księgowych. Szczegóły: <a href="https://kopciuszek.co.uk/usun-konto">kopciuszek.co.uk/usun-konto</a>.</p>
    <div id="deleteMsg"></div>
    <form id="deleteForm">
      <label>Hasło do konta (potwierdzenie)
        <input name="password" type="password" autocomplete="current-password" required>
      </label>
      ${me.role === 'admin' ? `<label>To konto właściciela — wpisz dodatkowo dokładnie swoją nazwę użytkownika (${esc(me.username)})
        <input name="confirmUsername" autocomplete="off" required>
      </label>` : ''}
      <p><button class="btn danger" type="submit">Usuń konto na zawsze</button></p>
    </form>
  </section>`;
  bindFavs(app);
  document.getElementById('logoutBtnMine').onclick = doLogout;
  initPayoutsBox();
  document.getElementById('profileForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const r = await api('/api/me', { method: 'PUT', body: { username: fd.get('username'), city: fd.get('city'), bio: fd.get('bio') } });
      me = r.user; localStorage.setItem('kop_user', JSON.stringify(me)); renderNav();
      document.getElementById('profileMsg').innerHTML = '<div class="okbox">Profil zapisany.</div>';
      toast('Profil zapisany.');
    } catch (err) { document.getElementById('profileMsg').innerHTML = errBox(err.message); }
  };
  initBlocksBox();
  document.getElementById('deleteForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (!confirm('Na pewno usunąć konto na zawsze?\n\nOgłoszenia, zdjęcia, ulubione i wiadomości znikną, a logowanie przestanie działać. Tej operacji nie da się cofnąć.')) return;
    try {
      const r = await api('/api/me', {
        method: 'DELETE',
        body: { password: fd.get('password'), confirmUsername: fd.get('confirmUsername') || undefined },
      });
      setAuth('', null);
      toast('🗑 ' + (r.message || 'Konto zostało usunięte.'));
      location.hash = '#/';
      route();
    } catch (err) {
      document.getElementById('deleteMsg').innerHTML = errBox(err.message);
    }
  };
}

async function initBlocksBox() {
  const box = document.getElementById('blocksBox');
  if (!box) return;
  let blocks;
  try { blocks = (await api('/api/blocks')).blocks; }
  catch (err) { box.innerHTML = errBox(err.message); return; }
  if (!blocks.length) {
    box.innerHTML = '<p class="muted">Nikogo nie zablokowałeś/zablokowałaś. Użytkownika zablokujesz przy jego ogłoszeniu albo w czacie.</p>';
    return;
  }
  box.innerHTML = `<div class="list">${blocks.map((b) => `
    <div class="rowitem"><div class="grow"><strong>${esc(b.username)}</strong>
      <div class="sub">zablokowano ${datePl(b.createdAt)}</div></div>
      <button class="btn small ghost" data-unblock="${esc(b.userId)}">Odblokuj</button></div>`).join('')}</div>`;
  box.querySelectorAll('[data-unblock]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api('/api/blocks/' + encodeURIComponent(btn.dataset.unblock), { method: 'DELETE' });
        toast('Odblokowano użytkownika.');
        initBlocksBox();
      } catch (err) { toast(err.message); }
    };
  });
}

/* ---------- Wypłaty Stripe Connect ---------- */
async function initPayoutsBox() {
  const box = document.getElementById('payoutsBox');
  if (!box) return;
  let st;
  try { st = await api('/api/connect/status'); }
  catch (err) { box.innerHTML = errBox(err.message); return; }
  const ready = st.connected && st.chargesEnabled && st.payoutsEnabled;
  box.innerHTML = `
    <p class="muted">Po sprzedaży KOPciuszek pobiera prowizję ${st.commissionPercent || 10}%.
    ${ready
      ? 'Twoja część trafia <strong>automatycznie</strong> na Twoje konto Stripe i dalej na konto bankowe.'
      : 'Bez podłączonego konta wypłatę przelewa Ci ręcznie właściciel KOPciuszka.'}</p>
    ${ready
      ? '<div class="okbox">✅ Konto wypłat Stripe aktywne — wypłaty automatyczne.</div>'
      : st.connected
        ? '<div class="err">⏳ Konto wypłat utworzone, ale Stripe czeka na dokończenie danych albo weryfikację. Kliknij poniżej, żeby dokończyć.</div>'
        : ''}
    ${ready ? '' : `<p><button class="btn coral" id="connectBtn">${st.connected ? 'Dokończ dane wypłat w Stripe' : 'Połącz konto wypłat Stripe'}</button></p>
    <p class="muted">Stripe poprosi o dane osobowe i konto bankowe (weryfikacja tożsamości). KOPciuszek nie widzi Twojego konta bankowego.</p>`}
    <div id="payoutsMsg"></div>`;
  const btn = document.getElementById('connectBtn');
  if (btn) btn.onclick = async () => {
    btn.disabled = true; btn.textContent = 'Przekierowanie do Stripe…';
    try {
      const r = await api('/api/connect/onboard', { method: 'POST', body: {} });
      location.href = r.url;
    } catch (err) {
      document.getElementById('payoutsMsg').innerHTML = errBox(err.message);
      btn.disabled = false; btn.textContent = 'Połącz konto wypłat Stripe';
    }
  };
}

async function viewPayoutsSuccess() {
  if (!requireLogin(location.hash)) return;
  loading();
  let st = null;
  try { st = await api('/api/connect/status'); } catch { /* pokażemy ogólny komunikat */ }
  const ready = st && st.connected && st.chargesEnabled && st.payoutsEnabled;
  app.innerHTML = `<section class="panel center"><h1>${ready ? '✅ Wypłaty automatyczne włączone!' : '💸 Konto wypłat Stripe'}</h1>
    <p>${ready
      ? 'Po każdej sprzedaży Twoja część (cena minus prowizja 10%) trafi automatycznie na Twoje konto bankowe przez Stripe.'
      : 'Stripe przyjął dane. Jeśli weryfikacja jeszcze trwa, status zaktualizuje się sam — sprawdź za chwilę w sekcji Wypłaty. Do tego czasu wypłaty robi ręcznie właściciel.'}</p>
    <p><a class="btn" href="#/moje">Moje konto</a> <a class="btn ghost" href="#/zamowienia">Zamówienia</a></p></section>`;
}

async function viewOrders() {
  if (!requireLogin(location.hash)) return;
  loading();
  try {
    const payCfg = await paymentsConfig();
    const { orders } = await api('/api/orders');
    const sorted = [...orders].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const statusLabel = (o) => ({
      oplacone: '✅ opłacone',
      oczekuje_platnosci: '⏳ oczekuje płatności' + (o.payment_due_at ? ' do ' + timePl(o.payment_due_at) : ''),
      niezaplacone: '❌ niezapłacone (termin minął)',
      oplacone_wymaga_zwrotu: '⚠ opłacone — wymaga zwrotu (rzecz sprzedana komu innemu)',
      testowe_oplacone: 'zakup testowy',
      aukcja_testowe_oplacone: o.buyer_id === me.id ? '🏆 wygrana aukcja (test)' : '🔨 sprzedaż z aukcji (test)',
    }[o.status] || o.status);
    app.innerHTML = `<section class="hero"><h1>Moje zamówienia</h1>
      <p>${payCfg.enabled
        ? 'Zakupy, sprzedaże i wygrane aukcje. Płatności obsługuje Stripe; przy sprzedaży z aktywnym kontem wypłat pieniądze trafiają do Ciebie automatycznie, bez konta przelewa je właściciel KOPciuszka.'
        : 'Zakupy, sprzedaże i wygrane aukcje testowe — prawdziwe płatności (Stripe) będą podpięte w kolejnym kroku.'}</p></section>
      <div id="ordersMsg"></div>` +
      (sorted.length ? `<div class="list">${sorted.map((o) => `
        <div class="rowitem"><div class="grow">
          <strong>${o.buyer_id === me.id ? 'Kupno' : 'Sprzedaż'}${o.listingTitle ? ' · ' + esc(o.listingTitle) : ''} · ${gbp(o.price_pence)}</strong>
          <div class="sub">${timePl(o.created_at)} · status: ${esc(statusLabel(o))} · prowizja KOPciuszka ${gbp(o.commission_pence)}${o.seller_id === me.id ? ' · do wypłaty ' + gbp(o.price_pence - o.commission_pence) + (o.payoutType === 'automatyczna' ? ' (automatycznie przez Stripe)' : ' (ręcznie od właściciela)') : ''}</div>
        </div>
        ${o.buyer_id === me.id && o.status === 'oczekuje_platnosci' && payCfg.enabled
          ? `<button class="btn small coral" data-pay="${o.id}">Zapłać kartą</button>` : ''}
        <a class="btn small ghost" href="#/ogloszenie/${o.listing_id}">Ogłoszenie</a></div>`).join('')}</div>`
      : '<div class="panel center"><p class="muted">Brak zamówień.</p></div>');
    app.querySelectorAll('[data-pay]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true; btn.textContent = 'Przekierowanie…';
        try { await startCheckout(btn.dataset.pay, btn); }
        catch (err) {
          document.getElementById('ordersMsg').innerHTML = errBox(err.message);
          btn.disabled = false; btn.textContent = 'Zapłać kartą';
        }
      };
    });
  } catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}</div>`; }
}

/* ---------- Powrót ze Stripe ---------- */
async function viewPaymentSuccess(params) {
  loading();
  const sessionId = params.get('session_id') || '';
  if (!me) {
    app.innerHTML = `<section class="panel center"><h1>💳 Płatność</h1>
      <p>Zaloguj się, żeby potwierdzić płatność i zobaczyć zamówienie.</p>
      <p><a class="btn" href="#/konto?next=${encodeURIComponent(location.hash)}">Zaloguj się</a></p></section>`;
    return;
  }
  try {
    const r = sessionId
      ? await api('/api/checkout/verify', { method: 'POST', body: { sessionId } })
      : null;
    if (r && r.paid) {
      app.innerHTML = `<section class="panel center"><h1>✅ Płatność przyjęta!</h1>
        <p>Zamówienie ${r.order.listingTitle ? '„' + esc(r.order.listingTitle) + '” ' : ''}za <strong>${gbp(r.order.price_pence)}</strong> jest opłacone.</p>
        <p class="muted">Ustal ze sprzedawcą wysyłkę albo odbiór na czacie.</p>
        <p><a class="btn" href="#/zamowienia">Moje zamówienia</a> <a class="btn ghost" href="#/czat">Czat</a></p></section>`;
    } else {
      app.innerHTML = `<section class="panel center"><h1>⏳ Płatność w trakcie potwierdzania</h1>
        <p>Stripe jeszcze potwierdza płatność. Odśwież tę stronę za chwilę albo sprawdź status w zamówieniach.</p>
        <p><a class="btn" href="#/zamowienia">Moje zamówienia</a></p></section>`;
    }
  } catch (err) {
    app.innerHTML = `<section class="panel center"><h1>💳 Płatność</h1>${errBox(err.message)}
      <p><a class="btn" href="#/zamowienia">Moje zamówienia</a></p></section>`;
  }
}
function viewPaymentCancelled(params) {
  const listingId = params.get('listingId');
  app.innerHTML = `<section class="panel center"><h1>Płatność anulowana</h1>
    <p class="muted">Nie pobrano żadnych pieniędzy. Możesz spróbować ponownie, gdy będziesz gotowy/gotowa.</p>
    <p>${listingId ? `<a class="btn" href="#/ogloszenie/${encodeURIComponent(listingId)}">Wróć do ogłoszenia</a> ` : ''}
    <a class="btn ghost" href="#/zamowienia">Moje zamówienia</a></p></section>`;
}

/* ---------- Sprzedawca ---------- */
async function viewSeller(username) {
  loading();
  try {
    const data = await api('/api/sellers/' + encodeURIComponent(username));
    const s = data.seller;
    app.innerHTML = `<section class="hero"><h1>${esc(s.username)}</h1>
      <p>${esc(s.city || '')}${s.memberSince ? ' · na KOPciuszku od ' + datePl(s.memberSince) : ''} · sprzedanych: ${data.soldCount}</p>
      ${s.bio ? `<p>${esc(s.bio)}</p>` : ''}</section>
      ${data.blocked ? '<div class="err">🚫 Zablokowałeś/zablokowałaś tego użytkownika — jego/jej ogłoszenia są ukryte. Blokadę cofniesz w Moje konto.</div>' : ''}
      ${s.id && (!me || me.id !== s.id) ? moderationHtml(data.blocked ? null : s.username) : ''}
      <h2>Ogłoszenia sprzedawcy (${data.listings.length})</h2>
      ${data.listings.length ? `<div class="grid">${data.listings.map(cardHtml).join('')}</div>` : '<p class="muted">Brak aktywnych ogłoszeń.</p>'}`;
    bindFavs(app);
    if (s.id && (!me || me.id !== s.id)) {
      bindModeration({
        targetType: 'user', targetId: s.id,
        blockUserId: data.blocked ? null : s.id, blockName: s.username,
        onBlocked: () => viewSeller(username),
      });
    }
  } catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}<p><a href="#/">← Wróć</a></p></div>`; }
}

/* ---------- Czat ---------- */
async function viewThreads() {
  if (!requireLogin(location.hash)) return;
  loading();
  try {
    const { threads } = await api('/api/threads');
    const sorted = [...threads].sort((a, b) =>
      String((b.lastMessage || {}).created_at || b.created_at).localeCompare(String((a.lastMessage || {}).created_at || a.created_at)));
    app.innerHTML = `<section class="hero"><h1>Czat</h1><p>Rozmowy o ogłoszeniach.</p></section>` +
      (sorted.length ? `<div class="list">${sorted.map((t) => `
        <a class="rowitem" href="#/czat/${t.id}"><div class="grow">
          <strong>${esc(t.listingTitle || 'Ogłoszenie')}</strong>
          <div class="sub">${t.lastMessage ? esc(t.lastMessage.body) : 'Brak wiadomości — napisz pierwszą!'}</div>
        </div><span class="meta">${t.lastMessage ? timePl(t.lastMessage.created_at) : ''}</span></a>`).join('')}</div>`
      : '<div class="panel center"><p class="muted">Brak rozmów. Wejdź w ogłoszenie i kliknij „Napisz do sprzedawcy”.</p></div>');
  } catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}</div>`; }
}

async function viewThread(id) {
  if (!requireLogin(location.hash)) return;
  loading();
  let data;
  try { data = await api('/api/threads/' + encodeURIComponent(id) + '/messages'); }
  catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}<p><a href="#/czat">← Wszystkie rozmowy</a></p></div>`; return; }
  const renderMsgs = (messages) => messages.length
    ? messages.map((m) => `<div class="msg ${m.sender_id === me.id ? 'mine' : ''}">${esc(m.body).replace(/\n/g, '<br>')}<small>${timePl(m.created_at)}</small></div>`).join('')
    : '<p class="muted center">Brak wiadomości. Przywitaj się! 👋</p>';
  const other = data.otherUser || { id: null, username: '' };
  app.innerHTML = `
  <section class="panel wide">
    <p><a href="#/czat">← Wszystkie rozmowy</a> · <a href="#/ogloszenie/${data.thread.listing_id}">Zobacz ogłoszenie</a></p>
    <h2>Rozmowa z ${esc(other.username)}${data.listingTitle ? ' · ' + esc(data.listingTitle) : ''}</h2>
    ${data.blocked ? '<div class="err">🚫 Blokada jest aktywna — nie możecie do siebie pisać. Blokadę cofniesz w Moje konto.</div>' : ''}
    ${other.id ? moderationHtml(other.username) : ''}
    <div class="chatbox" id="chatbox">${renderMsgs(data.messages)}</div>
    <div id="chatMsg"></div>
    <form class="chatform" id="chatForm">
      <input name="body" placeholder="Napisz wiadomość…" maxlength="2000" autocomplete="off" required>
      <button class="btn" type="submit">Wyślij</button>
    </form>
  </section>`;
  const box = document.getElementById('chatbox');
  box.scrollTop = box.scrollHeight;
  if (other.id) {
    bindModeration({
      targetType: 'thread', targetId: data.thread.id,
      blockUserId: other.id, blockName: other.username,
      onBlocked: () => viewThread(id),
    });
  }
  const refresh = async () => {
    try {
      const fresh = await api('/api/threads/' + encodeURIComponent(id) + '/messages');
      const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      box.innerHTML = renderMsgs(fresh.messages);
      if (atBottom) box.scrollTop = box.scrollHeight;
    } catch { /* cicho — kolejna próba za chwilę */ }
  };
  chatTimer = setInterval(refresh, 8000);
  document.getElementById('chatForm').onsubmit = async (e) => {
    e.preventDefault();
    const input = e.target.body;
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    try {
      await api('/api/threads/' + encodeURIComponent(id) + '/messages', { method: 'POST', body: { body: text } });
      await refresh(); box.scrollTop = box.scrollHeight;
    } catch (err) {
      document.getElementById('chatMsg').innerHTML = errBox(err.message);
      input.value = text;
    }
  };
}

/* ---------- Prawdziwe paczki UK -> Polska (Parcel2Go) ---------- */
const PARCEL_STATUS_PL = {
  oczekuje_platnosci: '⏳ oczekuje płatności',
  oplacona: '💳 opłacona — kupujemy etykietę',
  etykieta_gotowa: '🏷️ etykieta gotowa',
  blad_rezerwacji: '⚠ problem z etykietą — skontaktuj się z obsługą',
};
const TRACKING_STAGE_PL = {
  OrderPlaced: 'zamówienie złożone', DroppedOff: 'nadana w punkcie',
  Collected: 'odebrana przez kuriera', InTransit: 'w drodze',
  AtDepot: 'w sortowni', DeliveryScheduled: 'doręczenie zaplanowane',
  Delivered: 'doręczona ✅', MajorError: 'problem z dostawą ⚠',
};
function parcelCardHtml(p) {
  return `<article class="carrier">
    <div class="carrier-head"><strong>${esc(p.serviceName || p.serviceSlug)}</strong>
      <span class="price">${gbp(p.totalPence)}</span></div>
    <div class="meta">${esc(PARCEL_STATUS_PL[p.status] || p.status)}
      ${p.trackingStage ? ' · ' + esc(TRACKING_STAGE_PL[p.trackingStage] || p.trackingStage) : ''}
      ${p.collectionDate ? ' · nadanie: ' + esc(p.collectionDate) : ''}</div>
    <div class="meta">Do: ${esc(p.recipient.name || '')}, ${esc(p.recipient.town || '')} ${esc(p.recipient.postcode || '')}</div>
    ${p.errorMessage ? `<div class="warnbox">${esc(p.errorMessage)}</div>` : ''}
    ${p.labelUrl ? `<p><a class="btn" href="${esc(p.labelUrl)}" target="_blank" rel="noopener">🏷️ Pobierz etykietę PDF</a></p>` : ''}
  </article>`;
}
async function initRealParcel() {
  const box = document.getElementById('realParcel');
  if (!box) return;
  let cfg;
  try { cfg = await api('/api/parcels/config'); } catch { return; }
  if (!cfg.enabled) return; // wyłączone: zostaje sam asystent z cenami przykładowymi
  const warn = document.getElementById('parcelExampleWarn');
  if (warn) warn.innerHTML = 'ℹ Prawdziwe paczki UK → Polska są włączone: ceny poniżej są prawdziwe (Parcel2Go + opłata serwisowa '
    + gbp(cfg.markupPence) + '), płatność kartą Stripe, etykieta PDF po zapłacie. '
    + 'Ceny w asystencie AI niżej nadal są przykładowe. Podatki celne w Polsce może zapłacić odbiorca.';
  box.innerHTML = `
  <section class="panel wide" style="margin-left:0">
    <h2>🚚 Wyślij prawdziwą paczkę UK → Polska</h2>
    <div id="realParcelMsg"></div>
    <form id="realParcelForm">
      <div class="row3">
        <label>Kod pocztowy nadawcy (UK) *<input name="fromPostcode" required maxlength="12" placeholder="np. RG12 7BD"></label>
        <label>Kod pocztowy odbiorcy (PL) *<input name="toPostcode" required maxlength="12" placeholder="np. 89-500"></label>
        <label>Powód wysyłki
          <select name="exportReason">
            <option value="prezent">🎁 Prezent</option>
            <option value="sprzedaz">🛍️ Sprzedaż</option>
            <option value="dokumenty">📄 Dokumenty</option>
          </select></label>
      </div>
      <div class="row3">
        <label>Waga (kg) *<input name="weightKg" type="number" required min="0.1" max="100" step="0.1"></label>
        <label>Wartość zawartości (£) *<input name="valueGbp" type="number" required min="0.01" step="0.01"></label>
      </div>
      <div class="row3">
        <label>Długość (cm) *<input name="lengthCm" type="number" required min="1" max="300"></label>
        <label>Szerokość (cm) *<input name="widthCm" type="number" required min="1" max="300"></label>
        <label>Wysokość (cm) *<input name="heightCm" type="number" required min="1" max="300"></label>
      </div>
      <p><button class="btn coral" type="submit" id="quoteBtn" style="width:100%">Pokaż prawdziwe ceny</button></p>
    </form>
    <div id="quoteResult"></div>
    <div id="myParcels"></div>
  </section>`;
  const msg = document.getElementById('realParcelMsg');
  const loadMine = async () => {
    if (!me) return;
    try {
      const r = await api('/api/parcels');
      if (r.parcels && r.parcels.length) {
        document.getElementById('myParcels').innerHTML =
          '<h3>📦 Moje paczki</h3><div class="carriers">' + r.parcels.map(parcelCardHtml).join('') + '</div>';
      }
    } catch { /* lista opcjonalna */ }
  };
  loadMine();
  let lastQuote = null;
  document.getElementById('realParcelForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const num = (k) => Number(String(fd.get(k) || '').replace(',', '.'));
    const body = {
      fromPostcode: String(fd.get('fromPostcode') || '').trim(),
      toPostcode: String(fd.get('toPostcode') || '').trim(),
      exportReason: fd.get('exportReason'),
      weightKg: num('weightKg'), valueGbp: num('valueGbp'),
      lengthCm: num('lengthCm'), widthCm: num('widthCm'), heightCm: num('heightCm'),
    };
    const btn = document.getElementById('quoteBtn');
    btn.disabled = true; btn.textContent = 'Pobieram ceny Parcel2Go…';
    msg.innerHTML = '';
    try {
      const r = await api('/api/parcels/quote', { method: 'POST', body });
      lastQuote = { body, services: r.services || [] };
      const box2 = document.getElementById('quoteResult');
      if (!lastQuote.services.length) {
        box2.innerHTML = '<div class="warnbox">Brak usług dla tej paczki. Sprawdź wagę, wymiary i kody pocztowe.</div>';
        return;
      }
      box2.innerHTML = '<h3>Wybierz usługę (cena z opłatą serwisową)</h3><div class="carriers">'
        + lastQuote.services.map((s, i) => `<article class="carrier">
            <div class="carrier-head"><strong>${esc(s.name)}</strong><span class="price">${gbp(s.totalPence)}</span></div>
            <div class="meta">${esc(s.courierName)}${s.collectionType ? ' · nadanie: ' + esc(s.collectionType) : ''}
              ${s.estimatedDeliveryDate ? ' · dostawa ok. ' + esc(s.estimatedDeliveryDate) : ''}</div>
            <p><button type="button" class="btn" data-service="${i}">Wybieram tę usługę</button></p>
          </article>`).join('') + '</div><div id="orderFormBox"></div>';
      box2.querySelectorAll('[data-service]').forEach((b) => {
        b.onclick = () => showParcelOrderForm(lastQuote, lastQuote.services[Number(b.dataset.service)], msg);
      });
      box2.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { msg.innerHTML = errBox(err.message); }
    finally { btn.disabled = false; btn.textContent = 'Pokaż prawdziwe ceny'; }
  };
}
function addressFields(prefix, title) {
  return `<h3>${title}</h3>
  <div class="row3">
    <label>Imię i nazwisko *<input name="${prefix}Name" required maxlength="80"></label>
    <label>Email *<input name="${prefix}Email" type="email" required maxlength="120"></label>
    <label>Telefon *<input name="${prefix}Phone" required maxlength="30"></label>
  </div>
  <div class="row3">
    <label>Numer domu/mieszkania *<input name="${prefix}Property" required maxlength="40"></label>
    <label>Ulica *<input name="${prefix}Street" required maxlength="100"></label>
    <label>Miasto *<input name="${prefix}Town" required maxlength="60"></label>
  </div>
  <div class="row3">
    <label>Kod pocztowy *<input name="${prefix}Postcode" required maxlength="12"></label>
    <label>Powiat/województwo<input name="${prefix}County" maxlength="60"></label>
  </div>`;
}
function showParcelOrderForm(quote, service, msg) {
  const box = document.getElementById('orderFormBox');
  if (!me) {
    box.innerHTML = `<div class="warnbox">Zaloguj się, żeby zamówić paczkę.
      <p><a class="btn" href="#/konto?next=${encodeURIComponent('#/paczka')}">Zaloguj się</a></p></div>`;
    return;
  }
  box.innerHTML = `
  <form id="parcelOrderForm">
    <h3>Dane do etykiety: ${esc(service.name)} — ${gbp(service.totalPence)}</h3>
    ${addressFields('sender', '🇬🇧 Nadawca (UK)')}
    ${addressFields('recipient', '🇵🇱 Odbiorca (Polska)')}
    <h3>🛃 Deklaracja celna</h3>
    <label>Zawartość po angielsku *<input name="contentsDescription" required maxlength="200" placeholder="np. used clothes"></label>
    <div class="row3">
      <label>Ilość sztuk<input name="contentsQuantity" type="number" min="1" max="100" value="1"></label>
      <label>Kod taryfowy HS (opcjonalnie)<input name="tariffCode" maxlength="12" placeholder="np. 630900"></label>
      <label>Kraj pochodzenia<input name="originCountry" maxlength="3" value="GBR"></label>
    </div>
    ${service.itemSkuRequired ? '<label>Kod produktu ItemSku *<input name="itemSku" required maxlength="64"></label>' : ''}
    ${service.manufacturerIdRequired ? '<label>Kod producenta ManufacturerId *<input name="manufacturerId" required maxlength="32"></label>' : ''}
    ${service.barcodeRequired ? '<label>Kod kreskowy Barcode *<input name="barcode" required maxlength="32"></label>' : ''}
    <label>Data nadania<input name="collectionDate" type="date" value="${esc(service.collectionDate || '')}"></label>
    <p class="muted">Płacisz kartą przez Stripe ${gbp(service.totalPence)} (etykieta ${gbp(service.labelPricePence)} + opłata serwisowa ${gbp(service.markupPence)}).
    Etykietę PDF kupimy dopiero po zapłacie. Podatki celne w Polsce może zapłacić odbiorca.</p>
    <p><button class="btn coral" type="submit" id="parcelPayBtn" style="width:100%">Zapłać kartą ${gbp(service.totalPence)}</button></p>
  </form>`;
  const form = document.getElementById('parcelOrderForm');
  form.senderPostcode.value = quote.body.fromPostcode;
  form.recipientPostcode.value = quote.body.toPostcode;
  if (me.email) form.senderEmail.value = me.email;
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const addr = (prefix) => ({
      name: String(fd.get(prefix + 'Name') || '').trim(),
      email: String(fd.get(prefix + 'Email') || '').trim(),
      phone: String(fd.get(prefix + 'Phone') || '').trim(),
      property: String(fd.get(prefix + 'Property') || '').trim(),
      street: String(fd.get(prefix + 'Street') || '').trim(),
      town: String(fd.get(prefix + 'Town') || '').trim(),
      county: String(fd.get(prefix + 'County') || '').trim(),
      postcode: String(fd.get(prefix + 'Postcode') || '').trim(),
    });
    const btn = document.getElementById('parcelPayBtn');
    btn.disabled = true; btn.textContent = 'Przekierowuję do Stripe…';
    try {
      const r = await api('/api/parcels/order', {
        method: 'POST',
        body: {
          ...quote.body,
          serviceSlug: service.slug,
          collectionDate: String(fd.get('collectionDate') || ''),
          sender: addr('sender'), recipient: addr('recipient'),
          contents: {
            description: String(fd.get('contentsDescription') || '').trim(),
            quantity: Number(fd.get('contentsQuantity') || 1),
            tariffCode: String(fd.get('tariffCode') || '').trim(),
            originCountry: String(fd.get('originCountry') || 'GBR').trim().toUpperCase(),
            itemSku: String(fd.get('itemSku') || '').trim(),
            manufacturerId: String(fd.get('manufacturerId') || '').trim(),
            barcode: String(fd.get('barcode') || '').trim(),
          },
        },
      });
      location.href = r.checkoutUrl;
    } catch (err) {
      msg.innerHTML = errBox(err.message);
      btn.disabled = false; btn.textContent = 'Zapłać kartą ' + gbp(service.totalPence);
      window.scrollTo(0, 0);
    }
  };
}
async function viewParcelSuccess(params) {
  loading();
  const sessionId = params.get('session_id') || '';
  if (!me) {
    app.innerHTML = `<section class="panel center"><h1>📦 Paczka</h1>
      <p>Zaloguj się, żeby potwierdzić płatność i pobrać etykietę.</p>
      <p><a class="btn" href="#/konto?next=${encodeURIComponent(location.hash)}">Zaloguj się</a></p></section>`;
    return;
  }
  try {
    const r = sessionId ? await api('/api/parcels/verify', { method: 'POST', body: { sessionId } }) : null;
    if (r && r.parcel && r.parcel.status === 'etykieta_gotowa') {
      app.innerHTML = `<section class="panel center"><h1>✅ Paczka opłacona, etykieta gotowa!</h1>
        <div class="carriers" style="text-align:left">${parcelCardHtml(r.parcel)}</div>
        <p class="muted">Wydrukuj etykietę, naklej na paczkę i nadaj ją w punkcie albo przekaż kurierowi — zależnie od wybranej usługi.</p>
        <p><a class="btn" href="#/paczka">Moje paczki</a></p></section>`;
    } else if (r && r.paid) {
      app.innerHTML = `<section class="panel center"><h1>💳 Płatność przyjęta</h1>
        <p>${esc(r.parcel.errorMessage || 'Kupujemy etykietę — odśwież tę stronę za chwilę albo sprawdź „Moje paczki”.')}</p>
        <p><a class="btn" href="#/paczka">Moje paczki</a></p></section>`;
    } else {
      app.innerHTML = `<section class="panel center"><h1>⏳ Płatność w trakcie potwierdzania</h1>
        <p>Stripe jeszcze potwierdza płatność. Odśwież tę stronę za chwilę.</p>
        <p><a class="btn" href="#/paczka">Moje paczki</a></p></section>`;
    }
  } catch (err) {
    app.innerHTML = `<section class="panel center"><h1>📦 Paczka</h1>${errBox(err.message)}
      <p><a class="btn" href="#/paczka">Moje paczki</a></p></section>`;
  }
}

/* ---------- Wyślij paczkę: asystent AI ---------- */
function viewParcel() {
  app.innerHTML = `
  <section class="hero">
    <h1>📦 Wyślij paczkę — asystent AI</h1>
    <p>Opisz, co wysyłasz między UK a Polską, a asystent podpowie, jak zapakować, na co uważać przy odprawie celnej i ile mniej więcej kosztuje wysyłka.</p>
  </section>
  <div class="warnbox" id="parcelExampleWarn">ℹ Asystent tylko doradza. Ceny przewoźników są <strong>przykładowe</strong> — prawdziwe ceny i etykiety pojawią się po podpisaniu umowy z przewoźnikiem. Nic tu nie zamawiasz i za nic nie płacisz. Sprzedając ubrania na KOPciuszku, na razie nadajesz paczkę sam/sama: na poczcie z kartką z adresem i znaczkami albo etykietą kurierską za niewielką opłatę, a koszt wysyłki ustalasz z kupującym. Etykiety prosto w aplikacji będą dostępne wkrótce.</div>
  <div id="realParcel"></div>
  <section class="panel wide" style="margin-left:0">
    <div id="parcelMsg"></div>
    <form id="parcelForm">
      <label>Co jest w paczce? *
        <textarea name="description" rows="3" required maxlength="500"
          placeholder="np. 2 bluzy, buty sportowe i książka dla mamy"></textarea></label>
      <label>Kierunek *
        <select name="direction">
          <option value="uk_pl">🇬🇧 UK → 🇵🇱 Polska</option>
          <option value="pl_uk">🇵🇱 Polska → 🇬🇧 UK</option>
        </select></label>
      <div class="row3">
        <label>Waga (kg) *<input name="weightKg" type="number" required min="0.1" max="100" step="0.1" placeholder="np. 3"></label>
        <label>Wartość zawartości (£)<input name="valueGbp" type="number" min="0" step="0.01" placeholder="opcjonalnie"></label>
      </div>
      <div class="row3">
        <label>Długość (cm) *<input name="lengthCm" type="number" required min="1" max="300" step="1" placeholder="np. 40"></label>
        <label>Szerokość (cm) *<input name="widthCm" type="number" required min="1" max="300" step="1" placeholder="np. 30"></label>
        <label>Wysokość (cm) *<input name="heightCm" type="number" required min="1" max="300" step="1" placeholder="np. 20"></label>
      </div>
      <p><button class="btn coral" type="submit" id="parcelBtn" style="width:100%">Zapytaj asystenta 🤖</button></p>
    </form>
    <div id="parcelResult"></div>
  </section>
  <section class="panel wide" style="margin-left:0">
    <h2>💬 Zapytaj asystenta o wysyłkę</h2>
    <div class="chips">
      <button type="button" class="chip" data-q="Czy mogę wysłać powerbank?">Czy mogę wysłać powerbank?</button>
      <button type="button" class="chip" data-q="Czy odbiorca zapłaci cło?">Czy odbiorca zapłaci cło?</button>
      <button type="button" class="chip" data-q="Jak zapakować szkło?">Jak zapakować szkło?</button>
    </div>
    <div class="chatbox assistant-chat" id="assistantChat">
      <div class="msg">Cześć! 👋 Zapytaj mnie o wysyłkę paczki między UK a Polską — np. co wolno wysłać, jak zapakować albo jak działa odprawa celna.</div>
    </div>
    <div id="assistantMsg"></div>
    <form class="chatform" id="assistantForm">
      <input name="question" placeholder="Twoje pytanie…" maxlength="500" autocomplete="off" required>
      <button class="btn" type="submit" id="assistantBtn">Wyślij</button>
    </form>
  </section>`;

  const kg = (v) => v == null || isNaN(Number(v)) ? '—'
    : String(Math.round(Number(v) * 100) / 100).replace('.', ',') + ' kg';
  const listHtml = (items) => Array.isArray(items) && items.length
    ? `<ul class="plainlist">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  const daysText = (d) => d == null || d === '' ? ''
    : (typeof d === 'number' ? d + (d === 1 ? ' dzień' : ' dni') : String(d));

  document.getElementById('parcelForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const num = (k) => Number(String(fd.get(k) || '').replace(',', '.'));
    const body = {
      description: String(fd.get('description') || '').trim(),
      direction: fd.get('direction'),
      weightKg: num('weightKg'),
      lengthCm: num('lengthCm'), widthCm: num('widthCm'), heightCm: num('heightCm'),
    };
    if (String(fd.get('valueGbp') || '').trim()) body.valueGbp = num('valueGbp');
    const btn = document.getElementById('parcelBtn');
    const result = document.getElementById('parcelResult');
    document.getElementById('parcelMsg').innerHTML = '';
    btn.disabled = true; btn.textContent = 'Asystent analizuje paczkę… 🤖';
    result.innerHTML = '<p class="muted center pad">Chwila — sprawdzam zawartość, wagę i przewoźników…</p>';
    try {
      const r = await api('/api/parcel-assistant', { method: 'POST', body });
      const carriers = Array.isArray(r.carriers) ? r.carriers : [];
      result.innerHTML = `
      <hr class="sep">
      <h2>🤖 Rada asystenta</h2>
      ${r.summary ? `<div class="okbox">${esc(r.summary)}</div>` : ''}
      ${Array.isArray(r.detected) && r.detected.length
        ? `<p>${r.detected.map((d) => `<span class="badge detected">${esc(d)}</span>`).join(' ')}</p>` : ''}
      ${Array.isArray(r.warnings) && r.warnings.length
        ? `<div class="warnbox"><strong>⚠ Uwaga:</strong>${listHtml(r.warnings)}</div>` : ''}
      <div class="stats">
        <div class="stat"><b>${kg(r.volumetricWeightKg)}</b>waga objętościowa</div>
        <div class="stat"><b>${kg(r.chargeableWeightKg)}</b>waga rozliczeniowa</div>
      </div>
      <div class="parcel-cols">
        ${Array.isArray(r.packing) && r.packing.length
          ? `<div><h3>📦 Jak zapakować</h3>${listHtml(r.packing)}</div>` : ''}
        ${Array.isArray(r.customs) && r.customs.length
          ? `<div><h3>🛃 Odprawa celna</h3>${listHtml(r.customs)}</div>` : ''}
      </div>
      ${carriers.length ? `<h3>🚚 Przewoźnicy (ceny przykładowe)</h3>
      <div class="carriers">${carriers.map((c) => `
        <article class="carrier">
          <div class="carrier-head"><strong>${esc(c.name)}</strong>
            <span class="price">${c.examplePriceGbp != null ? '£' + Number(c.examplePriceGbp).toFixed(2).replace('.', ',') : '—'}</span></div>
          <div class="meta">cena przykładowa${daysText(c.days) ? ' · czas dostawy: ' + esc(daysText(c.days)) : ''}</div>
          ${c.note ? `<p class="carrier-note">${esc(c.note)}</p>` : ''}
          ${Array.isArray(c.tags) && c.tags.length
            ? `<p>${c.tags.map((t) => `<span class="badge tag">${esc(t)}</span>`).join(' ')}</p>` : ''}
        </article>`).join('')}</div>` : ''}
      ${r.disclaimer ? `<div class="warnbox">ℹ ${esc(r.disclaimer)}</div>` : ''}`;
      result.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      result.innerHTML = '';
      document.getElementById('parcelMsg').innerHTML = errBox(err.message);
      window.scrollTo(0, 0);
    } finally {
      btn.disabled = false; btn.textContent = 'Zapytaj asystenta 🤖';
    }
  };

  /* Czat z asystentem (historia tylko w tym widoku) */
  const chatBox = document.getElementById('assistantChat');
  const history = [];
  let asking = false;
  const renderChat = () => {
    chatBox.innerHTML = history.map((m) =>
      `<div class="msg ${m.role === 'user' ? 'mine' : ''}">${esc(m.text).replace(/\n/g, '<br>')}</div>`).join('');
    chatBox.scrollTop = chatBox.scrollHeight;
  };
  const ask = async (question) => {
    const q = String(question || '').trim();
    if (!q || asking) return;
    asking = true;
    document.getElementById('assistantBtn').disabled = true;
    history.push({ role: 'user', text: q }, { role: 'assistant', text: 'Myślę… 🤖' });
    renderChat();
    try {
      const r = await api('/api/parcel-assistant/ask', { method: 'POST', body: { question: q } });
      history[history.length - 1].text = r.answer || 'Przepraszam, nie mam odpowiedzi na to pytanie.';
    } catch (err) {
      history[history.length - 1].text = '⚠ ' + err.message;
    } finally {
      asking = false;
      const b = document.getElementById('assistantBtn');
      if (b) b.disabled = false;
      renderChat();
    }
  };
  document.getElementById('assistantForm').onsubmit = (e) => {
    e.preventDefault();
    const input = e.target.question;
    const q = input.value;
    input.value = '';
    ask(q);
  };
  app.querySelectorAll('[data-q]').forEach((b) => { b.onclick = () => ask(b.dataset.q); });
  initRealParcel();
}

/* ---------- Panel właściciela ---------- */
async function viewAdmin() {
  if (!requireLogin(location.hash)) return;
  if (me.role !== 'admin') { app.innerHTML = '<div class="panel"><div class="err">Panel właściciela jest tylko dla administratora.</div></div>'; return; }
  loading();
  try {
    const [ov, users, listings, adminOrders, adminReports] = await Promise.all([
      api('/api/admin/overview'), api('/api/admin/users'), api('/api/listings?sort=newest'),
      api('/api/admin/orders').catch(() => ({ orders: [] })),
      api('/api/admin/reports').catch((err) => ({ reports: [], error: err.message })),
    ]);
    app.innerHTML = `
    <section class="hero"><h1>Panel właściciela</h1><p>Witaj, ${esc(me.username)}. Tu widzisz wszystkich użytkowników i ogłoszenia. Płatności Stripe: ${ov.paymentsEnabled ? (ov.paymentsMode === 'live' ? 'LIVE (prawdziwe pieniądze)' : 'tryb testowy') : 'niepodpięte (zamówienia testowe)'}.</p></section>
    <div class="stats">
      <div class="stat"><b>${ov.users}</b>użytkowników</div>
      <div class="stat"><b>${ov.listingsActive}</b>aktywnych ogłoszeń</div>
      <div class="stat"><b>${ov.listingsDemo}</b>ogłoszeń przykładowych</div>
      <div class="stat"><b>${ov.orders}</b>zamówień</div>
      <div class="stat"><b>${ov.ordersPaid || 0}</b>opłaconych</div>
      <div class="stat"><b>${ov.ordersPending || 0}</b>oczekuje płatności</div>
      <div class="stat"><b>${gbp(ov.turnoverPence)}</b>obrót (opłacone)</div>
      <div class="stat"><b>${gbp(ov.commissionPence)}</b>prowizja 10%</div>
      <div class="stat"><b>${gbp(ov.payoutDuePence || 0)}</b>do wypłaty sprzedawcom (ręcznie)</div>
      <div class="stat"><b>${gbp(ov.payoutAutomaticPence || 0)}</b>wypłacone automatycznie (Connect)</div>
      <div class="stat"><b>${ov.reportsNew == null ? '—' : ov.reportsNew}</b>nowych zgłoszeń ⚠</div>
    </div>
    <div id="adminMsg"></div>
    ${ov.listingsDemo ? '<p><button class="btn ghost" id="removeDemo">Usuń ogłoszenia przykładowe</button></p>' : ''}
    <h2>⚠ Zgłoszenia (${adminReports.reports.length})</h2>
    ${adminReports.error ? errBox(adminReports.error) : ''}
    ${adminReports.reports.length ? `<div class="list">${adminReports.reports.map((rep) => `
      <div class="rowitem"><div class="grow">
        <strong>${rep.status === 'nowe' ? '🆕' : '✅'} ${esc(REPORT_REASONS[rep.reason] || rep.reason)}</strong>
        <div class="sub">${timePl(rep.createdAt)} · zgłosił(a): ${esc(rep.reporterName)} · dotyczy: ${esc(rep.targetUserName || '—')}${rep.listingTitle ? ' · ogłoszenie: ' + esc(rep.listingTitle) : ''} · status: ${esc(rep.status)}</div>
        ${rep.description ? `<div>${esc(rep.description)}</div>` : ''}
      </div>
      ${rep.listingId ? `<a class="btn small ghost" href="#/ogloszenie/${rep.listingId}">Ogłoszenie</a>
      <button class="btn small danger" data-report-del-listing="${rep.listingId}">Usuń ogłoszenie</button>` : ''}
      <button class="btn small ${rep.status === 'nowe' ? 'coral' : 'ghost'}" data-report-status="${rep.id}" data-next="${rep.status === 'nowe' ? 'zalatwione' : 'nowe'}">${rep.status === 'nowe' ? 'Oznacz załatwione' : 'Oznacz nowe'}</button>
      </div>`).join('')}</div>`
      : '<p class="muted">Brak zgłoszeń. 🎉</p>'}
    <h2>Użytkownicy (${users.users.length})</h2>
    <div class="panel wide" style="margin-left:0;overflow-x:auto"><table>
      <tr><th>Nazwa</th><th>Email</th><th>Miasto</th><th>Rola</th><th>Wypłaty</th><th>Od</th></tr>
      ${users.users.map((u) => `<tr><td><a href="#/sprzedawca/${encodeURIComponent(u.username)}">${esc(u.username)}</a></td>
        <td>${esc(u.email)}</td><td>${esc(u.city || '')}</td><td>${esc(u.role)}</td>
        <td>${u.connectReady ? '✅ automatyczne' : u.connectConnected ? '⏳ w trakcie' : 'ręczne'}</td>
        <td>${datePl(u.memberSince)}</td></tr>`).join('')}
    </table></div>
    <h2>Zamówienia (${adminOrders.orders.length})</h2>
    <div class="panel wide" style="margin-left:0;overflow-x:auto"><table>
      <tr><th>Data</th><th>Ogłoszenie</th><th>Kupujący</th><th>Sprzedawca</th><th>Cena</th><th>Prowizja</th><th>Status</th><th>Wypłata</th></tr>
      ${adminOrders.orders.map((o) => `<tr><td>${datePl(o.created_at)}</td>
        <td>${esc(o.listingTitle || '')}</td><td>${esc(o.buyerName || '')}</td><td>${esc(o.sellerName || '')}</td>
        <td>${gbp(o.price_pence)}</td><td>${gbp(o.commission_pence)}</td><td>${esc(o.status)}</td>
        <td>${o.payoutType === 'automatyczna' ? '✅ automatyczna' : 'ręczna'}</td></tr>`).join('')}
    </table></div>
    <h2>Aktywne ogłoszenia (${listings.listings.length})</h2>
    ${listings.listings.length ? `<div class="grid">${listings.listings.map(cardHtml).join('')}</div>` : '<p class="muted">Brak ogłoszeń.</p>'}`;
    bindFavs(app);
    app.querySelectorAll('[data-report-status]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api('/api/admin/reports/' + encodeURIComponent(btn.dataset.reportStatus),
            { method: 'PUT', body: { status: btn.dataset.next } });
          toast('Zgłoszenie zaktualizowane.');
          route();
        } catch (err) { document.getElementById('adminMsg').innerHTML = errBox(err.message); }
      };
    });
    app.querySelectorAll('[data-report-del-listing]').forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm('Usunąć zgłoszone ogłoszenie na zawsze?')) return;
        try {
          await api('/api/admin/listings/' + encodeURIComponent(btn.dataset.reportDelListing), { method: 'DELETE' });
          toast('Ogłoszenie usunięte.');
          route();
        } catch (err) { document.getElementById('adminMsg').innerHTML = errBox(err.message); }
      };
    });
    const rd = document.getElementById('removeDemo');
    if (rd) rd.onclick = async () => {
      if (!confirm('Usunąć wszystkie ogłoszenia przykładowe?')) return;
      try {
        const r = await api('/api/admin/remove-demo', { method: 'POST', body: {} });
        toast('Usunięto ogłoszeń przykładowych: ' + r.removed);
        route();
      } catch (err) { document.getElementById('adminMsg').innerHTML = errBox(err.message); }
    };
  } catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}</div>`; }
}

/* ---------- Router ---------- */
function route() {
  if (chatTimer) { clearInterval(chatTimer); chatTimer = null; }
  if (auctionTimer) { clearInterval(auctionTimer); auctionTimer = null; }
  renderNav();
  const hash = location.hash || '#/';
  const [path, query] = hash.slice(1).split('?');
  const params = new URLSearchParams(query || '');
  const parts = path.split('/').filter(Boolean);
  window.scrollTo(0, 0);
  if (parts.length === 0) return viewHome(params);
  if (parts[0] === 'ogloszenie' && parts[1]) return viewListing(parts[1]);
  if (parts[0] === 'konto') return viewAuth(params);
  if (parts[0] === 'wystaw') return viewSell(null);
  if (parts[0] === 'edytuj' && parts[1]) return viewSell(parts[1]);
  if (parts[0] === 'ulubione') return viewFavourites();
  if (parts[0] === 'moje') return viewMine();
  if (parts[0] === 'zamowienia') return viewOrders();
  if (parts[0] === 'platnosc' && parts[1] === 'sukces') return viewPaymentSuccess(params);
  if (parts[0] === 'platnosc' && parts[1] === 'anulowana') return viewPaymentCancelled(params);
  if (parts[0] === 'wyplaty' && parts[1] === 'sukces') return viewPayoutsSuccess();
  if (parts[0] === 'sprzedawca' && parts[1]) return viewSeller(decodeURIComponent(parts[1]));
  if (parts[0] === 'czat' && parts[1]) return viewThread(parts[1]);
  if (parts[0] === 'czat') return viewThreads();
  if (parts[0] === 'paczka' && parts[1] === 'sukces') return viewParcelSuccess(params);
  if (parts[0] === 'paczka') return viewParcel();
  if (parts[0] === 'panel') return viewAdmin();
  app.innerHTML = '<div class="panel center"><h1>Nie ma takiej strony</h1><p><a class="btn" href="#/">Wróć do ogłoszeń</a></p></div>';
}
window.addEventListener('hashchange', route);

/* Start: odśwież profil, jeśli token jeszcze działa. */
(async () => {
  if (token) {
    try { me = (await api('/api/me')).user; localStorage.setItem('kop_user', JSON.stringify(me)); }
    catch { /* api() wyczyściło sesję przy 401 */ }
  }
  route();
})();
