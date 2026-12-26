'use strict';
/**
 * Asystent AI do paczek KOPciuszek UK — logika regułowa (bez zewnętrznego API).
 * Rozpoznaje kategorie przedmiotów po słowach kluczowych PL/EN, podpowiada
 * pakowanie, odprawę celną UK<->UE i PRZYKŁADOWE ceny przewoźników.
 * Prawdziwe ceny/etykiety/śledzenie wymagają umowy z przewoźnikiem.
 */

class ParcelError extends Error {
  constructor(message) { super(message); this.status = 400; this.expose = true; }
}
const bad = (m) => new ParcelError(m);

// Normalizacja: małe litery, bez polskich znaków, żeby „cło” i „clo” działały tak samo.
function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ł/g, 'l').replace(/đ/g, 'd')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
const has = (text, pattern) => pattern.test(text);

// Kategorie: wzorce na znormalizowanym tekście (rdzenie słów PL/EN).
const CATEGORIES = [
  {
    key: 'baterie', label: 'baterie / powerbank',
    pattern: /power ?bank|bater|akumulator|battery|batteries|lithium|litow/,
    warnings: [
      'Baterie litowe i powerbanki: wielu przewoźników nie przyjmuje ich luzem, a uszkodzone/nadęte baterie są zakazane. Sprawdź listę przedmiotów zakazanych wybranego przewoźnika przed nadaniem.',
      'Bateria w urządzeniu (np. w telefonie) jest zwykle dozwolona, ale urządzenie ma być wyłączone i zabezpieczone przed przypadkowym włączeniem.',
    ],
    packing: ['Zabezpiecz styki baterii taśmą izolacyjną i zapakuj każdą osobno, z dala od metalowych przedmiotów.'],
  },
  {
    key: 'elektronika', label: 'elektronika',
    pattern: /elektronik|telefon|smartfon|smartphone|\bphone\b|laptop|komputer|computer|tablet(?!k)|sluchawk|headphone|konsol|console|aparat|camera|smartwatch|ladowark|charger|monitor|telewizor|\btv\b|drukark|printer/,
    warnings: [
      'Elektronika zwykle zawiera baterię litową — wyłącz urządzenie przed wysyłką i zadeklaruj je dokładnie w dokumentach celnych.',
      'Usuń dane osobiste i wyloguj się z kont na wysyłanym urządzeniu. Przy większej wartości rozważ ubezpieczenie przesyłki.',
    ],
    packing: ['Elektronikę owiń folią bąbelkową i włóż do osobnego, dopasowanego pudełka; kable i akcesoria zapakuj osobno.'],
  },
  {
    key: 'kosmetyki', label: 'kosmetyki / perfumy',
    pattern: /kosmetyk|perfum|perfume|krem|cream|szampon|shampoo|makijaz|make ?up|balsam|odzywk|lakier do paznokci|nail polish|zel pod prysznic|mydl|soap|dezodorant|deodorant/,
    warnings: [
      'Perfumy i część kosmetyków zawierają alkohol — są łatwopalne i część przewoźników (zwłaszcza lotniczych) ogranicza albo zakazuje ich wysyłki. Sprawdź zasady przewoźnika.',
      'Płyny mogą wyciec i zniszczyć resztę paczki — a przy kontroli celnej wyciekająca paczka bywa zatrzymywana.',
    ],
    packing: ['Każdy płyn zamknij szczelnie, zakrętkę oklej taśmą i włóż do woreczka strunowego; ustaw butelki pionowo i oddziel je wypełnieniem.'],
  },
  {
    key: 'zywnosc', label: 'żywność',
    pattern: /zywnosc|jedzenie|food|czekolad|chocolate|slodycz|kawa|coffee|herbat|\btea\b|mieso|\bmeat\b|\bser\b|cheese|nabial|wedlin|kielbas|konserw|\bmiod\b|honey|przypraw|spices|makaron|pasta|ciastk|cookies|orzech|nuts|dzem|jam\b/,
    warnings: [
      'Po Brexicie mięso, wędliny i nabiał wysyłane z UK do UE (i odwrotnie) przez osoby prywatne są zasadniczo zakazane — takie produkty mogą zostać zniszczone na granicy. Dotyczy to też kanapek z mięsem/serem.',
      'Sucha, fabrycznie pakowana żywność (kawa, herbata, czekolada, przyprawy) jest zwykle dozwolona, ale musisz ją dokładnie zadeklarować. Produkty świeże mogą się zepsuć w drodze — przewoźnik nie gwarantuje chłodzenia.',
    ],
    packing: ['Żywność pakuj szczelnie i osobno od chemii/kosmetyków; sprawdź daty ważności i nie wysyłaj produktów wymagających lodówki.'],
  },
  {
    key: 'leki', label: 'leki',
    pattern: /\bleki\b|lekarstw|medicine|medication|witamin|vitamin|suplement|supplement|tabletki|syrop|masc\b|krople/,
    warnings: [
      'Leki na receptę wolno przewozić zasadniczo tylko na własny użytek, z receptą/dokumentacją — wysyłka leków innej osobie może być nielegalna i przewoźnicy często jej odmawiają.',
      'Suplementy i witaminy deklaruj dokładnie; część składników może podlegać ograniczeniom w kraju odbiorcy.',
    ],
    packing: ['Leki zostaw w oryginalnych opakowaniach z ulotką; płyny (syropy, krople) zabezpiecz jak kosmetyki — szczelnie i w woreczku.'],
  },
  {
    key: 'szklo', label: 'szkło / kruche',
    pattern: /szkl|glass|porcelan|ceramik|ceramic|kubek|fizank|\bmug\b|wazon|vase|lustro|mirror|kruche|fragile|talerz|plate|bombk|figurk/,
    warnings: [
      'Przedmioty kruche: naklejka „fragile/uwaga szkło” pomaga, ale nie zastępuje dobrego pakowania — paczki są sortowane maszynowo i mogą spaść z wysokości.',
    ],
    packing: ['Każdy kruchy przedmiot owiń osobno grubą warstwą folii bąbelkowej, włóż do mocnego kartonu z co najmniej 5 cm wypełnienia z każdej strony (najlepiej podwójny karton); w środku nic nie może się ruszać.'],
  },
  {
    key: 'alkohol', label: 'alkohol',
    pattern: /alkohol|alcohol|wino|\bwine\b|wodka|vodka|piwo|\bbeer\b|whisky|whiskey|\bgin\b|likier|szampan|champagne/,
    warnings: [
      'Alkohol podlega akcyzie i limitom — wielu przewoźników zakazuje albo mocno ogranicza jego wysyłkę osobom prywatnym, a na granicy mogą zostać naliczone dodatkowe opłaty. Sprawdź zasady przewoźnika przed nadaniem.',
    ],
    packing: ['Butelki pakuj jak szkło: osobno, gruba folia bąbelkowa, woreczek na wypadek wycieku, pionowo w mocnym kartonie.'],
  },
  {
    key: 'ubrania', label: 'ubrania',
    pattern: /ubran|koszulk|sukienk|spodnie|bluz|kurtk|plaszcz|sweter|jeans|dres|clothes|clothing|\bdress\b|shirt|trousers|jacket|hoodie|t-shirt|tshirt|spodnic|plaszcz|czapk|szalik|rekawiczk/,
    warnings: [],
    packing: ['Ubrania włóż do worka foliowego — chroni przed wilgocią i zabrudzeniem, gdyby karton zamókł.'],
  },
  {
    key: 'buty', label: 'buty',
    pattern: /\bbuty\b|butow|butach|sneakers|trampki|obuwie|\bshoes\b|\bboots\b|szpilki|heels|sandaly|kalosze/,
    warnings: [],
    packing: ['Buty wyślij w pudełku, wypełnij czubki papierem, a parę rozdziel przekładką, żeby się nie obcierały.'],
  },
  {
    key: 'dokumenty', label: 'dokumenty',
    pattern: /dokument|document|paszport|passport|papiery|umow|contract|zaswiadczen|dyplom|certyfikat|certificate/,
    warnings: [
      'Ważnych dokumentów (paszport, akty, dyplomy) nie wysyłaj zwykłą paczką bez śledzenia — wybierz usługę rejestrowaną/śledzoną i zrób kopie lub zdjęcia przed wysyłką.',
    ],
    packing: ['Dokumenty włóż do sztywnej koperty tekturowej albo bąbelkowej, żeby się nie pogięły.'],
  },
  {
    key: 'zabawki', label: 'zabawki',
    pattern: /zabawk|\btoy\b|\btoys\b|pluszak|klocki|lego|lalka|\bdoll\b|gra planszowa|board game|puzzle/,
    warnings: [],
    packing: ['Z zabawek wyjmij baterie, jeśli się da — osobne baterie podlegają ograniczeniom (patrz ostrzeżenia o bateriach).'],
  },
  {
    key: 'ksiazki', label: 'książki',
    pattern: /ksiazk|\bbook\b|\bbooks\b|powiesc|podrecznik|album|komiks|comic/,
    warnings: [],
    packing: ['Książki są ciężkie — użyj małego, mocnego kartonu i folii przeciw wilgoci; nie przekraczaj limitu wagi przewoźnika.'],
  },
  {
    key: 'bizuteria', label: 'biżuteria / wartościowe',
    pattern: /bizuter|jewellery|jewelry|zloto|\bgold\b|srebro|silver|pierscionek|naszyjnik|kolczyk|bransolet/,
    warnings: [
      'Biżuteria i przedmioty wartościowe: część przewoźników ich nie ubezpiecza albo zakazuje w standardowych usługach. Zadeklaruj prawdziwą wartość i rozważ ubezpieczenie.',
    ],
    packing: ['Biżuterię zapakuj w małe pudełko, a pudełko ukryj w wypełnieniu większego kartonu — nic wartościowego nie powinno być widoczne z zewnątrz.'],
  },
];

