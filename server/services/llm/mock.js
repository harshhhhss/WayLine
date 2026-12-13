/**
 * The deterministic suggestion adapter.
 *
 * WHAT IT IS FOR
 * Three things, all of which previously needed a real API key: running the
 * Playwright suite in CI, demonstrating the product to someone who has not
 * signed up for anything, and developing offline. `LLM_PROVIDER=mock`
 * covers all three and costs nothing.
 *
 * WHY THE PLACES ARE REAL
 * It would be easier to emit "Example Temple 1..6". They are real,
 * correctly-located landmarks instead because the mock has to exercise the
 * part of the system that matters: verification. Fake names would come back
 * `unconfirmed` every time, so a demo would show a verification score of
 * zero and a CI run would never exercise the confirmed or corrected paths -
 * which is precisely the code most worth testing.
 *
 * The coordinates are deliberately a little off in a couple of places, so
 * the `corrected` path gets exercised too.
 *
 * HONESTY
 * This is sample data and the product says so in four places: the
 * banner on the trip itself, `demoMode` on the plan response,
 * /api/health, and the startup log. config/index.js treats mock in
 * production as FATAL unless WAYLINE_DEMO_MODE is explicitly set, which
 * is the public demo declaring itself rather than slipping through.
 * It must never be mistaken for a real plan.
 */

/**
 * Curated places for cities the demo uses.
 *
 * Coordinates are from OpenStreetMap. Where a coordinate is approximate it
 * is marked, because a deliberately-wrong number with no comment is
 * indistinguishable from a mistake.
 */
