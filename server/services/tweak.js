/**
 * "Tweak by text": change a plan by describing the change.
 *
 * THE DIVISION OF LABOUR, WHICH IS THE WHOLE DESIGN
 *
 * The model does exactly one thing: turn a sentence into a list of
 * OPERATIONS. It never writes an itinerary, never produces a time, never
 * invents coordinates, and nothing it returns is trusted beyond being
 * parsed and validated against the plan that already exists.
 *
 * Applying those operations is ordinary deterministic code, and rescheduling
 * afterwards is the same optimizer that built the plan in the first place.
 * So "make day two lighter" cannot produce a day that ends at 23:00, and
 * "add the fish market" cannot add an unverified place - an added stop goes
 * through the same geocoder gate as every other stop, and arrives
 * `unconfirmed` and visibly marked if it cannot be found.
 *
 * WHY NOT JUST ASK THE MODEL FOR A NEW ITINERARY
 * Because then every guarantee the product makes evaporates: times would be
 * invented, the 19:00 ceiling would be advisory, verification status would
 * be whatever the model felt like writing, and a user who asked to remove
 * one museum could silently lose three other stops. The diff below exists
 * so that never happens quietly - every change is enumerated and shown
 * before it is kept.
 */

import { z } from 'zod';

import { createLogger } from './logger.js';

const log = createLogger({ module: 'tweak' });

/* ------------------------------------------------------------------ *
 * The operation vocabulary
 * ------------------------------------------------------------------ */

/**
 * Deliberately small.
 *
 * Every operation here is one a user can verify by eye in the diff. There
 * is no "rewrite the day" or "optimise" operation, because the point of the
 * feature is a change you asked for and can check, not a fresh plan you
 * have to re-read from scratch.
 */
export const operationSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('remove'),
    /** Matched against stop names already in the plan. */
    name: z.string().min(1).max(160),
  }),
  z.object({
    op: z.literal('move'),
    name: z.string().min(1).max(160),
    toDay: z.number().int().min(1).max(20),
  }),
  z.object({
    op: z.literal('duration'),
    name: z.string().min(1).max(160),
    minutes: z.number().int().min(15).max(480),
  }),
  z.object({
    op: z.literal('add'),
    name: z.string().min(1).max(160),
    /** Optional: the local-script name, which helps the geocoder enormously. */
    localName: z.string().max(160).optional(),
    category: z.string().max(60).optional(),
    toDay: z.number().int().min(1).max(20),
    minutes: z.number().int().min(15).max(480).optional(),
  }),
]);

export const tweakResponseSchema = z.object({
  /** One short sentence, shown above the diff. */
  summary: z.string().max(300).optional(),
  operations: z.array(operationSchema).max(12),
  /**
   * Set when the instruction cannot be carried out. Shown to the user
   * verbatim, so it must be a sentence rather than a code.
   */
  refusal: z.string().max(300).optional(),
});

/* ------------------------------------------------------------------ *
 * Prompt
 * ------------------------------------------------------------------ */

/** The plan, flattened to the minimum the model needs to name things. */
function describePlan(days) {
  return days
    .map((day) => {
      const stops = (day.stops || [])
        .filter((s) => s.type === 'stop')
        .map(
          (s) =>
            `    - ${s.name}${s.localName ? ` (${s.localName})` : ''}` +
            ` [${s.category || 'Attraction'}, ${s.durationMin}min, ${s.startTime}-${s.endTime}]`
        )
        .join('\n');
      return `  Day ${day.day}${day.date ? ` (${day.date})` : ''}:\n${stops || '    (empty)'}`;
    })
    .join('\n');
}