function parseNumber(value, fieldLabel, { min, max }) {
  if (value === undefined || value === null || value === '') return null;
  const n = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value);
  if (!Number.isFinite(n) || n <= min || n > max) {
    throw bad(`${fieldLabel} musi być liczbą większą od ${min} i nie większą niż ${max}.`);
  }
  return n;
}

const round2 = (n) => Math.round(n * 100) / 100;

// Przykładowe ceny (GBP) zależne od wagi rozliczeniowej i kierunku.
function exampleCarriers(chargeableKg, direction, dims) {
  const dirFactor = direction === 'pl_uk' ? 0.9 : 1;
  const price = (base, perKg) => round2((base + perKg * chargeableKg) * dirFactor);
  const longest = dims ? Math.max(dims.lengthCm, dims.widthCm, dims.heightCm) : 0;
  const carriers = [
    {
      name: 'InPost', examplePriceGbp: price(8.99, 1.8), days: '3–5 dni roboczych',
      note: longest > 64
        ? 'Paczkomat/punkt nadania — uwaga: najdłuższy bok przekracza typowy limit skrytki, może być potrzebny kurier.'
        : 'Nadanie i odbiór w paczkomacie/punkcie — zwykle najwygodniej, jeśli paczka mieści się w skrytce.',
      tags: ['najbliższy punkt'],
    },
    {
      name: 'DPD', examplePriceGbp: price(13.99, 2.2), days: '2–4 dni robocze',
      note: 'Kurier drzwi–drzwi; dane celne wpisujesz online przy tworzeniu etykiety.',
      tags: [],
    },
    {
      name: 'DHL', examplePriceGbp: price(23.99, 3.5), days: '1–3 dni robocze',
      note: 'Najszybsza opcja i sprawna odprawa celna, ale najdroższa — dobra przy pilnych/wartościowych paczkach.',
      tags: ['najszybsza'],
    },
    {
      name: 'Royal Mail', examplePriceGbp: price(11.49, 2.6), days: '3–7 dni roboczych',
      note: direction === 'uk_pl'
        ? 'Nadanie na poczcie w UK; dołącz deklarację celną CN22/CN23, śledzenie zależy od wybranej usługi.'
        : 'Dostawa pocztowa do UK (partner Poczty Polskiej); deklaracja celna CN22/CN23, śledzenie zależy od usługi.',
      tags: [],
    },
  ];
  const cheapest = carriers.reduce((a, b) => (b.examplePriceGbp < a.examplePriceGbp ? b : a));
  cheapest.tags.unshift('najtańsza');
  return carriers;
}

