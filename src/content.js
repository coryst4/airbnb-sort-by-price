/* Airbnb — сортування за ціною
   Контент-скрипт. Збирає картки з усіх сторінок видачі (фільтри з URL зберігаються),
   парсить ціни й показує єдиний відсортований список. */

(() => {
  'use strict';
  if (window.__abpsLoaded) return;
  window.__abpsLoaded = true;

  const STATE_KEY = '__abps_state_v1';
  const PAGE_SIZE = 18;          // скільки карток Airbnb віддає на сторінку
  const MAX_PAGES = 15;          // стеля обходу
  const CARDS_TIMEOUT = 20000;   // скільки чекати на появу карток

  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------------- локалізація ---------------- */

  // Мова інтерфейсу розширення йде за мовою Firefox (browser.i18n), а не за мовою
  // сторінки Airbnb. Мову сторінки розбирають шаблони цін нижче — вони багатомовні.
  const EXT = (typeof browser !== 'undefined' ? browser
             : (typeof chrome !== 'undefined' ? chrome : null));

  // Запасні рядки: якщо _locales раптом не підвантажились, показуємо англійську,
  // а не голі ключі.
  const FALLBACK = {
    lang: 'en',
    bar_sort: 'Sort by price',
    bar_list: 'Results \u00b7 $1',
    bar_progress: 'Collecting prices \u00b7 $1 found',
    bar_stop_title: 'Stop collecting',
    results_title: 'Stays by price',
    results_count_one: '$1 stay from your search',
    results_count_other: '$1 stays from your search',
    pages_failed: 'some could not be loaded',
    empty_state: 'Nothing collected yet. Open an Airbnb search results page and press \u201cSort by price\u201d.',
    mode_total: 'Total price',
    mode_monthly: 'Per month',
    mode_nightly: 'Per night',
    mode_rating: 'Rating',
    dir_cheaper: '\u2191 cheaper',
    dir_pricier: '\u2193 pricier',
    dir_better: '\u2191 better',
    dir_worse: '\u2193 worse',
    btn_close: 'Close',
    tag_cheapest: 'cheapest',
    listing_fallback: 'Listing $1',
    per_night: 'per night',
    per_night_unit: '/ night',
    per_month: 'per month',
    whole_stay: 'for the whole stay',
    for_nights: 'for $1',
    nights_one: '$1 night',
    nights_few: '$1 nights',
    nights_many: '$1 nights',
    nights_other: '$1 nights'
  };

  function t(key, subs) {
    try {
      const m = EXT && EXT.i18n && EXT.i18n.getMessage(key, subs);
      if (m) return m;
    } catch {}
    let s = FALLBACK[key] || key;
    (subs || []).forEach((v, i) => { s = s.split('$' + (i + 1)).join(String(v)); });
    return s;
  }

  function uiLang() {
    try { return EXT.i18n.getUILanguage(); } catch { return 'en'; }
  }

  /* ---------------- де ми: пошук чи інша сторінка ---------------- */

  // Airbnb — SPA: з головної на /s/… він переходить через history.pushState, без
  // завантаження документа. А Firefox підключає контент-скрипт саме під час
  // завантаження — тому, поки в маніфесті стояло /s/*, кнопка з'являлась лише
  // після F5. Тепер скрипт стоїть на всіх сторінках Airbnb і сам стежить за
  // адресою; поза пошуком він нічого не малює й нічого не читає.
  const isSearchPage = () => location.pathname.startsWith('/s/');

  /* ---------------- стан (переживає перезавантаження вкладки) ---------------- */

  // Параметри, що справді впливають на видачу. Трекінгові (ідентифікатори сесій
  // пошуку тощо) свідомо ігноруємо: вони змінюються самі по собі, і за ними
  // зібране скидалося б без причини.
  const SEARCH_PARAMS = [
    'checkin', 'checkout', 'check_in', 'check_out',
    'adults', 'children', 'infants', 'pets', 'guests',
    'price_min', 'price_max', 'min_bedrooms', 'min_beds', 'min_bathrooms',
    'room_types[]', 'amenities[]', 'refinement_paths[]', 'selected_filter_order[]',
    'ne_lat', 'ne_lng', 'sw_lat', 'sw_lng', 'zoom', 'search_by_map',
    // Режим дат: перемкнули на «гнучкі» — старі checkin/checkout лишаються в адресі,
    // міняється тільки date_picker_type, а видача вже зовсім інша.
    'date_picker_type', 'flexible_date_search_filter_type', 'flexible_trip_dates[]',
    'flexible_trip_lengths[]', 'monthly_start_date', 'monthly_end_date', 'monthly_length'
  ];

  // Свої типові значення Airbnb дописує в адресу сам, щойно перегорнути сторінку
  // видачі. Пошук той самий, тож вони не рахуються: інакше зібране зникало б.
  const DEFAULT_PARAMS = {
    'refinement_paths[]': '/homes',
    'date_picker_type': 'calendar',
    'flexible_trip_lengths[]': 'one_week'
  };

  function searchKey() {
    try {
      const u = new URL(location.href);
      const monthly = u.searchParams.get('date_picker_type') === 'monthly_stays';
      const parts = [];
      for (const k of SEARCH_PARAMS) {
        const v = u.searchParams.getAll(k).join(',');
        if (!v || v === DEFAULT_PARAMS[k]) continue;
        if (k.startsWith('monthly_') && !monthly) continue;    // діють лише в цьому режимі
        parts.push(k + '=' + v);
      }
      return u.pathname + '|' + parts.join('&');
    } catch { return location.href; }
  }

  // Зібране належить конкретному пошуку. Змінили дати, гостей чи фільтри —
  // старі ціни більше не про цей пошук, і показувати їх не можна ні секунди.
  // Ціни змінюються з часом навіть за незмінного пошуку, а sessionStorage живе
  // доки відкрита вкладка. Лишили її на ніч — і вчорашні ціни повертаються як
  // свіжі, бо параметри пошуку ті самі.
  const STALE_AFTER = 30 * 60 * 1000;

  // Робоча копія стану — у пам'яті, а sessionStorage лише переносить її через
  // перезавантаження. Самого сховища не досить: доки людина не відповіла на банер
  // про cookie, Airbnb за секунду-дві після кожного завантаження стирає з нього все
  // чуже. Натиснули кнопку раніше — і збір зникав, а список не відкривався.
  let mem;                       // undefined — сховище ще не читали

  function rawState() {
    if (mem === undefined) {
      try { mem = JSON.parse(sessionStorage.getItem(STATE_KEY)); } catch { mem = null; }
    }
    return mem;
  }

  function loadState() {
    // Поза пошуком збережене не чіпаємо: відкрили житло в цій самій вкладці й
    // повернулись — результати мають бути на місці.
    if (!isSearchPage()) return null;
    const st = rawState();
    if (!st) return null;
    const otherSearch = st.key && st.key !== searchKey();
    const tooOld = st.startedAt && (Date.now() - st.startedAt) > STALE_AFTER;
    if (otherSearch || tooOld) {
      mem = null;
      try { sessionStorage.removeItem(STATE_KEY); } catch {}
      return null;
    }
    return st;
  }
  function saveState(st) {
    mem = st;
    try { sessionStorage.setItem(STATE_KEY, JSON.stringify(st)); } catch {}
  }

  // Стерте повертаємо перед відходом зі сторінки — інакше F5 губив би зібране.
  window.addEventListener('pagehide', () => {
    try { if (mem && !sessionStorage.getItem(STATE_KEY)) saveState(mem); } catch {}
  });

  // Стан саме цього обходу (id — час його старту). null означає, що його
  // зупинили, почали новий або пошук уже інший — продовжувати нема чого.
  function runState(id) {
    const st = rawState();
    return st && st.running && st.startedAt === id ? st : null;
  }

  /* ---------------- розбір цін ---------------- */

  // Символьні валюти збігаються будь-де; літерні (Ft, kr, EUR…) — лише як окремі слова,
  // інакше «Ft» ловиться всередині «Loft», а «kr» — усередині будь-чого.
  const CUR_SYM = "[$\\u20ac\\u00a3\\u00a5\\u20b4\\u20bd\\u20ba\\u20a9\\u20aa\\u20b9]|R\\$";
  const CUR_WORD = "(?<!\\p{L})(?:z\\u0142|zl|K\\u010d|Ft|kr|CHF|\\u0433\\u0440\\u043d|USD|EUR|GBP|PLN|CZK|UAH|TRY|BRL)(?!\\p{L})";
  const CUR = CUR_SYM + '|' + CUR_WORD;
  const NUM = "\\d[\\d\\s\\u00a0\\u202f.,]*";
  const PRICE_RE = new RegExp('(?:' + CUR + ')\\s?(' + NUM + ')|(' + NUM + ')\\s?(?:' + CUR + ')', 'giu');
  const CUR_SYMBOL_RE = new RegExp('(?:' + CUR + ')', 'iu');

  // \b спирається на [A-Za-z0-9_], тому для кирилиці межі слова задаємо через \p{L}.
  const NIGHT_WORD =
    "(?:ніч\\p{L}*|ноч\\p{L}*|доб\\p{L}*|nights?|noit\\p{L}*|noch\\p{L}*|noc\\p{L}*|nuits?|näch\\p{L}*|nacht|nott\\p{L}*|nätter|natt\\p{L}*|éj\\p{L}*|yö\\p{L}*)";

  // «178 € за 5 ночей» — це СУМА ЗА ВЕСЬ ПЕРІОД, а не за добу.
  // Цифра перед словом «ніч» — головна ознака; без неї («за ніч», «per night») ціна добова.
  const RE_NIGHTS = new RegExp(
    "(?<!\\p{L})(?:за|for|por|pour|für|per|na|po)?\\s*(\\d{1,3})\\s*" + NIGHT_WORD + "(?!\\p{L})", 'iu');
  const RE_NIGHT = new RegExp("(?<!\\p{L})" + NIGHT_WORD + "(?!\\p{L})", 'iu');
  const RE_TOTAL =
    /(?<!\p{L})(всього|усього|разом|всего|итого|total\p{L}*|totaal|totalt|insgesamt|gesamt|celkem|razem|łącznie|w sumie|yhteensä)(?!\p{L})/iu;

  function toNumber(raw) {
    let s = String(raw).replace(/[\s\u00a0\u202f']/g, '');
    if (!s) return null;
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    const last = Math.max(lastDot, lastComma);
    let decPos = -1;
    if (lastDot > -1 && lastComma > -1) {
      decPos = last;                                   // «1.234,56» або «1,234.56»
    } else if (last > -1) {
      const tail = s.length - last - 1;
      decPos = (tail === 3) ? -1 : last;               // «1.234» — тисячі, «12,50» — копійки
    }
    if (decPos > -1) {
      s = s.slice(0, decPos).replace(/[.,]/g, '') + '.' + s.slice(decPos + 1).replace(/[.,]/g, '');
    } else {
      s = s.replace(/[.,]/g, '');
    }
    const n = parseFloat(s);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  const HAS_DIGIT = /\d/;
  const STRUCK_DEPTH = 4;   // на скільки рівнів угору шукати line-through

  function lineThrough(el) {
    let st;
    try { st = getComputedStyle(el); } catch { return false; }
    return !!st && String(st.textDecorationLine || st.textDecoration).includes('line-through');
  }

  // Текст перекреслених (старих) цін — щоб не приймати їх за актуальні.
  //
  // getComputedStyle примусово перераховує стилі, тому кандидатів відбираємо
  // заздалегідь: перекреслюють ціну, а в ціні завжди є цифра.
  //
  // Угору йдемо тому, що text-decoration НЕ успадковується як обчислене значення:
  // у <s><span>$120</span></s> сам <span> повідомить «none», хоч візуально
  // перекреслений. Глибину обмежуємо, щоб line-through десь на контейнері картки
  // не позначив «старими» геть усі ціни в ній.
  function struckText(card) {
    const out = [];
    for (const el of card.querySelectorAll('*')) {
      if (el.children.length) continue;
      const txt = el.textContent;
      if (!txt || !HAS_DIGIT.test(txt)) continue;
      for (let n = el, d = 0; n && d < STRUCK_DEPTH; n = n.parentElement, d++) {
        if (lineThrough(n)) { out.push(txt); break; }
        if (n === card) break;
      }
    }
    return out.join(' | ');
  }

  function currencySymbol(text) {
    const m = text.match(CUR_SYMBOL_RE);
    return m ? m[0] : '';
  }

  function lastMatchIndex(str, re) {
    const g = new RegExp(re.source, 'giu');
    let last = -1, m;
    while ((m = g.exec(str)) !== null) { last = m.index; if (m.index === g.lastIndex) g.lastIndex++; }
    return last;
  }

  // Що це за ціна: {kind: 'total'|'night'|'plain', nights}
  function classify(after, before) {
    const cands = [];
    const mn = RE_NIGHTS.exec(after);
    if (mn) cands.push({ kind: 'total', nights: parseInt(mn[1], 10), i: mn.index });
    const mt = RE_TOTAL.exec(after);
    if (mt) cands.push({ kind: 'total', nights: null, i: mt.index });
    const mg = RE_NIGHT.exec(after);
    if (mg) cands.push({ kind: 'night', nights: null, i: mg.index });
    if (cands.length) {
      cands.sort((a, b) => a.i - b.i);
      return cands[0];
    }
    const bn = lastMatchIndex(before, RE_NIGHT);
    const bt = lastMatchIndex(before, RE_TOTAL);
    if (bn < 0 && bt < 0) return { kind: 'plain', nights: null };
    return { kind: bn > bt ? 'night' : 'total', nights: null };
  }

  // Повертає {nightly, total, nights, currency, plain}; plain — сума без жодної
  // мітки поруч: ні «за ніч», ні «за 5 ночей», ні «всього»
  function extractPrices(text, struck) {
    const struckNums = new Set();
    let sm;
    const sRe = new RegExp(PRICE_RE.source, 'giu');
    while ((sm = sRe.exec(struck)) !== null) {
      const n = toNumber(sm[1] || sm[2]);
      if (n) struckNums.add(n);
    }

    const nightly = [], totals = [], plain = [];
    let nights = null;
    let m;
    const re = new RegExp(PRICE_RE.source, 'giu');
    while ((m = re.exec(text)) !== null) {
      const n = toNumber(m[1] || m[2]);
      if (!n || struckNums.has(n)) continue;
      const end = m.index + m[0].length;

      // Мітка стоїть одразу після суми; вікно обриваємо на наступній ціні,
      // щоб «€510 всього» не приклеїлось до попереднього «€85 за ніч».
      let after = text.slice(end, end + 60);
      const nextCur = after.search(new RegExp(CUR_SYMBOL_RE.source, 'iu'));
      if (nextCur > -1) after = after.slice(0, nextCur);
      const before = text.slice(Math.max(0, m.index - 20), m.index);

      const c = classify(after, before);
      if (c.nights) nights = c.nights;
      if (c.kind === 'total') totals.push(n);
      else if (c.kind === 'night') nightly.push(n);
      else plain.push(n);
    }

    const min = (a) => (a.length ? Math.min(...a) : null);
    let night = min(nightly);
    let total = min(totals);
    const bare = night == null && total == null;
    if (bare) night = min(plain);                             // жодних підказок — беремо найменше

    // Airbnb у більшості локалей показує лише суму за період — добову рахуємо самі.
    if (night == null && total != null && nights > 0) night = total / nights;
    if (total == null && night != null && nights > 0) total = night * nights;

    return { nightly: night, total, nights, currency: currencySymbol(text),
             plain: bare && night != null };
  }

  /* ---------------- швидкий шлях: результати з вбудованого JSON ---------------- */

  // Airbnb віддає видачу не розміткою, а JSON-ом у <script id="data-deferred-state-N">;
  // картки з нього малює вже JS. Там же лежить перелік курсорів УСІХ сторінок, тож
  // обхід зводиться до кількох fetch — вкладка не перезавантажується жодного разу.

  function deferredState(doc) {
    for (const s of doc.querySelectorAll('script[id^="data-deferred-state"]')) {
      try {
        const j = JSON.parse(s.textContent || 'null');
        if (j && typeof j === 'object') return j;
      } catch {}
    }
    return null;
  }

  // Схема GraphQL глибока й час від часу міняється, тому шукаємо ключ за назвою,
  // а не жорстким шляхом на десяток рівнів.
  function deepFind(o, key, depth) {
    depth = depth || 0;
    if (!o || depth > 16) return null;
    if (Array.isArray(o)) {
      for (const v of o) { const r = deepFind(v, key, depth + 1); if (r != null) return r; }
      return null;
    }
    if (typeof o !== 'object') return null;
    if (o[key] != null) return o[key];
    for (const k in o) { const r = deepFind(o[k], key, depth + 1); if (r != null) return r; }
    return null;
  }

  // id приходить як base64 від «DemandStayListing:1742008278673751981»
  function idFromNode(b64) {
    try { return atob(String(b64)).split(':').pop() || null; } catch { return null; }
  }

  function numbersIn(text) {
    return (String(text).match(/\d[\d\s\u00a0\u202f.,]*/g) || [])
      .map(toNumber).filter((n) => n != null);
  }

  function roomUrl(id, base) {
    try {
      const u = new URL('/rooms/' + id, base.origin);
      for (const [k, v] of base.carry) u.searchParams.set(k, v);
      return u.toString();
    } catch { return base.origin + '/rooms/' + id; }
  }

  const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

  // Коли точних дат у пошуку немає («будь-коли», «±3 дні», «вихідні в лютому»),
  // Airbnb сам добирає кожному житлу період і рахує ціну саме за нього. Із цими ж
  // датами він веде з картки на сторінку житла. При точних датах поле порожнє —
  // діють дати з пошуку.
  function ownPeriod(r) {
    const o = r.listingParamOverrides || {};
    return ISO_DATE.test(o.checkin) && ISO_DATE.test(o.checkout)
      ? [['check_in', o.checkin], ['check_out', o.checkout]] : [];
  }

  // Дати для показу беремо з самого посилання, а не з окремого поля: так у списку
  // не може стояти одне, а відкриватись інше.
  function periodOf(url) {
    try {
      const q = new URL(url).searchParams;
      const checkIn = q.get('check_in'), checkOut = q.get('check_out');
      return ISO_DATE.test(checkIn) && ISO_DATE.test(checkOut) ? { checkIn, checkOut } : null;
    } catch { return null; }
  }

  const DAY = 864e5;
  const MONTHLY_FROM = 28;       // від стількох ночей Airbnb переходить на ціну за місяць

  function nightsIn(p) {
    return Math.round((new Date(p.checkOut) - new Date(p.checkIn)) / DAY);
  }

  // На скільки місяців Airbnb ділить поїздку, коли показує ціну за місяць. Правило
  // виведене із заміру й збіглося на всіх 60 перевірених періодах: рівно N
  // календарних місяців — N; менше за місяць — 1; решта — ночі, поділені на середню
  // довжину зачеплених місяців (лютий і березень — 29,5 дня).
  function monthsIn(p) {
    const a = new Date(p.checkIn), b = new Date(p.checkOut), last = new Date(b - DAY);
    const between = (x, y) => (y.getUTCFullYear() - x.getUTCFullYear()) * 12 +
                              y.getUTCMonth() - x.getUTCMonth();
    const whole = between(a, b), days = b.getUTCDate() - a.getUTCDate();
    if (days === 0) return whole;
    if (whole === 0 || (whole === 1 && days < 0)) return 1;
    const span = (Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 1) -
                  Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), 1)) / DAY;
    return Math.max(1, nightsIn(p) * (between(a, last) + 1) / span);
  }

  // Ціна за місяць не каже ні про ночі, ні про ставку. Ночі беремо з дат, а добову —
  // з повної суми за поїздку, тож вона порівнянна зі звичайними короткими поїздками.
  function fromMonthly(total, url) {
    const p = periodOf(url);
    if (!p) return { nights: null, nightly: null };
    const nights = nightsIn(p);
    return { nights, nightly: total * monthsIn(p) / nights };
  }

  // Те саме число, що показане на картці, але без округлення. Перебираємо ВСІ
  // рядки розкладу: при знижці перший рядок — це ще ціна до неї.
  function exactAmount(groups, approx) {
    for (const g of groups) {
      for (const row of (g.items || [])) {
        const v = numbersIn(row.priceString)[0];
        if (v != null && Math.abs(v - approx) <= 1.5) return v;
      }
    }
    return null;
  }

  function itemFromJson(r, base) {
    const id = idFromNode((r.demandStayListing || {}).id);
    if (!id) return null;

    const sdp = r.structuredDisplayPrice || {};
    const line = sdp.primaryLine || {};
    // Зі знижкою поле зветься discountedPrice, а originalPrice — стара ціна.
    // Беремо саме показане на картці: його користувач і звіряє.
    const shown = line.discountedPrice || line.price || '';
    const label = line.accessibilityLabel ||
                  [shown, line.qualifier].filter(Boolean).join(' ');
    const groups = (sdp.explanationData || {}).priceDetails || [];

    // Рядок «5 ночей x ₴2,775.44» — звідси кількість ночей і добова ставка.
    let nights = null, perNight = null;
    for (const g of groups) {
      for (const row of (g.items || [])) {
        const nums = numbersIn(row.description);
        if (nums.length > 1) { nights = Math.round(nums[0]) || null; perNight = nums[nums.length - 1]; break; }
      }
      if (nights) break;
    }

    let total = numbersIn(shown)[0] ?? null;

    // Показана сума округлена. Шукаємо в розкладі те саме число без округлення —
    // перебираємо ВСІ рядки, бо при знижці справжня сума лежить не в першому:
    // там «5 ночей x ...» ще до знижки, а підсумок — у рядку «Price after discount».
    if (total != null) {
      const exact = exactAmount(groups, total);
      if (exact != null) total = exact;
    }

    // Ані показаної ціни, ані розкладу — розбираємо підпис багатомовним парсером.
    if (total == null) {
      const p = extractPrices(label, '');
      total = p.total;
      if (!nights) nights = p.nights;
      if (perNight == null) perNight = p.nightly;
    }

    // Добову беремо з розкладу лише якщо вона сходиться з показаною сумою: на
    // формі зі знижкою в розкладі стоїть ставка ДО знижки, і множення не збігається.
    let nightly = null;
    if (perNight != null && nights > 0 && total != null &&
        Math.abs(perNight * nights - total) <= 1.5) {
      nightly = perNight;
    } else if (total != null && nights > 0) {
      nightly = total / nights;
    } else {
      nightly = perNight;
    }
    if (total == null && nightly != null && nights > 0) total = nightly * nights;

    const url = roomUrl(id, { origin: base.origin, carry: base.carry.concat(ownPeriod(r)) });

    // Від 28 ночей більшість сайтів Airbnb показує ціну за місяць. Дивимось саме на
    // позначку: австралійський і для 59 ночей дає повну суму.
    const monthly = sdp.displayPriceStyle === 'MONTHLY' && total != null;
    if (monthly) ({ nights, nightly } = fromMonthly(total, url));

    let rating = null, reviews = null;
    const rm = String(r.avgRatingLocalized || '').match(/(\d[.,]\d{1,2})\D*\((\d+)\)/);
    if (rm) { rating = parseFloat(rm[1].replace(',', '.')); reviews = parseInt(rm[2], 10); }

    const name = (r.nameLocalized || {}).localizedStringWithTranslationPreference;
    const sub = typeof r.subtitle === 'string' ? r.subtitle : name;
    const pic = (r.contextualPictures || [])[0] || {};

    return {
      id,
      url,
      title: String(r.title || name || '').replace(/\s+/g, ' ').trim().slice(0, 140),
      subtitle: String(sub || '').replace(/\s+/g, ' ').trim().slice(0, 120),
      image: typeof pic.picture === 'string' ? pic.picture : '',
      nightly, total, nights, monthly,
      currency: currencySymbol(label),
      rating, reviews
    };
  }

  function jsonItems(state, base) {
    const results = deepFind(state, 'searchResults');
    if (!Array.isArray(results) || !results.length) return null;
    const out = [];
    for (const r of results) {
      try { const it = itemFromJson(r, base); if (it) out.push(it); } catch {}
    }
    return out.length ? out : null;
  }

  /* ---- деталі житла: зручності й хост (сторінка /rooms/, не видача) ---- */

  // Airbnb локалізовані рядки віддає то текстом, то об'єктом-обгорткою.
  function locText(v) {
    if (typeof v === 'string') return v;
    if (v && typeof v === 'object') {
      for (const k of ['localizedStringWithTranslationPreference',
                       'stringWithTranslationPreference', 'text', 'title']) {
        if (typeof v[k] === 'string') return v[k];
      }
    }
    return '';
  }

  // Airbnb обрамляє імена невидимими U+2066..U+2069 (ізолятори напряму тексту).
  function clean(s) {
    return String(s || '').replace(/[\u2066-\u2069\u200e\u200f]/g, '').replace(/\s+/g, ' ').trim();
  }

  // Частину вузлів адресує лише __typename, а не ключ батька.
  function findByType(o, typename, depth) {
    depth = depth || 0;
    if (!o || depth > 18) return null;
    if (Array.isArray(o)) {
      for (const v of o) { const r = findByType(v, typename, depth + 1); if (r) return r; }
      return null;
    }
    if (typeof o !== 'object') return null;
    if (o.__typename === typename) return o;
    for (const k in o) { const r = findByType(o[k], typename, depth + 1); if (r) return r; }
    return null;
  }

  function detailsFromState(state) {
    if (!state) return null;

    const groups = deepFind(state, 'seeAllAmenitiesGroups') ||
                   deepFind(state, 'previewAmenitiesGroups') || [];
    const amenities = [];
    for (const g of groups) {
      const gt = clean(locText(g.title));
      for (const a of (g.amenities || [])) {
        const title = clean(locText(a.title));
        // available:false — це якраз перекреслені пункти на сторінці житла
        if (title) amenities.push({ group: gt, title, has: a.available !== false });
      }
    }

    const hi = deepFind(state, 'hostInfo') || {};
    const pd = hi.passportData || {};
    const t = pd.timeAsHost || {};
    const host = {
      name: clean(locText(pd.name)),
      superhost: pd.isSuperhost === true,
      verified: pd.isVerified === true,
      // 0 тут означає «відгуків ще немає», а не оцінку
      rating: typeof pd.ratingAverage === 'number' && pd.ratingAverage > 0 ? pd.ratingAverage : null,
      reviews: typeof pd.ratingCount === 'number' ? pd.ratingCount : null,
      years: typeof t.years === 'number' ? t.years : null,
      replyRate: clean(locText(hi.responseRateText)),
      replyTime: clean(locText(hi.responseTimeText)),
      highlights: (hi.highlights || []).map((h) => clean(locText(h.text))).filter(Boolean)
    };

    const loc = findByType(state, 'StaysPdpLocation') || {};
    const place = {
      subtitle: clean(locText(loc.subtitle)),
      lat: typeof loc.latitude === 'number' ? loc.latitude : null,
      lng: typeof loc.longitude === 'number' ? loc.longitude : null,
      // Airbnb навмисно розмиває точку до бронювання — це треба показувати чесно.
      exact: loc.isExactLocation === true
    };

    if (!amenities.length && !host.name) return null;
    return { amenities, host, place };
  }

  async function fetchDetails(id, base) {
    const state = await fetchDeferredState(roomUrl(id, base));
    return detailsFromState(state);
  }

  function cursorsFrom(state) {
    const c = deepFind(state, 'pageCursors');
    return Array.isArray(c) ? c.filter((x) => typeof x === 'string') : [];
  }

  /* ---------------- збір карток ---------------- */

  function getCards() {
    const selectors = [
      '[itemprop="itemListElement"]',
      '[data-testid="card-container"]',
      'div[role="group"][aria-labelledby]'
    ];
    for (const sel of selectors) {
      const els = $$(sel);
      if (els.length >= 3) return els;
    }
    // Запасний варіант: підіймаємось від посилання на /rooms/ до контейнера з ціною.
    const seen = new Set();
    const out = [];
    for (const a of $$('a[href*="/rooms/"]')) {
      const id = roomIdFrom(a.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      let node = a;
      for (let i = 0; i < 8 && node.parentElement; i++) {
        node = node.parentElement;
        if (CUR_SYMBOL_RE.test(node.innerText || '')) break;
      }
      seen.add(id);
      out.push(node);
    }
    return out;
  }

  function roomIdFrom(href) {
    if (!href) return null;
    const m = String(href).match(/\/rooms\/(?:plus\/|luxury\/)?(\d+)/);
    return m ? m[1] : null;
  }

  function parseCard(card) {
    const link = card.querySelector('a[href*="/rooms/"]');
    if (!link) return null;
    const id = roomIdFrom(link.getAttribute('href'));
    if (!id) return null;

    let url;
    try {
      const u = new URL(link.getAttribute('href'), location.origin);
      // ті самі дати/гості, що й на швидкому шляху — переклад назв у CARRY_PARAMS
      for (const [k, v] of urlBase().carry) {
        if (!u.searchParams.has(k)) u.searchParams.set(k, v);
      }
      url = u.toString();
    } catch {
      url = location.origin + '/rooms/' + id;
    }

    const text = (card.innerText || '').replace(/\s+/g, ' ').trim();
    const prices = extractPrices(text, struckText(card));

    // Довга поїздка й сума без знайомої мітки — це ціна за місяць: повну суму Airbnb
    // підписав би. Слово «місяць» тридцятьма мовами тоді не потрібне.
    const period = periodOf(url);
    const monthly = prices.plain && period != null && nightsIn(period) >= MONTHLY_FROM;
    if (monthly) {
      prices.total = prices.nightly;
      Object.assign(prices, fromMonthly(prices.total, url));
    }

    const titleEl =
      card.querySelector('[data-testid="listing-card-title"]') ||
      card.querySelector('meta[itemprop="name"]');
    let title =
      (titleEl && (titleEl.textContent || titleEl.getAttribute('content'))) ||
      link.getAttribute('aria-label') || '';
    title = title.replace(/\s+/g, ' ').trim().slice(0, 140);

    const subEl = card.querySelector('[data-testid="listing-card-subtitle"]');
    const subtitle = subEl ? subEl.innerText.replace(/\s+/g, ' ').trim().slice(0, 120) : '';

    const img = card.querySelector('img');
    const image = img ? (img.currentSrc || img.src || '') : '';

    let rating = null, reviews = null;
    const rm = text.match(/(\d[.,]\d{1,2})\s*\((\d+)\)/);
    if (rm) { rating = parseFloat(rm[1].replace(',', '.')); reviews = parseInt(rm[2], 10); }

    return {
      id, url, title, subtitle, image,
      nightly: prices.nightly,
      total: prices.total,
      nights: prices.nights,
      monthly,
      currency: prices.currency,
      rating, reviews
    };
  }

  function mergeItems(st, items) {
    const byId = new Map(st.items.map((i) => [i.id, i]));
    for (const it of items) {
      const prev = byId.get(it.id);
      if (!prev) { byId.set(it.id, it); continue; }
      // Свіже значення перемагає. Раніше тут лише заповнювались порожні поля —
      // і ціна, прочитана першою, лишалася назавжди. Після зміни дат це давало
      // старі ціни навіть після «Зібрати знову».
      if (it.total != null) { prev.total = it.total; prev.monthly = it.monthly; }
      if (it.nightly != null) prev.nightly = it.nightly;
      if (it.nights) prev.nights = it.nights;
      if (it.currency) prev.currency = it.currency;
      if (it.rating != null) { prev.rating = it.rating; prev.reviews = it.reviews; }
      // Посилання несе дати, за які порахована ціна, тож міняється лише разом із нею.
      if (it.url && (it.total != null || it.nightly != null)) prev.url = it.url;
      if (it.image) prev.image = it.image;
      if (it.title) prev.title = it.title;
      if (it.subtitle) prev.subtitle = it.subtitle;
    }
    st.items = Array.from(byId.values());
  }

  /* ---------------- посторінковий обхід ---------------- */

  function offsetFromCursor(cursor) {
    try {
      const o = JSON.parse(atob(cursor));
      return Number.isInteger(o.items_offset) ? o.items_offset : null;
    } catch { return null; }
  }

  function currentOffset() {
    const c = new URL(location.href).searchParams.get('cursor');
    if (!c) return 0;
    const o = offsetFromCursor(c);
    return o == null ? 0 : o;
  }

  function offsetsOnPage() {
    const set = new Set();
    for (const a of $$('a[href*="cursor="]')) {
      try {
        const c = new URL(a.href, location.origin).searchParams.get('cursor');
        const o = offsetFromCursor(c);
        if (o != null) set.add(o);
      } catch {}
    }
    return Array.from(set).sort((a, b) => a - b);
  }

  function firstPageUrl() {
    const u = new URL(location.href);
    u.searchParams.delete('cursor');
    u.searchParams.delete('pagination_search');
    return u.toString();
  }

  function urlForCursor(cursor, page = location.href) {
    const u = new URL(page);
    u.searchParams.set('cursor', cursor);
    u.searchParams.set('pagination_search', 'true');
    return u.toString();
  }

  function urlForOffset(offset) {
    return urlForCursor(btoa(JSON.stringify({ section_offset: 0, items_offset: offset, version: 1 })));
  }

  // Дати й гості з поточного пошуку — щоб посилання відкривалось із тим самим періодом.
  //
  // Назви параметрів у пошуку та на сторінці житла РІЗНІ: /s/ вживає checkin і
  // checkout, /rooms/ — check_in і check_out. Без цього перекладу дати не
  // переносились зовсім, і житло виглядало так, ніби воно вже зайняте.
  const CARRY_PARAMS = [
    ['check_in',  ['checkin', 'check_in']],
    ['check_out', ['checkout', 'check_out']],
    ['adults',    ['adults']],
    ['children',  ['children']],
    ['infants',   ['infants']],
    ['pets',      ['pets']]
  ];

  function urlBase() {
    const carry = [];
    try {
      const src = new URL(location.href).searchParams;
      for (const [target, names] of CARRY_PARAMS) {
        for (const n of names) {
          const v = src.get(n);
          if (v) { carry.push([target, v]); break; }
        }
      }
    } catch {}
    return { origin: location.origin, carry };
  }

  // Скільки всього сторінок обіцяє пагінація («1 2 3 4 … 15»). Потрібне, бо на
  // сторінці може бути дві картки при 15 сторінках видачі.
  function totalPagesHint() {
    const scan = (els) => {
      let max = 0;
      for (const el of els) {
        const s = (el.textContent || '').trim();
        if (/^\d{1,3}$/.test(s)) max = Math.max(max, parseInt(s, 10));
      }
      return max;
    };
    // Спершу справжня пагінація. Ширший добір лишаємо відкатом, бо «[aria-label] a»
    // ловить і посилання всередині карток, де число може бути чим завгодно.
    const nav = scan(document.querySelectorAll('nav a, nav button'));
    if (nav) return nav;
    // Курсори сусідніх сторінок дають зсуви: останній зсув — не менше ніж стільки сторінок.
    const offs = offsetsOnPage();
    if (offs.length) return Math.floor(offs[offs.length - 1] / PAGE_SIZE) + 1;
    return scan(document.querySelectorAll('[aria-label] a, [aria-label] button'));
  }

  async function waitForCards() {
    const deadline = Date.now() + CARDS_TIMEOUT;
    let cards = [];
    while (Date.now() < deadline) {
      cards = getCards();
      if (cards.length) {
        const withPrice = cards.filter((c) => CUR_SYMBOL_RE.test(c.innerText || '')).length;
        if (withPrice >= Math.max(1, Math.floor(cards.length * 0.6))) return true;
      }
      await sleep(350);
    }
    return cards.length > 0;
  }

  async function runStep() {
    let st = loadState();
    if (!st || !st.running) return;

    const ok = await waitForCards();
    const cards = getCards();
    const parsed = cards.map(parseCard).filter(Boolean);
    mergeItems(st, parsed);
    st.pagesDone = (st.pagesDone || 0) + 1;
    // Скільки сторінок насправді: «1/15» при чотирьох сторінках видачі — неправда.
    // Тримаємо найбільшу побачену підказку, обрізану стелею обходу.
    const hint = totalPagesHint();
    if (hint > 0) st.totalPages = Math.min(Math.max(st.totalPages || 0, hint), MAX_PAGES);
    saveState(st);
    renderBar();

    const cur = currentOffset();
    let next = offsetsOnPage().filter((o) => o > cur)[0];
    if (next == null) {
      const pageNo = Math.floor(cur / PAGE_SIZE) + 1;
      if (totalPagesHint() > pageNo || cards.length >= PAGE_SIZE) next = cur + PAGE_SIZE;
    }

    const done = !ok || next == null || st.pagesDone >= MAX_PAGES || parsed.length === 0;
    if (done) {
      st.running = false;
      saveState(st);
      renderBar();
      showResults();
      return;
    }

    await sleep(500 + Math.random() * 700);
    st = loadState();
    if (!st || !st.running) { renderBar(); return; }   // натиснули «Зупинити»
    location.assign(urlForOffset(next));
  }

  /* ---- обхід через fetch: вкладка лишається на місці ---- */

  const FETCH_PARALLEL = 3;      // одночасних запитів; це все одно легше за 15 повних завантажень
  const FETCH_TRIES = 3;         // невдалий запит раніше мовчки з'їдав цілу сторінку
  const SWEEPS = 2;              // див. коментар нижче

  async function fetchDeferredState(url) {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    // DOMParser не виконує скриптів і не тягне підресурси — це просто розбір тексту.
    return deferredState(new DOMParser().parseFromString(await res.text(), 'text/html'));
  }

  // Повторює запит: одна невдача раніше мовчки коштувала цілої сторінки, і в
  // підсумку це виглядало як «розширення загубило 18 варіантів».
  async function fetchStateRetry(url) {
    let last = null;
    for (let i = 0; i < FETCH_TRIES; i++) {
      try {
        const s = await fetchDeferredState(url);
        if (s) return s;
        last = new Error('порожня відповідь');
      } catch (e) { last = e; }
      if (i < FETCH_TRIES - 1) await sleep(700 * (i + 1) + Math.random() * 500);
    }
    throw last || new Error('fetch failed');
  }

  // true — відпрацював (або його зупинили); false — JSON не дався, і потрібен
  // відкат на обхід із перезавантаженнями. false буває ЛИШЕ доти, доки нічого не
  // зібрано: далі доводимо до кінця тим, що вдалось отримати.
  async function collectViaFetch(id) {
    // Адресу запам'ятовуємо на старті: поки йде збір, у цій вкладці можуть
    // відкрити житло, і location показуватиме вже не пошук.
    const page = firstPageUrl();
    const base = urlBase();

    // Перелік сторінок беремо свіжим запитом, а НЕ з <script data-deferred-state>
    // у DOM: той лежить там від завантаження документа. Прийшли в пошук із
    // головної — там дані головної, без житла й курсорів; змінили фільтри — там
    // курсори старого пошуку, тобто інша кількість сторінок.
    const s0 = await fetchStateRetry(page);
    const first = jsonItems(s0, base);
    if (!first) return false;

    const cursors = cursorsFrom(s0).slice(0, MAX_PAGES);
    const urls = cursors.length ? cursors.map((c) => urlForCursor(c, page)) : [page];

    // Видача Airbnb НЕ стабільна: той самий курсор, запитаний двічі поспіль,
    // повертає різні добірки (заміряно: 4 запити однієї сторінки дали 24
    // унікальні позиції замість 18). Тому проходимо список кілька разів і
    // зливаємо — інакше частина житла не трапляється взагалі.
    const tasks = [];
    for (let i = 0; i < SWEEPS; i++) tasks.push(...urls);
    tasks.shift();                                     // першу сторінку вже маємо

    const st = runState(id);
    if (!st) return true;                              // встигли натиснути «Зупинити»
    mergeItems(st, first);
    st.pagesDone = 1;
    st.totalPages = tasks.length + 1;
    st.failed = 0;
    saveState(st);
    renderBar();

    let next = 0;
    const worker = async () => {
      for (;;) {
        const k = next++;
        if (k >= tasks.length || !runState(id)) return;

        let items = null;
        try {
          items = jsonItems(await fetchStateRetry(tasks[k]), base);
        } catch (e) {
          console.warn('[abps] page request failed:', e && e.message);
        }

        const now = runState(id);                       // між читанням і записом немає await
        if (!now) return;
        if (items) mergeItems(now, items);
        else now.failed = (now.failed || 0) + 1;        // мовчки більше не втрачаємо
        now.pagesDone = (now.pagesDone || 0) + 1;
        saveState(now);
        renderBar();
        await sleep(180 + Math.random() * 220);
      }
    };
    await Promise.all(
      Array.from({ length: Math.max(1, Math.min(FETCH_PARALLEL, tasks.length)) }, worker));

    const fin = runState(id);                           // null — stop() уже показав список
    if (fin) { fin.running = false; saveState(fin); }
    renderBar();
    if (fin && loadState()) showResults();              // лише якщо ми досі на цьому пошуку
    return true;
  }

  async function start() {
    const id = Date.now();
    saveState({ running: true, mode: 'fetch', pagesDone: 0, items: [],
                key: searchKey(), startedAt: id });
    renderBar();

    let ok = false;
    try { ok = await collectViaFetch(id); } catch (e) { console.warn('[abps] fetch crawl failed:', e); }
    if (ok) return;

    // Відкат перезавантажує вкладку, тож він доречний, лише якщо збір не зупинили
    // й людина досі на тому самому пошуку.
    const st = runState(id);
    if (!st) return;
    if (!isSearchPage() || st.key !== searchKey()) { st.running = false; saveState(st); return; }

    // JSON не дався (змінилась схема, інша розмітка) — повертаємось до перевіреного
    // обходу з перезавантаженнями, щоб не втратити результат.
    console.info('[abps] falling back to the reload crawl');
    saveState({ running: true, mode: 'nav', pagesDone: 0, items: [],
                key: st.key, startedAt: id });
    renderBar();
    location.assign(urlForOffset(0));
  }

  function stop() {
    const st = loadState();
    if (st) { st.running = false; saveState(st); }
    renderBar();
    if (st && st.items.length) showResults();          // порожній список показувати нема сенсу
  }

  /* ---------------- оформлення ---------------- */

  const CSS = `
    :host {
      all: initial;
      --brand: #FF385C;
      --brand-press: #D93B4E;
      --bg: #FFFFFF;
      --panel: #FFFFFF;
      --line: #DDDDDD;
      --text: #222222;
      --muted: #717171;
      --hover: #F7F7F7;
      --track: #EBEBEB;
      --scrim: rgba(0,0,0,.45);
      --shadow: 0 6px 20px rgba(0,0,0,.18);
      --panel-shadow: 0 12px 48px rgba(0,0,0,.28);
    }
    @media (prefers-color-scheme: dark) {
      :host {
        --brand: #FF5A78;
        --brand-press: #E8425F;
        --bg: #191919;
        --panel: #1E1E20;
        --line: #35383D;
        --text: #F2F2F2;
        --muted: #9EA3AB;
        --hover: #26272B;
        --track: #303237;
        --scrim: rgba(0,0,0,.66);
        --shadow: 0 6px 20px rgba(0,0,0,.55);
        --panel-shadow: 0 12px 48px rgba(0,0,0,.7);
      }
    }
    * { box-sizing: border-box; margin: 0;
        font-family: Circular, -apple-system, "Segoe UI", Roboto, system-ui, sans-serif; }
    button, select, a { touch-action: manipulation; }
    .num { font-variant-numeric: tabular-nums; }

    /* ---- кнопка в шапці ---- */
    .bar { display: inline-flex; align-items: center; gap: 8px; z-index: 2147483000; }
    .bar.floating { position: fixed; }
    button {
      all: unset; cursor: pointer; box-sizing: border-box;
      display: inline-flex; align-items: center; gap: 7px;
      height: 40px; padding: 0 16px; border-radius: 22px;
      font-size: 14px; font-weight: 600; line-height: 1; white-space: nowrap;
    }
    .primary { background: var(--brand); color: #FFFFFF; }
    .ghost { background: var(--bg); color: var(--text); border: 1px solid var(--line); }
    button:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    /* На сенсорному екрані :hover «залипає» після тапу — вмикаємо лише для миші. */
    @media (hover: hover) {
      .primary:hover { background: var(--brand-press); }
      .ghost:hover { border-color: var(--text); }
    }
    .bar.floating button { box-shadow: var(--shadow); }
    /* Смуга заповнення просто в кнопці — прогрес видно, а зайвих чисел немає. */
    .primary.busy { position: relative; overflow: hidden; }
    .fill { position: absolute; left: 0; bottom: 0; height: 3px; width: 100%;
            background: rgba(255,255,255,.85); transform-origin: left;
            transform: scaleX(0); transition: transform .35s ease; }
    .busy .dot, .busy .label { position: relative; z-index: 1; }
    @media (prefers-reduced-motion: reduce) { .fill { transition: none; } }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor;
           animation: pulse 1.1s ease-in-out infinite; }
    @keyframes pulse { 0%,100% { opacity: .35 } 50% { opacity: 1 } }
    @media (prefers-reduced-motion: reduce) { .dot { animation: none } }

    /* ---- вікно результатів ---- */
    .wrap { position: fixed; inset: 0; z-index: 2147483001; background: var(--scrim);
            display: flex; justify-content: center; align-items: flex-start;
            padding: 40px 16px; overflow: auto; }
    .panel { width: min(920px, 100%); background: var(--panel); color: var(--text);
             border: 1px solid var(--line); border-radius: 16px; overflow: hidden;
             box-shadow: var(--panel-shadow); position: relative; }

    /* «Закрити» винесене з потоку: коли керування в шапці переноситься на другий
       рядок, кнопка закриття не має їхати разом із ним. Праворуч зарезервовано
       місце, щоб решта під неї не залазила. */
    header { display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
             padding: 16px 24px; padding-right: 108px;
             border-bottom: 1px solid var(--line); }
    h1 { font-size: 16px; font-weight: 700; }
    .tools { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .count { font-size: 13px; color: var(--muted); }
    .spacer { flex: 1 }
    header button { height: 34px; padding: 0 14px; font-size: 13px; }
    select {
      all: unset; cursor: pointer; box-sizing: border-box; height: 34px; padding: 0 12px;
      border: 1px solid var(--line); border-radius: 22px; color: var(--text);
      background: var(--bg); font-size: 13px; font-weight: 600;
    }
    @media (hover: hover) { select:hover { border-color: var(--text); } }
    select:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    .close { position: absolute; top: 13px; right: 14px; z-index: 2;
             color: var(--muted); border-color: transparent; background: var(--panel); }

    /* dvh, а не vh: на мобільному панель URL ховається й vh «бреше» на її висоту. */
    ol { list-style: none; padding: 0; max-height: calc(100vh - 180px);
         max-height: calc(100dvh - 180px); overflow: auto; }
    li { display: grid; grid-template-columns: 20px 88px 1fr auto; gap: 16px; align-items: center;
         padding: 14px 24px; border-bottom: 1px solid var(--line); }
    li:last-child { border-bottom: none }
    @media (hover: hover) { li:hover { background: var(--hover); } }
    img { width: 88px; height: 66px; object-fit: cover; border-radius: 10px;
          background: var(--track); display: block; }
    a.t { color: var(--text); text-decoration: none; font-size: 15px; font-weight: 600; }
    @media (hover: hover) { a.t:hover { text-decoration: underline; } }
    .meta { font-size: 13px; color: var(--muted); margin-top: 3px; }
    .tag { display: inline-block; margin-left: 8px; padding: 2px 8px; border-radius: 10px;
           background: var(--brand); color: #fff; font-size: 11px; font-weight: 700; }
    .price { text-align: right; min-width: 132px; }
    .big { font-size: 17px; font-weight: 700; }
    .sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
    .dates { color: var(--text); }
    /* Кожен рядок — окрема сітка, тож ширину тримаємо сталою, щоб смужки цін збігались. */
    .wide .price { min-width: 156px; }
    .big small { font-size: 12px; font-weight: 400; color: var(--muted); }
    .track { height: 3px; background: var(--track); border-radius: 2px; margin-top: 8px; overflow: hidden; }
    .track i { display: block; height: 100%; background: var(--brand); }
    .empty { padding: 48px 24px; text-align: center; color: var(--muted); font-size: 14px; line-height: 1.6; }

    /* ---- вибір для порівняння ---- */
    li { position: relative; }
    .pick { flex: none; width: 20px; height: 20px; margin: 0; accent-color: var(--brand); cursor: pointer; }
    li.chosen { background: color-mix(in srgb, var(--brand) 7%, transparent); }
    .cmp-hint { font-size: 12px; color: var(--muted); }

    /* ---- таблиця порівняння ---- */
    /* table-layout: fixed — колонки рахуються з першого рядка, а не з вмісту.
       Інакше поява довгої назви в одному режимі змінює ширину всіх колонок. */
    .cmp { width: 100%; border-collapse: collapse; font-size: 13px; table-layout: fixed; }
    .cmp th, .cmp td { padding: 9px 12px; text-align: left; vertical-align: top;
                       border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
    .cmp thead th:first-child { width: 148px; }
    .cmp thead th { position: sticky; top: 0; background: var(--panel); z-index: 1;
                    font-size: 12px; font-weight: 700; }
    .cmp thead th img { width: 100%; max-width: 120px; height: 60px; object-fit: cover;
                        border-radius: 8px; margin-bottom: 6px; }
    /* «Зовнішні камери відеоспостереження на території помешкання» розганяло
       рядок на три лінії. Обрізаємо до двох, повний текст лишається в title. */
    .cmp .rowhead { width: 148px; color: var(--muted); font-weight: 600; }
    .cmp .rowhead span { display: -webkit-box; -webkit-line-clamp: 2;
                         -webkit-box-orient: vertical; overflow: hidden; }

    /* Перемикання показу — класом на таблиці, без перемальовки: сторінка не стрибає. */
    .cmp.diffonly .am:not(.am-diff) { display: none; }
    .cmp .nodiff { display: none; }
    .cmp.diffonly .nodiff { display: table-row; }

    .seg { display: inline-flex; border: 1px solid var(--line); border-radius: 22px;
           overflow: hidden; flex: none; }
    .seg button { height: 34px; padding: 0 12px; border-radius: 0;
                  background: transparent; color: var(--muted); font-size: 13px; }
    .seg button.on { background: var(--brand); color: #FFFFFF; }
    @media (hover: hover) { .seg button:not(.on):hover { color: var(--text); } }
    .cmp .grp td { background: var(--hover); font-weight: 700; color: var(--text);
                   font-size: 12px; text-transform: uppercase; letter-spacing: .05em; }
    .cmp .yes { color: #17803D; font-weight: 700; }
    .cmp .no  { color: var(--muted); }
    @media (prefers-color-scheme: dark) { .cmp .yes { color: #4ADE80; } }
    .cmp .best { color: var(--brand); font-weight: 700; }
    /* scrollbar-gutter резервує місце під смугу прокрутки завжди. Без цього її
       поява при перемиканні звужувала таблицю й зсувала весь вміст убік. */
    .cmp-scroll { overflow: auto; scrollbar-gutter: stable;
                  max-height: calc(100vh - 170px); max-height: calc(100dvh - 170px); }
    .badge { display: inline-block; margin-right: 5px; padding: 1px 7px; border-radius: 9px;
             background: var(--brand); color: #fff; font-size: 10px; font-weight: 700; }
    .badge.plain { background: var(--track); color: var(--muted); }

    @media (max-width: 560px) {
      .cmp .rowhead, .cmp thead th:first-child { width: 96px; }
      .cmp th, .cmp td { padding: 8px 8px; font-size: 12px; }
      /* Кнопка вужча, але не нижча: 44px — це зона дотику, її не чіпаємо. */
      .bar.floating button { padding: 0 14px; font-size: 13px; }
      .wrap { padding: 8px; }
      .panel { border-radius: 12px; }
      header { padding: 12px 14px; padding-right: 92px; gap: 8px; }
      .close { top: 9px; right: 10px; }
      .spacer { display: none; }          /* на вузькому екрані керування переноситься само */
      li { grid-template-columns: 20px 64px 1fr; gap: 10px; padding: 12px 14px; }
      img { width: 64px; height: 50px; }
      .price, .wide .price { grid-column: 3; text-align: left; min-width: 0; }
      ol { max-height: calc(100dvh - 130px); }
    }
    /* Палець — не курсор: мінімальна зона дотику 44px. */
    @media (pointer: coarse) {
      button, select { height: 44px; }
      header button, header select { height: 40px; }
    }
  `;

  function host(id) {
    let h = document.getElementById(id);
    if (h && h.shadowRoot) return h;
    h = document.createElement('div');
    h.id = id;
    document.documentElement.appendChild(h);
    const root = h.attachShadow({ mode: 'open' });
    // adoptedStyleSheets не залежить від CSP сторінки; <style> лишаємо як відкат.
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      root.adoptedStyleSheets = [sheet];
    } catch {
      const style = document.createElement('style');
      style.textContent = CSS;
      root.appendChild(style);
    }
    return h;
  }

  /* ---- розміщення: між лого Airbnb і полем пошуку ---- */

  function logoRect() {
    const logo =
      document.querySelector('a[aria-label*="Airbnb" i]') ||
      document.querySelector('header a[href="/"]') ||
      document.querySelector('a[data-testid*="logo" i]');
    if (!logo) return null;
    const r = logo.getBoundingClientRect();
    if (r.width < 20 || r.top > 200) return null;
    return r;
  }

  function searchLeftEdge() {
    const s =
      document.querySelector('[data-testid="little-search"]') ||
      document.querySelector('form[role="search"]') ||
      document.querySelector('header form');
    if (!s) return null;
    const r = s.getBoundingClientRect();
    return r.width > 0 ? r.left : null;
  }

  // Ширина, під яку приймається рішення «вміщається біля лого». Саме ФІКСОВАНА,
  // а не поточна: кнопка вужча під час збору, і якби міряли по факту, панель
  // стрибала б від лого до кута й назад просто через зміну стану.
  const BAR_RESERVE = 260;

  // На телефоні вздовж нижнього краю лежить меню Airbnb (65px), а над ним по центру —
  // пілюля «Мапа» (до 127px). Стаємо вище за обох: «Сортувати за ціною» ширше за
  // англійський підпис і на вузькому екрані зачепило б пілюлю.
  const PHONE = '(max-width: 743px)';     // ширше меню в Airbnb немає
  const PHONE_BOTTOM = 135;

  // Позиціонуємо кнопку відносно лого, НЕ вставляючи вузол у DOM Airbnb:
  // React перемальовує свою шапку і чужі елементи звідти вилітають.
  function place(bar) {
    bar.classList.add('floating');
    const lr = logoRect();
    const h = bar.offsetHeight || 40;
    if (lr) {
      const left = lr.right + 16;
      const edge = searchLeftEdge();
      const room = (edge == null ? window.innerWidth - 20 : edge - 16);
      if (left + BAR_RESERVE <= room) {
        bar.style.left = Math.round(left) + 'px';
        bar.style.right = 'auto';
        bar.style.bottom = 'auto';
        bar.style.top = Math.round(lr.top + lr.height / 2 - h / 2) + 'px';
        return;
      }
    }
    // Місця біля лого немає. Раніше тут був правий верхній кут — і кнопка сідала
    // просто на мапу, яку користувач крутить. Лівий нижній вільний: пілюля «Мапа»
    // в Airbnb по центру, зум мапи — праворуч.
    bar.style.left = '20px';
    bar.style.right = 'auto';
    bar.style.top = 'auto';
    const gap = matchMedia(PHONE).matches ? PHONE_BOTTOM : 20;
    bar.style.bottom = 'calc(' + gap + 'px + env(safe-area-inset-bottom, 0px))';
  }

  let watching = false;
  function watchLayout() {
    if (watching) return;
    watching = true;
    let queued = false;
    const relayout = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        const h = document.getElementById('abps-bar');
        const bar = h && h.shadowRoot && h.shadowRoot.querySelector('.bar');
        if (bar) place(bar);
      });
    };
    window.addEventListener('resize', relayout, { passive: true });
    window.addEventListener('scroll', relayout, { passive: true });  // шапка стискається при прокрутці
  }

  /* ---- панель із кнопкою / прогресом ---- */

  // Пішли з пошуку без завантаження сторінки — прибираємо за собою.
  function hideUi() {
    if (dismissCompare) dismissCompare();
    if (dismissResults) dismissResults();
    for (const id of ['abps-bar', 'abps-modal', 'abps-compare']) {
      const h = document.getElementById(id);
      if (h) h.remove();
    }
  }

  let staleAt = Infinity;        // коли показана на кнопці кількість застаріє

  function renderBar() {
    if (!isSearchPage()) { hideUi(); return; }
    const h = host('abps-bar');
    const root = h.shadowRoot;
    const old = root.querySelector('.bar');
    if (old) old.remove();

    const st = loadState();
    staleAt = st && !st.running && st.startedAt ? st.startedAt + STALE_AFTER : Infinity;
    const bar = document.createElement('div');
    bar.className = 'bar';

    if (st && st.running) {
      const btn = document.createElement('button');
      btn.className = 'primary busy';
      // Скільки лишилось — показуємо смугою, а не номерами сторінок: користувачу
      // байдуже, що всередині сторінки й запити, йому треба бачити рух.
      const fill = document.createElement('i');
      fill.className = 'fill';
      const done = (st.pagesDone || 0) / (st.totalPages > 0 ? st.totalPages : 1);
      fill.style.transform = 'scaleX(' + Math.min(1, Math.max(0, done)).toFixed(3) + ')';
      const dot = document.createElement('span');
      dot.className = 'dot';
      const txt = document.createElement('span');
      txt.className = 'label';
      txt.textContent = t('bar_progress', [String(st.items.length)]);
      btn.append(fill, dot, txt);
      btn.title = t('bar_stop_title');
      btn.addEventListener('click', stop);
      bar.appendChild(btn);
    } else if (st && st.items && st.items.length) {
      // Кнопка ЗАВЖДИ одна. Коли їх було дві, сумарна ширина мінялася разом зі
      // станом — і рішення «вміщається біля лого» перемикалося, через що панель
      // телепортувалася від лого до кута й назад. Зібране вже є, тож головна дія
      // тепер «подивитись»; перезібрати можна зі самого списку.
      const show = document.createElement('button');
      show.className = 'primary';
      show.textContent = t('bar_list', [String(st.items.length)]);
      show.addEventListener('click', showResults);
      bar.appendChild(show);
    } else {
      const go = document.createElement('button');
      go.className = 'primary';
      go.textContent = t('bar_sort');
      go.addEventListener('click', start);
      bar.appendChild(go);
    }

    root.appendChild(bar);
    place(bar);
    watchLayout();
  }

  /* ---- список результатів ---- */

  // Рядок із числом у потрібній формі: «271 варіант», «272 варіанти», «275 варіантів».
  // Форму обирає Intl.PluralRules для мови показаних рядків: en дає one/other,
  // uk — one/few/many. В обох локалях є всі чотири закінчення, тож зайва категорія
  // просто повторює загальну форму.
  function plural(key, n) {
    let cat = 'other';
    try { cat = new Intl.PluralRules(t('lang')).select(n); } catch {}
    return t(key + '_' + cat, [String(n)]);
  }

  function nightsLabel(n) {
    return n ? plural('nights', n) : '';
  }

  // «1–6 січ.», «26 лют. – 3 бер.» — без року, як на картках самого Airbnb.
  let dayFmt = null;
  function datesLabel(p) {
    try {
      dayFmt = dayFmt || new Intl.DateTimeFormat(t('lang'),
        { day: 'numeric', month: 'short', timeZone: 'UTC' });
      const a = new Date(p.checkIn), b = new Date(p.checkOut);     // дата без часу — це UTC
      // Через Новий рік formatRange сам дописує обидва роки — у колонку це не влазить.
      return a.getUTCFullYear() === b.getUTCFullYear()
        ? dayFmt.formatRange(a, b)
        : dayFmt.format(a) + ' – ' + dayFmt.format(b);
    } catch { return p.checkIn + ' – ' + p.checkOut; }
  }

  // Чи мають варіанти власні дати, а не ті, що в пошуку. При точних датах вони в
  // усіх однакові й людині відомі — у кожному рядку то був би шум.
  function hasOwnDates(items) {
    const q = new Map(urlBase().carry);
    return items.some((i) => {
      const p = periodOf(i.url);
      return p && (p.checkIn !== q.get('check_in') || p.checkOut !== q.get('check_out'));
    });
  }

  // Airbnb округлює ціну ВГОРУ: 13877.22 показує як 13 878, 9452.4 — як 9 453
  // (перевірено на 54 позиціях, Math.ceil збігся з карткою всюди). Округлення до
  // найближчого давало «мінус один» майже на кожній другій позиції, і людина
  // бачила в розширенні 223 там, де на сайті 224.
  function fmt(n, cur) {
    if (n == null) return '—';
    const v = n < 10 ? n.toFixed(1)
                     : Math.ceil(n - 0.001).toLocaleString(uiLang());
    return (cur || '') + v;
  }

  // «5 хвилин тому» без власних форм множини. Мова — тих рядків, які справді
  // показані (t('lang')), а не браузера: у польському Firefox інтерфейс англійський,
  // і виходило «280 stays from your search · 1 minutę temu».
  function ago(ms) {
    const min = Math.max(1, Math.round(ms / 60000));
    const hours = min >= 60;
    const n = hours ? Math.round(min / 60) : min;
    try {
      return new Intl.RelativeTimeFormat(t('lang'), { numeric: 'auto' })
        .format(-n, hours ? 'hour' : 'minute');
    } catch { return n + (hours ? ' h' : ' min'); }
  }

  // За що ця сума: за місяць, за відому кількість ночей чи просто за весь період.
  function sumFor(it) {
    if (it.monthly) return t('per_month');
    return it.nights ? t('for_nights', [nightsLabel(it.nights)]) : t('whole_stay');
  }

  function sortKey(it, mode) {
    if (mode === 'nightly') return it.nightly ?? it.total ?? Infinity;
    if (mode === 'rating') return it.rating == null ? -Infinity : it.rating;
    return it.total ?? it.nightly ?? Infinity;
  }

  /* ---------------- порівняння вибраних ---------------- */

  const MAX_COMPARE = 4;         // більше не влазить у таблицю й дратує Airbnb запитами
  const chosen = new Set();      // id, позначені для порівняння
  const detailsCache = new Map();

  async function detailsFor(id) {
    if (detailsCache.has(id)) return detailsCache.get(id);
    let d = null;
    try { d = await fetchDetails(id, urlBase()); } catch {}
    detailsCache.set(id, d);
    return d;
  }

  // Рядок таблиці: заголовок ліворуч, по клітинці на кожне житло.
  function cmpRow(label, cells, cls) {
    const tr = document.createElement('tr');
    const th = document.createElement('td');
    th.className = 'rowhead';
    const inner = document.createElement('span');   // обгортка потрібна для обрізання
    inner.textContent = label;
    if (label) th.title = label;                    // повна назва — у підказці
    th.appendChild(inner);
    tr.appendChild(th);
    for (const c of cells) {
      const td = document.createElement('td');
      if (typeof c === 'string' || typeof c === 'number') td.textContent = String(c);
      else if (c) td.appendChild(c);
      if (cls) td.className = cls;
      tr.appendChild(td);
    }
    return tr;
  }

  function cmpGroup(title, span) {
    const tr = document.createElement('tr');
    tr.className = 'grp';
    const td = document.createElement('td');
    td.colSpan = span;
    td.textContent = title;
    tr.appendChild(td);
    return tr;
  }

  function markBest(tr, values, lowerIsBetter) {
    const nums = values.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null));
    const real = nums.filter((n) => n != null);
    if (real.length < 2) return;
    const best = lowerIsBetter ? Math.min(...real) : Math.max(...real);
    if (real.every((n) => n === best)) return;      // усі однакові — виділяти нічого
    nums.forEach((n, i) => {
      if (n === best) tr.children[i + 1].classList.add('best');
    });
  }

  let dismissCompare = null;   // закриває порівняння і знімає його слухач Escape

  function showCompare(items) {
    const picked = items.filter((i) => chosen.has(i.id)).slice(0, MAX_COMPARE);
    if (picked.length < 2) return;

    const h = host('abps-compare');
    const root = h.shadowRoot;
    const old = root.querySelector('.wrap');
    if (old) old.remove();

    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    const panel = document.createElement('div');
    panel.className = 'panel';

    const head = document.createElement('header');
    const h1 = document.createElement('h1');
    h1.textContent = t('cmp_title');
    const spacer = document.createElement('span');
    spacer.className = 'spacer';

    // Не кнопка-перемикач, а перемикач із двох положень: видно і що показано
    // зараз, і що буде, якщо натиснути. Кнопка «Тільки відмінності» цього не
    // розрізняла — з неї не зрозуміло, це поточний стан чи дія.
    let onlyDiff = true;
    const seg = document.createElement('div');
    seg.className = 'seg';
    const bDiff = document.createElement('button');
    const bAll = document.createElement('button');
    seg.append(bDiff, bAll);
    const close = document.createElement('button');
    close.className = 'ghost close';
    close.textContent = t('btn_close');

    const onEsc = (e) => { if (e.key === 'Escape') bye(); };
    function bye() {
      wrap.remove();
      document.removeEventListener('keydown', onEsc);
      if (dismissCompare === bye) dismissCompare = null;
    }
    dismissCompare = bye;
    close.addEventListener('click', bye);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) bye(); });
    document.addEventListener('keydown', onEsc);

    head.append(h1, spacer, seg, close);
    const body = document.createElement('div');
    body.className = 'cmp-scroll';
    const note = document.createElement('div');
    note.className = 'empty';
    note.textContent = t('cmp_loading');
    body.appendChild(note);
    panel.append(head, body);
    wrap.appendChild(panel);
    root.appendChild(wrap);

    Promise.all(picked.map((i) => detailsFor(i.id))).then((details) => {
      const render = () => {
        body.textContent = '';
        const table = document.createElement('table');
        table.className = 'cmp';
        const span = picked.length + 1;

        const thead = document.createElement('thead');
        const hr = document.createElement('tr');
        hr.appendChild(document.createElement('th'));
        picked.forEach((it) => {
          const th = document.createElement('th');
          if (it.image) {
            const im = document.createElement('img');
            im.src = it.image; im.alt = ''; im.loading = 'lazy';
            th.appendChild(im);
          }
          const a = document.createElement('a');
          a.className = 't'; a.href = it.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
          a.textContent = it.title || t('listing_fallback', [it.id]);
          th.appendChild(a);
          hr.appendChild(th);
        });
        thead.appendChild(hr);
        table.appendChild(thead);

        const tb = document.createElement('tbody');

        /* ---- ціна й оцінка ---- */
        tb.appendChild(cmpGroup(t('cmp_price'), span));
        if (hasOwnDates(items)) {                      // ціни за різні дати — кажемо, за які
          tb.appendChild(cmpRow(t('cmp_dates'), picked.map((i) => {
            const p = periodOf(i.url);
            return [p && datesLabel(p), nightsLabel(i.nights)].filter(Boolean).join(' · ') || '—';
          })));
        }
        const totals = picked.map((i) => i.total ?? null);
        const months = picked.filter((i) => i.monthly).length;
        const allMonths = months === picked.length;
        const rTotal = cmpRow(t(allMonths ? 'mode_monthly' : 'mode_total'), picked.map((i) =>
          fmt(i.total, i.currency) + (i.monthly && !allMonths ? ' ' + sumFor(i) : '')));
        if (!months || allMonths) markBest(rTotal, totals, true);   // місячну з повною не рівняємо
        tb.appendChild(rTotal);

        const nightlies = picked.map((i) => i.nightly ?? null);
        const rNight = cmpRow(t('mode_nightly'), picked.map((i) => fmt(i.nightly, i.currency)));
        markBest(rNight, nightlies, true);
        tb.appendChild(rNight);

        const rates = picked.map((i) => i.rating ?? null);
        const rRate = cmpRow(t('cmp_rating'), picked.map((i) =>
          i.rating == null ? '—' : '★ ' + i.rating + (i.reviews ? ' (' + i.reviews + ')' : '')));
        markBest(rRate, rates, false);
        tb.appendChild(rRate);

        /* ---- хост ---- */
        tb.appendChild(cmpGroup(t('cmp_host'), span));
        tb.appendChild(cmpRow(t('cmp_who'), details.map((d) => {
          if (!d) return t('cmp_failed');
          const box = document.createElement('div');
          const nm = document.createElement('div');
          nm.textContent = d.host.name || '—';
          box.appendChild(nm);
          const tags = document.createElement('div');
          tags.style.marginTop = '4px';
          if (d.host.superhost) {
            const b = document.createElement('span');
            b.className = 'badge'; b.textContent = t('cmp_superhost'); tags.appendChild(b);
          }
          if (d.host.verified) {
            const b = document.createElement('span');
            b.className = 'badge plain'; b.textContent = t('cmp_verified'); tags.appendChild(b);
          }
          box.appendChild(tags);
          return box;
        })));

        const hostRates = details.map((d) => (d && d.host.rating) ?? null);
        const rHost = cmpRow(t('cmp_rating'), details.map((d) =>
          d && d.host.rating != null
            ? '★ ' + d.host.rating + (d.host.reviews ? ' · ' + plural('cmp_reviews', d.host.reviews) : '')
            : '—'));
        markBest(rHost, hostRates, false);
        tb.appendChild(rHost);

        const yrs = details.map((d) => (d && d.host.years) ?? null);
        const rYrs = cmpRow(t('cmp_experience'), details.map((d) =>
          !d || d.host.years == null ? '—'
            : d.host.years ? plural('cmp_years', d.host.years) : t('cmp_under_year')));
        markBest(rYrs, yrs, false);
        tb.appendChild(rYrs);

        tb.appendChild(cmpRow(t('cmp_reply'), details.map((d) => {
          if (!d) return '—';
          return [d.host.replyRate, d.host.replyTime].filter(Boolean).join(' · ') || '—';
        })));

        /* ---- зручності ---- */
        tb.appendChild(cmpGroup(t('cmp_amenities'), span));

        // Три різні стани, і плутати їх не можна:
        //   true      — є
        //   false     — Airbnb явно позначив, що НЕМАЄ (перекреслено на сторінці)
        //   undefined — у списку взагалі не згадано
        const hasMap = details.map((d) => {
          const m = new Map();
          for (const a of (d ? d.amenities : [])) m.set(a.title, a.has);
          return m;
        });
        const groupOf = new Map();
        const names = [];
        for (const d of details) {
          for (const a of (d ? d.amenities : [])) {
            if (!groupOf.has(a.title)) { groupOf.set(a.title, a.group || ''); names.push(a.title); }
          }
        }
        // Ранжуємо за значущістю, а не за абеткою: інакше нагору лізуть «Dove body
        // soap» і «Inna shampoo», а кухня з пральною машиною тонуть унизу.
        //   1) явне «немає» від Airbnb — найсильніший сигнал, він неспроста;
        //   2) далі те, що є в більшості: «є у двох із трьох» — це справжня
        //      відмінність, а «є в одного» найчастіше просто докладніший список.
        const weight = (n) => {
          const vals = hasMap.map((m) => m.get(n));
          const explicitNo = vals.some((v) => v === false) ? 1000 : 0;
          return explicitNo + vals.filter((v) => v === true).length;
        };
        names.sort((a, b) =>
          weight(b) - weight(a) ||
          (groupOf.get(a) || '').localeCompare(groupOf.get(b) || '', uiLang()) ||
          a.localeCompare(b, uiLang()));

        const counts = details.map((d) => (d ? d.amenities.filter((a) => a.has).length : null));
        const rCount = cmpRow('Σ', counts.map((c) => (c == null ? '—' : String(c))));
        markBest(rCount, counts, false);
        tb.appendChild(rCount);

        // Цікаво лише те, що бодай у когось є і при цьому не в усіх однаково.
        const differing = names.filter((n) => {
          const vals = hasMap.map((m) => m.get(n));
          return vals.some((v) => v === true) && new Set(vals).size > 1;
        });
        const isDiff = new Set(differing);

        if (!differing.length) {
          const none = cmpRow('', [t('cmp_no_diff')].concat(new Array(picked.length - 1).fill('')));
          none.className = 'nodiff';
          tb.appendChild(none);
        }
        // Малюємо ВСІ рядки один раз, а перемикач лише ховає зайві класом на
        // таблиці. Раніше перемальовувалось усе — і сторінка стрибала так, що
        // не було видно, що саме змінилось.
        for (const n of names) {
          const marks = hasMap.map((m) => {
            const v = m.get(n);
            return v === true ? '✓' : (v === false ? '✗' : '—');
          });
          const tr = cmpRow(n, marks);
          tr.className = isDiff.has(n) ? 'am am-diff' : 'am';
          hasMap.forEach((m, i) => {
            tr.children[i + 1].className = m.get(n) === true ? 'yes' : 'no';
          });
          tb.appendChild(tr);
        }

        table.appendChild(tb);
        body.appendChild(table);

        bDiff.textContent = t('cmp_only_diff') + ' · ' + differing.length;
        bAll.textContent = t('cmp_amenities') + ' · ' + names.length;
        const applyFilter = () => {
          table.classList.toggle('diffonly', onlyDiff);
          bDiff.classList.toggle('on', onlyDiff);
          bAll.classList.toggle('on', !onlyDiff);
        };
        bDiff.addEventListener('click', () => { onlyDiff = true; applyFilter(); });
        bAll.addEventListener('click', () => { onlyDiff = false; applyFilter(); });
        applyFilter();
      };

      render();
    });
  }

  let dismissResults = null;   // закриває відкритий список і знімає його слухач Escape

  function showResults() {
    if (dismissResults) dismissResults();
    if (!isSearchPage()) return;

    const st = loadState();
    const h = host('abps-modal');
    const root = h.shadowRoot;
    const old = root.querySelector('.wrap');
    if (old) old.remove();

    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    const panel = document.createElement('div');
    panel.className = 'panel';

    const head = document.createElement('header');
    const h1 = document.createElement('h1');
    h1.textContent = t('results_title');
    const count = document.createElement('span');
    count.className = 'count';
    const spacer = document.createElement('span');
    spacer.className = 'spacer';

    // Усі ціни за місяць — тоді й режим зветься так: «За повну суму» було б неправдою.
    const allMonthly = !!(st && st.items && st.items.length) && st.items.every((i) => i.monthly);

    const sel = document.createElement('select');
    for (const [v, label] of [
      ['total', t(allMonthly ? 'mode_monthly' : 'mode_total')],
      ['nightly', t('mode_nightly')],
      ['rating', t('mode_rating')]
    ]) {
      const o = document.createElement('option');
      o.value = v; o.textContent = label;
      sel.appendChild(o);
    }

    let asc = true;
    const dir = document.createElement('button');
    dir.className = 'ghost';
    const dirLabel = () => (sel.value === 'rating'
      ? t(asc ? 'dir_better' : 'dir_worse')
      : t(asc ? 'dir_cheaper' : 'dir_pricier'));
    dir.textContent = dirLabel();
    dir.addEventListener('click', () => { asc = !asc; dir.textContent = dirLabel(); draw(); });

    const cmp = document.createElement('button');
    cmp.className = 'ghost';
    const syncCompare = () => {
      cmp.textContent = t('btn_compare', [String(chosen.size)]);
      cmp.disabled = chosen.size < 2;
      cmp.style.opacity = cmp.disabled ? '.45' : '1';
      cmp.style.cursor = cmp.disabled ? 'default' : 'pointer';
      cmp.title = cmp.disabled ? t('cmp_hint', [String(MAX_COMPARE)]) : '';
    };
    cmp.addEventListener('click', () => {
      if (chosen.size >= 2) showCompare(st ? st.items : []);
    });
    syncCompare();                 // порожній список до draw() теж має коректну кнопку

    // Перезбір переїхав сюди з плаваючої панелі — там він робив другу кнопку.
    const again = document.createElement('button');
    again.className = 'ghost';
    again.textContent = t('btn_recollect');
    again.addEventListener('click', () => { dismiss(); start(); });

    const csv = document.createElement('button');
    csv.className = 'ghost';
    csv.textContent = 'CSV';
    csv.addEventListener('click', () => exportCsv(st ? st.items : []));

    // Єдина точка закриття: раніше слухач Escape знімався лише при закритті самим
    // Escape, тож після кожного відкриття списку в документі лишався зайвий слухач.
    const onEsc = (e) => { if (e.key === 'Escape') dismiss(); };
    function dismiss() {
      wrap.remove();
      document.removeEventListener('keydown', onEsc);
      if (dismissResults === dismiss) dismissResults = null;
    }
    dismissResults = dismiss;

    const close = document.createElement('button');
    close.className = 'ghost close';
    close.textContent = t('btn_close');
    close.addEventListener('click', dismiss);

    // Керування переноситься цілою групою, а не по одній кнопці: інакше на
    // другому рядку залишається самотній «CSV».
    const tools = document.createElement('div');
    tools.className = 'tools';
    tools.append(sel, dir, cmp, again, csv);
    head.append(h1, count, spacer, tools, close);

    const list = document.createElement('ol');
    panel.append(head, list);
    wrap.appendChild(panel);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) dismiss(); });
    root.appendChild(wrap);
    document.addEventListener('keydown', onEsc);

    function draw() {
      list.textContent = '';
      const items = (st && st.items ? st.items.slice() : []);
      if (!items.length) {
        const p = document.createElement('div');
        p.className = 'empty';
        p.textContent = t('empty_state');
        list.appendChild(p);
        count.textContent = '';
        return;
      }
      const mode = sel.value;
      // Порівнюємо через <, а не відніманням: у позицій без ціни ключ дорівнює
      // Infinity, а Infinity - Infinity = NaN — і сортування ламається.
      items.sort((a, b) => {
        const x = sortKey(a, mode), y = sortKey(b, mode);
        const d = x === y ? 0 : (x < y ? -1 : 1);
        return (mode === 'rating' ? -d : d) * (asc ? 1 : -1);
      });

      // Одна кількість ночей на всіх — її місце в шапці. При «±3 дні» вона в кожного
      // своя (3, 4, 5), і тоді пишемо її в рядках.
      const stays = new Set(items.map((i) => i.nights).filter(Boolean));
      const nights = stays.size === 1 ? Array.from(stays)[0] : null;
      const mixed = stays.size > 1;
      const dated = hasOwnDates(items);
      list.classList.toggle('wide', dated || items.some((i) => i.monthly));
      // Про сторінки й запити тут не згадуємо — це внутрішня кухня. Лишається
      // тільки те, що щось не долетіло: це впливає на повноту списку.
      const failed = (st && st.failed) || 0;
      // Коли зібрано — показуємо завжди: ціни живуть недовго, і людина має
      // бачити, наскільки свіже те, що перед нею.
      const when = (st && st.startedAt) ? ' · ' + ago(Date.now() - st.startedAt) : '';
      count.textContent = plural('results_count', items.length) +
                          (nights ? ' · ' + nightsLabel(nights) : '') + when +
                          (failed ? ' · ' + t('pages_failed') : '');

      const vals = items.map((i) => sortKey(i, mode)).filter((n) => Number.isFinite(n));
      const lo = Math.min(...vals), hi = Math.max(...vals);

      items.forEach((it, idx) => {
        const li = document.createElement('li');

        const pick = document.createElement('input');
        pick.type = 'checkbox';
        pick.className = 'pick';
        pick.checked = chosen.has(it.id);
        li.classList.toggle('chosen', pick.checked);
        pick.addEventListener('change', () => {
          if (pick.checked && chosen.size >= MAX_COMPARE) {
            pick.checked = false;                  // ліміт: більше в таблицю не влазить
            return;
          }
          if (pick.checked) chosen.add(it.id); else chosen.delete(it.id);
          li.classList.toggle('chosen', pick.checked);
          syncCompare();
        });

        const im = document.createElement('img');
        im.src = it.image || '';
        im.alt = '';
        im.loading = 'lazy';

        const mid = document.createElement('div');
        const line = document.createElement('div');
        const a = document.createElement('a');
        a.className = 't'; a.href = it.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        a.textContent = it.title || t('listing_fallback', [it.id]);
        line.appendChild(a);
        if (idx === 0 && asc && mode !== 'rating') {
          const tag = document.createElement('span');
          tag.className = 'tag';
          tag.textContent = t('tag_cheapest');
          line.appendChild(tag);
        }
        const meta = document.createElement('div');
        meta.className = 'meta';
        const bits = [];
        if (it.rating != null) bits.push('★ ' + it.rating + (it.reviews ? ' (' + it.reviews + ')' : ''));
        if (it.subtitle) bits.push(it.subtitle);
        meta.textContent = bits.join(' · ');
        mid.append(line, meta);

        const pr = document.createElement('div');
        pr.className = 'price';
        const big = document.createElement('div');
        big.className = 'big num';
        const sub = document.createElement('div');
        sub.className = 'sub num';

        if (mode === 'nightly') {
          big.textContent = fmt(it.nightly, it.currency);
          sub.textContent = it.total != null
            ? fmt(it.total, it.currency) + ' ' + sumFor(it)
            : t('per_night');
        } else {
          big.textContent = fmt(it.total ?? it.nightly, it.currency);
          if (it.monthly) {
            const per = document.createElement('small');
            per.textContent = ' ' + sumFor(it);
            big.append(per);
          }
          sub.textContent = it.nightly != null
            ? fmt(it.nightly, it.currency) + ' ' + t('per_night_unit') +
              (mixed && it.nights ? ' · ' + nightsLabel(it.nights) : '')
            : (it.monthly ? '' : sumFor(it));
        }

        const track = document.createElement('div');
        track.className = 'track';
        const fill = document.createElement('i');
        const v = sortKey(it, mode);
        fill.style.width = (!Number.isFinite(v) || hi === lo ? 0 : ((v - lo) / (hi - lo)) * 100) + '%';
        track.appendChild(fill);
        pr.append(big);
        const period = dated && periodOf(it.url);
        if (period) {
          const dates = document.createElement('div');
          dates.className = 'sub dates';
          dates.textContent = datesLabel(period);
          pr.append(dates);
        }
        pr.append(sub, track);

        li.append(pick, im, mid, pr);
        list.appendChild(li);
      });
      syncCompare();
    }

    sel.addEventListener('change', () => { dir.textContent = dirLabel(); draw(); });
    draw();
  }

  function exportCsv(items) {
    const rows = [['id', 'title', 'nightly', 'total', 'monthly', 'nights', 'check_in', 'check_out',
                   'currency', 'rating', 'reviews', 'url']];
    for (const i of items) {
      const p = periodOf(i.url) || {};
      // total у таблиці — завжди повна сума за поїздку, щоб рядки можна було порівнювати.
      const whole = !i.monthly ? i.total
                  : i.nightly != null ? Math.round(i.nightly * i.nights * 100) / 100 : null;
      rows.push([i.id, i.title, i.nightly ?? '', whole ?? '', (i.monthly && i.total) || '', i.nights ?? '',
                 p.checkIn ?? '', p.checkOut ?? '',
                 i.currency, i.rating ?? '', i.reviews ?? '', i.url]);
    }
    const csv = '\ufeff' + rows
      .map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(','))
      .join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'airbnb-prices.csv';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  /* ---------------- запуск ---------------- */

  console.info('[abps] content script active:', location.pathname);

  try {
    const api = (typeof browser !== 'undefined' ? browser : chrome);
    // Поп-ап кнопки питає стан і надсилає команди. Повертаємо Promise — Firefox
    // дочекається його і віддасть значення тому, хто слав повідомлення.
    api.runtime.onMessage.addListener((msg) => {
      if (!msg) return;
      const onSearch = isSearchPage();
      const s = loadState();

      if (msg.type === 'abps-state') {
        return Promise.resolve({
          onSearch,
          running: !!(s && s.running),
          pagesDone: (s && s.pagesDone) || 0,
          totalPages: (s && s.totalPages > 0) ? s.totalPages : MAX_PAGES,
          count: (s && s.items) ? s.items.length : 0,
          maxPages: MAX_PAGES
        });
      }
      if (!onSearch) return Promise.resolve(false);
      if (msg.type === 'abps-start') {
        if (!(s && s.running)) start();
        return Promise.resolve(true);
      }
      if (msg.type === 'abps-show') { showResults(); return Promise.resolve(true); }
      if (msg.type === 'abps-stop') { stop(); return Promise.resolve(true); }
    });
  } catch (e) {
    console.warn('[abps] runtime.onMessage unavailable:', e);
  }

  // Обхід через fetch живе в пам'яті сторінки й помирає разом із нею. Тож усе, що
  // не є кроком обходу з перезавантаженнями, позначаємо зупиненим ДО першого
  // малювання — інакше кнопка вічно показувала б «Збираємо ціни».
  const left = rawState();
  if (left && left.running && !(left.mode === 'nav' && isSearchPage())) {
    left.running = false;
    saveState(left);
  }

  // Стеження за адресою. Перехоплювати pushState сторінки з контент-скрипта
  // ненадійно, а порівняти рядок раз на 0,4 с нічого не коштує.
  let seenHref = null, shownKey = null, settle = 0, ticks = 0;

  function tick() {
    if (location.href !== seenHref) {
      seenHref = location.href;
      const key = isSearchPage() ? searchKey() : null;
      if (key !== shownKey) {            // прийшли в пошук, вийшли з нього чи змінили
        shownKey = key;
        settle = 10;
        renderBar();
        return;
      }
    }
    if (shownKey === null || document.hidden) return;
    if (Date.now() > staleAt) { renderBar(); return; }
    // Після переходу шапка Airbnb ще кілька секунд перебудовується — тоді
    // поправляємо позицію щоразу; далі досить раз на 1,6 с.
    if (settle > 0) settle--;
    else if (++ticks % 4) return;
    const h = document.getElementById('abps-bar');
    const bar = h && h.shadowRoot && h.shadowRoot.querySelector('.bar');
    if (bar) place(bar); else renderBar();
  }

  tick();
  setInterval(tick, 400);

  const st0 = loadState();
  if (st0 && st0.running) runStep();
})();
