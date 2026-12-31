'use strict';
/* KOPciuszek UK — frontend połączony z API serwera (ten sam adres co strona).
   Token JWT w localStorage. Płatności Stripe Checkout, gdy serwer ma klucze;
   bez kluczy zamówienia testowe jak dotąd. */
const API = new URLSearchParams(location.search).get('api')
  || (location.protocol.startsWith('http') ? '' : 'https://kopciuszek-uk-server-production.up.railway.app');
const app = document.getElementById('app');
/* ---------- Język interfejsu: polski (domyślny) / angielski ----------
   Wybór zapisany w localStorage (kop_lang). Teksty UI oznaczamy t('polski tekst');
   słownik STR_EN tłumaczy je na angielski, brak wpisu = tekst polski.
   Treści użytkowników (tytuły, opisy, wiadomości) nigdy nie przechodzą przez t(). */
let lang = 'pl';
try { if (localStorage.getItem('kop_lang') === 'en') lang = 'en'; } catch { /* brak localStorage */ }
const locale = () => (lang === 'en' ? 'en-GB' : 'pl-PL');
const STR_EN = {
  "KOPciuszek UK — znajdź swój ciuszek": "KOPciuszek UK — find your outfit",
  "Polski marketplace ubrań w Wielkiej Brytanii. Kupuj, sprzedawaj i licytuj własne ciuchy, a asystent AI pomoże wysłać paczkę UK–Polska.": "A Polish clothing marketplace in the United Kingdom. Buy, sell and bid on clothes, and let the AI assistant help you send a parcel between the UK and Poland.",
  "KOPciuszek UK — strona główna": "KOPciuszek UK — home page",
  "znajdź swój ciuszek": "find your outfit",
  "polski marketplace nowych i używanych ubrań w UK.": "a Polish marketplace for new and used clothes in the UK.",
  "Płatności kartą obsługuje Stripe. Ceny paczek u asystenta AI są przykładowe, etykiety wysyłkowe w aplikacji wkrótce.": "Card payments are handled by Stripe. Parcel prices in the AI assistant are examples; shipping labels in the app are coming soon.",
  "Polityka prywatności": "Privacy policy",
  "Usuwanie konta": "Delete account",
  "Damskie": "Women's",
  "Męskie": "Men's",
  "Dziecięce": "Kids'",
  "Buty": "Shoes",
  "Akcesoria": "Accessories",
  "Nowy z metką": "New with tags",
  "Nowy bez metki": "New without tags",
  "Bardzo dobry": "Very good",
  "Dobry": "Good",
  "Dostateczny": "Fair",
  "Wysyłka": "Shipping",
  "Odbiór osobisty": "Collection in person",
  "Wysyłka lub odbiór": "Shipping or collection",
  "📦 Wysyłkę organizujesz sam/sama: możesz nadać paczkę na poczcie z kartką z adresem i znaczkami albo kupić etykietę kurierską za niewielką opłatę. Koszt wysyłki dolicz do ceny albo ustal z kupującym na czacie. Etykiety prosto w aplikacji — wkrótce.": "📦 You arrange shipping yourself: post the parcel at the Post Office with an address card and stamps, or buy a courier label for a small fee. Add the shipping cost to the price or agree it with the buyer in chat. Shipping labels directly in the app — coming soon.",
  "📦 Wysyłkę organizuje sprzedawca: na poczcie z kartką z adresem i znaczkami albo etykietą kurierską za niewielką opłatą. Koszt wysyłki ustal ze sprzedawcą na czacie — cena ogłoszenia może go nie zawierać. Etykiety prosto w aplikacji — wkrótce.": "📦 The seller arranges shipping: at the Post Office with an address card and stamps, or with a courier label for a small fee. Agree the shipping cost with the seller in chat — the listing price may not include it. Shipping labels directly in the app — coming soon.",
  "{n} oferta": "{n} bid",
  "{n} oferty": "{n} bids",
  "{n} ofert": "{n} bids",
  "zakończona": "ended",
  "za {n} min": "in {n} min",
  "za {h} godz.": "in {h} h",
  "za {h} godz. {m} min": "in {h} h {m} min",
  "za {d} dzień": "in {d} day",
  "za {d} dni": "in {d} days",
  "za {d} dzień {h} godz.": "in {d} day {h} h",
  "za {d} dni {h} godz.": "in {d} days {h} h",
  "aukcja zakończona": "auction ended",
  "kończy się za {m} min {s} s": "ends in {m} min {s} s",
  "kończy się {time}": "ends {time}",
  "Brak połączenia z serwerem. Sprawdź internet i spróbuj ponownie.": "No connection to the server. Check your internet and try again.",
  "Coś poszło nie tak. Spróbuj ponownie.": "Something went wrong. Please try again.",
  "⚠ Zakup testowy — nie pobieramy prawdziwych pieniędzy i nic nie jest wysyłane.": "⚠ Test purchase — no real money is taken and nothing is sent.",
  "🔒 Bezpieczna płatność Stripe (karta, Apple Pay, Google Pay).": "🔒 Secure Stripe payment (card, Apple Pay, Google Pay).",
  "🧪 Płatność testowa Stripe — użyj karty 4242 4242 4242 4242, prawdziwe pieniądze nie są pobierane.": "🧪 Stripe test payment — use card 4242 4242 4242 4242; no real money is taken.",
  "Zaloguj się albo załóż konto, żeby kontynuować.": "Log in or create an account to continue.",
  "Wylogowano. Do zobaczenia!": "Logged out. See you soon!",
  "Ogłoszenia": "Listings",
  "📦 Wyślij paczkę": "📦 Send a parcel",
  "＋ Wystaw": "＋ Sell",
  "♥ Ulubione": "♥ Favourites",
  "Czat": "Chat",
  "Moje konto ({name})": "My account ({name})",
  "Panel właściciela": "Owner panel",
  "Wyloguj": "Log out",
  "Zaloguj / Załóż konto": "Log in / Sign up",
  "Start": "Home",
  "Paczka": "Parcel",
  "Wystaw": "Sell",
  "Konto": "Account",
  "od {price}": "from {price}",
  "zakończona · wygrał(a): {name}": "ended · won by {name}",
  "Ulubione": "Favourites",
  "Dodaj do ulubionych": "Add to favourites",
  "rozmiar {size}": "size {size}",
  "🔨 Aukcja": "🔨 Auction",
  "przykład": "example",
  "sprzedane": "sold",
  "Dodano do ulubionych ♥": "Added to favourites ♥",
  "Usunięto z ulubionych.": "Removed from favourites.",
  "Ładowanie…": "Loading…",
  "Ładowanie ogłoszeń…": "Loading listings…",
  "Oszustwo / próba wyłudzenia": "Scam / attempted fraud",
  "Nieodpowiednie zdjęcia": "Inappropriate photos",
  "Spam / reklama": "Spam / advertising",
  "Obraźliwe treści": "Offensive content",
  "Zakazany towar": "Prohibited item",
  "Inne": "Other",
  "Elektronika": "Electronics",
  "Kosmetyki": "Cosmetics",
  "Dom": "Home",
  "Sport": "Sport",
  "⚠ Zgłoś": "⚠ Report",
  "🚫 Zablokuj {name}": "🚫 Block {name}",
  "Powód zgłoszenia": "Reason for reporting",
  "Opis (opcjonalnie)": "Description (optional)",
  "Co jest nie tak?": "What is wrong?",
  "Wyślij zgłoszenie": "Send report",
  "Anuluj": "Cancel",
  "Zgłoszenie wysłane. Dziękujemy!": "Report sent. Thank you!",
  "Zablokować użytkownika {name}?\n\nNie zobaczysz jego/jej ogłoszeń i nie będzie mógł/mogła do Ciebie pisać. Blokadę cofniesz w Moje konto.": "Block user {name}?\n\nYou will not see their listings and they will not be able to message you. You can undo the block in My account.",
  "Użytkownik zablokowany.": "User blocked.",
  "Polskie ciuchy w UK.": "Polish clothes in the UK.",
  "Znajdź swój ciuszek.": "Find your outfit.",
  "Kupuj i sprzedawaj ubrania, buty, kosmetyki, elektronikę i inne rzeczy — po polsku, bez prowizji na start dla kupujących. Możesz też licytować na aukcjach 🔨 albo zapytać asystenta AI o wysyłkę paczki UK ⇄ Polska 📦.": "Buy and sell clothes, shoes, cosmetics, electronics and more — in Polish or English, with no buyer commission to start. You can also bid in auctions 🔨 or ask the AI assistant about sending a parcel between the UK and Poland 📦.",
  "Szukaj: sukienka, Nike, bluza…": "Search: dress, Nike, hoodie…",
  "Wszystkie kategorie": "All categories",
  "Rozmiar": "Size",
  "Miasto": "City",
  "Cena od (£)": "Price from (£)",
  "Cena do (£)": "Price to (£)",
  "Typ sprzedaży": "Sale type",
  "Wszystkie": "All",
  "Kup teraz": "Buy now",
  "🔨 Aukcje": "🔨 Auctions",
  "Najnowsze": "Newest",
  "Cena: od najniższej": "Price: lowest first",
  "Cena: od najwyższej": "Price: highest first",
  "Szukaj": "Search",
  "Brak ogłoszeń": "No listings",
  "Nic tu jeszcze nie ma dla tych filtrów. Bądź pierwszą osobą i wystaw coś swojego!": "Nothing matches these filters yet. Be the first and list something of yours!",
  "＋ Wystaw ogłoszenie": "＋ Create a listing",
  "Ogłoszeń: {n}": "Listings: {n}",
  "← Wróć do ogłoszeń": "← Back to listings",
  "końcowa oferta": "final bid",
  "cena wywoławcza — brak ofert": "starting price — no bids",
  "aktualna oferta": "current bid",
  "cena wywoławcza — brak ofert, bądź pierwszą osobą!": "starting price — no bids yet, be the first!",
  "🔨 Aukcja zakończona": "🔨 Auction ended",
  "🏆 Aukcję wygrał(a) {name} za {price}.": "🏆 {name} won the auction for {price}.",
  "Aukcja zakończyła się bez ofert — nikt nie licytował.": "The auction ended with no bids — nobody bid.",
  "🎉 Wygrałeś/wygrałaś tę aukcję! Zapłać {price}": "🎉 You won this auction! Please pay {price}",
  " do {date} (48 godzin od zakończenia)": " by {date} (48 hours after the auction ended)",
  "Zapłać kartą {price}": "Pay by card {price}",
  "✅ Opłacone — dziękujemy! Sprzedawca wyśle rzecz po ustaleniu na czacie.": "✅ Paid — thank you! The seller will send the item once you agree the details in chat.",
  "Termin zapłaty minął, zamówienie oznaczono jako niezapłacone.": "The payment deadline has passed and the order is marked as unpaid.",
  "Zwycięzca aukcji płaci przez Stripe w ciągu 48 godzin od zakończenia.": "The auction winner pays via Stripe within 48 hours of the auction ending.",
  "⚠ Płatność za wygraną aukcję jest na razie TESTOWA — nie pobieramy prawdziwych pieniędzy i nic nie jest wysyłane.": "⚠ Payment for a won auction is currently a TEST — no real money is taken and nothing is sent.",
  "🔨 To Twoja aukcja": "🔨 This is your auction",
  "Nie możesz licytować własnego ogłoszenia.": "You cannot bid on your own listing.",
  "Aktualnie prowadzi {name} z ofertą {price}.": "{name} is currently leading with a bid of {price}.",
  "Na razie brak ofert — udostępnij ogłoszenie znajomym!": "No bids yet — share the listing with friends!",
  "Zwycięzca zapłaci przez Stripe w 48 godzin; wypłatę otrzymasz od właściciela po zapłacie.": "The winner will pay via Stripe within 48 hours; you will receive your payout from the owner after payment.",
  "⚠ Płatność po zakończeniu aukcji jest na razie testowa.": "⚠ Payment after the auction ends is currently a test.",
  "🔨 Aukcja przykładowa": "🔨 Example auction",
  "To ogłoszenie przykładowe — nie można na nie licytować. Wystaw własną aukcję, żeby zobaczyć, jak działa.": "This is an example listing — you cannot bid on it. Create your own auction to see how it works.",
  "🔨 Chcesz licytować?": "🔨 Want to bid?",
  "Zaloguj się albo załóż konto, żeby złożyć ofertę. Aktualna oferta:": "Log in or create an account to place a bid. Current bid:",
  "brak — cena wywoławcza {price}": "none — starting price {price}",
  "Zaloguj się i licytuj": "Log in and bid",
  "Wygrywając, płacisz przez Stripe w ciągu 48 godzin.": "If you win, you pay via Stripe within 48 hours.",
  "⚠ Licytacja i płatność są na razie testowe — bez prawdziwych pieniędzy.": "⚠ Bidding and payment are currently tests — no real money.",
  "🔨 Licytuj": "🔨 Place a bid",
  "Prowadzi {name} z ofertą {price}.": "{name} is leading with a bid of {price}.",
  "Brak ofert — cena wywoławcza to {price}.": "No bids — the starting price is {price}.",
  "Minimalna oferta:": "Minimum bid:",
  "Twoja oferta (£)": "Your bid (£)",
  "Licytuj 🔨": "Bid 🔨",
  "Wygrywając, płacisz przez Stripe w ciągu 48 godzin od zakończenia aukcji.": "If you win, you pay via Stripe within 48 hours of the auction ending.",
  "⚠ Licytacja testowa — wygrywając, nie płacisz prawdziwych pieniędzy.": "⚠ Test bidding — if you win, you do not pay real money.",
  "Historia ofert ({n})": "Bid history ({n})",
  "Brak ofert. Pierwsza oferta może być Twoja!": "No bids. The first bid could be yours!",
  "Edytuj ogłoszenie": "Edit listing",
  "Usuń": "Delete",
  "Napisz do sprzedawcy": "Message the seller",
  "♥ W ulubionych": "♥ In favourites",
  "♡ Do ulubionych": "♡ Add to favourites",
  "Sprzedane": "Sold",
  "Przykład — nie na sprzedaż": "Example — not for sale",
  "Kup teraz (test)": "Buy now (test)",
  "← Wszystkie ogłoszenia": "← All listings",
  "ogłoszenie przykładowe": "example listing",
  "Zdjęcie {n}": "Photo {n}",
  "Cena wywoławcza": "Starting price",
  "Aktualna oferta": "Current bid",
  "brak ofert": "no bids",
  "Prowadzi": "Leading bidder",
  "Liczba ofert": "Number of bids",
  "Koniec aukcji": "Auction ends",
  "Kategoria": "Category",
  "Stan": "Condition",
  "Marka": "Brand",
  "Dostawa": "Delivery",
  "Sprzedawca": "Seller",
  "Dodano": "Listed on",
  "Usuń (admin)": "Delete (admin)",
  "Podaj kwotę oferty w funtach.": "Enter your bid amount in pounds.",
  "Składam ofertę…": "Placing bid…",
  "🔨 Oferta {price} przyjęta — prowadzisz w aukcji!": "🔨 Bid of {price} accepted — you are leading the auction!",
  "Przekierowanie do Stripe…": "Redirecting to Stripe…",
  "Kupujesz „{title}” za {price}.\n\nPrzejdziesz do bezpiecznej płatności Stripe. Kontynuować?": "You are buying “{title}” for {price}.\n\nYou will go to secure Stripe payment. Continue?",
  "Kupujesz testowo „{title}” za {price} przez Stripe (karta testowa 4242 4242 4242 4242).\n\nPrawdziwe pieniądze nie zostaną pobrane. Kontynuować?": "You are making a test purchase of “{title}” for {price} via Stripe (test card 4242 4242 4242 4242).\n\nNo real money will be taken. Continue?",
  "Kupujesz testowo „{title}” za {price}.\n\nTo zakup TESTOWY: pieniądze nie zostaną pobrane, a rzecz nie zostanie wysłana. Kontynuować?": "You are making a test purchase of “{title}” for {price}.\n\nThis is a TEST purchase: no money will be taken and the item will not be sent. Continue?",
  "Przetwarzanie…": "Processing…",
  "✅ Zamówienie testowe przyjęte ({price}).": "✅ Test order accepted ({price}).",
  "Zobacz moje zamówienia": "See my orders",
  "Kupione (test)": "Bought (test)",
  "Na pewno usunąć to ogłoszenie? Tej operacji nie da się cofnąć.": "Delete this listing for good? This cannot be undone.",
  "Ogłoszenie usunięte.": "Listing deleted.",
  "Twoje konto": "Your account",
  "Przeglądać ogłoszenia możesz bez konta. Konto jest potrzebne, żeby wystawiać, pisać do sprzedawców i kupować.": "You can browse listings without an account. An account is needed to sell, message sellers and buy.",
  "Zaloguj się": "Log in",
  "Email": "Email",
  "Hasło": "Password",
  "Nie masz konta? Załóż je": "No account yet? Create one",
  "Nazwa użytkownika (widoczna przy ogłoszeniach)": "Username (shown with your listings)",
  "np. AniaZLondynu": "e.g. AnnaFromLondon",
  "np. Bracknell": "e.g. Bracknell",
  "Hasło (min. 8 znaków)": "Password (min. 8 characters)",
  "Załóż konto": "Create account",
  "Zalogowano. Cześć, {name}!": "Logged in. Hi, {name}!",
  "Konto założone. Cześć, {name}!": "Account created. Hi, {name}!",
  "Nie udało się wczytać zdjęcia „{name}”. Wybierz inne zdjęcie (JPG/PNG).": "Could not load the photo “{name}”. Choose another photo (JPG/PNG).",
  "Możesz edytować tylko własne ogłoszenia.": "You can only edit your own listings.",
  "Wystaw ogłoszenie": "Create a listing",
  "Tytuł *": "Title *",
  "np. Dresy Diesel, szerokie nogawki": "e.g. Diesel sweatpants, wide leg",
  "Kategoria *": "Category *",
  "Stan *": "Condition *",
  "np. Diesel": "e.g. Diesel",
  "np. L albo 42": "e.g. L or 42",
  "Typ sprzedaży *": "Sale type *",
  "stała cena": "fixed price",
  "licytacja": "bidding",
  "Czas trwania aukcji": "Auction duration",
  "{d} dzień": "{d} day",
  "{d} dni": "{d} days",
  "Wygrywa najwyższa oferta złożona przed końcem aukcji.": "The highest bid placed before the auction ends wins.",
  "Zwycięzca płaci kartą przez Stripe w ciągu 48 godzin.": "The winner pays by card via Stripe within 48 hours.",
  "Płatność za wygraną aukcję jest na razie testowa (bez prawdziwych pieniędzy).": "Payment for a won auction is currently a test (no real money).",
  " Zmiana czasu trwania ustawi koniec aukcji od nowa — przy złożonych ofertach serwer odrzuci zmianę ceny, typu i czasu.": " Changing the duration will reset the auction end time — if bids have been placed, the server will reject changes to the price, type and duration.",
  "Cena wywoławcza (£) *": "Starting price (£) *",
  "Cena (£) *": "Price (£) *",
  "np. 28": "e.g. 28",
  "Opis": "Description",
  "Stan, wymiary, powód sprzedaży…": "Condition, measurements, reason for selling…",
  "Status": "Status",
  "Aktywne": "Active",
  "Zakończone (aukcja)": "Ended (auction)",
  "Zdjęcia (maks. 5)": "Photos (max. 5)",
  "Dodaj zdjęcia z telefonu lub komputera — zmniejszymy je automatycznie przed wysyłką.": "Add photos from your phone or computer — we will shrink them automatically before upload.",
  "Zapisz zmiany": "Save changes",
  "Usuń zdjęcie": "Remove photo",
  "Zdjęć: {n} / 5": "Photos: {n} / 5",
  "Brak zdjęć — ogłoszenie ze zdjęciem sprzedaje się dużo lepiej.": "No photos — listings with photos sell much better.",
  "Możesz dodać maksymalnie 5 zdjęć. Usuń któreś zdjęcie albo wybierz mniej plików.": "You can add up to 5 photos. Remove a photo or choose fewer files.",
  "Przygotowuję zdjęcia…": "Preparing photos…",
  "Plik „{name}” nie jest zdjęciem.": "The file “{name}” is not a photo.",
  "Wysyłanie…": "Sending…",
  "Zapisano zmiany.": "Changes saved.",
  "Ogłoszenie wystawione! 🎉": "Listing published! 🎉",
  "Nie masz jeszcze ulubionych. Kliknij serduszko przy ogłoszeniu.": "You have no favourites yet. Tap the heart on a listing.",
  "Przeglądaj ogłoszenia": "Browse listings",
  "Cześć, {name}!": "Hi, {name}!",
  " · konto właściciela": " · owner account",
  "na KOPciuszku od {date}": "on KOPciuszek since {date}",
  "Zamówienia ({n})": "Orders ({n})",
  "Moje aktywne ogłoszenia ({n})": "My active listings ({n})",
  "Nie masz aktywnych ogłoszeń.": "You have no active listings.",
  "💸 Wypłaty za sprzedaż": "💸 Payouts for your sales",
  "Sprawdzam status konta wypłat…": "Checking your payout account status…",
  "Profil": "Profile",
  "Nazwa użytkownika": "Username",
  "O mnie": "About me",
  "Kilka słów o Tobie…": "A few words about you…",
  "Zapisz profil": "Save profile",
  "🚫 Zablokowani użytkownicy": "🚫 Blocked users",
  "🗑 Usuń konto": "🗑 Delete account",
  "Usunięcie konta jest {strong}. Znikną: Twoje konto, ogłoszenia ze zdjęciami, ulubione i wiadomości czatu, a logowanie przestanie działać. Zamówienia zachowamy wyłącznie w formie zanonimizowanej (bez danych osobowych) ze względów księgowych. Szczegóły:": "Deleting your account is {strong}. The following will disappear: your account, listings with photos, favourites and chat messages, and you will no longer be able to log in. Orders will be kept only in anonymised form (without personal data) for accounting reasons. Details:",
  "nieodwracalne": "irreversible",
  "Hasło do konta (potwierdzenie)": "Account password (confirmation)",
  "To konto właściciela — wpisz dodatkowo dokładnie swoją nazwę użytkownika ({name})": "This is the owner account — also type your exact username ({name})",
  "Usuń konto na zawsze": "Delete account permanently",
  "Profil zapisany.": "Profile saved.",
  "Na pewno usunąć konto na zawsze?\n\nOgłoszenia, zdjęcia, ulubione i wiadomości znikną, a logowanie przestanie działać. Tej operacji nie da się cofnąć.": "Delete your account permanently?\n\nListings, photos, favourites and messages will disappear and you will no longer be able to log in. This cannot be undone.",
  "Konto zostało usunięte.": "Your account has been deleted.",
  "Nikogo nie zablokowałeś/zablokowałaś. Użytkownika zablokujesz przy jego ogłoszeniu albo w czacie.": "You have not blocked anyone. You can block a user from their listing or in chat.",
  "zablokowano {date}": "blocked on {date}",
  "Odblokuj": "Unblock",
  "Odblokowano użytkownika.": "User unblocked.",
  "Po sprzedaży KOPciuszek pobiera prowizję {percent}%.": "After a sale, KOPciuszek charges a {percent}% commission.",
  "Twoja część trafia {strong} na Twoje konto Stripe i dalej na konto bankowe.": "Your share goes {strong} to your Stripe account and then to your bank account.",
  "automatycznie": "automatically",
  "Bez podłączonego konta wypłatę przelewa Ci ręcznie właściciel KOPciuszka.": "Without a connected account, the KOPciuszek owner transfers your payout manually.",
  "✅ Konto wypłat Stripe aktywne — wypłaty automatyczne.": "✅ Stripe payout account active — automatic payouts.",
  "⏳ Konto wypłat utworzone, ale Stripe czeka na dokończenie danych albo weryfikację. Kliknij poniżej, żeby dokończyć.": "⏳ Payout account created, but Stripe is waiting for you to finish your details or verification. Click below to finish.",
  "Dokończ dane wypłat w Stripe": "Finish payout details in Stripe",
  "Połącz konto wypłat Stripe": "Connect a Stripe payout account",
  "Stripe poprosi o dane osobowe i konto bankowe (weryfikacja tożsamości). KOPciuszek nie widzi Twojego konta bankowego.": "Stripe will ask for your personal details and bank account (identity verification). KOPciuszek does not see your bank account.",
  "✅ Wypłaty automatyczne włączone!": "✅ Automatic payouts are on!",
  "💸 Konto wypłat Stripe": "💸 Stripe payout account",
  "Po każdej sprzedaży Twoja część (cena minus prowizja 10%) trafi automatycznie na Twoje konto bankowe przez Stripe.": "After each sale, your share (price minus the 10% commission) will go automatically to your bank account via Stripe.",
  "Stripe przyjął dane. Jeśli weryfikacja jeszcze trwa, status zaktualizuje się sam — sprawdź za chwilę w sekcji Wypłaty. Do tego czasu wypłaty robi ręcznie właściciel.": "Stripe has received your details. If verification is still in progress, the status will update by itself — check the Payouts section in a moment. Until then, payouts are made manually by the owner.",
  "Moje konto": "My account",
  "Zamówienia": "Orders",
  "✅ opłacone": "✅ paid",
  "⏳ oczekuje płatności": "⏳ awaiting payment",
  "⏳ oczekuje płatności do {date}": "⏳ awaiting payment by {date}",
  "❌ niezapłacone (termin minął)": "❌ unpaid (deadline passed)",
  "⚠ opłacone — wymaga zwrotu (rzecz sprzedana komu innemu)": "⚠ paid — refund needed (item sold to someone else)",
  "zakup testowy": "test purchase",
  "🏆 wygrana aukcja (test)": "🏆 won auction (test)",
  "🔨 sprzedaż z aukcji (test)": "🔨 auction sale (test)",
  "Moje zamówienia": "My orders",
  "Zakupy, sprzedaże i wygrane aukcje. Płatności obsługuje Stripe; przy sprzedaży z aktywnym kontem wypłat pieniądze trafiają do Ciebie automatycznie, bez konta przelewa je właściciel KOPciuszka.": "Purchases, sales and won auctions. Payments are handled by Stripe; if you sell with an active payout account the money reaches you automatically, otherwise the KOPciuszek owner transfers it.",
  "Zakupy, sprzedaże i wygrane aukcje testowe — prawdziwe płatności (Stripe) będą podpięte w kolejnym kroku.": "Test purchases, sales and won auctions — real payments (Stripe) will be connected in the next step.",
  "Kupno": "Purchase",
  "Sprzedaż": "Sale",
  "status: {status}": "status: {status}",
  "prowizja KOPciuszka {price}": "KOPciuszek commission {price}",
  "do wypłaty {price}": "payout {price}",
  "(automatycznie przez Stripe)": "(automatically via Stripe)",
  "(ręcznie od właściciela)": "(manually from the owner)",
  "Zapłać kartą": "Pay by card",
  "Ogłoszenie": "Listing",
  "Brak zamówień.": "No orders.",
  "Przekierowanie…": "Redirecting…",
  "💳 Płatność": "💳 Payment",
  "Zaloguj się, żeby potwierdzić płatność i zobaczyć zamówienie.": "Log in to confirm the payment and see your order.",
  "✅ Płatność przyjęta!": "✅ Payment accepted!",
  "Zamówienie {title}za {price} jest opłacone.": "Your order {title}for {price} is paid.",
  "Ustal ze sprzedawcą wysyłkę albo odbiór na czacie.": "Agree shipping or collection with the seller in chat.",
  "⏳ Płatność w trakcie potwierdzania": "⏳ Payment being confirmed",
  "Stripe jeszcze potwierdza płatność. Odśwież tę stronę za chwilę albo sprawdź status w zamówieniach.": "Stripe is still confirming the payment. Refresh this page in a moment or check the status in your orders.",
  "Płatność anulowana": "Payment cancelled",
  "Nie pobrano żadnych pieniędzy. Możesz spróbować ponownie, gdy będziesz gotowy/gotowa.": "No money was taken. You can try again when you are ready.",
  "Wróć do ogłoszenia": "Back to the listing",
  "na KOPciuszku od {date} · sprzedanych: {n}": "on KOPciuszek since {date} · sold: {n}",
  "sprzedanych: {n}": "sold: {n}",
  "🚫 Zablokowałeś/zablokowałaś tego użytkownika — jego/jej ogłoszenia są ukryte. Blokadę cofniesz w Moje konto.": "🚫 You have blocked this user — their listings are hidden. You can undo the block in My account.",
  "Ogłoszenia sprzedawcy ({n})": "Seller's listings ({n})",
  "Brak aktywnych ogłoszeń.": "No active listings.",
  "← Wróć": "← Back",
  "Rozmowy o ogłoszeniach.": "Conversations about listings.",
  "Brak wiadomości — napisz pierwszą!": "No messages — write the first one!",
  "Brak rozmów. Wejdź w ogłoszenie i kliknij „Napisz do sprzedawcy”.": "No conversations. Open a listing and click “Message the seller”.",
  "← Wszystkie rozmowy": "← All conversations",
  "Zobacz ogłoszenie": "See the listing",
  "Rozmowa z {name}": "Conversation with {name}",
  "🚫 Blokada jest aktywna — nie możecie do siebie pisać. Blokadę cofniesz w Moje konto.": "🚫 A block is active — you cannot message each other. You can undo the block in My account.",
  "Brak wiadomości. Przywitaj się! 👋": "No messages. Say hello! 👋",
  "Napisz wiadomość…": "Write a message…",
  "Wyślij": "Send",
  "⏳ oczekuje płatności ": "⏳ awaiting payment",
  "💳 opłacona — kupujemy etykietę": "💳 paid — buying the label",
  "🏷️ etykieta gotowa": "🏷️ label ready",
  "⚠ problem z etykietą — skontaktuj się z obsługą": "⚠ label problem — contact support",
  "zamówienie złożone": "order placed",
  "nadana w punkcie": "dropped off",
  "odebrana przez kuriera": "collected by courier",
  "w drodze": "in transit",
  "w sortowni": "at the depot",
  "doręczenie zaplanowane": "delivery scheduled",
  "doręczona ✅": "delivered ✅",
  "problem z dostawą ⚠": "delivery problem ⚠",
  "nadanie: {date}": "drop-off: {date}",
  "Do: {name}, {town} {postcode}": "To: {name}, {town} {postcode}",
  "🏷️ Pobierz etykietę PDF": "🏷️ Download the PDF label",
  "ℹ Prawdziwe paczki UK → Polska są włączone: ceny poniżej są prawdziwe (Parcel2Go + opłata serwisowa {fee}), płatność kartą Stripe, etykieta PDF po zapłacie. Ceny w asystencie AI niżej nadal są przykładowe. Podatki celne w Polsce może zapłacić odbiorca.": "ℹ Real UK → Poland parcels are enabled: the prices below are real (Parcel2Go + {fee} service fee), card payment via Stripe, PDF label after payment. Prices in the AI assistant below are still examples. Customs taxes in Poland may be payable by the recipient.",
  "🚚 Wyślij prawdziwą paczkę UK → Polska": "🚚 Send a real parcel UK → Poland",
  "Kod pocztowy nadawcy (UK) *": "Sender's postcode (UK) *",
  "np. RG12 7BD": "e.g. RG12 7BD",
  "Kod pocztowy odbiorcy (PL) *": "Recipient's postcode (PL) *",
  "np. 89-500": "e.g. 89-500",
  "Powód wysyłki": "Reason for sending",
  "🎁 Prezent": "🎁 Gift",
  "🛍️ Sprzedaż": "🛍️ Sale",
  "📄 Dokumenty": "📄 Documents",
  "Waga (kg) *": "Weight (kg) *",
  "Wartość zawartości (£) *": "Contents value (£) *",
  "Długość (cm) *": "Length (cm) *",
  "Szerokość (cm) *": "Width (cm) *",
  "Wysokość (cm) *": "Height (cm) *",
  "Pokaż prawdziwe ceny": "Show real prices",
  "📦 Moje paczki": "📦 My parcels",
  "Pobieram ceny Parcel2Go…": "Fetching Parcel2Go prices…",
  "Brak usług dla tej paczki. Sprawdź wagę, wymiary i kody pocztowe.": "No services for this parcel. Check the weight, dimensions and postcodes.",
  "Wybierz usługę (cena z opłatą serwisową)": "Choose a service (price includes the service fee)",
  "nadanie: {type}": "drop-off: {type}",
  "dostawa ok. {date}": "delivery around {date}",
  "Wybieram tę usługę": "Choose this service",
  "Imię i nazwisko *": "Full name *",
  "Telefon *": "Phone *",
  "Numer domu/mieszkania *": "House/flat number *",
  "Ulica *": "Street *",
  "Kod pocztowy *": "Postcode *",
  "Powiat/województwo": "County/voivodeship",
  "Zaloguj się, żeby zamówić paczkę.": "Log in to order a parcel.",
  "Dane do etykiety: {service} — {price}": "Label details: {service} — {price}",
  "🇬🇧 Nadawca (UK)": "🇬🇧 Sender (UK)",
  "🇵🇱 Odbiorca (Polska)": "🇵🇱 Recipient (Poland)",
  "🛃 Deklaracja celna": "🛃 Customs declaration",
  "Zawartość po angielsku *": "Contents in English *",
  "np. used clothes": "e.g. used clothes",
  "Ilość sztuk": "Quantity",
  "Kod taryfowy HS (opcjonalnie)": "HS tariff code (optional)",
  "np. 630900": "e.g. 630900",
  "Kraj pochodzenia": "Country of origin",
  "Kod produktu ItemSku *": "ItemSku product code *",
  "Kod producenta ManufacturerId *": "ManufacturerId code *",
  "Kod kreskowy Barcode *": "Barcode *",
  "Data nadania": "Drop-off date",
  "Płacisz kartą przez Stripe {total} (etykieta {label} + opłata serwisowa {fee}). Etykietę PDF kupimy dopiero po zapłacie. Podatki celne w Polsce może zapłacić odbiorca.": "You pay {total} by card via Stripe (label {label} + {fee} service fee). We buy the PDF label only after payment. Customs taxes in Poland may be payable by the recipient.",
  "Przekierowuję do Stripe…": "Redirecting to Stripe…",
  "📦 Paczka": "📦 Parcel",
  "Zaloguj się, żeby potwierdzić płatność i pobrać etykietę.": "Log in to confirm the payment and download the label.",
  "✅ Paczka opłacona, etykieta gotowa!": "✅ Parcel paid, label ready!",
  "Wydrukuj etykietę, naklej na paczkę i nadaj ją w punkcie albo przekaż kurierowi — zależnie od wybranej usługi.": "Print the label, stick it on the parcel and drop it off or hand it to the courier — depending on the service you chose.",
  "Moje paczki": "My parcels",
  "💳 Płatność przyjęta": "💳 Payment accepted",
  "Kupujemy etykietę — odśwież tę stronę za chwilę albo sprawdź „Moje paczki”.": "We are buying the label — refresh this page in a moment or check “My parcels”.",
  "Stripe jeszcze potwierdza płatność. Odśwież tę stronę za chwilę.": "Stripe is still confirming the payment. Refresh this page in a moment.",
  "📦 Wyślij paczkę — asystent AI": "📦 Send a parcel — AI assistant",
  "Opisz, co wysyłasz między UK a Polską, a asystent podpowie, jak zapakować, na co uważać przy odprawie celnej i ile mniej więcej kosztuje wysyłka.": "Describe what you are sending between the UK and Poland and the assistant will advise how to pack it, what to watch out for at customs and roughly what shipping costs.",
  "ℹ Asystent tylko doradza. Ceny przewoźników są {strong} — prawdziwe ceny i etykiety pojawią się po podpisaniu umowy z przewoźnikiem. Nic tu nie zamawiasz i za nic nie płacisz. Sprzedając ubrania na KOPciuszku, na razie nadajesz paczkę sam/sama: na poczcie z kartką z adresem i znaczkami albo etykietą kurierską za niewielką opłatę, a koszt wysyłki ustalasz z kupującym. Etykiety prosto w aplikacji będą dostępne wkrótce.": "ℹ The assistant only gives advice. Carrier prices are {strong} — real prices and labels will appear once we sign an agreement with a carrier. You order nothing here and pay for nothing. When selling clothes on KOPciuszek, for now you post the parcel yourself: at the Post Office with an address card and stamps, or with a courier label for a small fee, and you agree the shipping cost with the buyer. Shipping labels directly in the app are coming soon.",
  "przykładowe": "examples",
  "Co jest w paczce? *": "What is in the parcel? *",
  "np. 2 bluzy, buty sportowe i książka dla mamy": "e.g. 2 hoodies, trainers and a book for mum",
  "Kierunek *": "Direction *",
  "🇬🇧 UK → 🇵🇱 Polska": "🇬🇧 UK → 🇵🇱 Poland",
  "🇵🇱 Polska → 🇬🇧 UK": "🇵🇱 Poland → 🇬🇧 UK",
  "Wartość zawartości (£)": "Contents value (£)",
  "np. 3": "e.g. 3",
  "opcjonalnie": "optional",
  "np. 40": "e.g. 40",
  "np. 30": "e.g. 30",
  "np. 20": "e.g. 20",
  "Zapytaj asystenta 🤖": "Ask the assistant 🤖",
  "💬 Zapytaj asystenta o wysyłkę": "💬 Ask the assistant about shipping",
  "Czy mogę wysłać powerbank?": "Can I send a power bank?",
  "Czy odbiorca zapłaci cło?": "Will the recipient pay customs duty?",
  "Jak zapakować szkło?": "How do I pack glass?",
  "Cześć! 👋 Zapytaj mnie o wysyłkę paczki między UK a Polską — np. co wolno wysłać, jak zapakować albo jak działa odprawa celna.": "Hi! 👋 Ask me about sending a parcel between the UK and Poland — e.g. what you may send, how to pack it or how customs clearance works.",
  "Twoje pytanie…": "Your question…",
  "{n} kg": "{n} kg",
  "Asystent analizuje paczkę… 🤖": "The assistant is analysing your parcel… 🤖",
  "Chwila — sprawdzam zawartość, wagę i przewoźników…": "One moment — checking the contents, weight and carriers…",
  "🤖 Rada asystenta": "🤖 The assistant's advice",
  "⚠ Uwaga:": "⚠ Warning:",
  "waga objętościowa": "volumetric weight",
  "waga rozliczeniowa": "chargeable weight",
  "📦 Jak zapakować": "📦 How to pack",
  "🛃 Odprawa celna": "🛃 Customs clearance",
  "🚚 Przewoźnicy (ceny przykładowe)": "🚚 Carriers (example prices)",
  "cena przykładowa": "example price",
  "czas dostawy: {days}": "delivery time: {days}",
  "Myślę… 🤖": "Thinking… 🤖",
  "Przepraszam, nie mam odpowiedzi na to pytanie.": "Sorry, I do not have an answer to that question.",
  "Panel właściciela jest tylko dla administratora.": "The owner panel is for the administrator only.",
  "Witaj, {name}. Tu widzisz wszystkich użytkowników i ogłoszenia. Płatności Stripe: {status}.": "Welcome, {name}. Here you can see all users and listings. Stripe payments: {status}.",
  "LIVE (prawdziwe pieniądze)": "LIVE (real money)",
  "tryb testowy": "test mode",
  "niepodpięte (zamówienia testowe)": "not connected (test orders)",
  "użytkowników": "users",
  "aktywnych ogłoszeń": "active listings",
  "ogłoszeń przykładowych": "example listings",
  "zamówień": "orders",
  "opłaconych": "paid",
  "oczekuje płatności": "awaiting payment",
  "obrót (opłacone)": "turnover (paid)",
  "prowizja 10%": "10% commission",
  "do wypłaty sprzedawcom (ręcznie)": "owed to sellers (manual)",
  "wypłacone automatycznie (Connect)": "paid out automatically (Connect)",
  "nowych zgłoszeń ⚠": "new reports ⚠",
  "Usuń ogłoszenia przykładowe": "Delete example listings",
  "⚠ Zgłoszenia ({n})": "⚠ Reports ({n})",
  "zgłosił(a): {name}": "reported by: {name}",
  "dotyczy: {name}": "about: {name}",
  "ogłoszenie: {title}": "listing: {title}",
  "Usuń ogłoszenie": "Delete listing",
  "Oznacz załatwione": "Mark as resolved",
  "Oznacz nowe": "Mark as new",
  "Brak zgłoszeń. 🎉": "No reports. 🎉",
  "Użytkownicy ({n})": "Users ({n})",
  "Nazwa": "Name",
  "Rola": "Role",
  "Wypłaty": "Payouts",
  "Od": "Since",
  "✅ automatyczne": "✅ automatic",
  "⏳ w trakcie": "⏳ in progress",
  "ręczne": "manual",
  "Zamówienia ({n})": "Orders ({n})",
  "Kupujący": "Buyer",
  "Cena": "Price",
  "Prowizja": "Commission",
  "Wypłata": "Payout",
  "✅ automatyczna": "✅ automatic",
  "ręczna": "manual",
  "Aktywne ogłoszenia ({n})": "Active listings ({n})",
  "Brak ogłoszeń.": "No listings.",
  "Zgłoszenie zaktualizowane.": "Report updated.",
  "Usunąć zgłoszone ogłoszenie na zawsze?": "Delete the reported listing permanently?",
  "Usunąć wszystkie ogłoszenia przykładowe?": "Delete all example listings?",
  "Usunięto ogłoszeń przykładowych: {n}": "Example listings deleted: {n}",
  "Nie ma takiej strony": "This page does not exist",
  "Wróć do ogłoszeń": "Back to listings",
  "Ogłoszenia — KOPciuszek UK": "Listings — KOPciuszek UK",
  "Konto — KOPciuszek UK": "Account — KOPciuszek UK",
  "Wystaw ogłoszenie — KOPciuszek UK": "Create a listing — KOPciuszek UK",
  "Edytuj ogłoszenie — KOPciuszek UK": "Edit listing — KOPciuszek UK",
  "Ulubione — KOPciuszek UK": "Favourites — KOPciuszek UK",
  "Moje konto — KOPciuszek UK": "My account — KOPciuszek UK",
  "Zamówienia — KOPciuszek UK": "Orders — KOPciuszek UK",
  "Płatność — KOPciuszek UK": "Payment — KOPciuszek UK",
  "Wypłaty — KOPciuszek UK": "Payouts — KOPciuszek UK",
  "Sprzedawca — KOPciuszek UK": "Seller — KOPciuszek UK",
  "Czat — KOPciuszek UK": "Chat — KOPciuszek UK",
  "Paczka — KOPciuszek UK": "Parcel — KOPciuszek UK",
  "Panel właściciela — KOPciuszek UK": "Owner panel — KOPciuszek UK",
  "Data": "Date",
  /* __STR_EN__ */
};
function t(text, vars) {
  let out = lang === 'en' ? (STR_EN[text] ?? text) : text;
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.split('{' + k + '}').join(String(v));
  return out;
}
function setLang(next) {
  lang = next === 'en' ? 'en' : 'pl';
  try { localStorage.setItem('kop_lang', lang); } catch { /* ignoruj */ }
  applyChrome();
  route();
}
function renderLangSwitch() {
  const box = document.getElementById('langswitch');
  if (!box) return;
  box.innerHTML = ['pl', 'en'].map((l) =>
    `<button type="button" data-lang="${l}" class="${lang === l ? 'on' : ''}" aria-pressed="${lang === l}"
      aria-label="${l === 'pl' ? 'Polski' : 'English'}">${l.toUpperCase()}</button>`).join('');
  box.querySelectorAll('[data-lang]').forEach((b) => { b.onclick = () => setLang(b.dataset.lang); });
}
/* Nagłówek, stopka i tytuł strony (statyczne elementy z index.html). */
function applyChrome() {
  document.documentElement.lang = lang;
  document.title = t('KOPciuszek UK — znajdź swój ciuszek');
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.setAttribute('content', t('Polski marketplace ubrań w Wielkiej Brytanii. Kupuj, sprzedawaj i licytuj własne ciuchy, a asystent AI pomoże wysłać paczkę UK–Polska.'));
  const brand = document.querySelector('.brand');
  if (brand) brand.setAttribute('aria-label', t('KOPciuszek UK — strona główna'));
  const tagline = document.getElementById('tagline');
  if (tagline) tagline.textContent = t('znajdź swój ciuszek');
  const foot1 = document.getElementById('footerLine1');
  if (foot1) foot1.innerHTML = '<strong>KOPciuszek UK</strong> — ' + t('polski marketplace nowych i używanych ubrań w UK.');
  const foot2 = document.getElementById('footerLine2');
  if (foot2) foot2.textContent = t('Płatności kartą obsługuje Stripe. Ceny paczek u asystenta AI są przykładowe, etykiety wysyłkowe w aplikacji wkrótce.');
  const footPrivacy = document.getElementById('footerPrivacy');
  if (footPrivacy) footPrivacy.textContent = t('Polityka prywatności');
  const footDelete = document.getElementById('footerDelete');
  if (footDelete) footDelete.textContent = t('Usuwanie konta');
  renderLangSwitch();
  renderNav();
}

