'use strict';
/**
 * Asystent AI do paczek KOPciuszek UK — logika regułowa (bez zewnętrznego API).
 * Rozpoznaje kategorie przedmiotów po słowach kluczowych PL/EN, podpowiada
 * pakowanie, odprawę celną UK<->UE i PRZYKŁADOWE ceny przewoźników.
 * Prawdziwe ceny/etykiety/śledzenie wymagają umowy z przewoźnikiem.
 * Język odpowiedzi: body.lang === 'en' -> angielski; brak/'pl' -> polski (domyślny).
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

// Wybór języka: tylko jawne 'en' włącza angielski, wszystko inne to polski jak dotychczas.
const isEn = (body) => Boolean(body) && body.lang === 'en';
const pick = (en, pl, enText) => (en ? enText : pl);
// Liczby: EN z kropką dziesiętną (String(n)); PL dokładnie jak dotychczas (też String(n)).
const fmtNum = (n) => String(n);

// Kategorie: wzorce na znormalizowanym tekście (rdzenie słów PL/EN).
const CATEGORIES = [
  {
    key: 'baterie', label: 'baterie / powerbank',
    pattern: /power ?bank|bater|akumulator|battery|batteries|lithium|litow|li-ion/,
    warnings: [
      'Baterie litowe i powerbanki: wielu przewoźników nie przyjmuje ich luzem, a uszkodzone/nadęte baterie są zakazane. Sprawdź listę przedmiotów zakazanych wybranego przewoźnika przed nadaniem.',
      'Bateria w urządzeniu (np. w telefonie) jest zwykle dozwolona, ale urządzenie ma być wyłączone i zabezpieczone przed przypadkowym włączeniem.',
    ],
    packing: ['Zabezpiecz styki baterii taśmą izolacyjną i zapakuj każdą osobno, z dala od metalowych przedmiotów.'],
  },
  {
    key: 'elektronika', label: 'elektronika',
    pattern: /elektronik|telefon|smartfon|smartphone|\bphone\b|laptop|komputer|computer|tablet(?!k|s\b)|sluchawk|headphone|earbuds|konsol|console|aparat|camera|smartwatch|ladowark|charger|monitor|telewizor|\btv\b|drukark|printer|glosnik|speaker/,
    warnings: [
      'Elektronika zwykle zawiera baterię litową — wyłącz urządzenie przed wysyłką i zadeklaruj je dokładnie w dokumentach celnych.',
      'Usuń dane osobiste i wyloguj się z kont na wysyłanym urządzeniu. Przy większej wartości rozważ ubezpieczenie przesyłki.',
    ],
    packing: ['Elektronikę owiń folią bąbelkową i włóż do osobnego, dopasowanego pudełka; kable i akcesoria zapakuj osobno.'],
  },
  {
    key: 'kosmetyki', label: 'kosmetyki / perfumy',
    pattern: /kosmetyk|cosmetics|perfum|perfume|fragrance|aftershave|krem|cream|szampon|shampoo|conditioner|makijaz|make ?up|lipstick|balsam|odzywk|lakier do paznokci|nail polish|zel pod prysznic|shower gel|mydl|soap|dezodorant|deodorant/,
    warnings: [
      'Perfumy i część kosmetyków zawierają alkohol — są łatwopalne i część przewoźników (zwłaszcza lotniczych) ogranicza albo zakazuje ich wysyłki. Sprawdź zasady przewoźnika.',
      'Płyny mogą wyciec i zniszczyć resztę paczki — a przy kontroli celnej wyciekająca paczka bywa zatrzymywana.',
    ],
    packing: ['Każdy płyn zamknij szczelnie, zakrętkę oklej taśmą i włóż do woreczka strunowego; ustaw butelki pionowo i oddziel je wypełnieniem.'],
  },
  {
    key: 'zywnosc', label: 'żywność',
    pattern: /zywnosc|jedzenie|food|czekolad|chocolate|slodycz|sweets|candy|kawa|coffee|herbat|\btea\b|mieso|\bmeat\b|sausage|\bham\b|bacon|\bser\b|cheese|nabial|dairy|\bmilk\b|wedlin|kielbas|konserw|canned|\bmiod\b|honey|przypraw|spices|makaron|pasta|ciastk|cookies|biscuits|orzech|nuts|dzem|\bjam\b/,
    warnings: [
      'Po Brexicie mięso, wędliny i nabiał wysyłane z UK do UE (i odwrotnie) przez osoby prywatne są zasadniczo zakazane — takie produkty mogą zostać zniszczone na granicy. Dotyczy to też kanapek z mięsem/serem.',
      'Sucha, fabrycznie pakowana żywność (kawa, herbata, czekolada, przyprawy) jest zwykle dozwolona, ale musisz ją dokładnie zadeklarować. Produkty świeże mogą się zepsuć w drodze — przewoźnik nie gwarantuje chłodzenia.',
    ],
    packing: ['Żywność pakuj szczelnie i osobno od chemii/kosmetyków; sprawdź daty ważności i nie wysyłaj produktów wymagających lodówki.'],
  },
  {
    key: 'leki', label: 'leki',
    pattern: /\bleki\b|lekarstw|medicine|medication|prescription|witamin|vitamin|suplement|supplement|tabletki|\btablets\b|\bpills\b|painkiller|antibiotic|syrop|syrup|masc\b|ointment|krople|\bdrops\b/,
    warnings: [
      'Leki na receptę wolno przewozić zasadniczo tylko na własny użytek, z receptą/dokumentacją — wysyłka leków innej osobie może być nielegalna i przewoźnicy często jej odmawiają.',
      'Suplementy i witaminy deklaruj dokładnie; część składników może podlegać ograniczeniom w kraju odbiorcy.',
    ],
    packing: ['Leki zostaw w oryginalnych opakowaniach z ulotką; płyny (syropy, krople) zabezpiecz jak kosmetyki — szczelnie i w woreczku.'],
  },
  {
    key: 'szklo', label: 'szkło / kruche',
    pattern: /szkl|glass|porcelan|porcelain|ceramik|ceramic|kubek|fizank|\bmug\b|\bcup\b|wazon|vase|lustro|mirror|kruche|fragile|talerz|\bplates?\b|bombk|figurk/,
    warnings: [
      'Przedmioty kruche: naklejka „fragile/uwaga szkło” pomaga, ale nie zastępuje dobrego pakowania — paczki są sortowane maszynowo i mogą spaść z wysokości.',
    ],
    packing: ['Każdy kruchy przedmiot owiń osobno grubą warstwą folii bąbelkowej, włóż do mocnego kartonu z co najmniej 5 cm wypełnienia z każdej strony (najlepiej podwójny karton); w środku nic nie może się ruszać.'],
  },
  {
    key: 'alkohol', label: 'alkohol',
    pattern: /alkohol|alcohol|wino|\bwine\b|wodka|vodka|piwo|\bbeer\b|whisky|whiskey|\bgin\b|likier|liqueur|spirits|szampan|champagne|prosecco/,
    warnings: [
      'Alkohol podlega akcyzie i limitom — wielu przewoźników zakazuje albo mocno ogranicza jego wysyłkę osobom prywatnym, a na granicy mogą zostać naliczone dodatkowe opłaty. Sprawdź zasady przewoźnika przed nadaniem.',
    ],
    packing: ['Butelki pakuj jak szkło: osobno, gruba folia bąbelkowa, woreczek na wypadek wycieku, pionowo w mocnym kartonie.'],
  },
  {
    key: 'ubrania', label: 'ubrania',
    pattern: /ubran|koszulk|sukienk|spodnie|bluz|kurtk|plaszcz|sweter|sweater|jumper|cardigan|\bcoat\b|jeans|dres|clothes|clothing|\bdress\b|shirt|trousers|jacket|hoodie|t-shirt|tshirt|spodnic|czapk|\bhat\b|szalik|scarf|rekawiczk|gloves|skirt|socks|underwear/,
    warnings: [],
    packing: ['Ubrania włóż do worka foliowego — chroni przed wilgocią i zabrudzeniem, gdyby karton zamókł.'],
  },
  {
    key: 'buty', label: 'buty',
    pattern: /\bbuty\b|butow|butach|sneakers|trainers|trampki|obuwie|footwear|\bshoes\b|\bboots\b|szpilki|heels|sandaly|sandals|kalosze/,
    warnings: [],
    packing: ['Buty wyślij w pudełku, wypełnij czubki papierem, a parę rozdziel przekładką, żeby się nie obcierały.'],
  },
  {
    key: 'dokumenty', label: 'dokumenty',
    pattern: /dokument|document|paszport|passport|papiery|paperwork|umow|contract|zaswiadczen|dyplom|certyfikat|certificate/,
    warnings: [
      'Ważnych dokumentów (paszport, akty, dyplomy) nie wysyłaj zwykłą paczką bez śledzenia — wybierz usługę rejestrowaną/śledzoną i zrób kopie lub zdjęcia przed wysyłką.',
    ],
    packing: ['Dokumenty włóż do sztywnej koperty tekturowej albo bąbelkowej, żeby się nie pogięły.'],
  },
  {
    key: 'zabawki', label: 'zabawki',
    pattern: /zabawk|\btoy\b|\btoys\b|pluszak|teddy|plush|klocki|blocks|lego|lalka|\bdoll\b|gra planszowa|board game|puzzle/,
    warnings: [],
    packing: ['Z zabawek wyjmij baterie, jeśli się da — osobne baterie podlegają ograniczeniom (patrz ostrzeżenia o bateriach).'],
  },
  {
    key: 'ksiazki', label: 'książki',
    pattern: /ksiazk|\bbook\b|\bbooks\b|powiesc|novel|podrecznik|textbook|album|komiks|comic|magazine/,
    warnings: [],
    packing: ['Książki są ciężkie — użyj małego, mocnego kartonu i folii przeciw wilgoci; nie przekraczaj limitu wagi przewoźnika.'],
  },
  {
    key: 'bizuteria', label: 'biżuteria / wartościowe',
    pattern: /bizuter|jewellery|jewelry|zloto|\bgold\b|srebro|silver|pierscionek|\bring\b|naszyjnik|necklace|kolczyk|earrings|bransolet|bracelet|zegarek|\bwatch\b/,
    warnings: [
      'Biżuteria i przedmioty wartościowe: część przewoźników ich nie ubezpiecza albo zakazuje w standardowych usługach. Zadeklaruj prawdziwą wartość i rozważ ubezpieczenie.',
    ],
    packing: ['Biżuterię zapakuj w małe pudełko, a pudełko ukryj w wypełnieniu większego kartonu — nic wartościowego nie powinno być widoczne z zewnątrz.'],
  },
];

// Angielskie odpowiedniki kategorii powyżej (te same klucze `key`).
const CATEGORIES_EN = {
  baterie: {
    label: 'batteries / powerbank',
    warnings: [
      'Lithium batteries and powerbanks: many carriers do not accept them loose, and damaged or swollen batteries are prohibited. Check the prohibited items list of your chosen carrier before sending.',
      'A battery inside a device (e.g. in a phone) is usually allowed, but the device must be switched off and protected against accidental activation.',
    ],
    packing: ['Insulate the battery terminals with electrical tape and pack each battery separately, away from metal objects.'],
  },
  elektronika: {
    label: 'electronics',
    warnings: [
      'Electronics usually contain a lithium battery — switch the device off before sending and declare it accurately in the customs documents.',
      'Remove personal data and sign out of accounts on the device you are sending. For higher-value items, consider parcel insurance.',
    ],
    packing: ['Wrap electronics in bubble wrap and put them in a separate, snug-fitting box; pack cables and accessories separately.'],
  },
  kosmetyki: {
    label: 'cosmetics / perfumes',
    warnings: [
      'Perfumes and some cosmetics contain alcohol — they are flammable and some carriers (especially air services) restrict or prohibit sending them. Check the carrier rules.',
      'Liquids can leak and ruin the rest of the parcel — and a leaking parcel may be stopped during a customs inspection.',
    ],
    packing: ['Seal every liquid tightly, tape over the cap and put it in a zip-lock bag; keep bottles upright and separated with padding.'],
  },
  zywnosc: {
    label: 'food',
    warnings: [
      'Since Brexit, meat, cured meats and dairy products sent by private individuals from the UK to the EU (and vice versa) are generally prohibited — such products may be destroyed at the border. This also applies to sandwiches containing meat or cheese.',
      'Dry, factory-packed food (coffee, tea, chocolate, spices) is usually allowed, but you must declare it accurately. Fresh products can spoil in transit — the carrier does not guarantee refrigeration.',
    ],
    packing: ['Pack food sealed and separately from chemicals and cosmetics; check expiry dates and do not send products that need a fridge.'],
  },
  leki: {
    label: 'medicines',
    warnings: [
      'Prescription medicines may generally only be carried for your own use, with a prescription or documentation — sending medicines to another person may be illegal and carriers often refuse it.',
      'Declare supplements and vitamins accurately; some ingredients may be restricted in the destination country.',
    ],
    packing: ['Keep medicines in their original packaging with the leaflet; protect liquids (syrups, drops) like cosmetics — sealed and in a bag.'],
  },
  szklo: {
    label: 'glass / fragile items',
    warnings: [
      'Fragile items: a "fragile" label helps, but it does not replace good packing — parcels are sorted by machine and may fall from a height.',
    ],
    packing: ['Wrap each fragile item separately in a thick layer of bubble wrap and put it in a strong box with at least 5 cm of padding on every side (a double box is best); nothing inside should be able to move.'],
  },
  alkohol: {
    label: 'alcohol',
    warnings: [
      'Alcohol is subject to excise duty and limits — many carriers prohibit or heavily restrict sending it by private individuals, and extra charges may be applied at the border. Check the carrier rules before sending.',
    ],
    packing: ['Pack bottles like glass: separately, in thick bubble wrap, in a bag in case of leaks, upright in a strong box.'],
  },
  ubrania: {
    label: 'clothes',
    warnings: [],
    packing: ['Put clothes in a plastic bag — it protects them from moisture and dirt if the box gets wet.'],
  },
  buty: {
    label: 'shoes',
    warnings: [],
    packing: ['Send shoes in a box, fill the toes with paper and separate the pair with a divider so they do not rub against each other.'],
  },
  dokumenty: {
    label: 'documents',
    warnings: [
      'Do not send important documents (passport, certificates, diplomas) in an ordinary untracked parcel — choose a registered/tracked service and make copies or photos before sending.',
    ],
    packing: ['Put documents in a stiff cardboard or bubble envelope so they do not get bent.'],
  },
  zabawki: {
    label: 'toys',
    warnings: [],
    packing: ['Remove batteries from toys if possible — loose batteries are subject to restrictions (see the battery warnings).'],
  },
  ksiazki: {
    label: 'books',
    warnings: [],
    packing: ['Books are heavy — use a small, strong box and plastic wrap against moisture; do not exceed the carrier weight limit.'],
  },
  bizuteria: {
    label: 'jewellery / valuables',
    warnings: [
      'Jewellery and valuables: some carriers do not insure them or prohibit them in standard services. Declare the true value and consider insurance.',
    ],
    packing: ['Pack jewellery in a small box and hide the box in the padding of a larger box — nothing valuable should be visible from the outside.'],
  },
};

function parseNumber(value, fieldLabel, { min, max }, en = false) {
  if (value === undefined || value === null || value === '') return null;
  const n = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value);
  if (!Number.isFinite(n) || n <= min || n > max) {
    throw bad(pick(en,
      `${fieldLabel} musi być liczbą większą od ${min} i nie większą niż ${max}.`,
      `${fieldLabel} must be a number greater than ${min} and no more than ${max}.`));
  }
  return n;
}

const round2 = (n) => Math.round(n * 100) / 100;

// Przykładowe ceny (GBP) zależne od wagi rozliczeniowej i kierunku.
function exampleCarriers(chargeableKg, direction, dims, en = false) {
  const dirFactor = direction === 'pl_uk' ? 0.9 : 1;
  const price = (base, perKg) => round2((base + perKg * chargeableKg) * dirFactor);
  const longest = dims ? Math.max(dims.lengthCm, dims.widthCm, dims.heightCm) : 0;
  const carriers = [
    {
      name: 'InPost', examplePriceGbp: price(8.99, 1.8),
      days: pick(en, '3–5 dni roboczych', '3–5 working days'),
      note: longest > 64
        ? pick(en,
          'Paczkomat/punkt nadania — uwaga: najdłuższy bok przekracza typowy limit skrytki, może być potrzebny kurier.',
          'Parcel locker/drop-off point — note: the longest side exceeds the typical locker limit, so a courier may be needed.')
        : pick(en,
          'Nadanie i odbiór w paczkomacie/punkcie — zwykle najwygodniej, jeśli paczka mieści się w skrytce.',
          'Drop-off and collection at a parcel locker/point — usually the most convenient option if the parcel fits in a locker.'),
      tags: [pick(en, 'najbliższy punkt', 'nearest point')],
    },
    {
      name: 'DPD', examplePriceGbp: price(13.99, 2.2),
      days: pick(en, '2–4 dni robocze', '2–4 working days'),
      note: pick(en,
        'Kurier drzwi–drzwi; dane celne wpisujesz online przy tworzeniu etykiety.',
        'Door-to-door courier; you enter the customs details online when creating the label.'),
      tags: [],
    },
    {
      name: 'DHL', examplePriceGbp: price(23.99, 3.5),
      days: pick(en, '1–3 dni robocze', '1–3 working days'),
      note: pick(en,
        'Najszybsza opcja i sprawna odprawa celna, ale najdroższa — dobra przy pilnych/wartościowych paczkach.',
        'The fastest option with smooth customs clearance, but the most expensive — good for urgent/valuable parcels.'),
      tags: [pick(en, 'najszybsza', 'fastest')],
    },
    {
      name: 'Royal Mail', examplePriceGbp: price(11.49, 2.6),
      days: pick(en, '3–7 dni roboczych', '3–7 working days'),
      note: direction === 'uk_pl'
        ? pick(en,
          'Nadanie na poczcie w UK; dołącz deklarację celną CN22/CN23, śledzenie zależy od wybranej usługi.',
          'Post it at a post office in the UK; attach a CN22/CN23 customs declaration, tracking depends on the service chosen.')
        : pick(en,
          'Dostawa pocztowa do UK (partner Poczty Polskiej); deklaracja celna CN22/CN23, śledzenie zależy od usługi.',
          'Postal delivery to the UK (Polish Post partner); CN22/CN23 customs declaration, tracking depends on the service.'),
      tags: [],
    },
  ];
  const cheapest = carriers.reduce((a, b) => (b.examplePriceGbp < a.examplePriceGbp ? b : a));
  cheapest.tags.unshift(pick(en, 'najtańsza', 'cheapest'));
  return carriers;
}

function analyzeParcel(body = {}) {
  const en = isEn(body);
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 1000) : '';
  if (description.length < 3) {
    throw bad(pick(en,
      'Opisz, co jest w paczce (np. „ubrania, buty i telefon z powerbankiem”).',
      'Describe what is in the parcel (e.g. "used clothes, shoes and a phone with a powerbank").'));
  }
  const direction = body.direction === undefined || body.direction === '' ? 'uk_pl' : body.direction;
  if (!['uk_pl', 'pl_uk'].includes(direction)) {
    throw bad(pick(en,
      'Kierunek musi być „uk_pl” (UK → Polska) albo „pl_uk” (Polska → UK).',
      'Direction must be "uk_pl" (UK → Poland) or "pl_uk" (Poland → UK).'));
  }
  const weightKg = parseNumber(body.weightKg, pick(en, 'Waga (kg)', 'Weight (kg)'), { min: 0, max: 100 }, en);
  const lengthCm = parseNumber(body.lengthCm, pick(en, 'Długość (cm)', 'Length (cm)'), { min: 0, max: 300 }, en);
  const widthCm = parseNumber(body.widthCm, pick(en, 'Szerokość (cm)', 'Width (cm)'), { min: 0, max: 300 }, en);
  const heightCm = parseNumber(body.heightCm, pick(en, 'Wysokość (cm)', 'Height (cm)'), { min: 0, max: 300 }, en);
  let valueGbp = null;
  if (body.valueGbp !== undefined && body.valueGbp !== null && body.valueGbp !== '') {
    valueGbp = typeof body.valueGbp === 'string' ? Number(body.valueGbp.replace(',', '.')) : Number(body.valueGbp);
    if (!Number.isFinite(valueGbp) || valueGbp < 0 || valueGbp > 100000) {
      throw bad(pick(en,
        'Wartość (£) musi być liczbą od 0 do 100000.',
        'Value (£) must be a number between 0 and 100000.'));
    }
  }

  const text = normalize(description);
  const found = CATEGORIES.filter((c) => has(text, c.pattern));
  const localized = (c) => (en ? CATEGORIES_EN[c.key] : c);
  const detected = found.map((c) => localized(c).label);

  const dimsGiven = [lengthCm, widthCm, heightCm].filter((v) => v !== null).length;
  const dims = dimsGiven === 3 ? { lengthCm, widthCm, heightCm } : null;
  const volumetricWeightKg = dims ? round2((lengthCm * widthCm * heightCm) / 5000) : null;

  const warnings = [];
  for (const c of found) warnings.push(...localized(c).warnings);
  if (!found.length) {
    warnings.push(pick(en,
      'Nie rozpoznałem kategorii przedmiotów z opisu. Do deklaracji celnej opisz zawartość dokładnie (co to jest, z czego, ile sztuk) — samo „prezent” albo „rzeczy” nie wystarczy i może opóźnić odprawę.',
      'I could not recognise the item category from the description. For the customs declaration, describe the contents accurately (what it is, what it is made of, how many) — writing only "gift" or "things" is not enough and may delay clearance.'));
  }
  if (dimsGiven > 0 && dimsGiven < 3) {
    warnings.push(pick(en,
      'Podano tylko część wymiarów — podaj długość, szerokość i wysokość, żeby policzyć wagę objętościową.',
      'Only some dimensions were given — provide the length, width and height so the volumetric weight can be calculated.'));
  }
  let chargeableWeightKg = Math.max(weightKg || 0, volumetricWeightKg || 0);
  if (!chargeableWeightKg) {
    chargeableWeightKg = 1;
    warnings.push(pick(en,
      'Nie podano wagi ani wymiarów — ceny przykładowe policzono orientacyjnie dla paczki 1 kg. Podaj wagę i wymiary, żeby były bliższe prawdy.',
      'No weight or dimensions were given — the example prices were calculated roughly for a 1 kg parcel. Provide the weight and dimensions to make them more realistic.'));
  } else if (weightKg === null) {
    warnings.push(pick(en,
      'Nie podano wagi rzeczywistej — przyjęto wagę objętościową z wymiarów. Zważ paczkę przed nadaniem.',
      'No actual weight was given — the volumetric weight from the dimensions was used. Weigh the parcel before sending.'));
  } else if (!dims) {
    warnings.push(pick(en,
      'Nie podano wymiarów — przewoźnik może policzyć wagę objętościową (długość × szerokość × wysokość / 5000), jeśli paczka jest duża, ale lekka.',
      'No dimensions were given — the carrier may charge by volumetric weight (length × width × height / 5000) if the parcel is large but light.'));
  }
  chargeableWeightKg = round2(chargeableWeightKg);
  if (volumetricWeightKg !== null && weightKg !== null && volumetricWeightKg > weightKg) {
    warnings.push(pick(en,
      `Waga objętościowa (${fmtNum(volumetricWeightKg)} kg) jest większa od rzeczywistej (${fmtNum(weightKg)} kg) — przewoźnik policzy cenę od wagi objętościowej. Mniejszy karton może obniżyć cenę.`,
      `The volumetric weight (${fmtNum(volumetricWeightKg)} kg) is greater than the actual weight (${fmtNum(weightKg)} kg) — the carrier will charge by volumetric weight. A smaller box may lower the price.`));
  }
  if (chargeableWeightKg > 30) {
    warnings.push(pick(en,
      'Paczka powyżej 30 kg: większość usług paczkowych ma limit ok. 30–31,5 kg — może być potrzebna usługa paletowa albo podział na dwie paczki.',
      'Parcel over 30 kg: most parcel services have a limit of approx. 30–31.5 kg — a pallet service or splitting it into two parcels may be needed.'));
  }
  if (dims && (Math.max(lengthCm, widthCm, heightCm) > 120 || lengthCm + widthCm + heightCm > 300)) {
    warnings.push(pick(en,
      'Duży gabaryt: sprawdź limity wymiarów przewoźnika — za przekroczenie grożą dopłaty albo odmowa przyjęcia.',
      'Large parcel: check the carrier dimension limits — exceeding them may mean surcharges or refusal.'));
  }
  if (valueGbp === null) {
    warnings.push(pick(en,
      'Podaj wartość zawartości — jest potrzebna do deklaracji celnej i ewentualnego ubezpieczenia.',
      'Provide the value of the contents — it is needed for the customs declaration and any insurance.'));
  } else if (valueGbp > 135) {
    warnings.push(pick(en,
      'Wartość powyżej £135: przy imporcie do UK VAT jest zwykle naliczany przy odprawie, a powyżej progów celnych może dojść cło. Zachowaj dowód wartości (paragon/fakturę).',
      'Value over £135: on import to the UK, VAT is usually charged at clearance, and above the customs thresholds duty may be added. Keep proof of value (receipt/invoice).'));
  }

  const packing = en ? [
    'A strong box that fits the contents, with empty spaces filled (paper, bubble wrap) — the contents must not be able to shift.',
    'Tape the box in a cross pattern and remove old labels and barcodes.',
    'A clear label with the recipient address and the sender return address; put a copy of the address inside the parcel too.',
  ] : [
    'Mocny karton dopasowany do zawartości, puste miejsca wypełnione (papier, folia bąbelkowa) — zawartość nie może się przesuwać.',
    'Zaklej karton taśmą na krzyż, usuń stare etykiety i kody kreskowe.',
    'Czytelna etykieta z adresem odbiorcy i adresem zwrotnym nadawcy; kopia adresu także w środku paczki.',
  ];
  for (const c of found) packing.push(...localized(c).packing);

  const toEu = direction === 'uk_pl';
  const customs = en ? [
    toEu
      ? 'The UK is outside the EU: a parcel to Poland goes through customs clearance. Attach a CN22 customs declaration (lower value) or CN23 (higher value) — or enter the customs details in the carrier system if you create the label online.'
      : 'A parcel from Poland to the UK goes through customs clearance (the UK is outside the EU). Attach a CN22 customs declaration (lower value) or CN23 (higher value) — or enter the customs details in the carrier system if you create the label online.',
    'List every item accurately in the declaration (name, quantity, weight, value) — do not write only "gift" or generally "clothes". Do not understate the value: if checked, surcharges and delays may follow.',
    toEu
      ? 'A gift from one private individual to another worth up to €45 is usually exempt from customs duty and VAT in the EU (occasional, non-commercial, with no payment from the recipient) — above that value the recipient may have to pay VAT and possibly duty.'
      : 'A gift from one private individual to another worth up to £39 is usually exempt from VAT on import to the UK (occasional, non-commercial) — above that value the recipient may have to pay VAT and possibly duty.',
    'Customs duty and VAT — if charged — are usually paid by the recipient on delivery. Warn the recipient so they do not refuse the parcel.',
    'A private individual usually does not need an EORI number; a business importing goods may need one for clearance.',
    'Sending your own used belongings does not always exempt you from charges — keep proof of purchase/ownership in case of customs questions.',
  ] : [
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

  const dirLabel = en
    ? (toEu ? 'UK → Poland' : 'Poland → UK')
    : (toEu ? 'UK → Polska' : 'Polska → UK');
  const summary = en
    ? (detected.length
      ? `Parcel ${dirLabel}: detected ${detected.join(', ')}. Chargeable weight approx. ${fmtNum(chargeableWeightKg)} kg. Check the warnings and customs rules below before sending.`
      : `Parcel ${dirLabel}: I could not recognise the category from the description. Chargeable weight approx. ${fmtNum(chargeableWeightKg)} kg. Describe the contents in more detail — it will help with the customs declaration.`)
    : (detected.length
      ? `Paczka ${dirLabel}: wykryto ${detected.join(', ')}. Waga rozliczeniowa ok. ${fmtNum(chargeableWeightKg)} kg. Sprawdź ostrzeżenia i zasady celne poniżej przed nadaniem.`
      : `Paczka ${dirLabel}: nie rozpoznałem kategorii z opisu. Waga rozliczeniowa ok. ${fmtNum(chargeableWeightKg)} kg. Doprecyzuj opis zawartości — przyda się do deklaracji celnej.`);

  return {
    summary,
    detected,
    warnings,
    packing,
    customs,
    volumetricWeightKg,
    chargeableWeightKg,
    carriers: exampleCarriers(chargeableWeightKg, direction, dims, en),
    disclaimer: pick(en,
      'Ceny przewoźników są przykładowe/testowe i nie są ofertą. Prawdziwe ceny, etykiety i śledzenie wymagają umowy z przewoźnikiem lub pośrednikiem kurierskim — przed nadaniem sprawdź aktualny cennik i listę przedmiotów zakazanych. Zasady celne podano ogólnie i mogą się zmieniać; przy wątpliwościach sprawdź GOV.UK / polską administrację celną.',
      'Carrier prices are example/test prices and are not an offer. Real prices, labels and tracking require an agreement with a carrier or courier intermediary — before sending, check the current price list and prohibited items list. Customs rules are given in general terms and can change; if in doubt, check GOV.UK / the Polish customs administration.'),
  };
}

// --- Pytania i odpowiedzi (regułowe) ---
const ANSWERS = [
  {
    pattern: /power ?bank|bater|akumulator|battery|batteries|lithium|li-ion/,
    answer: 'Powerbanki i baterie litowe podlegają ograniczeniom: wielu przewoźników nie przyjmuje baterii luzem (osobno, bez urządzenia), a uszkodzone lub nadęte baterie są zakazane. Bateria wbudowana w telefon/laptop jest zwykle dozwolona, jeśli urządzenie jest wyłączone i zabezpieczone. Przed nadaniem sprawdź listę przedmiotów zakazanych wybranego przewoźnika, zabezpiecz styki taśmą i zadeklaruj baterię w dokumentach celnych.',
  },
  {
    pattern: /zywnosc|jedzenie|mieso|wedlin|nabial|\bser\b|czekolad|kawa|herbat|food|slodycz|\bmeat\b|sausage|\bham\b|bacon|dairy|cheese|chocolate|coffee|\btea\b|sweets/,
    answer: 'Po Brexicie mięsa, wędlin i nabiału osoby prywatne zasadniczo nie mogą wysyłać między UK a UE — takie produkty mogą zostać zniszczone na granicy. Sucha, fabrycznie pakowana żywność (kawa, herbata, czekolada, przyprawy, słodycze) jest zwykle dozwolona, ale wpisz ją dokładnie do deklaracji celnej CN22/CN23. Nie wysyłaj produktów wymagających lodówki — przewoźnik nie gwarantuje chłodzenia.',
  },
  {
    pattern: /\bleki\b|lekarstw|medicine|medication|witamin|vitamins?|suplement|supplements?|tabletki|\bpills\b|prescription/,
    answer: 'Leki na receptę wolno przewozić zasadniczo tylko na własny użytek, z receptą — wysyłka leków innej osobie może być nielegalna i przewoźnicy często jej odmawiają. Witaminy i suplementy zwykle da się wysłać, ale zadeklaruj je dokładnie w deklaracji celnej i zostaw w oryginalnych opakowaniach. Przy wątpliwościach zapytaj przewoźnika przed nadaniem.',
  },
  {
    pattern: /perfum|perfume|kosmetyk|cosmetics|fragrance|aftershave|plyn|liquids?|szampon|shampoo|krem|\bcream\b|makijaz|make ?up/,
    answer: 'Perfumy zawierają alkohol, więc są łatwopalne — część przewoźników (zwłaszcza lotniczych) ogranicza albo zakazuje ich wysyłki. Inne kosmetyki i płyny zwykle można wysłać, jeśli są szczelnie zamknięte: zakrętki oklej taśmą, włóż do woreczka strunowego i ustaw pionowo. Zawsze sprawdź listę zakazów przewoźnika i zadeklaruj zawartość w deklaracji celnej.',
  },
  {
    pattern: /alkohol|alcohol|wino|\bwine\b|wodka|vodka|piwo|\bbeer\b|whisky|whiskey|champagne|\bgin\b|spirits/,
    answer: 'Alkohol podlega akcyzie i limitom, a wielu przewoźników zakazuje albo mocno ogranicza jego wysyłkę osobom prywatnym. Na granicy UK–UE mogą zostać naliczone dodatkowe opłaty. Przed nadaniem koniecznie sprawdź zasady wybranego przewoźnika; butelki pakuj jak szkło (osobno, folia bąbelkowa, woreczek na wyciek).',
  },
  {
    pattern: /\bclo\b|\bcla\b|\bvat\b|prezent|\bgift\b|deklaracj|declaration|cn22|cn23|eori|podatek|\btax\b|celn|customs|\bduty\b|oplaty na granicy|import (fees|charges|duty)|recipient pay|who pays/,
    answer: 'UK jest poza UE, więc paczki UK↔Polska przechodzą odprawę celną: dołącz deklarację CN22 (mniejsza wartość) albo CN23 (większa) — albo wpisz dane celne online u przewoźnika. Wypisz każdy przedmiot dokładnie z ilością, wagą i wartością; samo „gift/prezent” nie wystarczy. Prezent od osoby prywatnej do osoby prywatnej do €45 (do UE) albo do £39 (do UK) jest zwykle zwolniony z opłat; powyżej odbiorca może zapłacić VAT i ewentualne cło przy dostawie. Osoba prywatna zwykle nie potrzebuje EORI — firma importująca może go potrzebować. Zasady podaję ogólnie, mogą się zmieniać.',
  },
  {
    pattern: /szkl|glass|kruche|fragile|porcelan|porcelain|ceramik|ceramic/,
    answer: 'Szkło i kruche przedmioty: każdy owiń osobno grubą warstwą folii bąbelkowej, włóż do mocnego kartonu (najlepiej podwójnego) z co najmniej 5 cm wypełnienia z każdej strony. W środku nic nie może się ruszać ani stykać ze ściankami. Naklejka „fragile” pomaga, ale nie zastępuje pakowania — paczki są sortowane maszynowo.',
  },
  {
    pattern: /zapakow|pakowac|pakowanie|karton|how to pack|packing|\bpack\b|packaging/,
    answer: 'Dobre pakowanie: mocny karton dopasowany do zawartości, puste miejsca wypełnione papierem lub folią bąbelkową, zawartość nie może się przesuwać. Płyny szczelnie i w woreczku, kruche osobno w folii bąbelkowej, ubrania w worku foliowym przeciw wilgoci. Zaklej taśmą na krzyż, usuń stare etykiety, a kopię adresu włóż też do środka paczki. W formularzu asystenta wpisz zawartość — podpowiem pakowanie pod konkretne przedmioty.',
  },
  {
    pattern: /ile trwa|jak dlugo|kiedy dojdzie|czas dostawy|dni robocz|dostawa trwa|delivery time|how long|how many days|when will.*arrive|delivery take|how fast/,
    answer: 'Orientacyjnie UK↔Polska: DHL ok. 1–3 dni robocze, DPD ok. 2–4, InPost ok. 3–5, Royal Mail/poczta ok. 3–7 dni roboczych. Odprawa celna może dodać 1–3 dni, zwłaszcza przy niepełnej deklaracji. To czasy przykładowe — prawdziwe terminy zależą od usługi przewoźnika.',
  },
  {
    pattern: /sledzen|tracking|\btrack\b|gdzie jest paczka|where is my (parcel|package)|numer przesylki|tracking number/,
    answer: 'Śledzenie działa po numerze przesyłki od przewoźnika (na etykiecie/potwierdzeniu nadania) — sprawdzisz je na stronie przewoźnika. W KOPciuszek śledzenie jest na razie testowe: prawdziwe statusy pojawią się po podpisaniu umowy z przewoźnikiem lub pośrednikiem. Zachowaj potwierdzenie nadania, dopóki paczka nie dotrze.',
  },
  {
    pattern: /etykiet|label|jak nadac|jak wyslac|nadanie|wysylka krok|how to send|how to post|how do i send|can i send|can i post|post a parcel/,
    answer: 'Nadanie krok po kroku: 1) zapakuj i zważ paczkę, zmierz wymiary; 2) wybierz przewoźnika i usługę (paczkomat, punkt, kurier); 3) wypełnij dane nadawcy/odbiorcy i deklarację celną CN22/CN23 (dokładna zawartość i wartość); 4) opłać i wydrukuj etykietę (albo nadaj w punkcie z kodem, jeśli usługa na to pozwala); 5) przyklej etykietę na największej ścianie kartonu i zachowaj potwierdzenie nadania z numerem śledzenia.',
  },
  {
    pattern: /zakazan|nie wolno|prohibited|czego nie|niedozwolon|banned|not allowed|forbidden|restricted items|can'?t i send/,
    answer: 'Typowe przedmioty zakazane/ograniczone w paczkach UK↔Polska: uszkodzone baterie litowe i baterie luzem (u wielu przewoźników), materiały łatwopalne i wybuchowe, perfumy w części usług lotniczych, mięso i nabiał po Brexicie, leki na receptę dla innej osoby, alkohol (ograniczenia i akcyza), broń, narkotyki, gotówka i przedmioty wartościowe w standardowych usługach. Każdy przewoźnik ma własną listę — sprawdź ją przed nadaniem.',
  },
  {
    pattern: /wymiar|dimensions?|waga|\bweight\b|\bweigh\b|gabaryt|objetosciow|volumetric|jak zmierzyc|how to measure|jak zwazyc|how to weigh|size limit|weight limit/,
    answer: 'Zmierz długość, szerokość i wysokość kartonu w centymetrach i zważ paczkę. Przewoźnik liczy też wagę objętościową: długość × szerokość × wysokość / 5000 (kg) — płacisz za większą z wag: rzeczywistą albo objętościową. Dlatego duży, lekki karton może kosztować tyle co ciężka paczka. Większość usług ma limit ok. 30–31,5 kg i limity wymiarów — sprawdź u przewoźnika.',
  },
  {
    pattern: /zwrot|odeslac|odeslanie|return|send back|reklamacj|\bclaim\b|uszkodzona|damaged|zagubiona|lost parcel|odszkodowanie|compensation|ubezpiecz|insurance|\binsure\b/,
    answer: 'Zwrot paczki UK↔Polska to nowa przesyłka w drugą stronę z własną etykietą i deklaracją celną — przy zwrocie towaru zaznacz w deklaracji, że to zwrot (returned goods), i zachowaj dowody zakupu/wysyłki, żeby uniknąć podwójnych opłat. Jeśli paczka zaginęła albo jest uszkodzona, zgłoś reklamację do przewoźnika z potwierdzeniem nadania i zdjęciami; odszkodowanie zależy od ubezpieczenia usługi. Przy wartościowych rzeczach wykup ubezpieczenie przy nadaniu.',
  },
  {
    pattern: /ile kosztuje|cena|koszt|cennik|najtan|\bprice\b|\bcost\b|how much|cheapest|pricing/,
    answer: 'Cena zależy od wagi rozliczeniowej (większa z rzeczywistej i objętościowej), wymiarów, kierunku i usługi. W formularzu asystenta wpisz zawartość, wagę i wymiary — pokażę przykładowe ceny InPost, DPD, DHL i Royal Mail z oznaczeniem najtańszej i najszybszej. Pamiętaj: to ceny przykładowe/testowe, prawdziwe wymagają umowy z przewoźnikiem.',
  },
  {
    pattern: /paczkomat|punkt nadania|gdzie nadac|odbior w punkcie|drop[- ]?off|parcel locker|\blocker\b|where to drop|collection point/,
    answer: 'Najbliższy punkt nadania zależy od przewoźnika: InPost to paczkomaty i punkty partnerskie, DPD i DHL odbierają kurierem albo w punktach, Royal Mail nadasz na poczcie w UK. W KOPciuszek wyszukiwanie prawdziwych punktów pojawi się po umowie z przewoźnikiem/pośrednikiem — na razie asystent pokazuje przykładowe ceny i czasy.',
  },
];

// Angielskie odpowiedniki ANSWERS (ta sama kolejność).
const ANSWERS_EN = [
  'Powerbanks and lithium batteries are restricted: many carriers do not accept loose batteries (separately, without a device), and damaged or swollen batteries are prohibited. A battery built into a phone or laptop is usually allowed if the device is switched off and protected. Before sending, check the prohibited items list of your chosen carrier, insulate the terminals with tape and declare the battery in the customs documents.',
  'Since Brexit, private individuals generally cannot send meat, cured meats or dairy products between the UK and the EU — such products may be destroyed at the border. Dry, factory-packed food (coffee, tea, chocolate, spices, sweets) is usually allowed, but list it accurately on the CN22/CN23 customs declaration. Do not send products that need a fridge — the carrier does not guarantee refrigeration.',
  'Prescription medicines may generally only be carried for your own use, with a prescription — sending medicines to another person may be illegal and carriers often refuse it. Vitamins and supplements can usually be sent, but declare them accurately on the customs declaration and keep them in their original packaging. If in doubt, ask the carrier before sending.',
  'Perfumes contain alcohol, so they are flammable — some carriers (especially air services) restrict or prohibit sending them. Other cosmetics and liquids can usually be sent if they are sealed tightly: tape over the caps, put them in a zip-lock bag and keep them upright. Always check the carrier prohibited items list and declare the contents on the customs declaration.',
  'Alcohol is subject to excise duty and limits, and many carriers prohibit or heavily restrict sending it by private individuals. Extra charges may be applied at the UK–EU border. Before sending, always check the rules of your chosen carrier; pack bottles like glass (separately, bubble wrap, a bag in case of leaks).',
  'The UK is outside the EU, so UK↔Poland parcels go through customs clearance: attach a CN22 declaration (lower value) or CN23 (higher value) — or enter the customs data online with the carrier. List every item accurately with quantity, weight and value; writing only "gift" is not enough. A gift from one private individual to another worth up to €45 (to the EU) or up to £39 (to the UK) is usually exempt from charges; above that, the recipient may have to pay VAT and possibly customs duty on delivery. A private individual usually does not need an EORI number — a business importing goods may need one. This is general guidance and the rules can change.',
  'Glass and fragile items: wrap each item separately in a thick layer of bubble wrap and put it in a strong box (a double box is best) with at least 5 cm of padding on every side. Nothing inside should move or touch the walls of the box. A "fragile" label helps, but it does not replace good packing — parcels are sorted by machine.',
  'Good packing: a strong box that fits the contents, empty spaces filled with paper or bubble wrap, and the contents must not be able to shift. Seal liquids tightly and put them in a bag, pack fragile items separately in bubble wrap, and put clothes in a plastic bag against moisture. Tape the box in a cross pattern, remove old labels, and put a copy of the address inside the parcel too. Enter the contents in the assistant form and I will suggest packing for your specific items.',
  'As a guide for UK↔Poland: DHL approx. 1–3 working days, DPD approx. 2–4, InPost approx. 3–5, Royal Mail/post approx. 3–7 working days. Customs clearance can add 1–3 days, especially if the declaration is incomplete. These times are examples — actual delivery times depend on the carrier service.',
  'Tracking works with the parcel number from the carrier (on the label or posting receipt) — you can check it on the carrier website. Tracking in KOPciuszek is test-only for now: real statuses will appear once an agreement with a carrier or courier intermediary is in place. Keep your posting receipt until the parcel arrives.',
  'Sending step by step: 1) pack and weigh the parcel and measure its dimensions; 2) choose a carrier and service (parcel locker, drop-off point, courier); 3) fill in the sender/recipient details and the CN22/CN23 customs declaration (accurate contents and value); 4) pay and print the label (or drop off at a point with a code, if the service allows it); 5) stick the label on the largest side of the box and keep the posting receipt with the tracking number.',
  'Typical prohibited/restricted items in UK↔Poland parcels: damaged lithium batteries and loose batteries (with many carriers), flammable and explosive materials, perfumes in some air services, meat and dairy products since Brexit, prescription medicines for another person, alcohol (restrictions and excise duty), weapons, drugs, cash and valuables in standard services. Every carrier has its own list — check it before sending.',
  'Measure the length, width and height of the box in centimetres and weigh the parcel. The carrier also calculates volumetric weight: length × width × height / 5000 (kg) — you pay for the greater of the actual and volumetric weights. That is why a large, light box can cost as much as a heavy parcel. Most services have a limit of approx. 30–31.5 kg and dimension limits — check with the carrier.',
  'Returning a parcel UK↔Poland is a new shipment in the opposite direction with its own label and customs declaration — for returned goods, mark on the declaration that it is a return (returned goods) and keep proof of purchase/posting to avoid double charges. If a parcel is lost or damaged, make a claim with the carrier using the posting receipt and photos; compensation depends on the insurance included in the service. For valuable items, buy insurance when sending.',
  'The price depends on the chargeable weight (the greater of actual and volumetric weight), dimensions, direction and service. Enter the contents, weight and dimensions in the assistant form and I will show example prices for InPost, DPD, DHL and Royal Mail, marked with the cheapest and fastest options. Remember: these are example/test prices; real prices require an agreement with a carrier.',
  'The nearest drop-off point depends on the carrier: InPost uses parcel lockers and partner points, DPD and DHL collect by courier or at drop-off points, and you can post with Royal Mail at a post office in the UK. Finding real drop-off points in KOPciuszek will be available once an agreement with a carrier/intermediary is in place — for now the assistant shows example prices and delivery times.',
];

function answerQuestion(body = {}) {
  const en = isEn(body);
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 500) : '';
  if (question.length < 3) {
    throw bad(pick(en,
      'Wpisz pytanie, np. „Czy mogę wysłać powerbank?”.',
      'Enter a question, e.g. "Can I send a powerbank?".'));
  }
  const text = normalize(question);
  for (let i = 0; i < ANSWERS.length; i += 1) {
    if (has(text, ANSWERS[i].pattern)) return { answer: en ? ANSWERS_EN[i] : ANSWERS[i].answer };
  }
  return {
    answer: pick(en,
      'Tego jeszcze nie wiem — jestem prostym asystentem regułowym i nie mam dostępu do prawdziwych cen ani śledzenia przewoźników. Potrafię natomiast odpowiedzieć o: bateriach i powerbankach, żywności, lekach, kosmetykach i perfumach, alkoholu, cle/VAT i prezentach, pakowaniu (też szkła), czasie wysyłki, śledzeniu, etykiecie, przedmiotach zakazanych, wymiarach i wadze oraz zwrotach. Wpisz też zawartość paczki w formularzu asystenta — podpowiem pakowanie, odprawę celną i przykładowe ceny.',
      'I do not know that yet — I am a simple rule-based assistant and I do not have access to real carrier prices or tracking. I can answer questions about: batteries and powerbanks, food, medicines, cosmetics and perfumes, alcohol, customs duty/VAT and gifts, packing (including glass), delivery times, tracking, labels, prohibited items, dimensions and weight, and returns. You can also enter the parcel contents in the assistant form — I will suggest packing, customs clearance and example prices.'),
  };
}

module.exports = { analyzeParcel, answerQuestion, ParcelError };
