'use strict';
/**
 * Tłumaczenie komunikatów serwera KOPciuszek UK na angielski.
 *
 * Polski jest językiem domyślnym i źródłowym: kod w app.js nadal tworzy
 * polskie komunikaty, a ta funkcja tłumaczy je dopiero przy wysyłce
 * odpowiedzi, gdy frontend wyśle nagłówek `x-kop-lang: en`.
 * Dla każdego innego języka (w tym 'pl' i braku nagłówka) komunikat
 * wraca bez zmian, więc polskie zachowanie jest identyczne jak wcześniej.
 *
 * Nieznany komunikat (np. treść spoza serwera) wraca bez zmian —
 * tłumaczymy tylko znane komunikaty serwera, nigdy treści użytkowników.
 */

// Komunikaty statyczne: dokładny polski tekst -> angielski odpowiednik.
const EXACT = new Map([
  // Ogólne / autoryzacja
  ['Zaloguj się, aby kontynuować.', 'Log in to continue.'],
  ['Nie masz uprawnień do tej operacji.', "You don't have permission to do this."],
  ['Nie znaleziono.', 'Not found.'],
  ['Za dużo prób. Poczekaj chwilę i spróbuj ponownie.', 'Too many attempts. Wait a moment and try again.'],
  ['Panel właściciela jest tylko dla administratora.', 'The owner panel is for the administrator only.'],
  ['Błąd serwera. Spróbuj ponownie.', 'Server error. Please try again.'],
  ['Nie ma takiej ścieżki.', 'No such page.'],
  ['Nie ma takiej ścieżki API.', 'No such API route.'],
  ['Zapytanie jest za duże. Zmniejsz zdjęcia.', 'The request is too large. Make the photos smaller.'],
  ['Nieprawidłowy JSON.', 'Invalid JSON.'],

  // Niedostępność schematu bazy (migracje Supabase). Nazwy sekcji w
  // db/schema.sql zostają po polsku, żeby administrator mógł je znaleźć.
  ['Płatności Stripe wymagają aktualizacji bazy danych. Administrator musi uruchomić migrację SQL w Supabase '
    + '(sekcja „MIGRACJA: płatności Stripe” w pliku db/schema.sql), a potem spróbować ponownie. '
    + 'Ogłoszenia, czat i licytacje działają bez zmian.',
  'Stripe payments require a database update. The administrator must run the SQL migration in Supabase '
    + '(the „MIGRACJA: płatności Stripe” section in db/schema.sql) and then try again. '
    + 'Listings, chat and bidding work as before.'],
  ['Prawdziwe paczki wymagają aktualizacji bazy danych. Administrator musi uruchomić migrację SQL w Supabase '
    + '(sekcja „MIGRACJA: paczki Parcel2Go” w pliku db/schema.sql), a potem spróbować ponownie. '
    + 'Ogłoszenia, płatności i asystent paczek działają bez zmian.',
  'Real parcels require a database update. The administrator must run the SQL migration in Supabase '
    + '(the „MIGRACJA: paczki Parcel2Go” section in db/schema.sql) and then try again. '
    + 'Listings, payments and the parcel assistant work as before.'],
  ['Automatyczne wypłaty (Stripe Connect) wymagają aktualizacji bazy danych. Administrator musi uruchomić migrację SQL w Supabase '
    + '(sekcja „MIGRACJA: Stripe Connect” w pliku db/schema.sql), a potem spróbować ponownie. '
    + 'Sprzedaż i płatności działają bez zmian, wypłaty są na razie ręczne.',
  'Automatic payouts (Stripe Connect) require a database update. The administrator must run the SQL migration in Supabase '
    + '(the „MIGRACJA: Stripe Connect” section in db/schema.sql) and then try again. '
    + 'Sales and payments work as before; payouts are manual for now.'],
  ['Aukcje wymagają aktualizacji bazy danych. Administrator musi uruchomić migrację SQL w Supabase '
    + '(sekcja „MIGRACJA: aukcje” w pliku db/schema.sql), a potem spróbować ponownie. '
    + 'Zwykłe ogłoszenia działają bez zmian.',
  'Auctions require a database update. The administrator must run the SQL migration in Supabase '
    + '(the „MIGRACJA: aukcje” section in db/schema.sql) and then try again. '
    + 'Regular listings work as before.'],
  ['Zgłaszanie i blokowanie wymagają aktualizacji bazy danych. Administrator musi uruchomić migrację SQL w Supabase '
    + '(sekcja „MIGRACJA: moderacja i usuwanie konta” w pliku db/schema.sql), a potem spróbować ponownie. '
    + 'Ogłoszenia, czat i płatności działają bez zmian.',
  'Reporting and blocking require a database update. The administrator must run the SQL migration in Supabase '
    + '(the „MIGRACJA: moderacja i usuwanie konta” section in db/schema.sql) and then try again. '
    + 'Listings, chat and payments work as before.'],

  // Konta
  ['Podaj prawidłowy adres email.', 'Enter a valid email address.'],
  ['Hasło musi mieć co najmniej 8 znaków.', 'The password must be at least 8 characters long.'],
  ['Nazwa użytkownika musi mieć co najmniej 3 znaki.', 'The username must be at least 3 characters long.'],
  ['Konto z tym emailem już istnieje. Zaloguj się.', 'An account with this email already exists. Log in.'],
  ['Ta nazwa użytkownika jest zajęta. Wybierz inną.', 'This username is taken. Choose another one.'],
  ['Ta nazwa użytkownika jest zajęta.', 'This username is taken.'],
  ['Nieprawidłowy email albo hasło.', 'Incorrect email or password.'],
  ['Hasło jest nieprawidłowe. Konto nie zostało usunięte.', 'The password is incorrect. Your account has not been deleted.'],
  ['To konto właściciela. Aby je usunąć, wpisz dodatkowo dokładnie nazwę użytkownika jako potwierdzenie.',
    "This is the owner's account. To delete it, also enter the exact username as confirmation."],
  ['Konto zostało usunięte. Ogłoszenia, zdjęcia, ulubione i wiadomości zniknęły, '
    + 'a zamówienia zachowaliśmy w formie zanonimizowanej ze względów księgowych.',
  'Your account has been deleted. Your listings, photos, favourites and messages are gone, '
    + 'and we have kept orders in anonymised form for accounting reasons.'],

  // Ogłoszenia i zdjęcia
  ['Tytuł musi mieć co najmniej 3 znaki.', 'The title must be at least 3 characters long.'],
  ['Wybierz kategorię: damskie, męskie, dziecięce, buty, akcesoria, elektronika, kosmetyki, dom, sport albo inne.',
    "Choose a category: women's, men's, children's, shoes, accessories, electronics, cosmetics, home, sport or other."],
  ['Wybierz stan rzeczy.', 'Choose the condition of the item.'],
  ['Cena musi być między £0.50 a £1000.', 'The price must be between £0.50 and £1000.'],
  ['Typ sprzedaży musi być „kup_teraz” albo „aukcja”.', 'The sale type must be "kup_teraz" or "aukcja".'],
  ['Czas trwania aukcji wybierz spośród: 1, 3, 5 albo 7 dni.', 'Choose an auction duration of 1, 3, 5 or 7 days.'],
  ['Wybierz czas trwania aukcji: 1, 3, 5 albo 7 dni.', 'Choose the auction duration: 1, 3, 5 or 7 days.'],
  ['Zdjęcia muszą być listą.', 'Photos must be a list.'],
  ['Zdjęcie musi być w formacie JPG, PNG albo WebP.', 'A photo must be in JPG, PNG or WebP format.'],
  ['Nieprawidłowe dane zdjęcia.', 'Invalid photo data.'],
  ['Jedno zdjęcie może mieć maksymalnie 2 MB. Zmniejsz je przed wysyłką.',
    'A single photo can be at most 2 MB. Make it smaller before uploading.'],
  ['Ogłoszenie nie istnieje.', 'This listing does not exist.'],
  ['Możesz edytować tylko własne ogłoszenia.', 'You can only edit your own listings.'],
  ['Status może być: aktywne, sprzedane albo zakonczone.', 'Status must be: aktywne, sprzedane or zakonczone.'],
  ['Aukcja ma już oferty — nie możesz zmienić ceny, typu sprzedaży ani czasu zakończenia.',
    'This auction already has bids — you cannot change the price, sale type or end time.'],
  ['Sprzedawca nie istnieje.', 'This seller does not exist.'],

  // Aukcje / licytacja
  ['To ogłoszenie przykładowe — licytacja jest niedostępna.', 'This is a sample listing — bidding is not available.'],
  ['Nie możesz licytować własnej aukcji.', 'You cannot bid on your own auction.'],
  ['Nie możesz licytować ogłoszeń tego użytkownika (blokada).', "You cannot bid on this user's listings (blocked)."],
  ['To ogłoszenie nie jest aukcją — możesz je kupić przez „Kup teraz”.',
    'This listing is not an auction — you can buy it with "Buy now".'],
  ['Ta aukcja jest już zakończona.', 'This auction has already ended.'],
  ['Podaj kwotę oferty (minimum £0.50).', 'Enter your bid amount (minimum £0.50).'],
  ['Maksymalna oferta to £1000.', 'The maximum bid is £1000.'],

  // Zgłaszanie i blokowanie
  ['Wybierz, co zgłaszasz: ogłoszenie, użytkownika albo rozmowę.',
    'Choose what you are reporting: a listing, a user or a conversation.'],
  ['Wybierz powód zgłoszenia.', 'Choose a reason for your report.'],
  ['Użytkownik nie istnieje.', 'This user does not exist.'],
  ['Rozmowa nie istnieje.', 'This conversation does not exist.'],
  ['Ta rozmowa nie należy do Ciebie.', 'This conversation does not belong to you.'],
  ['Wiadomość nie istnieje.', 'This message does not exist.'],
  ['Nie możesz zgłosić samego/samej siebie ani własnego ogłoszenia.',
    'You cannot report yourself or your own listing.'],
  ['Dziękujemy za zgłoszenie. Właściciel KOPciuszka sprawdzi je w panelu.',
    'Thank you for your report. The KOPciuszek owner will review it in the panel.'],
  ['Nie możesz zablokować samego/samej siebie.', 'You cannot block yourself.'],
  ['Status zgłoszenia: nowe albo zalatwione.', 'Report status: nowe or zalatwione.'],
  ['Zgłoszenie nie istnieje.', 'This report does not exist.'],

  // Czat
  ['To ogłoszenie przykładowe — czat jest niedostępny.', 'This is a sample listing — chat is not available.'],
  ['To Twoje ogłoszenie.', 'This is your listing.'],
  ['Nie możesz napisać do tego użytkownika (blokada).', 'You cannot message this user (blocked).'],
  ['Wiadomość nie może być pusta.', 'The message cannot be empty.'],
  ['Nie możesz pisać w tej rozmowie (blokada).', 'You cannot write in this conversation (blocked).'],

  // Zamówienia i płatności Stripe
  ['Stripe nie utworzył sesji płatności. Spróbuj ponownie.',
    'Stripe could not create a payment session. Please try again.'],
  ['Płatności Stripe nie są jeszcze podpięte.', 'Stripe payments are not connected yet.'],
  ['Stripe nie utworzył konta wypłat. Spróbuj ponownie.',
    'Stripe could not create a payout account. Please try again.'],
  ['Stripe nie utworzył linku do onboardingu. Spróbuj ponownie.',
    'Stripe could not create an onboarding link. Please try again.'],
  ['Ogłoszenia przykładowe nie są na sprzedaż.', 'Sample listings are not for sale.'],
  ['To jest aukcja — zamiast „Kup teraz” złóż ofertę (licytuj).',
    'This is an auction — place a bid instead of using "Buy now".'],
  ['Nie możesz kupić własnego ogłoszenia.', 'You cannot buy your own listing.'],
  ['Nie możesz kupić ogłoszeń tego użytkownika (blokada).', "You cannot buy this user's listings (blocked)."],
  ['Ta rzecz jest już sprzedana.', 'This item has already been sold.'],
  ['Zamówienie testowe — prawdziwa płatność Stripe zostanie podpięta w kolejnym kroku.',
    'Test order — real Stripe payment will be connected in the next step.'],
  ['Przekierowanie do bezpiecznej płatności Stripe.', 'Redirecting to secure Stripe payment.'],
  ['Płatność testowa Stripe — użyj karty testowej 4242 4242 4242 4242.',
    'Stripe test payment — use the test card 4242 4242 4242 4242.'],
  ['Zamówienie nie istnieje.', 'This order does not exist.'],
  ['To zamówienie nie należy do Ciebie.', 'This order does not belong to you.'],
  ['To zamówienie jest już opłacone.', 'This order has already been paid for.'],
  ['Tego zamówienia nie można już opłacić (termin minął albo zostało zamknięte).',
    'This order can no longer be paid for (the deadline has passed or it has been closed).'],
  ['Brak identyfikatora sesji płatności.', 'Missing payment session ID.'],
  ['Nieprawidłowy podpis webhooka Stripe.', 'Invalid Stripe webhook signature.'],

  // Paczki Parcel2Go
  ['Podaj wagę paczki w kg (do 100 kg).', 'Enter the parcel weight in kg (up to 100 kg).'],
  ['Podaj wymiary paczki w cm.', 'Enter the parcel dimensions in cm.'],
  ['Podaj wartość zawartości w funtach (potrzebna do odprawy celnej).',
    'Enter the value of the contents in pounds (needed for customs clearance).'],
  ['Prawdziwe ceny paczek nie są jeszcze podpięte — asystent pokazuje ceny przykładowe.',
    'Real parcel prices are not connected yet — the assistant shows sample prices.'],
  ['Nie udało się kupić etykiety po płatności. Skontaktuj się z obsługą KOPciuszek UK — zwrot albo ponowna rezerwacja.',
    'We could not buy the label after payment. Contact KOPciuszek UK support — a refund or a new booking.'],
  ['Prawdziwe paczki nie są jeszcze podpięte. Asystent pokazuje ceny przykładowe.',
    'Real parcels are not connected yet. The assistant shows sample prices.'],
  ['Płatności Stripe nie są podpięte, więc nie można zamówić paczki.',
    'Stripe payments are not connected, so you cannot order a parcel.'],
  ['Opisz zawartość paczki do deklaracji celnej (po angielsku, np. „used clothes”).',
    'Describe the parcel contents for the customs declaration (in English, e.g. "used clothes").'],
  ['Wybrana usługa jest już niedostępna. Pobierz wycenę jeszcze raz.',
    'The selected service is no longer available. Get a quote again.'],
  ['Ta usługa wymaga kodu produktu (ItemSku) do odprawy celnej w UE.',
    'This service requires a product code (ItemSku) for EU customs clearance.'],
  ['Ta usługa wymaga kodu producenta (ManufacturerId) do odprawy celnej w UE.',
    'This service requires a manufacturer code (ManufacturerId) for EU customs clearance.'],
  ['Ta usługa wymaga kodu kreskowego (Barcode) do odprawy celnej w UE.',
    'This service requires a barcode (Barcode) for EU customs clearance.'],
  ['Brak daty nadania. Pobierz wycenę jeszcze raz.', 'Missing collection date. Get a quote again.'],
  ['Przekierowanie do bezpiecznej płatności Stripe. Etykietę kupimy dopiero po zapłacie.',
    'Redirecting to secure Stripe payment. We will buy the label only after payment.'],
  ['Paczka nie istnieje.', 'This parcel does not exist.'],
  ['Paczki Parcel2Go nie są jeszcze podpięte.', 'Parcel2Go parcels are not connected yet.'],
  ['Nieprawidłowy podpis webhooka Parcel2Go.', 'Invalid Parcel2Go webhook signature.'],

  // Błędy asystenta paczek (src/parcel.js), zwracane w polu error przez app.js
  ['Opisz, co jest w paczce (np. „ubrania, buty i telefon z powerbankiem”).',
    'Describe what is in the parcel (e.g. "clothes, shoes and a phone with a power bank").'],
  ['Kierunek musi być „uk_pl” (UK → Polska) albo „pl_uk” (Polska → UK).',
    'The direction must be "uk_pl" (UK → Poland) or "pl_uk" (Poland → UK).'],
  ['Wartość (£) musi być liczbą od 0 do 100000.', 'The value (£) must be a number from 0 to 100000.'],
  ['Wpisz pytanie, np. „Czy mogę wysłać powerbank?”.', 'Enter a question, e.g. "Can I send a power bank?".'],
]);

