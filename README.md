# KOPciuszek UK — serwer (backend)

Prawdziwy serwer z kontami dla KOPciuszek UK: jedna baza, te same konta
i ogłoszenia w aplikacji internetowej, na Androidzie i na iPhonie.
To rozwiązuje problem linku z kopią danych — wszyscy widzą to samo,
a ogłoszenia znajomych trafiają do panelu Dawida.

## Stack i dlaczego

- **Node.js (min. 22), zero zależności** — serwer to czysty Node (`node:http`),
  hasła hashowane scrypt, tokeny JWT HS256. Nic nie trzeba instalować,
  start jest szybki, a darmowy hosting łatwo to udźwignie.
- **Produkcja: Supabase (PostgreSQL)** — darmowy plan: baza 500 MB,
  2 projekty. Serwer łączy się przez REST API kluczem `service_role`,
  który zostaje **tylko na serwerze** (nigdy w aplikacji).
  Uwaga: darmowy projekt Supabase pauzuje po ok. tygodniu bez aktywności
  (odwiedziny użytkowników temu zapobiegają) i nie ma automatycznych
  kopii zapasowych — patrz sekcja „Kopie zapasowe”.
- **Hosting serwera: Render (darmowy plan)** — darmowa usługa web usypia
  po 15 minutach bez ruchu i budzi się ok. 1 minutę przy pierwszym
  wejściu. Na start i testy ze znajomymi to wystarczy; gdy pojawią się
  prawdziwi użytkownicy, plan Starter (ok. $7/mies.) usuwa usypianie.
- **Lokalnie/testy: SQLite** wbudowane w Node — bez Supabase serwer działa
  na własnym komputerze (`npm start`), dane w pliku `kopciuszek.db`.

Koszt na starcie: **0 zł** (Supabase Free + Render Free).
Przy wzroście: Render Starter ok. $7/mies. (serwer nie usypia),
Supabase Pro od $25/mies. (baza bez pauz, kopie zapasowe) — dopiero
gdy darmowe limity zaczną przeszkadzać. Zdjęcia trzymamy na razie
w bazie (base64, max 5 × 2 MB na ogłoszenie); przy setkach ogłoszeń
przeniesiemy je do Supabase Storage.

## Co umie API