export function buildTweakPrompt({ days, instruction, destination }) {
  return `You are editing an existing travel itinerary for ${destination || 'a trip'}.

CURRENT PLAN
${describePlan(days)}

THE USER ASKED
"${instruction}"

Return JSON only, with this shape:
{
  "summary": "one short sentence describing the change",
  "operations": [ ... ],
  "refusal": "only if the request cannot be done"
}

Allowed operations, and nothing else:
  {"op":"remove","name":"<exact stop name from the plan>"}
  {"op":"move","name":"<exact stop name>","toDay":<day number>}
  {"op":"duration","name":"<exact stop name>","minutes":<15-480>}
  {"op":"add","name":"<real place name>","localName":"<name in the local language, if you know it>","category":"<e.g. Temple, Food>","toDay":<day number>,"minutes":<15-480>}

RULES
- "name" for remove, move and duration MUST match a stop name in the plan above, exactly.
- Only add places that genuinely exist in this destination. Do NOT invent coordinates; do not include lat or lng at all. The place will be looked up and verified separately, and will be marked unverified if it cannot be found.
- Prefer the smallest set of operations that satisfies the request.
- If the request is unclear, impossible, or not about editing this itinerary, set "refusal" and return an empty operations array.
- Never return more than 12 operations.`;
}

/* ------------------------------------------------------------------ *
 * Applying operations
 * ------------------------------------------------------------------ */

const normalise = (text) =>
  String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * The same, with every separator removed.
 *
 * Needed because `normalise` maps "Kinkaku-ji" to "kinkaku ji", which
 * neither contains nor is contained by "kinkakuji" - the exact spelling a
 * model reaches for most often. Comparing the separator-free forms is
 * still an EQUALITY test, so it cannot pull in a near-miss the way fuzzy
 * scoring would.
 */
const tighten = (text) =>
  String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Find the stop an operation refers to.
 *
 * Exact-ish match first, then a containment match, because a model will
 * happily write "Kinkakuji" for "Kinkaku-ji". It will NOT fall back to
 * fuzzy scoring: a near-miss that silently removes the wrong temple is far
 * worse than an operation that is reported as unapplied.
 */
export function findStop(days, name) {
  const target = normalise(name);
  if (!target) return null;

  for (const day of days) {
    for (const stop of day.places) {
      if (normalise(stop.name) === target) return { day, stop };
    }
  }

  // Separator-insensitive equality: "kinkakuji" finds "Kinkaku-ji".
  const tight = tighten(name);
  for (const day of days) {
    for (const stop of day.places) {
      if (tight && tighten(stop.name) === tight) return { day, stop };
    }
  }

  for (const day of days) {
    for (const stop of day.places) {
      const candidate = normalise(stop.name);
      if (candidate.includes(target) || target.includes(candidate)) {
        return { day, stop };
      }
    }
  }

  return null;
}

/**
 * Apply operations to a day/place structure.
 *
 * Takes and returns the `{days: [{places: []}]}` shape the reschedule route
 * already speaks, so the result can be handed straight to the optimizer.
 *
 * @returns {{days: Array, applied: Array, skipped: Array, additions: Array}}
 */
export function applyOperations(days, operations) {
  /*
   * The stop OBJECTS are cloned, not just the arrays holding them.
   *
   * Copying only the arrays looks sufficient - remove and move both work -
   * and is wrong for `duration`, which writes to a stop in place and so
   * reaches straight through into the caller's plan. The symptom is nasty:
   * an edit the user then rejects has already changed the plan they were
   * comparing against, and the diff shows nothing because both sides moved
   * together.
   */
  const next = days.map((day) => ({
    ...day,
    places: day.places.map((place) => ({ ...place })),
  }));

  const applied = [];
  const skipped = [];
  const additions = [];

  for (const operation of operations) {
    if (operation.op === 'add') {
      const dayIndex = operation.toDay - 1;
      if (!next[dayIndex]) {
        skipped.push({ operation, reason: `There is no day ${operation.toDay}.` });
        continue;
      }
      // Held aside: an added place has no coordinates yet and must be
      // verified before it can be scheduled.
      additions.push({ operation, dayIndex });
      continue;
    }

    const found = findStop(next, operation.name);
    if (!found) {
      skipped.push({
        operation,
        reason: `"${operation.name}" is not in this plan.`,
      });
      continue;
    }

    if (operation.op === 'remove') {
      const list = found.day.places;
      list.splice(list.indexOf(found.stop), 1);
      applied.push({ operation, name: found.stop.name });
      continue;
    }

    if (operation.op === 'move') {
      const target = next[operation.toDay - 1];
      if (!target) {
        skipped.push({ operation, reason: `There is no day ${operation.toDay}.` });
        continue;
      }
      if (target === found.day) {
        skipped.push({
          operation,
          reason: `"${found.stop.name}" is already on day ${operation.toDay}.`,
        });
        continue;
      }
      const list = found.day.places;
      list.splice(list.indexOf(found.stop), 1);
      target.places.push(found.stop);
      applied.push({ operation, name: found.stop.name });
      continue;
    }

    if (operation.op === 'duration') {
      found.stop.durationMin = operation.minutes;
      applied.push({ operation, name: found.stop.name });
    }
  }

  return { days: next, applied, skipped, additions };
}