// Etykiety pól adresu wstawiane do komunikatów dynamicznych.
const LABELS = new Map([
  ['nadawca', 'the sender'],
  ['odbiorca', 'the recipient'],
  ['nadawcy w UK', 'the sender in the UK'],
  ['odbiorcy w Polsce', 'the recipient in Poland'],
  // Etykiety pól asystenta paczek (src/parcel.js)
  ['Waga (kg)', 'Weight (kg)'],
  ['Długość (cm)', 'Length (cm)'],
  ['Szerokość (cm)', 'Width (cm)'],
  ['Wysokość (cm)', 'Height (cm)'],
]);
const translateLabel = (label) => LABELS.get(label) || label;

// Kwota po angielsku: £20,50 -> £20.50 (formatGbp w app.js daje już kropkę,
// ale komunikat mógłby nieść przecinek dziesiętny).
const englishAmount = (amount) => amount.replace(/(\d),(\d{2})(?!\d)/, '$1.$2');

// Komunikaty dynamiczne: wzorzec z zachowaniem wstawionych wartości
// (nazwa użytkownika, kwota, etykieta pola, liczba zdjęć, powód ze Stripe).
const PATTERNS = [
  [/^Możesz dodać maksymalnie (\d+) zdjęć\.$/,
    (m) => `You can add a maximum of ${m[1]} photos.`],
  [/^Oferta jest za niska\. Minimalna oferta to (£[\d.,]+)\.$/,
    (m) => `Your bid is too low. The minimum bid is ${englishAmount(m[1])}.`],
  [/^Zablokowano użytkownika (.+)\. Nie zobaczysz jego\/jej ogłoszeń i nie będzie mógł\/mogła do Ciebie pisać\.$/,
    (m) => `User ${m[1]} has been blocked. You will not see their listings and they will not be able to message you.`],
  [/^Podaj kod pocztowy: (.+)\.$/,
    (m) => `Enter the postcode for ${translateLabel(m[1])}.`],
  [/^Podaj imię i nazwisko: (.+)\.$/,
    (m) => `Enter the full name for ${translateLabel(m[1])}.`],
  [/^Podaj prawidłowy email: (.+)\.$/,
    (m) => `Enter a valid email address for ${translateLabel(m[1])}.`],
  [/^Podaj numer telefonu: (.+)\.$/,
    (m) => `Enter the phone number for ${translateLabel(m[1])}.`],
  [/^Podaj adres \(numer domu, ulicę, miasto\): (.+)\.$/,
    (m) => `Enter the address (house number, street, town) for ${translateLabel(m[1])}.`],
  // connectUnavailable: stały tekst + opcjonalny dokładny powód ze Stripe
  // (powód zostaje bez zmian — Stripe zwraca go po angielsku).
  [/^Automatyczne wypłaty nie są jeszcze włączone\. Właściciel musi dokończyć konfigurację Stripe Connect \(Settings → Connect → Platform profile: kwestionariusz i odpowiedzialność za straty\) i upewnić się, że klucz API ma uprawnienia do kont Connect\. Sprzedaż działa bez zmian, wypłaty są na razie ręczne\.(?: Powód Stripe: ([\s\S]+))?$/,
    (m) => 'Automatic payouts are not enabled yet. The owner must finish the Stripe Connect setup '
      + '(Settings → Connect → Platform profile: questionnaire and liability for losses) '
      + 'and make sure the API key has permission for Connect accounts. '
      + 'Sales work as before; payouts are manual for now.'
      + (m[1] ? ` Stripe reason: ${m[1]}` : '')],
  // Asystent paczek: „<pole> musi być liczbą większą od <min> i nie większą niż <max>.”
  [/^(.+) musi być liczbą większą od ([\d.,]+) i nie większą niż ([\d.,]+)\.$/,
    (m) => `${translateLabel(m[1])} must be a number greater than ${englishAmount(m[2])} and no greater than ${englishAmount(m[3])}.`],
];

/**
 * Tłumaczy znany polski komunikat serwera na angielski.
 * @param {*} message komunikat (zwykle string z pola error/message/errorMessage)
 * @param {*} lang tylko 'en' włącza angielski; wszystko inne = bez zmian
 * @returns {*} przetłumaczony komunikat albo oryginał
 */
function translateServerMessage(message, lang) {
  if (lang !== 'en' || typeof message !== 'string') return message;
  const exact = EXACT.get(message);
  if (exact !== undefined) return exact;
  for (const [pattern, build] of PATTERNS) {
    const match = pattern.exec(message);
    if (match) return build(match);
  }
  return message; // nieznany komunikat: bez zmian
}

module.exports = { translateServerMessage };