| Metoda i ścieżka | Co robi | Konto |
|---|---|---|
| `GET /health` | czy serwer żyje | — |
| `POST /api/auth/register` | rejestracja (email, hasło, nazwa, miasto) | — |
| `POST /api/auth/login` | logowanie, zwraca token | — |
| `GET/PUT /api/me` | profil (nazwa unikalna, miasto, bio) | tak |
| `GET /api/listings?q=&category=&city=&size=&minPricePence=&maxPricePence=&sort=` | lista + wyszukiwanie i filtry | opcjonalnie |
| `POST /api/listings` | wystaw ogłoszenie (do 5 zdjęć) | tak |
| `GET /api/listings/:id` | szczegóły | opcjonalnie |
| `PUT/DELETE /api/listings/:id` | edycja/usunięcie własnego | tak |
| `GET /api/sellers/:username` | profil sprzedawcy i jego ogłoszenia | — |
| `GET/POST/DELETE /api/favourites[/:listingId]` | ulubione | tak |
| `POST /api/threads`, `GET /api/threads`, `GET/POST /api/threads/:id/messages` | czat kupujący–sprzedawca | tak |
| `POST /api/orders` | „Kup teraz”: ze Stripe tworzy zamówienie oczekujące + sesję Checkout (`checkoutUrl`), bez kluczy zamówienie testowe; prowizja 10% | tak |
| `POST /api/orders/:id/checkout` | sesja Stripe Checkout dla zamówienia oczekującego (np. wygrana aukcja) | tak (kupujący) |
| `POST /api/checkout/verify` | weryfikacja sesji Checkout po powrocie ze Stripe | tak |
| `POST /api/stripe/webhook` | webhook Stripe (`checkout.session.completed`, `account.updated`, podpis HMAC) | Stripe |
| `GET /api/payments/config` | czy płatności Stripe są podpięte i w jakim trybie | — |
| `POST /api/connect/onboard` | konto wypłat Stripe Connect Express (GB) + link do onboardingu | tak |
| `GET /api/connect/status` | status konta wypłat (odświeżany ze Stripe) | tak |
| `GET /api/orders` | moje zakupy i sprzedaże (też wygrane aukcje, rodzaj wypłaty) | tak |
| `POST /api/listings` z `saleType: "aukcja"`, `auctionDurationDays: 1\|3\|5\|7` | wystaw aukcję (cena = wywoławcza) | tak |
| `POST /api/listings/:id/bids` | licytuj (`amountPence` albo `amountGbp`) | tak |
| `POST /api/parcel-assistant` | asystent paczek: kategorie, pakowanie, cło, przykładowe ceny | — |
| `POST /api/parcel-assistant/ask` | pytania do asystenta paczek (regułowe odpowiedzi PL) | — |
| `GET /api/parcels/config` | czy prawdziwe paczki Parcel2Go są podpięte (tryb, marża) | — |
| `POST /api/parcels/quote` | wycena UK→PL: ceny Parcel2Go + marża (bez kluczy: `source: przykladowe`) | — |
| `POST /api/parcels/order` | zamów paczkę: sesja Stripe za etykietę+marżę; etykieta kupowana dopiero po zapłacie | tak |
| `POST /api/parcels/verify` | weryfikacja sesji Stripe za paczkę po powrocie + rezerwacja etykiety | tak |
| `GET /api/parcels`, `GET /api/parcels/:id` | moje paczki, status, link etykiety PDF, śledzenie | tak (właściciel) |
| `POST /api/parcel2go/webhook` | webhooki Parcel2Go (Booking/Tracking, podpis Standard Webhooks) | Parcel2Go |
| `GET /api/admin/overview`, `GET /api/admin/users`, `GET /api/admin/orders` | panel właściciela (też rodzaj wypłaty) | admin |
| `DELETE /api/admin/listings/:id`, `POST /api/admin/remove-demo` | moderacja | admin |

Bezpieczeństwo: hasła tylko jako hash scrypt, token JWT, walidacja
wszystkich pól, limit 2 MB na zdjęcie i 5 zdjęć, edycja tylko własnych
ogłoszeń, czat tylko dla uczestników, panel tylko dla roli `admin`,
rate limiting (logowanie, rejestracja, wystawianie, wiadomości), CORS,
nagłówki bezpieczeństwa, sekrety wyłącznie ze zmiennych środowiskowych.
Płatności: Stripe Checkout (patrz sekcja „Płatności Stripe” poniżej).
Bez kluczy Stripe zamówienia są testowe (`status: testowe_oplacone`).

## Płatności Stripe

Kod jest gotowy na tryb testowy i live bez zmian — decydują klucze.
Bez `STRIPE_SECRET_KEY` strona działa jak dotąd (zamówienia testowe
oznaczone na stronie). Z kluczami `sk_test_` działa Stripe test
(karta testowa **4242 4242 4242 4242**, dowolna przyszła data i CVC),
z `sk_live_` prawdziwe pieniądze. Kwoty liczy tylko serwer z bazy.

Przepływ: „Zapłać kartą” / „Kup teraz” → zamówienie
`oczekuje_platnosci` → hostowana strona Stripe Checkout (karta,
Apple Pay / Google Pay, jeśli włączone w panelu Stripe) → powrót na
`#/platnosc/sukces` albo `#/platnosc/anulowana`. Ogłoszenie staje się
„sprzedane” dopiero po potwierdzeniu płatności: webhook
`checkout.session.completed` (weryfikacja podpisu) albo — jako
fallback bez webhooka — weryfikacja sesji przez API przy powrocie
kupującego (`POST /api/checkout/verify`). Potwierdzenie jest
idempotentne. Zwycięzca aukcji ma **48 godzin** na zapłatę (przycisk
„Zapłać kartą” przy ogłoszeniu i w zamówieniach); po terminie
zamówienie dostaje status `niezaplacone`, a rzecz trzeba wystawić
ponownie ręcznie (brak automatycznej odsprzedaży w tej wersji).