const categoriesMap = () => ({ damskie: t('Damskie'), meskie: t('Męskie'), dzieciece: t('Dziecięce'), buty: t('Buty'), akcesoria: t('Akcesoria'), elektronika: t('Elektronika'), kosmetyki: t('Kosmetyki'), dom: t('Dom'), sport: t('Sport'), inne: t('Inne') });
const conditionsMap = () => ({ nowy_z_metka: t('Nowy z metką'), nowy_bez_metki: t('Nowy bez metki'), bardzo_dobry: t('Bardzo dobry'), dobry: t('Dobry'), dostateczny: t('Dostateczny') });
const deliveryMap = () => ({ wysylka: t('Wysyłka'), odbior: t('Odbiór osobisty'), oba: t('Wysyłka lub odbiór') });
/* Wysyłka sprzedanych ubrań: na razie sprzedawca nadaje sam (poczta z kartką
   i znaczkami albo etykieta kurierska); etykiety w aplikacji po Parcel2Go. */
const shippingNoteSeller = () => t('📦 Wysyłkę organizujesz sam/sama: możesz nadać paczkę na poczcie z kartką z adresem i znaczkami albo kupić etykietę kurierską za niewielką opłatę. Koszt wysyłki dolicz do ceny albo ustal z kupującym na czacie. Etykiety prosto w aplikacji — wkrótce.');
const shippingNoteBuyer = () => t('📦 Wysyłkę organizuje sprzedawca: na poczcie z kartką z adresem i znaczkami albo etykietą kurierską za niewielką opłatą. Koszt wysyłki ustal ze sprzedawcą na czacie — cena ogłoszenia może go nie zawierać. Etykiety prosto w aplikacji — wkrótce.');
const SIZES = ['', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46'];

let token = localStorage.getItem('kop_token') || '';
let me = null;
try { me = JSON.parse(localStorage.getItem('kop_user') || 'null'); } catch { me = null; }
let chatTimer = null;
let auctionTimer = null;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gbp = (pence) => '£' + new Intl.NumberFormat(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(pence || 0) / 100);
const imgSrc = (im) => !im ? '' : im.url ? API + im.url
  : im.dataBase64 ? `data:${im.mimeType};base64,${im.dataBase64}` : '';
const datePl = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }); };
const timePl = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };

/* ---------- Aukcje: helpery ---------- */
const isAuction = (l) => !!l && l.saleType === 'aukcja';
const auctionEndedNow = (l) => isAuction(l) && (!!l.auctionEnded || l.status === 'zakonczone'
  || (!!l.auctionEndsAt && Date.parse(l.auctionEndsAt) <= Date.now()));
function bidsLabel(n) {
  n = Number(n || 0);
  if (n === 1) return t('{n} oferta', { n });
  const d = n % 10, h = n % 100;
  return t((d >= 2 && d <= 4 && (h < 12 || h > 14)) ? '{n} oferty' : '{n} ofert', { n });
}
function timeLeftText(iso) {
  const ms = Date.parse(iso) - Date.now();
  if (!iso || isNaN(ms) || ms <= 0) return t('zakończona');
  const min = Math.ceil(ms / 60000);
  if (min < 60) return t('za {n} min', { n: min });
  const hours = Math.floor(min / 60), mins = min % 60;
  if (hours < 24) return mins ? t('za {h} godz. {m} min', { h: hours, m: mins }) : t('za {h} godz.', { h: hours });
  const days = Math.floor(hours / 24), restH = hours % 24;
  return restH ? t(days === 1 ? 'za {d} dzień {h} godz.' : 'za {d} dni {h} godz.', { d: days, h: restH })
    : t(days === 1 ? 'za {d} dzień' : 'za {d} dni', { d: days });
}
function countdownText(iso) {
  const ms = Date.parse(iso) - Date.now();
  if (!iso || isNaN(ms) || ms <= 0) return t('aukcja zakończona');
  const sec = Math.floor(ms / 1000);
  if (sec < 3600) {
    const m = Math.floor(sec / 60), ss = sec % 60;
    return t('kończy się za {m} min {s} s', { m, s: String(ss).padStart(2, '0') });
  }
  return t('kończy się {time}', { time: timeLeftText(iso) });
}

function toast(text) {
  const t = document.getElementById('toast');
  t.textContent = text; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3400);
}

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', 'x-kop-lang': lang, 'x-kop-images': 'url' };
  if (token) headers.Authorization = 'Bearer ' + token;
  let res;
  try {
    res = await fetch(API + path, { method: opts.method || 'GET', headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  } catch {
    throw new Error(t('Brak połączenia z serwerem. Sprawdź internet i spróbuj ponownie.'));
  }
  const data = await res.json().catch(() => ({}));
  if ((opts.method || 'GET') !== 'GET') perfCache.clear();
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith('/api/auth/')) { setAuth('', null); }
    throw new Error(data.error || t('Coś poszło nie tak. Spróbuj ponownie.'));
  }
  return data;
}
/* Krótki cache w pamięci: powrót do listy/ogłoszenia jest natychmiastowy,
   a każda zmiana (POST/PUT/DELETE) czyści cache w api(). */
const perfCache = new Map();
const perfGet = (key, ttlMs) => {
  const hit = perfCache.get(key);
  return hit && Date.now() - hit.at < ttlMs ? hit.data : null;
};
const perfSet = (key, data) => { perfCache.set(key, { at: Date.now(), data }); return data; };
async function fetchListingCached(id) {
  const key = 'listing:' + id;
  const hit = perfGet(key, 20000);
  if (hit) return hit;
  return perfSet(key, (await api('/api/listings/' + encodeURIComponent(id))).listing);
}
let paymentsCfg = null;
async function paymentsConfig() {
  if (paymentsCfg) return paymentsCfg;
  try { paymentsCfg = await api('/api/payments/config'); }
  catch { paymentsCfg = { enabled: false, mode: null }; }
  return paymentsCfg;
}
const paymentsNote = (cfg) => !cfg || !cfg.enabled
  ? t('⚠ Zakup testowy — nie pobieramy prawdziwych pieniędzy i nic nie jest wysyłane.')
  : cfg.mode === 'live'
    ? t('🔒 Bezpieczna płatność Stripe (karta, Apple Pay, Google Pay).')
    : t('🧪 Płatność testowa Stripe — użyj karty 4242 4242 4242 4242, prawdziwe pieniądze nie są pobierane.');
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
  toast(t('Zaloguj się albo załóż konto, żeby kontynuować.'));
  location.hash = '#/konto' + (next ? '?next=' + encodeURIComponent(next) : '');
  return false;
}