function analyzeParcel(body = {}) {
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 1000) : '';
  if (description.length < 3) {
    throw bad('Opisz, co jest w paczce (np. „ubrania, buty i telefon z powerbankiem”).');
  }
  const direction = body.direction === undefined || body.direction === '' ? 'uk_pl' : body.direction;
  if (!['uk_pl', 'pl_uk'].includes(direction)) {
    throw bad('Kierunek musi być „uk_pl” (UK → Polska) albo „pl_uk” (Polska → UK).');
  }
  const weightKg = parseNumber(body.weightKg, 'Waga (kg)', { min: 0, max: 100 });
  const lengthCm = parseNumber(body.lengthCm, 'Długość (cm)', { min: 0, max: 300 });
  const widthCm = parseNumber(body.widthCm, 'Szerokość (cm)', { min: 0, max: 300 });
  const heightCm = parseNumber(body.heightCm, 'Wysokość (cm)', { min: 0, max: 300 });
  let valueGbp = null;
  if (body.valueGbp !== undefined && body.valueGbp !== null && body.valueGbp !== '') {
    valueGbp = typeof body.valueGbp === 'string' ? Number(body.valueGbp.replace(',', '.')) : Number(body.valueGbp);
    if (!Number.isFinite(valueGbp) || valueGbp < 0 || valueGbp > 100000) {
      throw bad('Wartość (£) musi być liczbą od 0 do 100000.');
    }
  }

  const text = normalize(description);
  const found = CATEGORIES.filter((c) => has(text, c.pattern));
  const detected = found.map((c) => c.label);

  const dimsGiven = [lengthCm, widthCm, heightCm].filter((v) => v !== null).length;
  const dims = dimsGiven === 3 ? { lengthCm, widthCm, heightCm } : null;
  const volumetricWeightKg = dims ? round2((lengthCm * widthCm * heightCm) / 5000) : null;

  const warnings = [];
  for (const c of found) warnings.push(...c.warnings);
  if (!found.length) {
    warnings.push('Nie rozpoznałem kategorii przedmiotów z opisu. Do deklaracji celnej opisz zawartość dokładnie (co to jest, z czego, ile sztuk) — samo „prezent” albo „rzeczy” nie wystarczy i może opóźnić odprawę.');
  }
  if (dimsGiven > 0 && dimsGiven < 3) {
    warnings.push('Podano tylko część wymiarów — podaj długość, szerokość i wysokość, żeby policzyć wagę objętościową.');
  }
  let chargeableWeightKg = Math.max(weightKg || 0, volumetricWeightKg || 0);
  if (!chargeableWeightKg) {
    chargeableWeightKg = 1;
    warnings.push('Nie podano wagi ani wymiarów — ceny przykładowe policzono orientacyjnie dla paczki 1 kg. Podaj wagę i wymiary, żeby były bliższe prawdy.');
  } else if (weightKg === null) {
    warnings.push('Nie podano wagi rzeczywistej — przyjęto wagę objętościową z wymiarów. Zważ paczkę przed nadaniem.');
  } else if (!dims) {
    warnings.push('Nie podano wymiarów — przewoźnik może policzyć wagę objętościową (długość × szerokość × wysokość / 5000), jeśli paczka jest duża, ale lekka.');
  }
  chargeableWeightKg = round2(chargeableWeightKg);
  if (volumetricWeightKg !== null && weightKg !== null && volumetricWeightKg > weightKg) {
    warnings.push(`Waga objętościowa (${volumetricWeightKg} kg) jest większa od rzeczywistej (${weightKg} kg) — przewoźnik policzy cenę od wagi objętościowej. Mniejszy karton może obniżyć cenę.`);
  }
  if (chargeableWeightKg > 30) {
    warnings.push('Paczka powyżej 30 kg: większość usług paczkowych ma limit ok. 30–31,5 kg — może być potrzebna usługa paletowa albo podział na dwie paczki.');
  }
  if (dims && (Math.max(lengthCm, widthCm, heightCm) > 120 || lengthCm + widthCm + heightCm > 300)) {
    warnings.push('Duży gabaryt: sprawdź limity wymiarów przewoźnika — za przekroczenie grożą dopłaty albo odmowa przyjęcia.');
  }
  if (valueGbp === null) {
    warnings.push('Podaj wartość zawartości — jest potrzebna do deklaracji celnej i ewentualnego ubezpieczenia.');
  } else if (valueGbp > 135) {
    warnings.push('Wartość powyżej £135: przy imporcie do UK VAT jest zwykle naliczany przy odprawie, a powyżej progów celnych może dojść cło. Zachowaj dowód wartości (paragon/fakturę).');
  }

  const packing = [
    'Mocny karton dopasowany do zawartości, puste miejsca wypełnione (papier, folia bąbelkowa) — zawartość nie może się przesuwać.',
    'Zaklej karton taśmą na krzyż, usuń stare etykiety i kody kreskowe.',
    'Czytelna etykieta z adresem odbiorcy i adresem zwrotnym nadawcy; kopia adresu także w środku paczki.',
  ];
  for (const c of found) packing.push(...c.packing);

  const toEu = direction === 'uk_pl';
  const customs = [
    toEu
      ? 'UK jest poza UE: paczka do Polski przechodzi odprawę celną. Dołącz deklarację celną CN22 (mniejsza wartość) albo CN23 (większa wartość) — albo wpisz dane celne w systemie przewoźnika, jeśli etykietę tworzysz online.'
      : 'Paczka z Polski do UK przechodzi odprawę celną (UK jest poza UE). Dołącz deklarację celną CN22 (mniejsza wartość) albo CN23 (większa wartość) — albo wpisz dane celne w systemie przewoźnika, jeśli etykietę tworzysz online.',
    'W deklaracji wypisz każdy przedmiot dokładnie (nazwa, ilość, waga, wartość) — nie pisz tylko „gift/prezent” ani ogólnie „clothes”. Nie zaniżaj wartości: przy kontroli grożą dopłaty i opóźnienie.',
    toEu
      ? 'Prezent od osoby prywatnej do osoby prywatnej o wartości do €45 jest zwykle zwolniony z cła i VAT w UE (okazjonalnie, niekomercyjnie, bez zapłaty od odbiorcy) — powyżej tej wartości odbiorca może zapłacić VAT i ewentualne cło.'
      : 'Prezent od osoby prywatnej do osoby prywatnej o wartości do £39 jest zwykle zwolniony z VAT przy imporcie do UK (okazjonalnie, niekomercyjnie) — powyżej tej wartości odbiorca może zapłacić VAT i ewentualne cło.',
    'Cło i VAT — jeśli zostaną naliczone — płaci zwykle odbiorca przy dostawie. Uprzedź odbiorcę, żeby nie odrzucił paczki.',
    'Osoba prywatna zwykle nie potrzebuje numeru EORI; firma importująca towar może go potrzebować do odprawy.',
    'Wysyłka własnych używanych rzeczy nie zawsze zwalnia z opłat — zachowaj dowody zakupu/własności na wypadek pytań celnych.',
  ];

  const dirLabel = toEu ? 'UK → Polska' : 'Polska → UK';
  const summary = detected.length
    ? `Paczka ${dirLabel}: wykryto ${detected.join(', ')}. Waga rozliczeniowa ok. ${chargeableWeightKg} kg. Sprawdź ostrzeżenia i zasady celne poniżej przed nadaniem.`
    : `Paczka ${dirLabel}: nie rozpoznałem kategorii z opisu. Waga rozliczeniowa ok. ${chargeableWeightKg} kg. Doprecyzuj opis zawartości — przyda się do deklaracji celnej.`;

  return {
    summary,
    detected,
    warnings,
    packing,
    customs,
    volumetricWeightKg,
    chargeableWeightKg,
    carriers: exampleCarriers(chargeableWeightKg, direction, dims),
    disclaimer: 'Ceny przewoźników są przykładowe/testowe i nie są ofertą. Prawdziwe ceny, etykiety i śledzenie wymagają umowy z przewoźnikiem lub pośrednikiem kurierskim — przed nadaniem sprawdź aktualny cennik i listę przedmiotów zakazanych. Zasady celne podano ogólnie i mogą się zmieniać; przy wątpliwościach sprawdź GOV.UK / polską administrację celną.',
  };
}