Prowizja platformy to 10%. Sprzedawca z aktywnym kontem Stripe
Connect dostaje swoją część automatycznie (sekcja poniżej);
sprzedawca bez konta — wypłata **ręczna** od właściciela. Kwota do
wypłaty (cena − prowizja) i rodzaj wypłaty są widoczne w zamówieniach
sprzedawcy i w panelu właściciela.

### Kroki dla Dawida (jednorazowo)

1. **Migracja bazy:** Supabase → SQL Editor → New query → wklej blok
   „MIGRACJA: płatności Stripe” z końca `db/schema.sql` → Run.
   Zrób to przed wklejeniem kluczy; do czasu migracji próba płatności
   zwraca czytelny błąd 503, a reszta strony działa bez zmian.
2. **Klucze:** panel Stripe → **Developers → API keys**. Najpierw
   klucze testowe (`pk_test_…`, `sk_test_…`), po aktywacji konta
   klucze live (`pk_live_…`, `sk_live_…`).
3. **Railway:** usługa `kopciuszek-uk-server` → **Variables** → dodaj
   `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` (wartości wklejasz
   sam, nigdy na czacie ani do repozytorium). Railway sam restartuje
   usługę.
4. **Webhook (zalecany):** panel Stripe → **Developers → Webhooks**
   → **Add endpoint** → URL:
   `https://kopciuszek-uk-server-production.up.railway.app/api/stripe/webhook`,
   zdarzenie: **`checkout.session.completed`** → po utworzeniu skopiuj
   **Signing secret** (`whsec_…`) do Railway jako
   `STRIPE_WEBHOOK_SECRET`. Uwaga: webhook testowy i live to osobne
   endpointy/sekrety — przy przejściu na live utwórz endpoint jeszcze
   raz w trybie live i podmień sekret.
5. **Test:** kup coś kartą testową 4242… i sprawdź, czy zamówienie
   zmienia status na „opłacone”, a ogłoszenie na „sprzedane”.
   Dopiero potem podmień klucze na live.



## Automatyczne wypłaty sprzedawcom (Stripe Connect)

Model: **Connect Express + destination charges**. Sprzedawca w sekcji
„Wypłaty” (Moje konto) klika „Połącz konto wypłat Stripe” i przechodzi
hostowany onboarding Stripe (dane osobowe, konto bankowe, weryfikacja
tożsamości — KOPciuszek tych danych nie widzi). Po ukończeniu
(`charges_enabled` i `payouts_enabled`) każda sprzedaż tego sprzedawcy
— „Kup teraz” i wygrana aukcja — idzie przez Checkout z
`transfer_data[destination]` na jego konto i `application_fee_amount`
= 10% ceny (prowizja Dawida). Sprzedawca dostaje cenę minus 10%,
automatycznie, według harmonogramu wypłat Stripe (zwykle kilka dni
roboczych; pierwsze wypłaty mogą być dłużej wstrzymane przez Stripe).
Sprzedawca **bez** aktywnego konta sprzedaje jak dotąd: pieniądze
trafiają do Dawida, wypłata ręczna. Rodzaj wypłaty (`automatyczna` /
`reczna`) zapisuje się przy zamówieniu i widać go w zamówieniach
i panelu właściciela. Dopóki Dawid nie włączy Connect w panelu Stripe,
przycisk onboardingu zwraca czytelny błąd po polsku, a sprzedaż działa
bez zmian.

Konsekwencje finansowe modelu destination charges (ważne):

- **Opłaty Stripe** (np. ok. 1,5% + 20p za kartę UK) ponosi platforma,
  czyli Dawid — schodzą z jego salda Stripe osobno, więc z prowizji
  10% zostaje mu 10% minus opłata Stripe. Sprzedawca dostaje pełne
  90% ceny.
- **Zwroty:** zwrot kupującemu obciąża najpierw saldo platformy.
  Żeby odzyskać część sprzedawcy, przy zwrocie w panelu Stripe trzeba
  zaznaczyć cofnięcie transferu (`reverse_transfer`), a zwrot prowizji
  (`refund_application_fee`) jest możliwy tylko razem z cofnięciem
  transferu. Bez tego sprzedawca zatrzymuje swoje 90%, a Dawid zwraca
  całość z własnego salda. Aplikacja nie robi zwrotów automatycznie.