/* ---------- Nawigacja ---------- */
function doLogout() {
  setAuth('', null);
  toast(t('Wylogowano. Do zobaczenia!'));
  location.hash = '#/';
  route();
}
function renderNav() {
  const hash = location.hash || '#/';
  const on = (p) => (hash.startsWith(p) ? ' class="on"' : '');
  const top = [
    `<a href="#/"${on('#/')}>${t('Ogłoszenia')}</a>`,
    `<a href="#/paczka"${on('#/paczka')}>${t('📦 Wyślij paczkę')}</a>`,
    `<a href="#/wystaw">${t('＋ Wystaw')}</a>`,
  ];
  if (me) {
    top.push(`<a href="#/ulubione">${t('♥ Ulubione')}</a>`, `<a href="#/czat">${t('Czat')}</a>`,
      `<a href="#/moje">${t('Moje konto ({name})', { name: esc(me.username) })}</a>`,
      me.role === 'admin' ? `<a href="#/panel">${t('Panel właściciela')}</a>` : '',
      `<button id="logoutBtn" type="button">${t('Wyloguj')}</button>`);
  } else {
    top.push(`<a href="#/konto">${t('Zaloguj / Załóż konto')}</a>`);
  }
  document.getElementById('topnav').innerHTML = top.join('');
  const lo = document.getElementById('logoutBtn');
  if (lo) lo.onclick = doLogout;

  document.getElementById('bottomnav').innerHTML = [
    `<a href="#/"${hash === '#/' || hash === '' ? ' class="on"' : ''}><span>⌂</span>${t('Start')}</a>`,
    `<a href="#/paczka"${on('#/paczka')}><span>📦</span>${t('Paczka')}</a>`,
    `<a href="#/wystaw"${on('#/wystaw')}><span>＋</span>${t('Wystaw')}</a>`,
    `<a href="#/czat"${on('#/czat')}><span>✉</span>${t('Czat')}</a>`,
    `<a href="#/${me ? 'moje' : 'konto'}"${on(me ? '#/moje' : '#/konto')}><span>◉</span>${me ? esc(me.username) : t('Konto')}</a>`,
  ].join('');
}

/* ---------- Karty ogłoszeń ---------- */
function cardHtml(l) {
  const ph = l.images && l.images[0]
    ? `<img src="${imgSrc(l.images[0])}" alt="${esc(l.title)}" loading="lazy" decoding="async">` : '👕';
  const auction = isAuction(l);
  const ended = auctionEndedNow(l);
  const priceHtml = auction
    ? (l.currentBidPence != null ? gbp(l.currentBidPence) : t('od {price}', { price: gbp(l.pricePence) }))
    : gbp(l.pricePence);
  const auctionMeta = auction ? `<span class="meta auction-meta">🔨 ${bidsLabel(l.bidCount)} · ${
    ended ? (l.winnerName ? t('zakończona · wygrał(a): {name}', { name: esc(l.winnerName) }) : t('zakończona'))
      : t('kończy się {time}', { time: timeLeftText(l.auctionEndsAt) })}</span>` : '';
  return `<article class="card">
    <div class="ph">${ph}
      <button class="favbtn ${l.favourite ? 'on' : ''}" data-fav="${l.id}" aria-label="${t('Ulubione')}" title="${t('Dodaj do ulubionych')}">${l.favourite ? '♥' : '♡'}</button>
    </div>
    <div class="body">
      <a class="title" href="#/ogloszenie/${l.id}">${esc(l.title)}</a>
      <span class="price">${priceHtml}</span>
      ${auctionMeta}
      <span class="meta">${[l.brand, l.size ? t('rozmiar {size}', { size: l.size }) : '', l.city].filter(Boolean).map(esc).join(' · ')}</span>
      <span class="meta">${esc(categoriesMap()[l.category] || l.category)} · ${esc(conditionsMap()[l.condition] || '')}</span>
      ${(auction || l.isDemo || l.status === 'sprzedane' || l.status === 'zakonczone') ? `<span>${
        auction ? '<span class="badge auction">' + t('🔨 Aukcja') + '</span> ' : ''}${
        l.isDemo ? '<span class="badge">' + t('przykład') + '</span> ' : ''}${
        l.status === 'sprzedane' ? '<span class="badge sold">' + t('sprzedane') + '</span>' : ''}${
        ended ? '<span class="badge ended">' + t('zakończona') + '</span>' : ''}</span>` : ''}
    </div></article>`;
}
function bindFavs(root) {
  root.querySelectorAll('a[href^="#/ogloszenie/"]').forEach((a) => {
    const prefetch = () => { fetchListingCached(a.getAttribute('href').slice('#/ogloszenie/'.length)).catch(() => {}); };
    a.addEventListener('pointerenter', prefetch, { once: true });
    a.addEventListener('touchstart', prefetch, { once: true, passive: true });
  });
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
        toast(!isOn ? t('Dodano do ulubionych ♥') : t('Usunięto z ulubionych.'));
        if (location.hash.startsWith('#/ulubione')) route();
      } catch (err) { toast(err.message); }
    };
  });
}
const errBox = (msg) => msg ? `<div class="err">${esc(msg)}</div>` : '';
const loading = () => { app.innerHTML = '<p class="muted center pad">' + t('Ładowanie…') + '</p>'; };

/* ---------- Zgłaszanie i blokowanie (moderacja) ---------- */
const reportReasonsMap = () => ({
  oszustwo: t('Oszustwo / próba wyłudzenia'),
  nieodpowiednie_zdjecia: t('Nieodpowiednie zdjęcia'),
  spam: t('Spam / reklama'),
  obrazliwe_tresci: t('Obraźliwe treści'),
  zakazany_towar: t('Zakazany towar'),
  inne: t('Inne'),
});
const moderationHtml = (blockName) => `
  <div class="actions">
    <button class="btn small ghost" id="reportBtn" type="button">${t('⚠ Zgłoś')}</button>
    ${blockName ? `<button class="btn small ghost" id="blockBtn" type="button">${t('🚫 Zablokuj {name}', { name: esc(blockName) })}</button>` : ''}
  </div>
  <form id="reportForm" hidden>
    <label>${t('Powód zgłoszenia')}
      <select name="reason" required>
        ${Object.entries(reportReasonsMap()).map(([v, label]) => `<option value="${v}">${esc(label)}</option>`).join('')}
      </select>
    </label>
    <label>${t('Opis (opcjonalnie)')}
      <textarea name="description" rows="3" maxlength="1000" placeholder="${t('Co jest nie tak?')}"></textarea>
    </label>
    <div id="reportMsg"></div>
    <p><button class="btn coral" type="submit">${t('Wyślij zgłoszenie')}</button>
    <button class="btn ghost" type="button" id="reportCancel">${t('Anuluj')}</button></p>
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
        toast('⚠ ' + (r.message || t('Zgłoszenie wysłane. Dziękujemy!')));
      } catch (err) {
        document.getElementById('reportMsg').innerHTML = errBox(err.message);
      }
    };
  }
  const blockBtn = document.getElementById('blockBtn');
  if (blockBtn && blockUserId) {
    blockBtn.onclick = async () => {
      if (!requireLogin(location.hash)) return;
      if (!confirm(t('Zablokować użytkownika {name}?\n\nNie zobaczysz jego/jej ogłoszeń i nie będzie mógł/mogła do Ciebie pisać. Blokadę cofniesz w Moje konto.', { name: blockName }))) return;
      try {
        const r = await api('/api/blocks', { method: 'POST', body: { userId: blockUserId } });
        toast('🚫 ' + (r.message || t('Użytkownik zablokowany.')));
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
      <h1>${t('Polskie ciuchy w UK.')}<br><span class="accent">${t('Znajdź swój ciuszek.')}</span></h1>
      <p>${t('Kupuj i sprzedawaj ubrania, buty, kosmetyki, elektronikę i inne rzeczy — po polsku, bez prowizji na start dla kupujących. Możesz też licytować na aukcjach 🔨 albo zapytać asystenta AI o wysyłkę paczki UK ⇄ Polska 📦.')}</p>
    </section>
    <form class="filters" id="filters">
      <input class="search" name="q" placeholder="${t('Szukaj: sukienka, Nike, bluza…')}" value="${esc(f.q)}">
      <select name="category"><option value="">${t('Wszystkie kategorie')}</option>
        ${Object.entries(categoriesMap()).map(([v, t]) => `<option value="${v}" ${f.category === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <select name="size"><option value="">${t('Rozmiar')}</option>
        ${SIZES.filter(Boolean).map((s) => `<option ${f.size === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <input name="city" placeholder="${t('Miasto')}" value="${esc(f.city)}">
      <div class="row2">
        <input name="min" type="number" min="0" step="1" placeholder="${t('Cena od (£)')}" value="${esc(f.min)}">
        <input name="max" type="number" min="0" step="1" placeholder="${t('Cena do (£)')}" value="${esc(f.max)}">
        <select name="saleType" aria-label="${t('Typ sprzedaży')}">
          <option value="" ${f.saleType === '' ? 'selected' : ''}>${t('Wszystkie')}</option>
          <option value="kup_teraz" ${f.saleType === 'kup_teraz' ? 'selected' : ''}>${t('Kup teraz')}</option>
          <option value="aukcja" ${f.saleType === 'aukcja' ? 'selected' : ''}>${t('🔨 Aukcje')}</option>
        </select>
        <select name="sort">
          <option value="newest" ${f.sort === 'newest' ? 'selected' : ''}>${t('Najnowsze')}</option>
          <option value="priceAsc" ${f.sort === 'priceAsc' ? 'selected' : ''}>${t('Cena: od najniższej')}</option>
          <option value="priceDesc" ${f.sort === 'priceDesc' ? 'selected' : ''}>${t('Cena: od najwyższej')}</option>
        </select>
        <button class="btn" type="submit">${t('Szukaj')}</button>
      </div>
    </form>
    <div id="results"><p class="muted center pad">${t('Ładowanie ogłoszeń…')}</p></div>`;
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
    const cacheKey = 'listings:' + qs.toString();
    const data = perfGet(cacheKey, 30000) || perfSet(cacheKey, await api('/api/listings?' + qs.toString()));
    const box = document.getElementById('results');
    if (!data.listings.length) {
      box.innerHTML = `<div class="panel center"><h2>${t('Brak ogłoszeń')}</h2>
        <p class="muted">${t('Nic tu jeszcze nie ma dla tych filtrów. Bądź pierwszą osobą i wystaw coś swojego!')}</p>
        <p><a class="btn" href="#/wystaw">${t('＋ Wystaw ogłoszenie')}</a></p></div>`;
      return;
    }
    box.innerHTML = `<p class="muted">${t('Ogłoszeń: {n}', { n: data.total })}</p><div class="grid">${data.listings.map(cardHtml).join('')}</div>`;
    bindFavs(box);
  } catch (err) {
    document.getElementById('results').innerHTML = errBox(err.message);
  }
}

/* ---------- Szczegóły ogłoszenia ---------- */
async function viewListing(id) {
  if (auctionTimer) { clearInterval(auctionTimer); auctionTimer = null; }
  loading();
  let l; let payCfg;
  try { [payCfg, l] = await Promise.all([paymentsConfig(), fetchListingCached(id)]); }
  catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}<p><a href="#/">${t('← Wróć do ogłoszeń')}</a></p></div>`; return; }
  document.title = l.title + ' — KOPciuszek UK';
  const mine = me && l.sellerId === me.id;
  const sold = l.status === 'sprzedane';
  const auction = isAuction(l);
  const ended = auctionEndedNow(l);
  const images = l.images || [];
  const bids = Array.isArray(l.bids) ? l.bids : [];
  const hasBid = l.currentBidPence != null;
  const priceHtml = auction
    ? (hasBid ? gbp(l.currentBidPence) : t('od {price}', { price: gbp(l.pricePence) }))
    : gbp(l.pricePence);
  const priceSub = auction
    ? (ended ? t(hasBid ? 'końcowa oferta' : 'cena wywoławcza — brak ofert')
      : t(hasBid ? 'aktualna oferta' : 'cena wywoławcza — brak ofert, bądź pierwszą osobą!'))
    : '';

  /* Panel aukcji: licytacja / wynik / informacje */
  let auctionPanel = '';
  if (auction && ended) {
    const vo = l.viewerOrder;
    const iWon = vo && ['oczekuje_platnosci', 'oplacone', 'niezaplacone'].includes(vo.status);
    auctionPanel = `<div class="auction-panel ended">
      <h2>${t('🔨 Aukcja zakończona')}</h2>
      ${l.winnerName && hasBid
        ? `<p class="auction-result">${t('🏆 Aukcję wygrał(a) {name} za {price}.', { name: '<strong>' + esc(l.winnerName) + '</strong>', price: '<strong>' + gbp(l.currentBidPence) + '</strong>' })}</p>`
        : '<p class="auction-result">' + t('Aukcja zakończyła się bez ofert — nikt nie licytował.') + '</p>'}
      ${iWon && vo.status === 'oczekuje_platnosci' ? `
        <p>${t('🎉 Wygrałeś/wygrałaś tę aukcję! Zapłać {price}', { price: '<strong>' + gbp(vo.pricePence) + '</strong>' })}${vo.paymentDueAt ? t(' do {date} (48 godzin od zakończenia)', { date: '<strong>' + timePl(vo.paymentDueAt) + '</strong>' }) : ''}</p>
        <div id="payMsg"></div>
        <p><button class="btn coral" id="payAuctionBtn">${t('Zapłać kartą {price}', { price: gbp(vo.pricePence) })}</button></p>
        <p class="testnote">${paymentsNote(payCfg)}</p>`
      : iWon && vo.status === 'oplacone' ? '<p class="okbox">' + t('✅ Opłacone — dziękujemy! Sprzedawca wyśle rzecz po ustaleniu na czacie.') + '</p>'
      : iWon && vo.status === 'niezaplacone' ? '<p class="err">' + t('Termin zapłaty minął, zamówienie oznaczono jako niezapłacone.') + '</p>'
      : `<p class="testnote">${payCfg.enabled
          ? t('Zwycięzca aukcji płaci przez Stripe w ciągu 48 godzin od zakończenia.')
          : t('⚠ Płatność za wygraną aukcję jest na razie TESTOWA — nie pobieramy prawdziwych pieniędzy i nic nie jest wysyłane.') }</p>`}
    </div>`;
  } else if (auction && mine) {
    auctionPanel = `<div class="auction-panel">
      <h2>${t('🔨 To Twoja aukcja')}</h2>
      <p class="muted">${t('Nie możesz licytować własnego ogłoszenia.')} ${hasBid
        ? t('Aktualnie prowadzi {name} z ofertą {price}.', { name: '<strong>' + esc(l.highestBidderName || '—') + '</strong>', price: gbp(l.currentBidPence) })
        : t('Na razie brak ofert — udostępnij ogłoszenie znajomym!')}</p>
      <p class="testnote">${payCfg.enabled ? t('Zwycięzca zapłaci przez Stripe w 48 godzin; wypłatę otrzymasz od właściciela po zapłacie.') : t('⚠ Płatność po zakończeniu aukcji jest na razie testowa.')}</p>
    </div>`;
  } else if (auction && l.isDemo) {
    auctionPanel = `<div class="auction-panel">
      <h2>${t('🔨 Aukcja przykładowa')}</h2>
      <p class="muted">${t('To ogłoszenie przykładowe — nie można na nie licytować. Wystaw własną aukcję, żeby zobaczyć, jak działa.')}</p>
    </div>`;
  } else if (auction && !me) {
    auctionPanel = `<div class="auction-panel">
      <h2>${t('🔨 Chcesz licytować?')}</h2>
      <p class="muted">${t('Zaloguj się albo załóż konto, żeby złożyć ofertę. Aktualna oferta:')} <strong>${hasBid ? gbp(l.currentBidPence) : t('brak — cena wywoławcza {price}', { price: gbp(l.pricePence) })}</strong>.</p>
      <p><a class="btn coral" href="#/konto?next=${encodeURIComponent(location.hash)}">${t('Zaloguj się i licytuj')}</a></p>
      <p class="testnote">${payCfg.enabled ? t('Wygrywając, płacisz przez Stripe w ciągu 48 godzin.') : t('⚠ Licytacja i płatność są na razie testowe — bez prawdziwych pieniędzy.')}</p>
    </div>`;
  } else if (auction) {
    const minNext = l.minNextBidPence != null ? l.minNextBidPence : l.pricePence;
    auctionPanel = `<div class="auction-panel">
      <h2>${t('🔨 Licytuj')}</h2>
      <p class="muted">${hasBid
        ? t('Prowadzi {name} z ofertą {price}.', { name: '<strong>' + esc(l.highestBidderName || '—') + '</strong>', price: '<strong>' + gbp(l.currentBidPence) + '</strong>' })
        : t('Brak ofert — cena wywoławcza to {price}.', { price: '<strong>' + gbp(l.pricePence) + '</strong>' })}
        ${t('Minimalna oferta:')} <strong>${gbp(minNext)}</strong>.</p>
      <div id="bidMsg"></div>
      <form class="bidform" id="bidForm">
        <label>${t('Twoja oferta (£)')}
          <input name="amount" type="number" required min="${(minNext / 100).toFixed(2)}" step="0.01"
            value="${(minNext / 100).toFixed(2)}" inputmode="decimal">
        </label>
        <button class="btn coral" type="submit" id="bidBtn">${t('Licytuj 🔨')}</button>
      </form>
      <p class="testnote">${payCfg.enabled ? t('Wygrywając, płacisz przez Stripe w ciągu 48 godzin od zakończenia aukcji.') : t('⚠ Licytacja testowa — wygrywając, nie płacisz prawdziwych pieniędzy.')}</p>
    </div>`;
  }

  const historyHtml = auction ? `
  <section class="panel wide auction-history">
    <h2>${t('Historia ofert ({n})', { n: bids.length })}</h2>
    ${bids.length ? `<div class="bidlist">${bids.map((b, i) => `
      <div class="bidrow${i === 0 ? ' leading' : ''}">
        <span class="bidder">${i === 0 ? '🏆 ' : ''}${esc(b.bidderName)}</span>
        <strong>${gbp(b.amountPence)}</strong>
        <span class="meta">${timePl(b.createdAt)}</span>
      </div>`).join('')}</div>`
      : '<p class="muted">' + t('Brak ofert. Pierwsza oferta może być Twoja!') + '</p>'}
  </section>` : '';

  const actionsHtml = mine
    ? `<a class="btn" href="#/edytuj/${l.id}">${t('Edytuj ogłoszenie')}</a>
       <button class="btn danger" id="delBtn">${t('Usuń')}</button>`
    : auction
      ? `<button class="btn ghost" id="chatBtn">${t('Napisz do sprzedawcy')}</button>
         <button class="btn ghost" id="favBtn">${l.favourite ? t('♥ W ulubionych') : t('♡ Do ulubionych')}</button>`
      : sold ? '<button class="btn" disabled>' + t('Sprzedane') + '</button>'
      : l.isDemo ? '<button class="btn" disabled>' + t('Przykład — nie na sprzedaż') + '</button>'
      : `<button class="btn coral" id="buyBtn">${payCfg.enabled ? t('Zapłać kartą {price}', { price: gbp(l.pricePence) }) : t('Kup teraz (test)')}</button>
         <button class="btn ghost" id="chatBtn">${t('Napisz do sprzedawcy')}</button>
         <button class="btn ghost" id="favBtn">${l.favourite ? t('♥ W ulubionych') : t('♡ Do ulubionych')}</button>`;

  app.innerHTML = `
  <p><a href="#/">${t('← Wszystkie ogłoszenia')}</a></p>
  <section class="detail">
    <div class="gallery">
      <div class="main" id="mainPh">${images[0] ? `<img src="${imgSrc(images[0])}" alt="${esc(l.title)}" fetchpriority="high">` : '👕'}</div>
      ${images.length > 1 ? `<div class="thumbs">${images.map((im, i) =>
        `<button data-thumb="${i}" class="${i === 0 ? 'on' : ''}"><img src="${imgSrc(im)}" alt="${t('Zdjęcie {n}', { n: i + 1 })}"></button>`).join('')}</div>` : ''}
    </div>
    <div>
      <h1>${esc(l.title)}</h1>
      ${auction ? '<span class="badge auction">' + t('🔨 Aukcja') + '</span> ' : ''}
      ${l.isDemo ? '<span class="badge">' + t('ogłoszenie przykładowe') + '</span> ' : ''}
      ${sold ? '<span class="badge sold">' + t('sprzedane') + '</span>' : ''}
      ${ended ? '<span class="badge ended">' + t('zakończona') + '</span>' : ''}
      <p class="price">${priceHtml}</p>
      ${priceSub ? `<p class="meta price-sub">${priceSub}</p>` : ''}
      ${auction && !ended && l.auctionEndsAt
        ? `<p class="countdown" id="auctionCountdown">⏳ ${countdownText(l.auctionEndsAt)}</p>` : ''}
      <dl class="kv">
        ${auction ? `<dt>${t('Cena wywoławcza')}</dt><dd>${gbp(l.pricePence)}</dd>
        <dt>${t('Aktualna oferta')}</dt><dd>${hasBid ? gbp(l.currentBidPence) : t('brak ofert')}</dd>
        ${hasBid && l.highestBidderName ? `<dt>${t('Prowadzi')}</dt><dd>${esc(l.highestBidderName)}</dd>` : ''}
        <dt>${t('Liczba ofert')}</dt><dd>${bidsLabel(l.bidCount != null ? l.bidCount : bids.length)}</dd>
        ${l.auctionEndsAt ? `<dt>${t('Koniec aukcji')}</dt><dd>${timePl(l.auctionEndsAt)}</dd>` : ''}` : ''}
        <dt>${t('Kategoria')}</dt><dd>${esc(categoriesMap()[l.category] || l.category)}</dd>
        <dt>${t('Stan')}</dt><dd>${esc(conditionsMap()[l.condition] || l.condition)}</dd>
        ${l.brand ? `<dt>${t('Marka')}</dt><dd>${esc(l.brand)}</dd>` : ''}
        ${l.size ? `<dt>${t('Rozmiar')}</dt><dd>${esc(l.size)}</dd>` : ''}
        <dt>${t('Miasto')}</dt><dd>${esc(l.city || '—')}</dd>
        <dt>${t('Dostawa')}</dt><dd>${esc(deliveryMap()[l.delivery] || l.delivery)}</dd>
        <dt>${t('Sprzedawca')}</dt><dd><a href="#/sprzedawca/${encodeURIComponent(l.sellerName)}">${esc(l.sellerName)}</a></dd>
        <dt>${t('Dodano')}</dt><dd>${datePl(l.createdAt)}</dd>
      </dl>
      ${l.description ? `<p>${esc(l.description).replace(/\n/g, '<br>')}</p>` : ''}
      ${auctionPanel}
      <div class="actions">
        ${actionsHtml}
        ${me && me.role === 'admin' && !mine ? '<button class="btn danger" id="adminDelBtn">' + t('Usuń (admin)') + '</button>' : ''}
      </div>
      ${!mine && l.sellerId ? moderationHtml(l.sellerName) : ''}
      ${!mine && !sold && !l.isDemo ? `<p class="testnote">${shippingNoteBuyer()}</p>` : ''}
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
    if (!amount || amount <= 0) { bidMsg.innerHTML = errBox(t('Podaj kwotę oferty w funtach.')); return; }
    const btn = document.getElementById('bidBtn');
    btn.disabled = true; btn.textContent = t('Składam ofertę…');
    try {
      const r = await api('/api/listings/' + encodeURIComponent(l.id) + '/bids',
        { method: 'POST', body: { amountGbp: amount } });
      const placed = r.bid && r.bid.amountPence != null ? gbp(r.bid.amountPence) : gbp(Math.round(amount * 100));
      toast(t('🔨 Oferta {price} przyjęta — prowadzisz w aukcji!', { price: placed }));
      await viewListing(id);
    } catch (err) {
      bidMsg.innerHTML = errBox(err.message);
      btn.disabled = false; btn.textContent = t('Licytuj 🔨');
    }
  };

  const payAuction = document.getElementById('payAuctionBtn');
  if (payAuction) payAuction.onclick = async () => {
    if (!requireLogin(location.hash)) return;
    payAuction.disabled = true; payAuction.textContent = t('Przekierowanie do Stripe…');
    try { await startCheckout(l.viewerOrder.id, payAuction); }
    catch (err) {
      document.getElementById('payMsg').innerHTML = errBox(err.message);
      payAuction.disabled = false; payAuction.textContent = t('Zapłać kartą {price}', { price: gbp(l.viewerOrder.pricePence) });
    }
  };

  const buy = document.getElementById('buyBtn');
  if (buy) buy.onclick = async () => {
    if (!requireLogin(location.hash)) return;
    const confirmText = payCfg.enabled && payCfg.mode === 'live'
      ? t('Kupujesz „{title}” za {price}.\n\nPrzejdziesz do bezpiecznej płatności Stripe. Kontynuować?', { title: l.title, price: gbp(l.pricePence) })
      : payCfg.enabled
        ? t('Kupujesz testowo „{title}” za {price} przez Stripe (karta testowa 4242 4242 4242 4242).\n\nPrawdziwe pieniądze nie zostaną pobrane. Kontynuować?', { title: l.title, price: gbp(l.pricePence) })
        : t('Kupujesz testowo „{title}” za {price}.\n\nTo zakup TESTOWY: pieniądze nie zostaną pobrane, a rzecz nie zostanie wysłana. Kontynuować?', { title: l.title, price: gbp(l.pricePence) });
    if (!confirm(confirmText)) return;
    const label = buy.textContent;
    buy.disabled = true; buy.textContent = t('Przetwarzanie…');
    try {
      const r = await api('/api/orders', { method: 'POST', body: { listingId: l.id } });
      if (r.checkoutUrl) { location.href = r.checkoutUrl; return; }
      msg(`<div class="okbox">${t('✅ Zamówienie testowe przyjęte ({price}).', { price: gbp(r.order.price_pence) })} ${esc(r.message || '')}
        <br><a href="#/zamowienia">${t('Zobacz moje zamówienia')}</a></div>`);
      buy.textContent = t('Kupione (test)');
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
      fav.textContent = on ? t('♡ Do ulubionych') : t('♥ W ulubionych');
      toast(on ? t('Usunięto z ulubionych.') : t('Dodano do ulubionych ♥'));
    } catch (err) { toast(err.message); }
  };
  const del = document.getElementById('delBtn') || document.getElementById('adminDelBtn');
  if (del) del.onclick = async () => {
    if (!confirm(t('Na pewno usunąć to ogłoszenie? Tej operacji nie da się cofnąć.'))) return;
    try {
      await api((me.role === 'admin' && !mine ? '/api/admin/listings/' : '/api/listings/') + l.id, { method: 'DELETE' });
      toast(t('Ogłoszenie usunięte.'));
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
    <h1>${t('Twoje konto')}</h1>
    <p class="muted">${t('Przeglądać ogłoszenia możesz bez konta. Konto jest potrzebne, żeby wystawiać, pisać do sprzedawców i kupować.')}</p>
    <div id="authMsg"></div>
    <h2>${t('Zaloguj się')}</h2>
    <form id="loginForm">
      <label>${t('Email')}<input name="email" type="email" autocomplete="email" required></label>
    <label>${t('Hasło')}<input name="password" type="password" autocomplete="current-password" required></label>
      <p><button class="btn" type="submit" style="width:100%">${t('Zaloguj się')}</button></p>
    </form>
    <hr style="border-color:var(--line)">
    <h2>${t('Nie masz konta? Załóż je')}</h2>
    <form id="registerForm">
      <label>${t('Nazwa użytkownika (widoczna przy ogłoszeniach)')}<input name="username" minlength="3" maxlength="30" required placeholder="${t('np. AniaZLondynu')}"></label>
      <label>${t('Miasto')}<input name="city" maxlength="40" placeholder="${t('np. Bracknell')}"></label>
      <label>${t('Email')}<input name="email" type="email" autocomplete="email" required></label>
    <label>${t('Hasło (min. 8 znaków)')}<input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
      <p><button class="btn coral" type="submit" style="width:100%">${t('Załóż konto')}</button></p>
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
        toast(t(okText, { name: r.user.username }));
        location.hash = next.startsWith('#') ? next : '#/';
        route();
      } catch (err) { msg(errBox(err.message)); btn.disabled = false; }
    };
  };
  submit('loginForm', '/api/auth/login',
    (fd) => ({ email: fd.get('email'), password: fd.get('password') }), 'Zalogowano. Cześć, {name}!');
  submit('registerForm', '/api/auth/register',
    (fd) => ({ username: fd.get('username'), city: fd.get('city'), email: fd.get('email'), password: fd.get('password') }), 'Konto założone. Cześć, {name}!');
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
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t('Nie udało się wczytać zdjęcia „{name}”. Wybierz inne zdjęcie (JPG/PNG).', { name: file.name }))); };
    img.src = url;
  });
}

