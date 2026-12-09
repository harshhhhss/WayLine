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
 * This is sample data and the product says so: `LLM_PROVIDER=mock` is
 * reported by /api/health, and config/index.js makes it a FATAL
 * misconfiguration in production. It must never be mistaken for a plan.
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
    { name: 'Kinkaku-ji', localName: '金閣寺', category: 'Temple', lat: 35.0394, lng: 135.7292, durationMin: 75, priority: 5 },
    { name: 'Fushimi Inari Taisha', localName: '伏見稲荷大社', category: 'Shrine', lat: 34.9671, lng: 135.7727, durationMin: 120, priority: 5 },
    { name: 'Kiyomizu-dera', localName: '清水寺', category: 'Temple', lat: 34.9949, lng: 135.7850, durationMin: 90, priority: 5 },
    { name: 'Nijo Castle', localName: '二条城', category: 'History', lat: 35.0142, lng: 135.7481, durationMin: 90, priority: 4 },
    // Deliberately ~1.5 km out, so the `corrected` path is exercised.
    { name: 'Nishiki Market', localName: '錦市場', category: 'Food', lat: 35.0200, lng: 135.7760, durationMin: 60, priority: 4 },
    { name: 'Ryoan-ji', localName: '龍安寺', category: 'Temple', lat: 35.0345, lng: 135.7183, durationMin: 60, priority: 3 },
    { name: 'Gion', localName: '祇園', category: 'History', lat: 35.0036, lng: 135.7752, durationMin: 60, priority: 4 },
    { name: 'Arashiyama Bamboo Grove', localName: '嵐山竹林', category: 'Nature', lat: 35.0170, lng: 135.6716, durationMin: 60, priority: 4 },
  ],

  lisbon: [
    { name: 'Belém Tower', localName: 'Torre de Belém', category: 'History', lat: 38.6916, lng: -9.2160, durationMin: 60, priority: 5 },
    { name: 'Jerónimos Monastery', localName: 'Mosteiro dos Jerónimos', category: 'History', lat: 38.6979, lng: -9.2065, durationMin: 90, priority: 5 },
    { name: 'São Jorge Castle', localName: 'Castelo de São Jorge', category: 'History', lat: 38.7139, lng: -9.1335, durationMin: 90, priority: 4 },
    { name: 'Time Out Market Lisboa', localName: 'Mercado da Ribeira', category: 'Food', lat: 38.7067, lng: -9.1459, durationMin: 75, priority: 4 },
    { name: 'Miradouro da Senhora do Monte', localName: '', category: 'Nature', lat: 38.7186, lng: -9.1333, durationMin: 30, priority: 3 },
    { name: 'Museu Nacional do Azulejo', localName: '', category: 'Art & Museums', lat: 38.7249, lng: -9.1136, durationMin: 75, priority: 3 },
  ],

  hallstatt: [
    { name: 'Hallstatt Skywalk', localName: 'Welterbeblick', category: 'Nature', lat: 47.5620, lng: 13.6480, durationMin: 60, priority: 5 },
    { name: 'Hallstatt Salt Mine', localName: 'Salzwelten Hallstatt', category: 'History', lat: 47.5558, lng: 13.6435, durationMin: 150, priority: 5 },
    { name: 'Hallstatt Charnel House', localName: 'Beinhaus', category: 'History', lat: 47.5626, lng: 13.6494, durationMin: 30, priority: 3 },
    { name: 'Hallstätter See', localName: 'Hallstätter See', category: 'Nature', lat: 47.5700, lng: 13.6500, durationMin: 60, priority: 4 },
    { name: 'Marktplatz Hallstatt', localName: 'Marktplatz', category: 'History', lat: 47.5622, lng: 13.6493, durationMin: 30, priority: 3 },
  ],

  jaipur: [
    { name: 'Hawa Mahal', localName: 'हवा महल', category: 'History', lat: 26.9239, lng: 75.8267, durationMin: 60, priority: 5 },
    { name: 'Amber Fort', localName: 'आमेर क़िला', category: 'History', lat: 26.9855, lng: 75.8513, durationMin: 150, priority: 5 },
    { name: 'City Palace, Jaipur', localName: 'सिटी पैलेस', category: 'History', lat: 26.9255, lng: 75.8236, durationMin: 90, priority: 4 },
    { name: 'Jantar Mantar, Jaipur', localName: 'जंतर मंतर', category: 'History', lat: 26.9247, lng: 75.8244, durationMin: 60, priority: 4 },
    { name: 'Johari Bazaar', localName: 'जौहरी बाज़ार', category: 'Shopping', lat: 26.9188, lng: 75.8265, durationMin: 60, priority: 3 },
    { name: 'Nahargarh Fort', localName: 'नाहरगढ़ क़िला', category: 'Nature', lat: 26.9374, lng: 75.8153, durationMin: 90, priority: 3 },
  ],
};

/** Normalise a destination to a library key. "Kyoto, Japan" -> "kyoto". */
function libraryKey(destination) {
  return String(destination || '')
    .toLowerCase()
    .split(',')[0]
    .replace(/[^a-z\s-]/g, '')
    .trim();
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