- **Chargebacki (spory kartowe):** przy destination charges platforma
  jest odpowiedzialna wobec Stripe — sporna kwota i opłata za spór
  schodzą z salda Dawida, a odzyskanie od sprzedawcy wymaga cofnięcia
  transferu i zależy od salda na koncie sprzedawcy. Regulamin
  KOPciuszka powinien przerzucać tę odpowiedzialność na sprzedawcę.
- Konto Express może zostać ograniczone przez Stripe (braki w
  weryfikacji) — wtedy flagi gasną przez webhook `account.updated`
  i kolejne sprzedaże wracają do wypłaty ręcznej.

### Kroki dla Dawida (jednorazowo)

1. **Migracja bazy:** Supabase → SQL Editor → New query → wklej blok
   „MIGRACJA: Stripe Connect” z końca `db/schema.sql` → Run.
2. **Włącz Connect:** panel Stripe → **Settings → Connect** (albo
   **Connect → Get started**) → zaakceptuj warunki Connect dla
   platformy, ustaw nazwę/branding KOPciuszek UK (sprzedawcy widzą ją
   w onboardingu) i wybierz konta **Express**. Bez tego kroku
   onboarding sprzedawców zwraca błąd.
3. **Uprawnienia klucza:** obecny ograniczony klucz `rk_live_…`
   (szablon „One-off payments”) może nie mieć uprawnień do kont
   Connect. Jeśli onboarding zwraca błąd uprawnień, utwórz w
   **Developers → API keys** nowy ograniczony klucz z uprawnieniami
   do kont Connect (Accounts: write, Account Links: write, Checkout
   Sessions: write) i podmień `STRIPE_SECRET_KEY` w Railway.
   Wartości wklejasz sam, nigdy na czacie.
4. **Webhook kont połączonych:** zdarzenia kont Express (m.in.
   `account.updated`) Stripe wysyła **osobnym endpointem Connect**
   z własnym sekretem. Panel Stripe → **Developers → Webhooks** →
   **Add endpoint** → zaznacz **„Listen to events on Connected
   accounts”** → ten sam URL:
   `https://kopciuszek-uk-server-production.up.railway.app/api/stripe/webhook`,
   zdarzenie **`account.updated`** → Signing secret (`whsec_…`)
   wklej do Railway jako `STRIPE_CONNECT_WEBHOOK_SECRET`.
   (Istniejący webhook `checkout.session.completed` zostaje bez zmian;
   serwer weryfikuje podpisy obu sekretów.) Bez tego kroku status
   konta odświeża się przy otwarciu sekcji „Wypłaty”, więc funkcja
   działa, tylko wolniej reaguje na zmiany.
5. **Test:** załóż testowe konto sprzedawcy na KOPciuszku, połącz
   konto wypłat (w trybie testowym Stripe dane testowe; na live
   prawdziwe dane i konto bankowe), wystaw ogłoszenie i kup je z
   drugiego konta. Sprawdź w panelu Stripe, czy powstał transfer do
   sprzedawcy i application fee 10%, a w panelu właściciela, czy
   zamówienie ma wypłatę „automatyczna”.

## Prawdziwe paczki UK → Polska (Parcel2Go)

Kod jest gotowy, ale **wyłączony bez kluczy** — strona pokazuje wtedy
tylko asystenta AI z cenami przykładowymi, jak dotąd. Po podpięciu
kluczy w zakładce „Wyślij paczkę” pojawia się formularz prawdziwej
paczki: wycena Parcel2Go (InPost, DPD, DHL, Royal Mail, Evri…),
cena dla użytkownika = etykieta + marża KOPciuszka
(`PARCEL2GO_MARKUP_PENCE`, domyślnie 250 = £2.50), płatność Stripe,
a etykieta PDF kupowana z salda PrePay **dopiero po potwierdzeniu
płatności** (webhook Stripe albo weryfikacja przy powrocie na
`#/paczka/sukces`). Status i link etykiety widać w „Moje paczki”;
śledzenie aktualizują webhooki Parcel2Go i odświeżenie przy otwarciu.
Jeśli rezerwacja etykiety po zapłacie się nie uda, paczka dostaje
status `blad_rezerwacji` — zwrot albo ponowna rezerwacja ręcznie.
Dopłaty kurierskie za błędną wagę/wymiary obciążają konto PrePay
właściciela, więc regulamin powinien przerzucać je na nadawcę.
Podatki celne w Polsce zwykle płaci odbiorca (prezent osoba→osoba
do €45 bez cła i VAT).