const LIBRARY = {
  kyoto: [
    { name: 'Kinkaku-ji', localName: '金閣寺', category: 'Temple', lat: 35.0394, lng: 135.7292, durationMin: 75, priority: 5, estCost: 400 },
    { name: 'Fushimi Inari Taisha', localName: '伏見稲荷大社', category: 'Shrine', lat: 34.9671, lng: 135.7727, durationMin: 120, priority: 5, estCost: 0 },
    { name: 'Kiyomizu-dera', localName: '清水寺', category: 'Temple', lat: 34.9949, lng: 135.7850, durationMin: 90, priority: 5, estCost: 350 },
    { name: 'Nijo Castle', localName: '二条城', category: 'History', lat: 35.0142, lng: 135.7481, durationMin: 90, priority: 4, estCost: 700 },
    // Deliberately ~1.5 km out, so the `corrected` path is exercised.
    { name: 'Nishiki Market', localName: '錦市場', category: 'Food', lat: 35.0200, lng: 135.7760, durationMin: 60, priority: 4, estCost: 900 },
    { name: 'Ryoan-ji', localName: '龍安寺', category: 'Temple', lat: 35.0345, lng: 135.7183, durationMin: 60, priority: 3, estCost: 350 },
    { name: 'Gion', localName: '祇園', category: 'History', lat: 35.0036, lng: 135.7752, durationMin: 60, priority: 4, estCost: 0 },
    { name: 'Arashiyama Bamboo Grove', localName: '嵐山竹林', category: 'Nature', lat: 35.0170, lng: 135.6716, durationMin: 60, priority: 4, estCost: 0 },
  ],

  lisbon: [
    { name: 'Belém Tower', localName: 'Torre de Belém', category: 'History', lat: 38.6916, lng: -9.2160, durationMin: 60, priority: 5, estCost: 800 },
    { name: 'Jerónimos Monastery', localName: 'Mosteiro dos Jerónimos', category: 'History', lat: 38.6979, lng: -9.2065, durationMin: 90, priority: 5, estCost: 1000 },
    { name: 'São Jorge Castle', localName: 'Castelo de São Jorge', category: 'History', lat: 38.7139, lng: -9.1335, durationMin: 90, priority: 4, estCost: 1200 },
    { name: 'Time Out Market Lisboa', localName: 'Mercado da Ribeira', category: 'Food', lat: 38.7067, lng: -9.1459, durationMin: 75, priority: 4, estCost: 1500 },
    { name: 'Miradouro da Senhora do Monte', localName: '', category: 'Nature', lat: 38.7186, lng: -9.1333, durationMin: 30, priority: 3, estCost: 0 },
    { name: 'Museu Nacional do Azulejo', localName: '', category: 'Art & Museums', lat: 38.7249, lng: -9.1136, durationMin: 75, priority: 3, estCost: 700 },
  ],

  hallstatt: [
    { name: 'Hallstatt Skywalk', localName: 'Welterbeblick', category: 'Nature', lat: 47.5620, lng: 13.6480, durationMin: 60, priority: 5, estCost: 0 },
    { name: 'Hallstatt Salt Mine', localName: 'Salzwelten Hallstatt', category: 'History', lat: 47.5558, lng: 13.6435, durationMin: 150, priority: 5, estCost: 3400 },
    { name: 'Hallstatt Charnel House', localName: 'Beinhaus', category: 'History', lat: 47.5626, lng: 13.6494, durationMin: 30, priority: 3, estCost: 200 },
    { name: 'Hallstätter See', localName: 'Hallstätter See', category: 'Nature', lat: 47.5700, lng: 13.6500, durationMin: 60, priority: 4, estCost: 0 },
    { name: 'Marktplatz Hallstatt', localName: 'Marktplatz', category: 'History', lat: 47.5622, lng: 13.6493, durationMin: 30, priority: 3, estCost: 0 },
  ],

  jaipur: [
    { name: 'Hawa Mahal', localName: 'हवा महल', category: 'History', lat: 26.9239, lng: 75.8267, durationMin: 60, priority: 5, estCost: 200 },
    { name: 'Amber Fort', localName: 'आमेर क़िला', category: 'History', lat: 26.9855, lng: 75.8513, durationMin: 150, priority: 5, estCost: 500 },
    { name: 'City Palace, Jaipur', localName: 'सिटी पैलेस', category: 'History', lat: 26.9255, lng: 75.8236, durationMin: 90, priority: 4, estCost: 700 },
    { name: 'Jantar Mantar, Jaipur', localName: 'जंतर मंतर', category: 'History', lat: 26.9247, lng: 75.8244, durationMin: 60, priority: 4, estCost: 200 },
    { name: 'Johari Bazaar', localName: 'जौहरी बाज़ार', category: 'Shopping', lat: 26.9188, lng: 75.8265, durationMin: 60, priority: 3, estCost: 0 },
    { name: 'Nahargarh Fort', localName: 'नाहरगढ़ क़िला', category: 'Nature', lat: 26.9374, lng: 75.8153, durationMin: 90, priority: 3, estCost: 200 },
  ],

  istanbul: [
    { name: 'Hagia Sophia', localName: 'Ayasofya', category: 'History', lat: 41.0086, lng: 28.9802, durationMin: 90, priority: 5, estCost: 2400 },
    { name: 'Sultan Ahmed Mosque', localName: 'Sultanahmet Camii', category: 'History', lat: 41.0054, lng: 28.9768, durationMin: 60, priority: 5, estCost: 0 },
    { name: 'Topkapi Palace', localName: 'Topkapı Sarayı', category: 'History', lat: 41.0115, lng: 28.9834, durationMin: 120, priority: 5, estCost: 2600 },
    { name: 'Grand Bazaar', localName: 'Kapalıçarşı', category: 'Shopping', lat: 41.0108, lng: 28.9680, durationMin: 90, priority: 4, estCost: 0 },
    { name: 'Basilica Cistern', localName: 'Yerebatan Sarnıcı', category: 'History', lat: 41.0084, lng: 28.9779, durationMin: 45, priority: 4, estCost: 1800 },
    { name: 'Galata Tower', localName: 'Galata Kulesi', category: 'History', lat: 41.0256, lng: 28.9744, durationMin: 45, priority: 4, estCost: 1500 },
    { name: 'Spice Bazaar', localName: 'Mısır Çarşısı', category: 'Food', lat: 41.0165, lng: 28.9707, durationMin: 60, priority: 3, estCost: 0 },
    { name: 'Suleymaniye Mosque', localName: 'Süleymaniye Camii', category: 'History', lat: 41.0162, lng: 28.9639, durationMin: 60, priority: 3, estCost: 0 },
  ],

  rome: [
    { name: 'Colosseum', localName: 'Colosseo', category: 'History', lat: 41.8902, lng: 12.4922, durationMin: 120, priority: 5, estCost: 1600 },
    { name: 'Roman Forum', localName: 'Foro Romano', category: 'History', lat: 41.8925, lng: 12.4853, durationMin: 90, priority: 5, estCost: 1600 },
    { name: 'Pantheon', localName: 'Pantheon', category: 'History', lat: 41.8986, lng: 12.4769, durationMin: 45, priority: 5, estCost: 500 },
    { name: 'Trevi Fountain', localName: 'Fontana di Trevi', category: 'History', lat: 41.9009, lng: 12.4833, durationMin: 30, priority: 4, estCost: 0 },
    { name: 'Vatican Museums', localName: 'Musei Vaticani', category: 'Art & Museums', lat: 41.9065, lng: 12.4536, durationMin: 180, priority: 5, estCost: 2000 },
    { name: "St Peter's Basilica", localName: 'Basilica di San Pietro', category: 'History', lat: 41.9022, lng: 12.4539, durationMin: 90, priority: 4, estCost: 0 },
    { name: 'Trastevere', localName: 'Trastevere', category: 'Food', lat: 41.8893, lng: 12.4694, durationMin: 90, priority: 4, estCost: 1800 },
    { name: "Campo de' Fiori", localName: "Campo de' Fiori", category: 'Food', lat: 41.8956, lng: 12.4723, durationMin: 60, priority: 3, estCost: 0 },
  ],

  marrakesh: [
    { name: 'Jemaa el-Fnaa', localName: 'ساحة جامع الفناء', category: 'Food', lat: 31.6258, lng: -7.9891, durationMin: 90, priority: 5, estCost: 0 },
    { name: 'Koutoubia Mosque', localName: 'مسجد الكتبية', category: 'History', lat: 31.6238, lng: -7.9937, durationMin: 45, priority: 5, estCost: 0 },
    { name: 'Bahia Palace', localName: 'قصر الباهية', category: 'History', lat: 31.6216, lng: -7.9830, durationMin: 75, priority: 5, estCost: 700 },
    { name: 'Jardin Majorelle', localName: 'حديقة ماجوريل', category: 'Nature', lat: 31.6417, lng: -8.0033, durationMin: 75, priority: 4, estCost: 1500 },
    { name: 'Saadian Tombs', localName: 'قبور السعديين', category: 'History', lat: 31.6177, lng: -7.9892, durationMin: 45, priority: 3, estCost: 700 },
    { name: 'El Badi Palace', localName: 'قصر البديع', category: 'History', lat: 31.6180, lng: -7.9860, durationMin: 60, priority: 3, estCost: 700 },
    { name: 'Le Jardin Secret', localName: 'الحديقة السرية', category: 'Nature', lat: 31.6306, lng: -7.9889, durationMin: 45, priority: 3, estCost: 800 },
  ],

  hanoi: [
    { name: 'Hoan Kiem Lake', localName: 'Hồ Hoàn Kiếm', category: 'Nature', lat: 21.0287, lng: 105.8524, durationMin: 60, priority: 5, estCost: 0 },
    { name: 'Temple of Literature', localName: 'Văn Miếu', category: 'History', lat: 21.0288, lng: 105.8355, durationMin: 75, priority: 5, estCost: 300 },
    { name: 'Hanoi Old Quarter', localName: 'Phố cổ Hà Nội', category: 'Food', lat: 21.0345, lng: 105.8510, durationMin: 90, priority: 5, estCost: 0 },
    { name: 'Ho Chi Minh Mausoleum', localName: 'Lăng Chủ tịch Hồ Chí Minh', category: 'History', lat: 21.0368, lng: 105.8347, durationMin: 60, priority: 4, estCost: 0 },
    { name: 'Tran Quoc Pagoda', localName: 'Chùa Trấn Quốc', category: 'History', lat: 21.0477, lng: 105.8377, durationMin: 45, priority: 3, estCost: 0 },
    { name: 'Dong Xuan Market', localName: 'Chợ Đồng Xuân', category: 'Shopping', lat: 21.0381, lng: 105.8498, durationMin: 60, priority: 3, estCost: 0 },
    { name: 'One Pillar Pagoda', localName: 'Chùa Một Cột', category: 'History', lat: 21.0359, lng: 105.8337, durationMin: 30, priority: 3, estCost: 0 },
  ],

  reykjavik: [
    { name: 'Hallgrimskirkja', localName: 'Hallgrímskirkja', category: 'History', lat: 64.1417, lng: -21.9266, durationMin: 45, priority: 5, estCost: 700 },
    { name: 'Harpa', localName: 'Harpa', category: 'Art & Museums', lat: 64.1505, lng: -21.9327, durationMin: 45, priority: 4, estCost: 0 },
    { name: 'Sun Voyager', localName: 'Sólfar', category: 'Art & Museums', lat: 64.1475, lng: -21.9224, durationMin: 20, priority: 3, estCost: 0 },
    { name: 'Perlan', localName: 'Perlan', category: 'Nature', lat: 64.1286, lng: -21.9189, durationMin: 90, priority: 4, estCost: 3500 },
    { name: 'Laugavegur', localName: 'Laugavegur', category: 'Shopping', lat: 64.1442, lng: -21.9270, durationMin: 60, priority: 3, estCost: 0 },
    { name: 'National Museum of Iceland', localName: 'Þjóðminjasafn Íslands', category: 'Art & Museums', lat: 64.1417, lng: -21.9496, durationMin: 90, priority: 4, estCost: 2000 },
    { name: 'Reykjavik Old Harbour', localName: 'Gamla höfnin', category: 'Food', lat: 64.1512, lng: -21.9430, durationMin: 60, priority: 3, estCost: 0 },
  ],
};