/* ---------- Wystawianie / edycja ---------- */
async function viewSell(editId) {
  if (!requireLogin(location.hash)) return;
  let existing = null;
  const payCfgPromise = paymentsConfig();
  if (editId) {
    loading();
    try { existing = await fetchListingCached(editId); }
    catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}</div>`; return; }
    if (existing.sellerId !== me.id && me.role !== 'admin') {
      app.innerHTML = '<div class="panel"><div class="err">' + t('Możesz edytować tylko własne ogłoszenia.') + '</div></div>'; return;
    }
  }
  const v = existing || {};
  const initialSaleType = v.saleType === 'aukcja' ? 'aukcja' : 'kup_teraz';
  const remainingDays = v.auctionEndsAt
    ? Math.ceil((Date.parse(v.auctionEndsAt) - Date.now()) / 86400000) : null;
  const initialDuration = remainingDays != null && remainingDays > 0
    ? ([1, 3, 5, 7].find((d) => d >= remainingDays) || 7) : 3;
  let photos = (existing ? existing.images : []).map((im) => ({ id: im.id, mimeType: im.mimeType, preview: imgSrc(im) }));
  const payCfg = await payCfgPromise;
  app.innerHTML = `
  <section class="panel wide">
    <h1>${editId ? t('Edytuj ogłoszenie') : t('Wystaw ogłoszenie')}</h1>
    <div id="sellMsg"></div>
    <form id="sellForm">
      <label>${t('Tytuł *')}<input name="title" required minlength="3" maxlength="80" value="${esc(v.title || '')}" placeholder="${t('np. Dresy Diesel, szerokie nogawki')}"></label>
      <label>${t('Kategoria *')}<select name="category" required>
        ${Object.entries(categoriesMap()).map(([k, t]) => `<option value="${k}" ${v.category === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>${t('Stan *')}<select name="condition" required>
        ${Object.entries(conditionsMap()).map(([k, t]) => `<option value="${k}" ${v.condition === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>${t('Marka')}<input name="brand" maxlength="40" value="${esc(v.brand || '')}" placeholder="${t('np. Diesel')}"></label>
      <label>${t('Rozmiar')}<input name="size" maxlength="20" value="${esc(v.size || '')}" placeholder="${t('np. L albo 42')}" list="sizes">
        <datalist id="sizes">${SIZES.filter(Boolean).map((s) => `<option value="${s}">`).join('')}</datalist></label>
      <span class="fieldlabel">${t('Typ sprzedaży *')}</span>
      <div class="saletype">
        <label class="radio-card"><input type="radio" name="saleType" value="kup_teraz" ${initialSaleType === 'kup_teraz' ? 'checked' : ''}>
          <span><strong>${t('Kup teraz')}</strong><small>${t('stała cena')}</small></span></label>
        <label class="radio-card"><input type="radio" name="saleType" value="aukcja" ${initialSaleType === 'aukcja' ? 'checked' : ''}>
          <span><strong>${t('🔨 Aukcja')}</strong><small>${t('licytacja')}</small></span></label>
      </div>
      <div id="auctionFields" ${initialSaleType === 'aukcja' ? '' : 'hidden'}>
        <label>${t('Czas trwania aukcji')}<select name="auctionDurationDays" id="durationSelect">
          ${[1, 3, 5, 7].map((d) => `<option value="${d}" ${initialDuration === d ? 'selected' : ''}>${t(d === 1 ? '{d} dzień' : '{d} dni', { d })}</option>`).join('')}
        </select></label>
        <p class="muted auction-note">${t('Wygrywa najwyższa oferta złożona przed końcem aukcji.')} ${payCfg.enabled ? t('Zwycięzca płaci kartą przez Stripe w ciągu 48 godzin.') : t('Płatność za wygraną aukcję jest na razie testowa (bez prawdziwych pieniędzy).')}${editId && initialSaleType === 'aukcja' ? t(' Zmiana czasu trwania ustawi koniec aukcji od nowa — przy złożonych ofertach serwer odrzuci zmianę ceny, typu i czasu.') : ''}</p>
      </div>
      <label><span id="priceLabel">${initialSaleType === 'aukcja' ? t('Cena wywoławcza (£) *') : t('Cena (£) *')}</span><input name="price" type="number" required min="0.5" max="1000" step="0.01"
        value="${v.pricePence ? (v.pricePence / 100).toFixed(2) : ''}" placeholder="${t('np. 28')}"></label>
      <label>${t('Miasto')}<input name="city" maxlength="40" value="${esc(v.city || me.city || '')}"></label>
      <label>${t('Dostawa')}<select name="delivery">
        ${Object.entries(deliveryMap()).map(([k, t]) => `<option value="${k}" ${v.delivery === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>${t('Opis')}<textarea name="description" rows="4" maxlength="1000" placeholder="${t('Stan, wymiary, powód sprzedaży…')}">${esc(v.description || '')}</textarea></label>
      ${editId ? `<label>${t('Status')}<select name="status">
        <option value="aktywne" ${v.status === 'aktywne' ? 'selected' : ''}>${t('Aktywne')}</option>
        <option value="sprzedane" ${v.status === 'sprzedane' ? 'selected' : ''}>${t('Sprzedane')}</option>
        ${v.status === 'zakonczone' ? '<option value="zakonczone" selected>' + t('Zakończone (aukcja)') + '</option>' : ''}</select></label>` : ''}
      <label>${t('Zdjęcia (maks. 5)')}</label>
      <div class="filebox">
        ${t('Dodaj zdjęcia z telefonu lub komputera — zmniejszymy je automatycznie przed wysyłką.')}
        <input id="photoInput" type="file" accept="image/*" multiple>
      </div>
      <div class="previews" id="previews"></div>
      <p class="muted" id="photoInfo"></p>
      <p><button class="btn coral" type="submit" id="sellBtn" style="width:100%">${editId ? t('Zapisz zmiany') : t('Wystaw ogłoszenie')}</button></p>
      <p class="muted">${shippingNoteSeller()}</p>
    </form>
  </section>`;
  const msg = (html) => { document.getElementById('sellMsg').innerHTML = html; if (html) window.scrollTo(0, 0); };
  const renderPhotos = () => {
    document.getElementById('previews').innerHTML = photos.map((p, i) =>
      `<figure><img src="${p.preview}" alt="${t('Zdjęcie {n}', { n: i + 1 })}"><button type="button" data-rm="${i}" aria-label="${t('Usuń zdjęcie')}">×</button></figure>`).join('');
    document.getElementById('photoInfo').textContent = photos.length ? t('Zdjęć: {n} / 5', { n: photos.length }) : t('Brak zdjęć — ogłoszenie ze zdjęciem sprzedaje się dużo lepiej.');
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
    document.getElementById('priceLabel').textContent = isAuc ? t('Cena wywoławcza (£) *') : t('Cena (£) *');
  };
  document.querySelectorAll('input[name="saleType"]').forEach((r) => { r.onchange = updateSaleTypeUi; });
  updateSaleTypeUi();
  document.getElementById('photoInput').onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    if (photos.length + files.length > 5) { msg(errBox(t('Możesz dodać maksymalnie 5 zdjęć. Usuń któreś zdjęcie albo wybierz mniej plików.'))); return; }
    msg('<div class="okbox">' + t('Przygotowuję zdjęcia…') + '</div>');
    try {
      for (const file of files) {
        if (!file.type.startsWith('image/')) throw new Error(t('Plik „{name}” nie jest zdjęciem.', { name: file.name }));
        photos.push(await resizeImage(file));
      }
      msg(''); renderPhotos();
    } catch (err) { msg(errBox(err.message)); renderPhotos(); }
  };
  document.getElementById('sellForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const btn = document.getElementById('sellBtn');
    btn.disabled = true; btn.textContent = t('Wysyłanie…');
    const body = {
      title: fd.get('title'), category: fd.get('category'), condition: fd.get('condition'),
      brand: fd.get('brand'), size: fd.get('size'), city: fd.get('city'),
      delivery: fd.get('delivery'), description: fd.get('description'),
      priceGbp: Number(String(fd.get('price')).replace(',', '.')),
      images: photos.map((p) => (p.id && !p.dataBase64 ? { id: p.id } : { mimeType: p.mimeType, dataBase64: p.dataBase64 })),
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
      toast(editId ? t('Zapisano zmiany.') : t('Ogłoszenie wystawione! 🎉'));
      location.hash = '#/ogloszenie/' + r.listing.id;
    } catch (err) {
      msg(errBox(err.message));
      btn.disabled = false; btn.textContent = editId ? t('Zapisz zmiany') : t('Wystaw ogłoszenie');
    }
  };
}

/* ---------- Ulubione ---------- */
async function viewFavourites() {
  if (!requireLogin(location.hash)) return;
  loading();
  try {
    const data = await api('/api/favourites');
    app.innerHTML = `<section class="hero"><h1>${t('♥ Ulubione')}</h1></section>` + (data.listings.length
      ? `<div class="grid">${data.listings.map(cardHtml).join('')}</div>`
      : '<div class="panel center"><p class="muted">' + t('Nie masz jeszcze ulubionych. Kliknij serduszko przy ogłoszeniu.') + '</p><p><a class="btn" href="#/">' + t('Przeglądaj ogłoszenia') + '</a></p></div>');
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
  <section class="hero"><h1>${t('Cześć, {name}!', { name: esc(me.username) })}</h1>
    <p>${esc(me.city || '')}${me.role === 'admin' ? t(' · konto właściciela') : ''} · ${t('na KOPciuszku od {date}', { date: datePl(me.memberSince) })}</p></section>
  <div class="actions">
    <a class="btn coral" href="#/wystaw">${t('＋ Wystaw ogłoszenie')}</a>
    <a class="btn ghost" href="#/ulubione">${t('♥ Ulubione')}</a>
    <a class="btn ghost" href="#/czat">${t('Czat')}</a>
    <a class="btn ghost" href="#/zamowienia">${t('Zamówienia ({n})', { n: orders.length })}</a>
    ${me.role === 'admin' ? '<a class="btn ghost" href="#/panel">' + t('Panel właściciela') + '</a>' : ''}
    <button class="btn ghost" id="logoutBtnMine" type="button">${t('Wyloguj')}</button>
  </div>
  <h2>${t('Moje aktywne ogłoszenia ({n})', { n: mineListings.length })}</h2>
  ${mineListings.length ? `<div class="grid">${mineListings.map(cardHtml).join('')}</div>`
    : '<p class="muted">' + t('Nie masz aktywnych ogłoszeń.') + '</p>'}
  <section class="panel" style="margin-left:0">
    <h2>${t('💸 Wypłaty za sprzedaż')}</h2>
    <div id="payoutsBox"><p class="muted">${t('Sprawdzam status konta wypłat…')}</p></div>
  </section>
  <section class="panel" style="margin-left:0">
    <h2>${t('Profil')}</h2><div id="profileMsg"></div>
    <form id="profileForm">
      <label>${t('Nazwa użytkownika')}<input name="username" minlength="3" maxlength="30" value="${esc(me.username)}"></label>
      <label>${t('Miasto')}<input name="city" maxlength="40" value="${esc(me.city || '')}"></label>
      <label>${t('O mnie')}<textarea name="bio" rows="3" maxlength="300" placeholder="${t('Kilka słów o Tobie…')}">${esc(me.bio || '')}</textarea></label>
      <p><button class="btn" type="submit">${t('Zapisz profil')}</button></p>
    </form>
  </section>
  <section class="panel" style="margin-left:0">
    <h2>${t('🚫 Zablokowani użytkownicy')}</h2>
    <div id="blocksBox"><p class="muted">${t('Ładowanie…')}</p></div>
  </section>
  <section class="panel" style="margin-left:0">
    <h2>${t('🗑 Usuń konto')}</h2>
    <p class="muted">${t('Usunięcie konta jest {strong}. Znikną: Twoje konto, ogłoszenia ze zdjęciami, ulubione i wiadomości czatu, a logowanie przestanie działać. Zamówienia zachowamy wyłącznie w formie zanonimizowanej (bez danych osobowych) ze względów księgowych. Szczegóły:', { strong: '<strong>' + t('nieodwracalne') + '</strong>' })} <a href="https://kopciuszek.co.uk/usun-konto">kopciuszek.co.uk/usun-konto</a>.</p>
    <div id="deleteMsg"></div>
    <form id="deleteForm">
      <label>${t('Hasło do konta (potwierdzenie)')}
        <input name="password" type="password" autocomplete="current-password" required>
      </label>
      ${me.role === 'admin' ? `<label>${t('To konto właściciela — wpisz dodatkowo dokładnie swoją nazwę użytkownika ({name})', { name: esc(me.username) })}
        <input name="confirmUsername" autocomplete="off" required>
      </label>` : ''}
      <p><button class="btn danger" type="submit">${t('Usuń konto na zawsze')}</button></p>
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
      document.getElementById('profileMsg').innerHTML = '<div class="okbox">' + t('Profil zapisany.') + '</div>';
      toast(t('Profil zapisany.'));
    } catch (err) { document.getElementById('profileMsg').innerHTML = errBox(err.message); }
  };
  initBlocksBox();
  document.getElementById('deleteForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (!confirm(t('Na pewno usunąć konto na zawsze?\n\nOgłoszenia, zdjęcia, ulubione i wiadomości znikną, a logowanie przestanie działać. Tej operacji nie da się cofnąć.'))) return;
    try {
      const r = await api('/api/me', {
        method: 'DELETE',
        body: { password: fd.get('password'), confirmUsername: fd.get('confirmUsername') || undefined },
      });
      setAuth('', null);
      toast('🗑 ' + (r.message || t('Konto zostało usunięte.')));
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
    box.innerHTML = '<p class="muted">' + t('Nikogo nie zablokowałeś/zablokowałaś. Użytkownika zablokujesz przy jego ogłoszeniu albo w czacie.') + '</p>';
    return;
  }
  box.innerHTML = `<div class="list">${blocks.map((b) => `
    <div class="rowitem"><div class="grow"><strong>${esc(b.username)}</strong>
      <div class="sub">${t('zablokowano {date}', { date: datePl(b.createdAt) })}</div></div>
      <button class="btn small ghost" data-unblock="${esc(b.userId)}">${t('Odblokuj')}</button></div>`).join('')}</div>`;
  box.querySelectorAll('[data-unblock]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api('/api/blocks/' + encodeURIComponent(btn.dataset.unblock), { method: 'DELETE' });
        toast(t('Odblokowano użytkownika.'));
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
    <p class="muted">${t('Po sprzedaży KOPciuszek pobiera prowizję {percent}%.', { percent: st.commissionPercent || 10 })}
    ${ready
      ? t('Twoja część trafia {strong} na Twoje konto Stripe i dalej na konto bankowe.', { strong: '<strong>' + t('automatycznie') + '</strong>' })
      : t('Bez podłączonego konta wypłatę przelewa Ci ręcznie właściciel KOPciuszka.')}</p>
    ${ready
      ? '<div class="okbox">' + t('✅ Konto wypłat Stripe aktywne — wypłaty automatyczne.') + '</div>'
      : st.connected
        ? '<div class="err">' + t('⏳ Konto wypłat utworzone, ale Stripe czeka na dokończenie danych albo weryfikację. Kliknij poniżej, żeby dokończyć.') + '</div>'
        : ''}
    ${ready ? '' : `<p><button class="btn coral" id="connectBtn">${st.connected ? t('Dokończ dane wypłat w Stripe') : t('Połącz konto wypłat Stripe')}</button></p>
    <p class="muted">${t('Stripe poprosi o dane osobowe i konto bankowe (weryfikacja tożsamości). KOPciuszek nie widzi Twojego konta bankowego.')}</p>`}
    <div id="payoutsMsg"></div>`;
  const btn = document.getElementById('connectBtn');
  if (btn) btn.onclick = async () => {
    btn.disabled = true; btn.textContent = t('Przekierowanie do Stripe…');
    try {
      const r = await api('/api/connect/onboard', { method: 'POST', body: {} });
      location.href = r.url;
    } catch (err) {
      document.getElementById('payoutsMsg').innerHTML = errBox(err.message);
      btn.disabled = false; btn.textContent = t('Połącz konto wypłat Stripe');
    }
  };
}

async function viewPayoutsSuccess() {
  if (!requireLogin(location.hash)) return;
  loading();
  let st = null;
  try { st = await api('/api/connect/status'); } catch { /* pokażemy ogólny komunikat */ }
  const ready = st && st.connected && st.chargesEnabled && st.payoutsEnabled;
  app.innerHTML = `<section class="panel center"><h1>${ready ? t('✅ Wypłaty automatyczne włączone!') : t('💸 Konto wypłat Stripe')}</h1>
    <p>${ready
      ? t('Po każdej sprzedaży Twoja część (cena minus prowizja 10%) trafi automatycznie na Twoje konto bankowe przez Stripe.')
      : t('Stripe przyjął dane. Jeśli weryfikacja jeszcze trwa, status zaktualizuje się sam — sprawdź za chwilę w sekcji Wypłaty. Do tego czasu wypłaty robi ręcznie właściciel.')}</p>
    <p><a class="btn" href="#/moje">${t('Moje konto')}</a> <a class="btn ghost" href="#/zamowienia">${t('Zamówienia')}</a></p></section>`;
}

async function viewOrders() {
  if (!requireLogin(location.hash)) return;
  loading();
  try {
    const payCfg = await paymentsConfig();
    const { orders } = await api('/api/orders');
    const sorted = [...orders].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const statusLabel = (o) => ({
      oplacone: t('✅ opłacone'),
      oczekuje_platnosci: o.payment_due_at ? t('⏳ oczekuje płatności do {date}', { date: timePl(o.payment_due_at) }) : t('⏳ oczekuje płatności'),
      niezaplacone: t('❌ niezapłacone (termin minął)'),
      oplacone_wymaga_zwrotu: t('⚠ opłacone — wymaga zwrotu (rzecz sprzedana komu innemu)'),
      testowe_oplacone: t('zakup testowy'),
      aukcja_testowe_oplacone: o.buyer_id === me.id ? t('🏆 wygrana aukcja (test)') : t('🔨 sprzedaż z aukcji (test)'),
    }[o.status] || o.status);
    app.innerHTML = `<section class="hero"><h1>${t('Moje zamówienia')}</h1>
      <p>${payCfg.enabled
        ? t('Zakupy, sprzedaże i wygrane aukcje. Płatności obsługuje Stripe; przy sprzedaży z aktywnym kontem wypłat pieniądze trafiają do Ciebie automatycznie, bez konta przelewa je właściciel KOPciuszka.')
        : t('Zakupy, sprzedaże i wygrane aukcje testowe — prawdziwe płatności (Stripe) będą podpięte w kolejnym kroku.')}</p></section>
      <div id="ordersMsg"></div>` +
      (sorted.length ? `<div class="list">${sorted.map((o) => `
        <div class="rowitem"><div class="grow">
          <strong>${o.buyer_id === me.id ? t('Kupno') : t('Sprzedaż')}${o.listingTitle ? ' · ' + esc(o.listingTitle) : ''} · ${gbp(o.price_pence)}</strong>
          <div class="sub">${timePl(o.created_at)} · ${t('status: {status}', { status: esc(statusLabel(o)) })} · ${t('prowizja KOPciuszka {price}', { price: gbp(o.commission_pence) })}${o.seller_id === me.id ? ' · ' + t('do wypłaty {price}', { price: gbp(o.price_pence - o.commission_pence) }) + ' ' + (o.payoutType === 'automatyczna' ? t('(automatycznie przez Stripe)') : t('(ręcznie od właściciela)')) : ''}</div>
        </div>
        ${o.buyer_id === me.id && o.status === 'oczekuje_platnosci' && payCfg.enabled
          ? `<button class="btn small coral" data-pay="${o.id}">${t('Zapłać kartą')}</button>` : ''}
        <a class="btn small ghost" href="#/ogloszenie/${o.listing_id}">${t('Ogłoszenie')}</a></div>`).join('')}</div>`
      : '<div class="panel center"><p class="muted">' + t('Brak zamówień.') + '</p></div>');
    app.querySelectorAll('[data-pay]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true; btn.textContent = t('Przekierowanie…');
        try { await startCheckout(btn.dataset.pay, btn); }
        catch (err) {
          document.getElementById('ordersMsg').innerHTML = errBox(err.message);
          btn.disabled = false; btn.textContent = t('Zapłać kartą');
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
    app.innerHTML = `<section class="panel center"><h1>${t('💳 Płatność')}</h1>
      <p>${t('Zaloguj się, żeby potwierdzić płatność i zobaczyć zamówienie.')}</p>
      <p><a class="btn" href="#/konto?next=${encodeURIComponent(location.hash)}">${t('Zaloguj się')}</a></p></section>`;
    return;
  }
  try {
    const r = sessionId
      ? await api('/api/checkout/verify', { method: 'POST', body: { sessionId } })
      : null;
    if (r && r.paid) {
      app.innerHTML = `<section class="panel center"><h1>${t('✅ Płatność przyjęta!')}</h1>
        <p>${t('Zamówienie {title}za {price} jest opłacone.', { title: r.order.listingTitle ? '„' + esc(r.order.listingTitle) + '” ' : '', price: '<strong>' + gbp(r.order.price_pence) + '</strong>' })}</p>
        <p class="muted">${t('Ustal ze sprzedawcą wysyłkę albo odbiór na czacie.')}</p>
        <p><a class="btn" href="#/zamowienia">${t('Moje zamówienia')}</a> <a class="btn ghost" href="#/czat">${t('Czat')}</a></p></section>`;
    } else {
      app.innerHTML = `<section class="panel center"><h1>${t('⏳ Płatność w trakcie potwierdzania')}</h1>
        <p>${t('Stripe jeszcze potwierdza płatność. Odśwież tę stronę za chwilę albo sprawdź status w zamówieniach.')}</p>
        <p><a class="btn" href="#/zamowienia">${t('Moje zamówienia')}</a></p></section>`;
    }
  } catch (err) {
    app.innerHTML = `<section class="panel center"><h1>${t('💳 Płatność')}</h1>${errBox(err.message)}
      <p><a class="btn" href="#/zamowienia">${t('Moje zamówienia')}</a></p></section>`;
  }
}
function viewPaymentCancelled(params) {
  const listingId = params.get('listingId');
  app.innerHTML = `<section class="panel center"><h1>${t('Płatność anulowana')}</h1>
    <p class="muted">${t('Nie pobrano żadnych pieniędzy. Możesz spróbować ponownie, gdy będziesz gotowy/gotowa.')}</p>
    <p>${listingId ? `<a class="btn" href="#/ogloszenie/${encodeURIComponent(listingId)}">${t('Wróć do ogłoszenia')}</a> ` : ''}
    <a class="btn ghost" href="#/zamowienia">${t('Moje zamówienia')}</a></p></section>`;
}

/* ---------- Sprzedawca ---------- */
async function viewSeller(username) {
  loading();
  try {
    const data = await api('/api/sellers/' + encodeURIComponent(username));
    const s = data.seller;
    app.innerHTML = `<section class="hero"><h1>${esc(s.username)}</h1>
      <p>${esc(s.city || '')}${s.memberSince ? ' · ' + t('na KOPciuszku od {date} · sprzedanych: {n}', { date: datePl(s.memberSince), n: data.soldCount }) : ' · ' + t('sprzedanych: {n}', { n: data.soldCount })}</p>
      ${s.bio ? `<p>${esc(s.bio)}</p>` : ''}</section>
      ${data.blocked ? '<div class="err">' + t('🚫 Zablokowałeś/zablokowałaś tego użytkownika — jego/jej ogłoszenia są ukryte. Blokadę cofniesz w Moje konto.') + '</div>' : ''}
      ${s.id && (!me || me.id !== s.id) ? moderationHtml(data.blocked ? null : s.username) : ''}
      <h2>${t('Ogłoszenia sprzedawcy ({n})', { n: data.listings.length })}</h2>
      ${data.listings.length ? `<div class="grid">${data.listings.map(cardHtml).join('')}</div>` : '<p class="muted">' + t('Brak aktywnych ogłoszeń.') + '</p>'}`;
    bindFavs(app);
    if (s.id && (!me || me.id !== s.id)) {
      bindModeration({
        targetType: 'user', targetId: s.id,
        blockUserId: data.blocked ? null : s.id, blockName: s.username,
        onBlocked: () => viewSeller(username),
      });
    }
  } catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}<p><a href="#/">${t('← Wróć')}</a></p></div>`; }
}

/* ---------- Czat ---------- */
async function viewThreads() {
  if (!requireLogin(location.hash)) return;
  loading();
  try {
    const { threads } = await api('/api/threads');
    const sorted = [...threads].sort((a, b) =>
      String((b.lastMessage || {}).created_at || b.created_at).localeCompare(String((a.lastMessage || {}).created_at || a.created_at)));
    app.innerHTML = `<section class="hero"><h1>${t('Czat')}</h1><p>${t('Rozmowy o ogłoszeniach.')}</p></section>` +
      (sorted.length ? `<div class="list">${sorted.map((th) => `
        <a class="rowitem" href="#/czat/${th.id}"><div class="grow">
          <strong>${esc(th.listingTitle || t('Ogłoszenie'))}</strong>
          <div class="sub">${th.lastMessage ? esc(th.lastMessage.body) : t('Brak wiadomości — napisz pierwszą!')}</div>
        </div><span class="meta">${th.lastMessage ? timePl(th.lastMessage.created_at) : ''}</span></a>`).join('')}</div>`
      : '<div class="panel center"><p class="muted">' + t('Brak rozmów. Wejdź w ogłoszenie i kliknij „Napisz do sprzedawcy”.') + '</p></div>');
  } catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}</div>`; }
}

async function viewThread(id) {
  if (!requireLogin(location.hash)) return;
  loading();
  let data;
  try { data = await api('/api/threads/' + encodeURIComponent(id) + '/messages'); }
  catch (err) { app.innerHTML = `<div class="panel">${errBox(err.message)}<p><a href="#/czat">${t('← Wszystkie rozmowy')}</a></p></div>`; return; }
  const renderMsgs = (messages) => messages.length
    ? messages.map((m) => `<div class="msg ${m.sender_id === me.id ? 'mine' : ''}">${esc(m.body).replace(/\n/g, '<br>')}<small>${timePl(m.created_at)}</small></div>`).join('')
    : '<p class="muted center">' + t('Brak wiadomości. Przywitaj się! 👋') + '</p>';
  const other = data.otherUser || { id: null, username: '' };
  app.innerHTML = `
  <section class="panel wide">
    <p><a href="#/czat">${t('← Wszystkie rozmowy')}</a> · <a href="#/ogloszenie/${data.thread.listing_id}">${t('Zobacz ogłoszenie')}</a></p>
    <h2>${t('Rozmowa z {name}', { name: esc(other.username) })}${data.listingTitle ? ' · ' + esc(data.listingTitle) : ''}</h2>
    ${data.blocked ? '<div class="err">' + t('🚫 Blokada jest aktywna — nie możecie do siebie pisać. Blokadę cofniesz w Moje konto.') + '</div>' : ''}
    ${other.id ? moderationHtml(other.username) : ''}
    <div class="chatbox" id="chatbox">${renderMsgs(data.messages)}</div>
    <div id="chatMsg"></div>
    <form class="chatform" id="chatForm">
      <input name="body" placeholder="${t('Napisz wiadomość…')}" maxlength="2000" autocomplete="off" required>
      <button class="btn" type="submit">${t('Wyślij')}</button>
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
const parcelStatusMap = () => ({
  oczekuje_platnosci: t('⏳ oczekuje płatności '),
  oplacona: t('💳 opłacona — kupujemy etykietę'),
  etykieta_gotowa: t('🏷️ etykieta gotowa'),
  blad_rezerwacji: t('⚠ problem z etykietą — skontaktuj się z obsługą'),
});
const trackingStageMap = () => ({
  OrderPlaced: t('zamówienie złożone'), DroppedOff: t('nadana w punkcie'),
  Collected: t('odebrana przez kuriera'), InTransit: t('w drodze'),
  AtDepot: t('w sortowni'), DeliveryScheduled: t('doręczenie zaplanowane'),
  Delivered: t('doręczona ✅'), MajorError: t('problem z dostawą ⚠'),
});
function parcelCardHtml(p) {
  return `<article class="carrier">
    <div class="carrier-head"><strong>${esc(p.serviceName || p.serviceSlug)}</strong>
      <span class="price">${gbp(p.totalPence)}</span></div>
    <div class="meta">${esc(parcelStatusMap()[p.status] || p.status)}
      ${p.trackingStage ? ' · ' + esc(trackingStageMap()[p.trackingStage] || p.trackingStage) : ''}
      ${p.collectionDate ? ' · ' + t('nadanie: {date}', { date: esc(p.collectionDate) }) : ''}</div>
    <div class="meta">${t('Do: {name}, {town} {postcode}', { name: esc(p.recipient.name || ''), town: esc(p.recipient.town || ''), postcode: esc(p.recipient.postcode || '') })}</div>
    ${p.errorMessage ? `<div class="warnbox">${esc(p.errorMessage)}</div>` : ''}
    ${p.labelUrl ? `<p><a class="btn" href="${esc(p.labelUrl)}" target="_blank" rel="noopener">${t('🏷️ Pobierz etykietę PDF')}</a></p>` : ''}
  </article>`;
}
async function initRealParcel() {
  const box = document.getElementById('realParcel');
  if (!box) return;
  let cfg;
  try { cfg = await api('/api/parcels/config'); } catch { return; }
  if (!cfg.enabled) return; // wyłączone: zostaje sam asystent z cenami przykładowymi
  const warn = document.getElementById('parcelExampleWarn');
  if (warn) warn.innerHTML = t('ℹ Prawdziwe paczki UK → Polska są włączone: ceny poniżej są prawdziwe (Parcel2Go + opłata serwisowa {fee}), płatność kartą Stripe, etykieta PDF po zapłacie. Ceny w asystencie AI niżej nadal są przykładowe. Podatki celne w Polsce może zapłacić odbiorca.', { fee: gbp(cfg.markupPence) });
  box.innerHTML = `
  <section class="panel wide" style="margin-left:0">
    <h2>${t('🚚 Wyślij prawdziwą paczkę UK → Polska')}</h2>
    <div id="realParcelMsg"></div>
    <form id="realParcelForm">
      <div class="row3">
        <label>${t('Kod pocztowy nadawcy (UK) *')}<input name="fromPostcode" required maxlength="12" placeholder="${t('np. RG12 7BD')}"></label>
        <label>${t('Kod pocztowy odbiorcy (PL) *')}<input name="toPostcode" required maxlength="12" placeholder="${t('np. 89-500')}"></label>
        <label>${t('Powód wysyłki')}
          <select name="exportReason">
            <option value="prezent">${t('🎁 Prezent')}</option>
            <option value="sprzedaz">${t('🛍️ Sprzedaż')}</option>
            <option value="dokumenty">${t('📄 Dokumenty')}</option>
          </select></label>
      </div>
      <div class="row3">
        <label>${t('Waga (kg) *')}<input name="weightKg" type="number" required min="0.1" max="100" step="0.1"></label>
        <label>${t('Wartość zawartości (£) *')}<input name="valueGbp" type="number" required min="0.01" step="0.01"></label>
      </div>
      <div class="row3">
        <label>${t('Długość (cm) *')}<input name="lengthCm" type="number" required min="1" max="300"></label>
        <label>${t('Szerokość (cm) *')}<input name="widthCm" type="number" required min="1" max="300"></label>
        <label>${t('Wysokość (cm) *')}<input name="heightCm" type="number" required min="1" max="300"></label>
      </div>
      <p><button class="btn coral" type="submit" id="quoteBtn" style="width:100%">${t('Pokaż prawdziwe ceny')}</button></p>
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
          '<h3>' + t('📦 Moje paczki') + '</h3><div class="carriers">' + r.parcels.map(parcelCardHtml).join('') + '</div>';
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
    btn.disabled = true; btn.textContent = t('Pobieram ceny Parcel2Go…');
    msg.innerHTML = '';
    try {
      const r = await api('/api/parcels/quote', { method: 'POST', body });
      lastQuote = { body, services: r.services || [] };
      const box2 = document.getElementById('quoteResult');
      if (!lastQuote.services.length) {
        box2.innerHTML = '<div class="warnbox">' + t('Brak usług dla tej paczki. Sprawdź wagę, wymiary i kody pocztowe.') + '</div>';
        return;
      }
      box2.innerHTML = '<h3>' + t('Wybierz usługę (cena z opłatą serwisową)') + '</h3><div class="carriers">'
        + lastQuote.services.map((s, i) => `<article class="carrier">
            <div class="carrier-head"><strong>${esc(s.name)}</strong><span class="price">${gbp(s.totalPence)}</span></div>
            <div class="meta">${esc(s.courierName)}${s.collectionType ? ' · ' + t('nadanie: {type}', { type: esc(s.collectionType) }) : ''}
              ${s.estimatedDeliveryDate ? ' · ' + t('dostawa ok. {date}', { date: esc(s.estimatedDeliveryDate) }) : ''}</div>
            <p><button type="button" class="btn" data-service="${i}">${t('Wybieram tę usługę')}</button></p>
          </article>`).join('') + '</div><div id="orderFormBox"></div>';
      box2.querySelectorAll('[data-service]').forEach((b) => {
        b.onclick = () => showParcelOrderForm(lastQuote, lastQuote.services[Number(b.dataset.service)], msg);
      });
      box2.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { msg.innerHTML = errBox(err.message); }
    finally { btn.disabled = false; btn.textContent = t('Pokaż prawdziwe ceny'); }
  };
}
function addressFields(prefix, title) {
  return `<h3>${title}</h3>
  <div class="row3">
    <label>${t('Imię i nazwisko *')}<input name="${prefix}Name" required maxlength="80"></label>
    <label>${t('Email')} *<input name="${prefix}Email" type="email" required maxlength="120"></label>
    <label>${t('Telefon *')}<input name="${prefix}Phone" required maxlength="30"></label>
  </div>
  <div class="row3">
    <label>${t('Numer domu/mieszkania *')}<input name="${prefix}Property" required maxlength="40"></label>
    <label>${t('Ulica *')}<input name="${prefix}Street" required maxlength="100"></label>
    <label>${t('Miasto')} *<input name="${prefix}Town" required maxlength="60"></label>
  </div>
  <div class="row3">
    <label>${t('Kod pocztowy *')}<input name="${prefix}Postcode" required maxlength="12"></label>
    <label>${t('Powiat/województwo')}<input name="${prefix}County" maxlength="60"></label>
  </div>`;
}
function showParcelOrderForm(quote, service, msg) {
  const box = document.getElementById('orderFormBox');
  if (!me) {
    box.innerHTML = `<div class="warnbox">${t('Zaloguj się, żeby zamówić paczkę.')}
      <p><a class="btn" href="#/konto?next=${encodeURIComponent('#/paczka')}">${t('Zaloguj się')}</a></p></div>`;
    return;
  }
  box.innerHTML = `
  <form id="parcelOrderForm">
    <h3>${t('Dane do etykiety: {service} — {price}', { service: esc(service.name), price: gbp(service.totalPence) })}</h3>
    ${addressFields('sender', t('🇬🇧 Nadawca (UK)'))}
    ${addressFields('recipient', t('🇵🇱 Odbiorca (Polska)'))}
    <h3>${t('🛃 Deklaracja celna')}</h3>
    <label>${t('Zawartość po angielsku *')}<input name="contentsDescription" required maxlength="200" placeholder="${t('np. used clothes')}"></label>
    <div class="row3">
      <label>${t('Ilość sztuk')}<input name="contentsQuantity" type="number" min="1" max="100" value="1"></label>
      <label>${t('Kod taryfowy HS (opcjonalnie)')}<input name="tariffCode" maxlength="12" placeholder="${t('np. 630900')}"></label>
      <label>${t('Kraj pochodzenia')}<input name="originCountry" maxlength="3" value="GBR"></label>
    </div>
    ${service.itemSkuRequired ? '<label>' + t('Kod produktu ItemSku *') + '<input name="itemSku" required maxlength="64"></label>' : ''}
    ${service.manufacturerIdRequired ? '<label>' + t('Kod producenta ManufacturerId *') + '<input name="manufacturerId" required maxlength="32"></label>' : ''}
    ${service.barcodeRequired ? '<label>' + t('Kod kreskowy Barcode *') + '<input name="barcode" required maxlength="32"></label>' : ''}
    <label>${t('Data nadania')}<input name="collectionDate" type="date" value="${esc(service.collectionDate || '')}"></label>
    <p class="muted">${t('Płacisz kartą przez Stripe {total} (etykieta {label} + opłata serwisowa {fee}). Etykietę PDF kupimy dopiero po zapłacie. Podatki celne w Polsce może zapłacić odbiorca.', { total: gbp(service.totalPence), label: gbp(service.labelPricePence), fee: gbp(service.markupPence) })}</p>
    <p><button class="btn coral" type="submit" id="parcelPayBtn" style="width:100%">${t('Zapłać kartą {price}', { price: gbp(service.totalPence) })}</button></p>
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
    btn.disabled = true; btn.textContent = t('Przekierowuję do Stripe…');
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
      btn.disabled = false; btn.textContent = t('Zapłać kartą {price}', { price: gbp(service.totalPence) });
      window.scrollTo(0, 0);
    }
  };
}
async function viewParcelSuccess(params) {
  loading();
  const sessionId = params.get('session_id') || '';
  if (!me) {
    app.innerHTML = `<section class="panel center"><h1>${t('📦 Paczka')}</h1>
      <p>${t('Zaloguj się, żeby potwierdzić płatność i pobrać etykietę.')}</p>
      <p><a class="btn" href="#/konto?next=${encodeURIComponent(location.hash)}">${t('Zaloguj się')}</a></p></section>`;
    return;
  }
  try {
    const r = sessionId ? await api('/api/parcels/verify', { method: 'POST', body: { sessionId } }) : null;
    if (r && r.parcel && r.parcel.status === 'etykieta_gotowa') {
      app.innerHTML = `<section class="panel center"><h1>${t('✅ Paczka opłacona, etykieta gotowa!')}</h1>
        <div class="carriers" style="text-align:left">${parcelCardHtml(r.parcel)}</div>
        <p class="muted">${t('Wydrukuj etykietę, naklej na paczkę i nadaj ją w punkcie albo przekaż kurierowi — zależnie od wybranej usługi.')}</p>
        <p><a class="btn" href="#/paczka">${t('Moje paczki')}</a></p></section>`;
    } else if (r && r.paid) {
      app.innerHTML = `<section class="panel center"><h1>${t('💳 Płatność przyjęta')}</h1>
        <p>${esc(r.parcel.errorMessage || t('Kupujemy etykietę — odśwież tę stronę za chwilę albo sprawdź „Moje paczki”.'))}</p>
        <p><a class="btn" href="#/paczka">${t('Moje paczki')}</a></p></section>`;
    } else {
      app.innerHTML = `<section class="panel center"><h1>${t('⏳ Płatność w trakcie potwierdzania')}</h1>
        <p>${t('Stripe jeszcze potwierdza płatność. Odśwież tę stronę za chwilę.')}</p>
        <p><a class="btn" href="#/paczka">${t('Moje paczki')}</a></p></section>`;
    }
  } catch (err) {
    app.innerHTML = `<section class="panel center"><h1>${t('📦 Paczka')}</h1>${errBox(err.message)}
      <p><a class="btn" href="#/paczka">${t('Moje paczki')}</a></p></section>`;
  }
}

/* ---------- Wyślij paczkę: asystent AI ---------- */
function viewParcel() {
  app.innerHTML = `
  <section class="hero">
    <h1>${t('📦 Wyślij paczkę — asystent AI')}</h1>
    <p>${t('Opisz, co wysyłasz między UK a Polską, a asystent podpowie, jak zapakować, na co uważać przy odprawie celnej i ile mniej więcej kosztuje wysyłka.')}</p>
  </section>
  <div class="warnbox" id="parcelExampleWarn">${t('ℹ Asystent tylko doradza. Ceny przewoźników są {strong} — prawdziwe ceny i etykiety pojawią się po podpisaniu umowy z przewoźnikiem. Nic tu nie zamawiasz i za nic nie płacisz. Sprzedając ubrania na KOPciuszku, na razie nadajesz paczkę sam/sama: na poczcie z kartką z adresem i znaczkami albo etykietą kurierską za niewielką opłatę, a koszt wysyłki ustalasz z kupującym. Etykiety prosto w aplikacji będą dostępne wkrótce.', { strong: '<strong>' + t('przykładowe') + '</strong>' })}</div>
  <div id="realParcel"></div>
  <section class="panel wide" style="margin-left:0">
    <div id="parcelMsg"></div>
    <form id="parcelForm">
      <label>${t('Co jest w paczce? *')}
        <textarea name="description" rows="3" required maxlength="500"
          placeholder="${t('np. 2 bluzy, buty sportowe i książka dla mamy')}"></textarea></label>
      <label>${t('Kierunek *')}
        <select name="direction">
          <option value="uk_pl">${t('🇬🇧 UK → 🇵🇱 Polska')}</option>
          <option value="pl_uk">${t('🇵🇱 Polska → 🇬🇧 UK')}</option>
        </select></label>
      <div class="row3">
        <label>${t('Waga (kg) *')}<input name="weightKg" type="number" required min="0.1" max="100" step="0.1" placeholder="${t('np. 3')}"></label>
        <label>${t('Wartość zawartości (£)')}<input name="valueGbp" type="number" min="0" step="0.01" placeholder="${t('opcjonalnie')}"></label>
      </div>
      <div class="row3">
        <label>${t('Długość (cm) *')}<input name="lengthCm" type="number" required min="1" max="300" step="1" placeholder="${t('np. 40')}"></label>
        <label>${t('Szerokość (cm) *')}<input name="widthCm" type="number" required min="1" max="300" step="1" placeholder="${t('np. 30')}"></label>
        <label>${t('Wysokość (cm) *')}<input name="heightCm" type="number" required min="1" max="300" step="1" placeholder="${t('np. 20')}"></label>
      </div>
      <p><button class="btn coral" type="submit" id="parcelBtn" style="width:100%">${t('Zapytaj asystenta 🤖')}</button></p>
    </form>
    <div id="parcelResult"></div>
  </section>
  <section class="panel wide" style="margin-left:0">
    <h2>${t('💬 Zapytaj asystenta o wysyłkę')}</h2>
    <div class="chips">
      <button type="button" class="chip" data-q="${t('Czy mogę wysłać powerbank?')}">${t('Czy mogę wysłać powerbank?')}</button>
      <button type="button" class="chip" data-q="${t('Czy odbiorca zapłaci cło?')}">${t('Czy odbiorca zapłaci cło?')}</button>
      <button type="button" class="chip" data-q="${t('Jak zapakować szkło?')}">${t('Jak zapakować szkło?')}</button>
    </div>
    <div class="chatbox assistant-chat" id="assistantChat">
      <div class="msg">${t('Cześć! 👋 Zapytaj mnie o wysyłkę paczki między UK a Polską — np. co wolno wysłać, jak zapakować albo jak działa odprawa celna.')}</div>
    </div>
    <div id="assistantMsg"></div>
    <form class="chatform" id="assistantForm">
      <input name="question" placeholder="${t('Twoje pytanie…')}" maxlength="500" autocomplete="off" required>
      <button class="btn" type="submit" id="assistantBtn">${t('Wyślij')}</button>
    </form>
  </section>`;

  const kg = (v) => v == null || isNaN(Number(v)) ? '—'
    : t('{n} kg', { n: new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 }).format(Math.round(Number(v) * 100) / 100) });
  const listHtml = (items) => Array.isArray(items) && items.length
    ? `<ul class="plainlist">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  const daysText = (d) => d == null || d === '' ? ''
    : (typeof d === 'number' ? t(d === 1 ? '{d} dzień' : '{d} dni', { d }) : String(d));

  document.getElementById('parcelForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const num = (k) => Number(String(fd.get(k) || '').replace(',', '.'));
    const body = {
      lang,
      description: String(fd.get('description') || '').trim(),
      direction: fd.get('direction'),
      weightKg: num('weightKg'),
      lengthCm: num('lengthCm'), widthCm: num('widthCm'), heightCm: num('heightCm'),
    };
    if (String(fd.get('valueGbp') || '').trim()) body.valueGbp = num('valueGbp');
    const btn = document.getElementById('parcelBtn');
    const result = document.getElementById('parcelResult');
    document.getElementById('parcelMsg').innerHTML = '';
    btn.disabled = true; btn.textContent = t('Asystent analizuje paczkę… 🤖');
    result.innerHTML = '<p class="muted center pad">' + t('Chwila — sprawdzam zawartość, wagę i przewoźników…') + '</p>';
    try {
      const r = await api('/api/parcel-assistant', { method: 'POST', body });
      const carriers = Array.isArray(r.carriers) ? r.carriers : [];
      result.innerHTML = `
      <hr class="sep">
      <h2>${t('🤖 Rada asystenta')}</h2>
      ${r.summary ? `<div class="okbox">${esc(r.summary)}</div>` : ''}
      ${Array.isArray(r.detected) && r.detected.length
        ? `<p>${r.detected.map((d) => `<span class="badge detected">${esc(d)}</span>`).join(' ')}</p>` : ''}
      ${Array.isArray(r.warnings) && r.warnings.length
        ? `<div class="warnbox"><strong>${t('⚠ Uwaga:')}</strong>${listHtml(r.warnings)}</div>` : ''}
      <div class="stats">
        <div class="stat"><b>${kg(r.volumetricWeightKg)}</b>${t('waga objętościowa')}</div>
        <div class="stat"><b>${kg(r.chargeableWeightKg)}</b>${t('waga rozliczeniowa')}</div>
      </div>
      <div class="parcel-cols">
        ${Array.isArray(r.packing) && r.packing.length
          ? `<div><h3>${t('📦 Jak zapakować')}</h3>${listHtml(r.packing)}</div>` : ''}
        ${Array.isArray(r.customs) && r.customs.length
          ? `<div><h3>${t('🛃 Odprawa celna')}</h3>${listHtml(r.customs)}</div>` : ''}
      </div>
      ${carriers.length ? `<h3>${t('🚚 Przewoźnicy (ceny przykładowe)')}</h3>
      <div class="carriers">${carriers.map((c) => `
        <article class="carrier">
          <div class="carrier-head"><strong>${esc(c.name)}</strong>
            <span class="price">${c.examplePriceGbp != null ? gbp(Math.round(Number(c.examplePriceGbp) * 100)) : '—'}</span></div>
          <div class="meta">${t('cena przykładowa')}${daysText(c.days) ? ' · ' + t('czas dostawy: {days}', { days: esc(daysText(c.days)) }) : ''}</div>
          ${c.note ? `<p class="carrier-note">${esc(c.note)}</p>` : ''}
          ${Array.isArray(c.tags) && c.tags.length
            ? `<p>${c.tags.map((tag) => `<span class="badge tag">${esc(tag)}</span>`).join(' ')}</p>` : ''}
        </article>`).join('')}</div>` : ''}
      ${r.disclaimer ? `<div class="warnbox">ℹ ${esc(r.disclaimer)}</div>` : ''}`;
      result.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      result.innerHTML = '';
      document.getElementById('parcelMsg').innerHTML = errBox(err.message);
      window.scrollTo(0, 0);
    } finally {
      btn.disabled = false; btn.textContent = t('Zapytaj asystenta 🤖');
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
    history.push({ role: 'user', text: q }, { role: 'assistant', text: t('Myślę… 🤖') });
    renderChat();
    try {
      const r = await api('/api/parcel-assistant/ask', { method: 'POST', body: { question: q, lang } });
      history[history.length - 1].text = r.answer || t('Przepraszam, nie mam odpowiedzi na to pytanie.');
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
  if (me.role !== 'admin') { app.innerHTML = '<div class="panel"><div class="err">' + t('Panel właściciela jest tylko dla administratora.') + '</div></div>'; return; }
  loading();
  try {
    const [ov, users, listings, adminOrders, adminReports] = await Promise.all([
      api('/api/admin/overview'), api('/api/admin/users'), api('/api/listings?sort=newest'),
      api('/api/admin/orders').catch(() => ({ orders: [] })),
      api('/api/admin/reports').catch((err) => ({ reports: [], error: err.message })),
    ]);
    app.innerHTML = `
    <section class="hero"><h1>${t('Panel właściciela')}</h1><p>${t('Witaj, {name}. Tu widzisz wszystkich użytkowników i ogłoszenia. Płatności Stripe: {status}.', { name: esc(me.username), status: ov.paymentsEnabled ? (ov.paymentsMode === 'live' ? t('LIVE (prawdziwe pieniądze)') : t('tryb testowy')) : t('niepodpięte (zamówienia testowe)') })}</p></section>
    <div class="stats">
      <div class="stat"><b>${ov.users}</b>${t('użytkowników')}</div>
      <div class="stat"><b>${ov.listingsActive}</b>${t('aktywnych ogłoszeń')}</div>
      <div class="stat"><b>${ov.listingsDemo}</b>${t('ogłoszeń przykładowych')}</div>
      <div class="stat"><b>${ov.orders}</b>${t('zamówień')}</div>
      <div class="stat"><b>${ov.ordersPaid || 0}</b>${t('opłaconych')}</div>
      <div class="stat"><b>${ov.ordersPending || 0}</b>${t('oczekuje płatności')}</div>
      <div class="stat"><b>${gbp(ov.turnoverPence)}</b>${t('obrót (opłacone)')}</div>
      <div class="stat"><b>${gbp(ov.commissionPence)}</b>${t('prowizja 10%')}</div>
      <div class="stat"><b>${gbp(ov.payoutDuePence || 0)}</b>${t('do wypłaty sprzedawcom (ręcznie)')}</div>
      <div class="stat"><b>${gbp(ov.payoutAutomaticPence || 0)}</b>${t('wypłacone automatycznie (Connect)')}</div>
      <div class="stat"><b>${ov.reportsNew == null ? '—' : ov.reportsNew}</b>${t('nowych zgłoszeń ⚠')}</div>
    </div>
    <div id="adminMsg"></div>
    ${ov.listingsDemo ? '<p><button class="btn ghost" id="removeDemo">' + t('Usuń ogłoszenia przykładowe') + '</button></p>' : ''}
    <h2>${t('⚠ Zgłoszenia ({n})', { n: adminReports.reports.length })}</h2>
    ${adminReports.error ? errBox(adminReports.error) : ''}
    ${adminReports.reports.length ? `<div class="list">${adminReports.reports.map((rep) => `
      <div class="rowitem"><div class="grow">
        <strong>${rep.status === 'nowe' ? '🆕' : '✅'} ${esc(reportReasonsMap()[rep.reason] || rep.reason)}</strong>
        <div class="sub">${timePl(rep.createdAt)} · ${t('zgłosił(a): {name}', { name: esc(rep.reporterName) })} · ${t('dotyczy: {name}', { name: esc(rep.targetUserName || '—') })}${rep.listingTitle ? ' · ' + t('ogłoszenie: {title}', { title: esc(rep.listingTitle) }) : ''} · ${t('status: {status}', { status: esc(rep.status) })}</div>
        ${rep.description ? `<div>${esc(rep.description)}</div>` : ''}
      </div>
      ${rep.listingId ? `<a class="btn small ghost" href="#/ogloszenie/${rep.listingId}">${t('Ogłoszenie')}</a>
      <button class="btn small danger" data-report-del-listing="${rep.listingId}">${t('Usuń ogłoszenie')}</button>` : ''}
      <button class="btn small ${rep.status === 'nowe' ? 'coral' : 'ghost'}" data-report-status="${rep.id}" data-next="${rep.status === 'nowe' ? 'zalatwione' : 'nowe'}">${rep.status === 'nowe' ? t('Oznacz załatwione') : t('Oznacz nowe')}</button>
      </div>`).join('')}</div>`
      : '<p class="muted">' + t('Brak zgłoszeń. 🎉') + '</p>'}
    <h2>${t('Użytkownicy ({n})', { n: users.users.length })}</h2>
    <div class="panel wide" style="margin-left:0;overflow-x:auto"><table>
      <tr><th>${t('Nazwa')}</th><th>${t('Email')}</th><th>${t('Miasto')}</th><th>${t('Rola')}</th><th>${t('Wypłaty')}</th><th>${t('Od')}</th></tr>
      ${users.users.map((u) => `<tr><td><a href="#/sprzedawca/${encodeURIComponent(u.username)}">${esc(u.username)}</a></td>
        <td>${esc(u.email)}</td><td>${esc(u.city || '')}</td><td>${esc(u.role)}</td>
        <td>${u.connectReady ? t('✅ automatyczne') : u.connectConnected ? t('⏳ w trakcie') : t('ręczne')}</td>
        <td>${datePl(u.memberSince)}</td></tr>`).join('')}
    </table></div>
    <h2>${t('Zamówienia ({n})', { n: adminOrders.orders.length })}</h2>
    <div class="panel wide" style="margin-left:0;overflow-x:auto"><table>
      <tr><th>${t('Data')}</th><th>${t('Ogłoszenie')}</th><th>${t('Kupujący')}</th><th>${t('Sprzedawca')}</th><th>${t('Cena')}</th><th>${t('Prowizja')}</th><th>${t('Status')}</th><th>${t('Wypłata')}</th></tr>
      ${adminOrders.orders.map((o) => `<tr><td>${datePl(o.created_at)}</td>
        <td>${esc(o.listingTitle || '')}</td><td>${esc(o.buyerName || '')}</td><td>${esc(o.sellerName || '')}</td>
        <td>${gbp(o.price_pence)}</td><td>${gbp(o.commission_pence)}</td><td>${esc(o.status)}</td>
        <td>${o.payoutType === 'automatyczna' ? t('✅ automatyczna') : t('ręczna')}</td></tr>`).join('')}
    </table></div>
    <h2>${t('Aktywne ogłoszenia ({n})', { n: listings.listings.length })}</h2>
    ${listings.listings.length ? `<div class="grid">${listings.listings.map(cardHtml).join('')}</div>` : '<p class="muted">' + t('Brak ogłoszeń.') + '</p>'}`;
    bindFavs(app);
    app.querySelectorAll('[data-report-status]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api('/api/admin/reports/' + encodeURIComponent(btn.dataset.reportStatus),
            { method: 'PUT', body: { status: btn.dataset.next } });
          toast(t('Zgłoszenie zaktualizowane.'));
          route();
        } catch (err) { document.getElementById('adminMsg').innerHTML = errBox(err.message); }
      };
    });
    app.querySelectorAll('[data-report-del-listing]').forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm(t('Usunąć zgłoszone ogłoszenie na zawsze?'))) return;
        try {
          await api('/api/admin/listings/' + encodeURIComponent(btn.dataset.reportDelListing), { method: 'DELETE' });
          toast(t('Ogłoszenie usunięte.'));
          route();
        } catch (err) { document.getElementById('adminMsg').innerHTML = errBox(err.message); }
      };
    });
    const rd = document.getElementById('removeDemo');
    if (rd) rd.onclick = async () => {
      if (!confirm(t('Usunąć wszystkie ogłoszenia przykładowe?'))) return;
      try {
        const r = await api('/api/admin/remove-demo', { method: 'POST', body: {} });
        toast(t('Usunięto ogłoszeń przykładowych: {n}', { n: r.removed }));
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
  document.title = t({
    '': 'Ogłoszenia — KOPciuszek UK', konto: 'Konto — KOPciuszek UK',
    wystaw: 'Wystaw ogłoszenie — KOPciuszek UK', edytuj: 'Edytuj ogłoszenie — KOPciuszek UK',
    ulubione: 'Ulubione — KOPciuszek UK', moje: 'Moje konto — KOPciuszek UK',
    zamowienia: 'Zamówienia — KOPciuszek UK', platnosc: 'Płatność — KOPciuszek UK',
    wyplaty: 'Wypłaty — KOPciuszek UK', sprzedawca: 'Sprzedawca — KOPciuszek UK',
    czat: 'Czat — KOPciuszek UK', paczka: 'Paczka — KOPciuszek UK',
    panel: 'Panel właściciela — KOPciuszek UK',
  }[parts[0] || ''] || 'KOPciuszek UK — znajdź swój ciuszek');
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
  app.innerHTML = '<div class="panel center"><h1>' + t('Nie ma takiej strony') + '</h1><p><a class="btn" href="#/">' + t('Wróć do ogłoszeń') + '</a></p></div>';
}
window.addEventListener('hashchange', route);

/* Start: routing od razu (profil z localStorage), odświeżenie /api/me w tle. */
applyChrome();
route();
if (token) {
  api('/api/me').then((r) => {
    me = r.user;
    localStorage.setItem('kop_user', JSON.stringify(me));
    renderNav();
  }).catch(() => { renderNav(); /* api() wyczyściło sesję przy 401 */ });
}