### Kroki dla Dawida (jednorazowo)

1. **Migracja bazy:** Supabase → SQL Editor → New query → wklej blok
   „MIGRACJA: paczki Parcel2Go” z końca `db/schema.sql` → Run.
2. **Konto Parcel2Go:** załóż bezpłatne konto na
   https://www.parcel2go.com (self-employed wystarczy) i doładuj
   **PrePay minimum £20** — z tego salda kupowane są etykiety.
3. **Klient API sandbox:** https://sandbox.parcel2go.com/my-account/api-clients
   → utwórz klienta Client Credentials (nazwa np. „KOPciuszek UK”),
   skopiuj Client ID i Secret (sekret pokazywany raz). W ustawieniach
   klienta ustaw **Webhook URL**:
   `https://kopciuszek-uk-server-production.up.railway.app/api/parcel2go/webhook`
   i skopiuj sekret podpisów (`whsec_…`), potem **Send Test**.
4. **Railway:** usługa `kopciuszek-uk-server` → **Variables** → dodaj
   `PARCEL2GO_CLIENT_ID`, `PARCEL2GO_CLIENT_SECRET`,
   `PARCEL2GO_WEBHOOK_SECRET`, `PARCEL2GO_ENV=sandbox`,
   opcjonalnie `PARCEL2GO_MARKUP_PENCE=250` (wartości wklejasz sam,
   nigdy na czacie ani do repozytorium).
5. **Test sandbox:** wyceń i „kup” paczkę testową (płatność Stripe
   testowa albo mała prawdziwa — etykieta sandbox jest darmowa),
   sprawdź etykietę PDF, status w „Moje paczki” i webhook testowy.
6. **Live:** utwórz osobnego klienta API na
   https://www.parcel2go.com/my-account/api-clients (klucze sandbox
   i live są osobne), ustaw ten sam Webhook URL, podmień w Railway
   trzy sekrety i ustaw `PARCEL2GO_ENV=live`. Upewnij się, że saldo
   PrePay ma środki, i zrób jedną prawdziwą paczkę testową.

## Uruchomienie lokalne i testy

```bash
cd kopciuszek-uk-server
JWT_SECRET=losowy-sekret-min-16-znakow SEED_DEMO=true \
ADMIN_EMAIL=twoj@email ADMIN_PASSWORD=mocne-haslo npm start
# serwer: http://localhost:3000/health
npm test   # test end-to-end: 134 sprawdzenia, SQLite w pamięci, mock Stripe i Parcel2Go
```

## Wdrożenie krok po kroku (robi Dawid, ok. 15 minut, koszt 0 zł)

### Krok 1: Supabase (baza danych)

1. Wejdź na supabase.com → **Start your project** → załóż konto
   (najprościej przyciskiem GitHub albo Google).
2. **New project**: nazwa `kopciuszek-uk`, ustaw hasło bazy
   (zapisz je u siebie, nie wysyłaj Cooperowi), region np. London (eu-west-2),
   plan **Free** → **Create new project**. Poczekaj ok. 2 minuty.
3. Po lewej **SQL Editor** → **New query** → wklej całą zawartość pliku
   `db/schema.sql` z tego folderu → **Run**. Ma pokazać sukces bez błędów.
4. Po lewej **Project Settings → API**: skopiuj **Project URL**
   (wygląda jak `https://xxxx.supabase.co`) oraz klucz **`service_role`**.
   Klucz service_role wklejasz **tylko w panelu Render** (krok 2),
   nigdy do aplikacji i nie wysyłasz go na czacie.

### Krok 2: Render (serwer)

1. Wejdź na render.com → **Get Started** → załóż konto (GitHub/Google).
2. **New +** → **Web Service**. Render poprosi o repozytorium Git —
   Cooper przygotuje kod do wgrania; jeśli nie masz konta GitHub,
   załóż je (darmowe) i powiedz Cooperowi, to poprowadzi Cię dalej.
   Alternatywa bez GitHuba: Railway albo Fly.io — zapytaj Coopera.