/**
 * The names people actually type, mapped to one library key.
 *
 * Autocomplete commits the endonym, so the destination that reaches
 * here is as often "Roma" or "Lisboa" as "Rome" or "Lisbon". Without
 * these a user who picked the city from our own suggestion list would
 * fall through to the generic filler - the demo looking broken
 * precisely for the people who used it correctly.
 */
const ALIASES = {
  roma: 'rome',
  marrakech: 'marrakesh',
  marrakush: 'marrakesh',
  lisboa: 'lisbon',
  'ha noi': 'hanoi',
  istanbul: 'istanbul',
  'reykjavik': 'reykjavik',
  kioto: 'kyoto',
  jaypur: 'jaipur',
};

/**
 * Normalise a destination to a library key. "Kyoto, Japan" -> "kyoto".
 *
 * Diacritics are folded through NFD before the non-letter strip, so
 * "Reykjavík" becomes "reykjavik" rather than "reykjavk" - the old
 * version deleted the accented character outright and could never match
 * its own library entry.
 */
function libraryKey(destination) {
  const base = String(destination || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(',')[0]
    .replace(/[^a-z\s-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return ALIASES[base] || base;
}

/**
 * Generic filler for a destination the library does not cover.
 *
 * These have NO coordinates on purpose. The sanitizer will drop them or the
 * geocoder will report them unconfirmed, which is the honest outcome: the
 * mock genuinely does not know anything about this city, and inventing
 * plausible-looking coordinates would be the one thing this whole product
 * exists to prevent.
 */
function genericPlaces(destination, count) {
  const kinds = [
    { suffix: 'Old Town', category: 'History', durationMin: 90 },
    { suffix: 'Central Market', category: 'Food', durationMin: 60 },
    { suffix: 'Museum', category: 'Art & Museums', durationMin: 90 },
    { suffix: 'Cathedral', category: 'History', durationMin: 45 },
    { suffix: 'City Park', category: 'Nature', durationMin: 60 },
    { suffix: 'Riverside Walk', category: 'Nature', durationMin: 45 },
  ];

  return kinds.slice(0, count).map((kind, index) => ({
    name: `${destination} ${kind.suffix}`,
    localName: '',
    category: kind.category,
    lat: null,
    lng: null,
    durationMin: kind.durationMin,
    priority: 3,
    estCost: 0,
    description: `Sample suggestion for ${destination}. LLM_PROVIDER is set to mock, so this is placeholder data and was not produced by a model.`,
    servesLunch: kind.category === 'Food',
    _mockIndex: index,
  }));
}

/**
 * The mock adapter's suggest function.
 *
 * Same signature and return shape as gemini.js#suggestPlaces: raw,
 * unsanitized place objects that services/places.js then validates.
 */
export async function mockSuggest({ destination, count = 12, interests = [] } = {}) {
  const key = libraryKey(destination);
  const curated = LIBRARY[key];

  if (!curated) return genericPlaces(destination || 'This city', count);

  /*
   * Interests re-order rather than filter. Filtering a 6-item library down
   * to "Nightlife" would return nothing and make the demo look broken,
   * where re-ordering still visibly responds to the input.
   */
  const wanted = new Set(interests.map((i) => String(i).toLowerCase()));
  const scored = curated
    .map((place, index) => ({
      place,
      index,
      score: wanted.has(String(place.category).toLowerCase()) ? 0 : 1,
    }))
    .sort((a, b) => a.score - b.score || a.index - b.index);

  return scored.slice(0, count).map(({ place }) => ({
    ...place,
    estCost: place.estCost ?? 0,
    description:
      place.description ??
      `${place.name} in ${destination}. Sample data: LLM_PROVIDER is set to mock.`,
    servesLunch: place.servesLunch ?? place.category === 'Food',
  }));
}

/* ------------------------------------------------------------------ *
 * Tweaks, without a model
 * ------------------------------------------------------------------ */

/**
 * Turn a plain instruction into operations, by rule.
 *
 * WHY THIS EXISTS
 * `LLM_PROVIDER=mock` is how CI runs and how a buyer clicks around without
 * a key. If tweak-by-text were the one feature that needed a paid model to
 * demonstrate, the demo would be missing the most interesting thing in the
 * product - and CI could never test the tweak path at all.
 *
 * It is deliberately a SMALL set of patterns, and it returns a refusal for
 * anything it does not recognise rather than guessing. A rule-based parser
 * that quietly does the wrong thing is worse than one that says it did not
 * understand, and a demo that silently mangles a plan is worse than both.
 *
 * This is not pretending to be a language model. It handles the four
 * phrasings the UI itself suggests as examples, and says so otherwise.
 */
export async function mockTweak({ instruction, days = [] } = {}) {
  const text = String(instruction || '').toLowerCase().trim();

  /** Stop names currently in the plan, longest first so the match is greedy. */
  const names = days
    .flatMap((day) => (day.stops || []).filter((s) => s.type === 'stop'))
    .map((stop) => stop.name)
    .sort((a, b) => b.length - a.length);

  /**
   * Which stop the instruction is talking about.
   *
   * Two passes, and the second one refuses when it is ambiguous.
   *
   * A full-name match is unambiguous, so it wins outright. Failing that,
   * people write "drop the castle" rather than "remove Nijo Castle", so a
   * single distinctive word is allowed to identify a stop - but ONLY if
   * exactly one stop matches it. On a trip with two castles, "the castle"
   * genuinely does not say which, and quietly deleting one of them is the
   * worst available answer.
   */
  const findName = () => {
    const exact = names.find((name) => text.includes(name.toLowerCase()));
    if (exact) return exact;

    const byWord = names.filter((name) =>
      name
        .toLowerCase()
        .split(/[\s,'’-]+/)
        .some((word) => word.length > 4 && text.includes(word))
    );

    return byWord.length === 1 ? byWord[0] : null;
  };

  /* ---- remove ---- */
  if (/\b(remove|drop|delete|skip|take out|get rid of)\b/.test(text)) {
    const name = findName();
    if (!name) {
      return {
        operations: [],
        refusal: 'Name the stop to remove, exactly as it appears in the plan.',
      };
    }
    return {
      summary: `Remove ${name}.`,
      operations: [{ op: 'remove', name }],
    };
  }

  /* ---- lighten a day: drop its lowest-priority stop ---- */
  const lighter = text.match(/day\s*(\d+).*(lighter|shorter|less|easier|relaxed)/)
    || text.match(/(lighter|shorter|less|easier|relaxed).*day\s*(\d+)/);
  if (lighter) {
    const dayNumber = Number(lighter[1] && /\d/.test(lighter[1]) ? lighter[1] : lighter[2]);
    const day = days.find((d) => d.day === dayNumber);
    const stops = (day?.stops || []).filter((s) => s.type === 'stop');

    if (stops.length < 2) {
      return {
        operations: [],
        refusal: `Day ${dayNumber} does not have enough stops to lighten.`,
      };
    }

    // The least important, longest stop - the same victim rule the
    // optimizer uses when a day will not fit.
    const victim = [...stops].sort(
      (a, b) => (a.priority ?? 3) - (b.priority ?? 3) || b.durationMin - a.durationMin
    )[0];

    return {
      summary: `Make day ${dayNumber} lighter by removing ${victim.name}.`,
      operations: [{ op: 'remove', name: victim.name }],
    };
  }

  /* ---- more or less time ---- */
  const timing = text.match(/\b(more|less|extra)\s+time\b/);
  if (timing) {
    const name = findName();
    if (!name) {
      return {
        operations: [],
        refusal: 'Name the stop you want more or less time at.',
      };
    }
    const stop = days
      .flatMap((d) => d.stops || [])
      .find((s) => s.name === name);
    const current = stop?.durationMin ?? 60;
    const minutes = timing[1] === 'less'
      ? Math.max(15, Math.round(current * 0.6))
      : Math.min(480, Math.round(current * 1.5));

    return {
      summary: `${timing[1] === 'less' ? 'Less' : 'More'} time at ${name}.`,
      operations: [{ op: 'duration', name, minutes }],
    };
  }

  /* ---- move between days ---- */
  const move = text.match(/\bmove\b.*\bto\s+day\s*(\d+)/);
  if (move) {
    const name = findName();
    if (!name) {
      return { operations: [], refusal: 'Name the stop to move.' };
    }
    return {
      summary: `Move ${name} to day ${move[1]}.`,
      operations: [{ op: 'move', name, toDay: Number(move[1]) }],
    };
  }

  return {
    operations: [],
    refusal:
      'LLM_PROVIDER is set to mock, which understands only simple edits: ' +
      'remove a named stop, make a day lighter, more or less time at a stop, ' +
      'or move a stop to another day.',
  };
}

export default { mockSuggest, mockTweak };