/* ------------------------------------------------------------------ *
 * The diff
 * ------------------------------------------------------------------ */

/**
 * What actually changed between two scheduled itineraries.
 *
 * Computed from the RESULT, not from the operations. The difference
 * matters: an operation says what was asked for, the diff says what
 * happened - and those come apart whenever the optimizer reshuffles or a
 * stop no longer fits in the day. The user is shown the second one.
 */
export function diffItineraries(before, after) {
  const index = (itinerary) => {
    const map = new Map();
    for (const day of itinerary.days || []) {
      for (const stop of day.stops || []) {
        if (stop.type !== 'stop') continue;
        map.set(stop.name, {
          day: day.day,
          startTime: stop.startTime,
          durationMin: stop.durationMin,
        });
      }
    }
    return map;
  };

  const a = index(before);
  const b = index(after);

  const added = [];
  const removed = [];
  const moved = [];
  const retimed = [];

  for (const [name, info] of b) {
    if (!a.has(name)) {
      added.push({ name, day: info.day, startTime: info.startTime });
      continue;
    }
    const was = a.get(name);
    if (was.day !== info.day) {
      moved.push({ name, fromDay: was.day, toDay: info.day });
    } else if (
      was.startTime !== info.startTime ||
      was.durationMin !== info.durationMin
    ) {
      retimed.push({
        name,
        day: info.day,
        from: was.startTime,
        to: info.startTime,
        fromMin: was.durationMin,
        toMin: info.durationMin,
      });
    }
  }

  for (const [name, info] of a) {
    if (!b.has(name)) removed.push({ name, day: info.day });
  }

  return {
    added,
    removed,
    moved,
    retimed,
    /*
     * A tweak that changed nothing is a real outcome - the model may have
     * returned operations that all turned out to be no-ops. Saying so
     * plainly beats showing an empty diff that looks like a failure.
     */
    empty:
      added.length === 0 &&
      removed.length === 0 &&
      moved.length === 0 &&
      retimed.length === 0,
  };
}

/**
 * Parse whatever the model returned into validated operations.
 *
 * Anything that does not fit the schema is dropped with a logged warning
 * rather than failing the whole request: a model that returns four good
 * operations and one malformed one should apply the four.
 */
export function parseTweakResponse(payload) {
  const base = tweakResponseSchema.safeParse(payload);

  if (base.success) return base.data;

  const operations = [];
  const raw = Array.isArray(payload?.operations) ? payload.operations : [];

  for (const entry of raw) {
    const parsed = operationSchema.safeParse(entry);
    if (parsed.success) operations.push(parsed.data);
    else log.warn('dropped a malformed tweak operation', { entry });
  }

  return {
    summary: typeof payload?.summary === 'string' ? payload.summary.slice(0, 300) : undefined,
    operations: operations.slice(0, 12),
    refusal:
      typeof payload?.refusal === 'string' ? payload.refusal.slice(0, 300) : undefined,
  };
}

export default {
  buildTweakPrompt,
  parseTweakResponse,
  applyOperations,
  diffItineraries,
  findStop,
};