3. Ustawienia usługi: Runtime **Node**, Build Command: `true`,
   Start Command: `node src/server.js`, Instance Type: **Free**.
   (Plik `render.yaml` w tym folderze ustawia to automatycznie,
   jeśli wybierzesz Blueprint.)
4. W sekcji **Environment Variables** dodaj:
   - `JWT_SECRET` — losowy długi ciąg (Render może wygenerować)
   - `SUPABASE_URL` — Project URL z kroku 1.4
   - `SUPABASE_SERVICE_ROLE_KEY` — klucz service_role z kroku 1.4
   - `ADMIN_EMAIL` — Twój email (konto właściciela Dawid84)
   - `ADMIN_PASSWORD` — mocne hasło, które sam wymyślasz
   - `ADMIN_USERNAME` = `Dawid84`, `ADMIN_CITY` = `Bracknell`
   - `SEED_DEMO` = `true`, `CORS_ORIGINS` = `*`
5. **Create Web Service** i poczekaj na status **Live**.
   Adres serwera wygląda jak `https://kopciuszek-uk-server.onrender.com`.
6. Sprawdź w przeglądarce: `https://TWÓJ-ADRES.onrender.com/health`
   — ma pokazać `{"ok":true,...}` (pierwsze wejście po uśpieniu
   może trwać ok. minuty).

### Co przekazujesz Cooperowi

Tylko **adres serwera** (np. `https://kopciuszek-uk-server.onrender.com`).
Żadnych haseł ani klucza service_role — one zostają w panelach
Supabase i Render. Po otrzymaniu adresu Cooper podepnie aplikację
internetową i Androida do tego API i przetestuje przepływ ze znajomym.

## Kopie zapasowe

- Darmowy Supabase nie robi automatycznych kopii. Raz w miesiącu:
  Supabase → **Database → Backups** (jeśli dostępne) albo eksport
  przez SQL Editor; Cooper może też zrobić eksport przez API.
- Na planie Supabase Pro kopie dzienne są automatyczne.
- Kod serwera trzymaj w repozytorium Git (GitHub) — to kopia aplikacji.

## Plan podpięcia aplikacji (po wdrożeniu serwera)

### Wersja internetowa (artifact `kopciuszek-uk`)
1. Ekran logowania/rejestracji (email + hasło) zamiast konta z linku;
   token JWT zapisany w przeglądarce, nagłówek `Authorization: Bearer`.
2. Lista ogłoszeń, wystawianie ze zdjęciami (zmniejszanie przed wysyłką),
   ulubione, czat i „Kup teraz” wołają API zamiast lokalnej bazy artifactu.
3. Panel właściciela z `/api/admin/*` (tylko konto Dawid84).
4. Ciemny motyw granat/turkus/koral bez zmian.

### Android (`uk.kopciuszek.app`, obecnie 1.3.0 local-only)
1. Klient HTTP (fetch w WebView albo natywny) + adres serwera w konfiguracji.
2. Logowanie/rejestracja, token w bezpiecznym miejscu aplikacji.
3. Ogłoszenia, zdjęcia, ulubione, czat i zamówienia z API — te same konta
   co w wersji internetowej; moduły paczki/kurier/rachunki zostają lokalne
   do czasu integracji z przewoźnikami.
4. Obsługa braku sieci: komunikat po polsku i ponowienie, bez utraty formularza.
5. Nowa wersja APK (1.4.0) tym samym kluczem, dane lokalne zachowane.

### Kolejne kroki po serwerze
1. Test ze znajomym: konto, ogłoszenie ze zdjęciem, czat, zakup testowy —
   wszystko widoczne w panelu Dawida.
2. Stripe: konto sprzedawcy Dawida, prawdziwe płatności, wypłaty po prowizji 10%.
3. Google Play: 12 testerów przez 14 dni; potem App Store dla iPhone'a.
4. Paczki/kurier: umowa z pośrednikiem kurierskim, prawdziwe ceny i śledzenie.

## Strona internetowa (frontend, dodana 26.12.2026)