// --- Pytania i odpowiedzi (regułowe) ---
const ANSWERS = [
  {
    pattern: /power ?bank|bater|akumulator|battery/,
    answer: 'Powerbanki i baterie litowe podlegają ograniczeniom: wielu przewoźników nie przyjmuje baterii luzem (osobno, bez urządzenia), a uszkodzone lub nadęte baterie są zakazane. Bateria wbudowana w telefon/laptop jest zwykle dozwolona, jeśli urządzenie jest wyłączone i zabezpieczone. Przed nadaniem sprawdź listę przedmiotów zakazanych wybranego przewoźnika, zabezpiecz styki taśmą i zadeklaruj baterię w dokumentach celnych.',
  },
  {
    pattern: /zywnosc|jedzenie|mieso|wedlin|nabial|\bser\b|czekolad|kawa|herbat|food|slodycz/,
    answer: 'Po Brexicie mięsa, wędlin i nabiału osoby prywatne zasadniczo nie mogą wysyłać między UK a UE — takie produkty mogą zostać zniszczone na granicy. Sucha, fabrycznie pakowana żywność (kawa, herbata, czekolada, przyprawy, słodycze) jest zwykle dozwolona, ale wpisz ją dokładnie do deklaracji celnej CN22/CN23. Nie wysyłaj produktów wymagających lodówki — przewoźnik nie gwarantuje chłodzenia.',
  },
  {
    pattern: /\bleki\b|lekarstw|medicine|witamin|suplement|tabletki/,
    answer: 'Leki na receptę wolno przewozić zasadniczo tylko na własny użytek, z receptą — wysyłka leków innej osobie może być nielegalna i przewoźnicy często jej odmawiają. Witaminy i suplementy zwykle da się wysłać, ale zadeklaruj je dokładnie w deklaracji celnej i zostaw w oryginalnych opakowaniach. Przy wątpliwościach zapytaj przewoźnika przed nadaniem.',
  },
  {
    pattern: /perfum|kosmetyk|plyn|szampon|krem|makijaz/,
    answer: 'Perfumy zawierają alkohol, więc są łatwopalne — część przewoźników (zwłaszcza lotniczych) ogranicza albo zakazuje ich wysyłki. Inne kosmetyki i płyny zwykle można wysłać, jeśli są szczelnie zamknięte: zakrętki oklej taśmą, włóż do woreczka strunowego i ustaw pionowo. Zawsze sprawdź listę zakazów przewoźnika i zadeklaruj zawartość w deklaracji celnej.',
  },
  {
    pattern: /alkohol|wino|wodka|piwo|whisky/,
    answer: 'Alkohol podlega akcyzie i limitom, a wielu przewoźników zakazuje albo mocno ogranicza jego wysyłkę osobom prywatnym. Na granicy UK–UE mogą zostać naliczone dodatkowe opłaty. Przed nadaniem koniecznie sprawdź zasady wybranego przewoźnika; butelki pakuj jak szkło (osobno, folia bąbelkowa, woreczek na wyciek).',
  },
  {
    pattern: /clo|\bvat\b|prezent|deklaracj|cn22|cn23|eori|podatek|celn|oplaty na granicy/,
    answer: 'UK jest poza UE, więc paczki UK↔Polska przechodzą odprawę celną: dołącz deklarację CN22 (mniejsza wartość) albo CN23 (większa) — albo wpisz dane celne online u przewoźnika. Wypisz każdy przedmiot dokładnie z ilością, wagą i wartością; samo „gift/prezent” nie wystarczy. Prezent od osoby prywatnej do osoby prywatnej do €45 (do UE) albo do £39 (do UK) jest zwykle zwolniony z opłat; powyżej odbiorca może zapłacić VAT i ewentualne cło przy dostawie. Osoba prywatna zwykle nie potrzebuje EORI — firma importująca może go potrzebować. Zasady podaję ogólnie, mogą się zmieniać.',
  },
  {
    pattern: /szkl|kruche|porcelan|ceramik/,
    answer: 'Szkło i kruche przedmioty: każdy owiń osobno grubą warstwą folii bąbelkowej, włóż do mocnego kartonu (najlepiej podwójnego) z co najmniej 5 cm wypełnienia z każdej strony. W środku nic nie może się ruszać ani stykać ze ściankami. Naklejka „fragile” pomaga, ale nie zastępuje pakowania — paczki są sortowane maszynowo.',
  },
  {
    pattern: /zapakow|pakowac|pakowanie|karton/,
    answer: 'Dobre pakowanie: mocny karton dopasowany do zawartości, puste miejsca wypełnione papierem lub folią bąbelkową, zawartość nie może się przesuwać. Płyny szczelnie i w woreczku, kruche osobno w folii bąbelkowej, ubrania w worku foliowym przeciw wilgoci. Zaklej taśmą na krzyż, usuń stare etykiety, a kopię adresu włóż też do środka paczki. W formularzu asystenta wpisz zawartość — podpowiem pakowanie pod konkretne przedmioty.',
  },
  {
    pattern: /ile trwa|jak dlugo|kiedy dojdzie|czas dostawy|dni robocz|dostawa trwa/,
    answer: 'Orientacyjnie UK↔Polska: DHL ok. 1–3 dni robocze, DPD ok. 2–4, InPost ok. 3–5, Royal Mail/poczta ok. 3–7 dni roboczych. Odprawa celna może dodać 1–3 dni, zwłaszcza przy niepełnej deklaracji. To czasy przykładowe — prawdziwe terminy zależą od usługi przewoźnika.',
  },
  {
    pattern: /sledzen|tracking|gdzie jest paczka|numer przesylki/,
    answer: 'Śledzenie działa po numerze przesyłki od przewoźnika (na etykiecie/potwierdzeniu nadania) — sprawdzisz je na stronie przewoźnika. W KOPciuszek śledzenie jest na razie testowe: prawdziwe statusy pojawią się po podpisaniu umowy z przewoźnikiem lub pośrednikiem. Zachowaj potwierdzenie nadania, dopóki paczka nie dotrze.',
  },
  {
    pattern: /etykiet|label|jak nadac|jak wyslac|nadanie|wysylka krok/,
    answer: 'Nadanie krok po kroku: 1) zapakuj i zważ paczkę, zmierz wymiary; 2) wybierz przewoźnika i usługę (paczkomat, punkt, kurier); 3) wypełnij dane nadawcy/odbiorcy i deklarację celną CN22/CN23 (dokładna zawartość i wartość); 4) opłać i wydrukuj etykietę (albo nadaj w punkcie z kodem, jeśli usługa na to pozwala); 5) przyklej etykietę na największej ścianie kartonu i zachowaj potwierdzenie nadania z numerem śledzenia.',
  },
  {
    pattern: /zakazan|nie wolno|prohibited|czego nie|niedozwolon/,
    answer: 'Typowe przedmioty zakazane/ograniczone w paczkach UK↔Polska: uszkodzone baterie litowe i baterie luzem (u wielu przewoźników), materiały łatwopalne i wybuchowe, perfumy w części usług lotniczych, mięso i nabiał po Brexicie, leki na receptę dla innej osoby, alkohol (ograniczenia i akcyza), broń, narkotyki, gotówka i przedmioty wartościowe w standardowych usługach. Każdy przewoźnik ma własną listę — sprawdź ją przed nadaniem.',
  },
  {
    pattern: /wymiar|waga|gabaryt|objetosciow|jak zmierzyc|jak zwazyc/,
    answer: 'Zmierz długość, szerokość i wysokość kartonu w centymetrach i zważ paczkę. Przewoźnik liczy też wagę objętościową: długość × szerokość × wysokość / 5000 (kg) — płacisz za większą z wag: rzeczywistą albo objętościową. Dlatego duży, lekki karton może kosztować tyle co ciężka paczka. Większość usług ma limit ok. 30–31,5 kg i limity wymiarów — sprawdź u przewoźnika.',
  },
  {
    pattern: /zwrot|odeslac|odeslanie|return|reklamacj|uszkodzona|zagubiona|odszkodowanie|ubezpiecz/,
    answer: 'Zwrot paczki UK↔Polska to nowa przesyłka w drugą stronę z własną etykietą i deklaracją celną — przy zwrocie towaru zaznacz w deklaracji, że to zwrot (returned goods), i zachowaj dowody zakupu/wysyłki, żeby uniknąć podwójnych opłat. Jeśli paczka zaginęła albo jest uszkodzona, zgłoś reklamację do przewoźnika z potwierdzeniem nadania i zdjęciami; odszkodowanie zależy od ubezpieczenia usługi. Przy wartościowych rzeczach wykup ubezpieczenie przy nadaniu.',
  },
  {
    pattern: /ile kosztuje|cena|koszt|cennik|najtan/,
    answer: 'Cena zależy od wagi rozliczeniowej (większa z rzeczywistej i objętościowej), wymiarów, kierunku i usługi. W formularzu asystenta wpisz zawartość, wagę i wymiary — pokażę przykładowe ceny InPost, DPD, DHL i Royal Mail z oznaczeniem najtańszej i najszybszej. Pamiętaj: to ceny przykładowe/testowe, prawdziwe wymagają umowy z przewoźnikiem.',
  },
  {
    pattern: /paczkomat|punkt nadania|gdzie nadac|odbior w punkcie/,
    answer: 'Najbliższy punkt nadania zależy od przewoźnika: InPost to paczkomaty i punkty partnerskie, DPD i DHL odbierają kurierem albo w punktach, Royal Mail nadasz na poczcie w UK. W KOPciuszek wyszukiwanie prawdziwych punktów pojawi się po umowie z przewoźnikiem/pośrednikiem — na razie asystent pokazuje przykładowe ceny i czasy.',
  },
];

function answerQuestion(body = {}) {
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 500) : '';
  if (question.length < 3) throw bad('Wpisz pytanie, np. „Czy mogę wysłać powerbank?”.');
  const text = normalize(question);
  for (const item of ANSWERS) {
    if (has(text, item.pattern)) return { answer: item.answer };
  }
  return {
    answer: 'Tego jeszcze nie wiem — jestem prostym asystentem regułowym i nie mam dostępu do prawdziwych cen ani śledzenia przewoźników. Potrafię natomiast odpowiedzieć o: bateriach i powerbankach, żywności, lekach, kosmetykach i perfumach, alkoholu, cle/VAT i prezentach, pakowaniu (też szkła), czasie wysyłki, śledzeniu, etykiecie, przedmiotach zakazanych, wymiarach i wadze oraz zwrotach. Wpisz też zawartość paczki w formularzu asystenta — podpowiem pakowanie, odprawę celną i przykładowe ceny.',
  };
}

module.exports = { analyzeParcel, answerQuestion, ParcelError };