Ten sam serwer serwuje stronę z folderu `public/` — po wdrożeniu adres
`https://kopciuszek-uk-server-production.up.railway.app/` pokazuje
aplikację KOPciuszek UK (ciemny motyw, po polsku i angielsku — przełącznik
PL/EN w nagłówku, polski domyślny, wybór w localStorage `kop_lang`,
responsywna na telefon),
a `/api/*` i `/health` działają bez zmian. Bez frameworków i zależności:
`public/index.html`, `public/app.js`, `public/style.css`, `public/logo.webp`.

Funkcje: przeglądanie i filtry bez konta, galeria ogłoszenia, rejestracja
i logowanie (JWT w localStorage), wystawianie/edycja/usuwanie ogłoszeń
z do 5 zdjęciami (input `accept="image/*"`, zmniejszanie w przeglądarce
do max 1200 px JPEG przed wysyłką), ulubione, czat ze sprzedawcą,
testowe „Kup teraz” (wyraźnie oznaczone, bez prawdziwych pieniędzy),
moje konto/ogłoszenia/zamówienia, profil sprzedawcy, panel właściciela
dla admina (statystyki, użytkownicy, usuwanie ogłoszeń i przykładów).
Język angielski obejmuje cały interfejs, formaty dat/liczb, komunikaty
serwera (nagłówek `x-kop-lang: en`, tłumaczenie w `src/i18n.js`) i asystenta
paczek (`lang: "en"` w body); treści użytkowników zostają jak wpisane.

Wdrożenie: wgraj na GitHub `public/` (4 pliki) i zmieniony `src/app.js`
(serwowanie statycznych plików) — Railway przebuduje usługę z gałęzi main.

## Aukcje i asystent paczek (dodane 26.12.2026)

**Aukcje.** Ogłoszenie może być `kup_teraz` (jak dotąd) albo `aukcja`
(czas trwania 1/3/5/7 dni, cena = wywoławcza). Licytacja przez
`POST /api/listings/:id/bids`: pierwsza oferta co najmniej cena
wywoławcza, kolejne co najmniej aktualna + krok (£0.50 poniżej £20,
inaczej £1), maksimum £1000, nie wolno licytować własnej aukcji ani
ogłoszeń przykładowych. Oferta w ostatnich 2 minutach przedłuża koniec
o 2 minuty (anty-sniping). Po pierwszej ofercie nie można zmienić ceny,
typu sprzedaży ani czasu zakończenia. Zakończenie jest leniwe (bez
crona): przy odczycie listy/szczegółów/sprzedawcy/ulubionych/zamówień/
panelu oraz przy próbie licytacji aukcja po czasie jest finalizowana —
zwycięzca dostaje testowe zamówienie `aukcja_testowe_oplacone`
(prowizja 10%, jak przy Kup teraz; płatność nadal testowa, pod Stripe),
a aukcja bez ofert dostaje status `zakonczone` i znika z listy
aktywnych. „Kup teraz” na aukcji jest odrzucane.

**Migracja bazy (wymagana raz, robi Dawid).** Produkcja działa na
Supabase przez REST, który nie pozwala tworzyć tabel/kolumn, więc przed
pierwszą aukcją wklej w Supabase SQL Editor blok **„MIGRACJA: aukcje”**
z końca pliku `db/schema.sql` (idempotentny, można uruchomić ponownie).
Do czasu migracji zwykłe ogłoszenia, logowanie, czat i zamówienia
działają jak dotąd (serwer nie wysyła nowych kolumn przy zwykłych
ogłoszeniach i nie odpytuje tabeli `bids`), a próba wystawienia aukcji
albo licytacji zwraca czytelny polski błąd 503 o potrzebnej
aktualizacji bazy. Lokalnie SQLite tworzy tabelę `bids` i kolumny
aukcyjne automatycznie.

**Asystent AI do paczek.** `POST /api/parcel-assistant` (publiczny,
rate limit) przyjmuje opis zawartości, kierunek `uk_pl`/`pl_uk`, wagę,
wymiary i wartość, a zwraca rozpoznane kategorie (słowa kluczowe PL/EN:
ubrania, elektronika, baterie/powerbank, kosmetyki/perfume, żywność,
leki, szkło, alkohol, dokumenty itd.), ostrzeżenia (baterie litowe,
płyny/łatwopalne perfumy, mięso/nabiał po Brexicie, leki), wskazówki
pakowania, zasady odprawy UK–UE (deklaracja CN22/CN23, dokładny opis
i wartość, prezent do €45 do UE / £39 do UK, możliwe cło/VAT odbiorcy,
EORI dla firm) oraz przykładowe ceny InPost/DPD/DHL/Royal Mail zależne
od wagi rozliczeniowej (większa z rzeczywistej i objętościowej
L×W×H/5000) z tagami najtańsza/najszybsza/najbliższy punkt.
`POST /api/parcel-assistant/ask` odpowiada regułowo po polsku albo angielsku
(`lang: "en"` w body; tak samo `POST /api/parcel-assistant`) na pytania
o baterie, żywność, leki, kosmetyki, alkohol, cło/VAT, pakowanie,
czas wysyłki, śledzenie, etykietę, zakazane przedmioty, wymiary/wagę
i zwroty; poza zakresem uczciwie mówi, że tego jeszcze nie wie.
Ceny przewoźników są **przykładowe/testowe** — prawdziwe ceny, etykiety
i śledzenie wymagają umowy z przewoźnikiem lub pośrednikiem.

## Moderacja i usuwanie konta (Google Play, dodane 26.12.2026)

- **Usuwanie konta**: `DELETE /api/me` z hasłem (konto właściciela wymaga
  dodatkowo wpisania nazwy użytkownika). Konto, ogłoszenia, zdjęcia, ulubione
  i czaty znikają; zamówienia zostają zanonimizowane księgowo; stary token
  przestaje działać. Publiczna instrukcja: `/usun-konto`.
- **Zgłaszanie**: `POST /api/reports` (ogłoszenie/użytkownik/rozmowa/wiadomość,
  powód + opis); zgłoszenia w Panelu właściciela
  (`GET/PUT /api/admin/reports`), z usuwaniem ogłoszenia.
- **Blokowanie**: `POST/GET/DELETE /api/blocks`; zablokowany nie może pisać
  do blokującego ani kupować/licytować jego ogłoszeń, a jego ogłoszenia są
  ukryte dla blokującego.
- **Polityka prywatności**: `/prywatnosc` (link w stopce strony i aplikacji).
- **Migracja**: sekcja „MIGRACJA: moderacja i usuwanie konta” w
  `db/schema.sql` (tabele `reports`, `blocks`, kolumna `users.deleted_at`).
  Przed migracją zgłaszanie/blokowanie zwraca czytelny 503, reszta działa.

## Wydajność (27.12.2026)

- Zdjęcia ogłoszeń nie jadą już jako base64 w JSON-ie: API zwraca
  `images: [{id, mimeType, url}]`, a plik serwuje `GET /api/images/:id`
  z `Cache-Control: public, max-age=31536000, immutable` i ETag (304).
  Lista ogłoszeń zwraca tylko pierwsze zdjęcie każdego ogłoszenia.
- Zapytania do bazy mają filtry, wybór kolumn i limity (`store.query`);
  finalizacja dotyczy tylko wygasłych aukcji, a wygasanie nieopłaconych
  zamówień sprawdza się najwyżej raz na minutę (widok zamówień wymusza).
- Gzip dla HTML/JS/CSS/JSON, wersjonowane pliki statyczne (`?v=5`) z cache
  immutable, ETag dla pozostałych, małe logo nagłówka `logo-small.webp`.
- Frontend: routing od razu (`/api/me` w tle), równoległe pobieranie,
  krótki cache listy/szczegółów w pamięci, prefetch ogłoszenia po
  najechaniu/dotknięciu karty, lazy loading zdjęć na listach.
- Edycja ogłoszenia odsyła istniejące zdjęcia samym `{id}` (bez base64).
- Zgodność wsteczna: klienci bez nagłówka `x-kop-images: url` (aplikacja
  Android <=1.6.1) nadal dostają `dataBase64` (na liście tylko pierwsze
  zdjęcie); nowy frontend wysyła nagłówek i dostaje same adresy URL.
