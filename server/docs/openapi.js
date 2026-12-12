/**
 * The OpenAPI 3.1 description of /v1.
 *
 * WHY THIS IS JAVASCRIPT AND NOT A YAML FILE
 * Two reasons, both practical. It can read the live configuration - the
 * rate limit it advertises is the limit this deployment actually enforces,
 * not a number copied from a config file months ago. And it needs no YAML
 * parser, which would be a dependency carried solely to read one static
 * document.
 *
 * It is served at GET /v1/openapi.json, unauthenticated, so an integrator
 * can point a code generator at it before they have a key.
 */

import { config } from '../config/index.js';

const VERIFICATION_STATUSES = ['confirmed', 'corrected', 'unconfirmed', 'unchecked'];

export function openApiDocument({ cfg = config } = {}) {
  const perKeyLimit = Math.max(5, Math.ceil(cfg.RATE_LIMIT_MAX / 6));
  const windowMinutes = Math.round(cfg.RATE_LIMIT_WINDOW_MS / 60000) || 1;

  return {
    openapi: '3.1.0',

    info: {
      title: 'Wayline API',
      version: '1.0.0',
      summary: 'Verified AI itineraries.',
      description: [
        'Wayline plans a day-by-day itinerary from a destination and a set of',
        'interests, then checks every suggested place against OpenStreetMap',
        'before returning it.',
        '',
        '## What "verified" means',
        '',
        'Each stop carries a `verification` object. Two statuses count as',
        'verified:',
        '',
        '- `confirmed` — found in OpenStreetMap close to where the model placed it.',
        '- `corrected` — found, but elsewhere; the coordinates were moved to the',
        '  real location and `movedKm` says how far.',
        '',
        'Two do not:',
        '',
        '- `unconfirmed` — nothing matched, or the nearest match was a different',
        '  place and was rejected. The model\'s own coordinates are returned',
        '  untouched and nothing is claimed about them.',
        '- `unchecked` — verification did not run.',
        '',
        '`verificationScore` is a count of lookups that succeeded, not a',
        'confidence rating and not a model output.',
        '',
        '## What is NOT checked',
        '',
        'Opening hours, prices, availability, and whether a place is still',
        'trading. Times, distances and costs are estimates. Wayline never takes',
        'a payment and never issues a ticket.',
        '',
        '## Timeouts',
        '',
        'Creating an itinerary calls a language model and then performs one',
        'geocoding lookup per suggested place, some of which are rate-limited',
        'upstream. Allow **60 seconds**; typical responses are much faster.',
      ].join('\n'),
      contact: {
        name: 'Wayline',
        url: 'https://github.com/harshsingh/wayline',
      },
      license: { name: 'MIT', identifier: 'MIT' },
    },

    servers: [{ url: '/v1', description: 'This deployment' }],

    tags: [
      { name: 'Itineraries', description: 'Plan and retrieve itineraries.' },
      { name: 'Service', description: 'Health and discovery. No key needed.' },
    ],

    security: [{ ApiKeyAuth: [] }],

    paths: {
      '/health': {
        get: {
          tags: ['Service'],
          summary: 'Is the service able to plan?',
          security: [],
          responses: {
            200: {
              description: 'Healthy.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Health' },
                },
              },
            },
            503: { description: 'Planning is unavailable.' },
          },
        },
      },

      '/openapi.json': {
        get: {
          tags: ['Service'],
          summary: 'This document.',
          security: [],
          responses: { 200: { description: 'The OpenAPI description.' } },
        },
      },

      '/itineraries': {
        post: {
          tags: ['Itineraries'],
          summary: 'Plan an itinerary',
          description: [
            'Suggests places, verifies each one against OpenStreetMap, and',
            'schedules them into days. Synchronous; allow 60 seconds.',
          ].join(' '),
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ItineraryRequest' },
                examples: {
                  kyoto: {
                    summary: 'Three days in Kyoto',
                    value: {
                      cities: [{ name: 'Kyoto', days: 3 }],
                      interests: ['Food', 'History'],
                      pace: 'balanced',
                      budget: 'medium',
                      travellers: 2,
                      startDate: '2027-04-12',
                    },
                  },
                },
              },
            },
          },
          responses: {
            201: {
              description: 'The itinerary.',
              headers: {
                Location: {
                  description: 'Where to fetch it again.',
                  schema: { type: 'string' },
                },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Itinerary' },
                },
              },
            },
            400: { $ref: '#/components/responses/BadRequest' },
            401: { $ref: '#/components/responses/Unauthorized' },
            429: { $ref: '#/components/responses/RateLimited' },
            503: {
              description:
                'The suggestion model is unavailable or not configured.',
            },
          },
        },

        get: {
          tags: ['Itineraries'],
          summary: 'List your itineraries',
          parameters: [
            {
              name: 'limit',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
            },
          ],
          responses: {
            200: { description: 'Newest first.' },
            401: { $ref: '#/components/responses/Unauthorized' },
          },
        },
      },

      '/itineraries/{id}': {
        get: {
          tags: ['Itineraries'],
          summary: 'Fetch an itinerary',
          description:
            'Scoped to the organization that owns the API key. An itinerary ' +
            'belonging to another organization returns 404, not 403 — that an ' +
            'id exists is itself information.',
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            200: {
              description: 'The itinerary.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Itinerary' },
                },
              },
            },
            401: { $ref: '#/components/responses/Unauthorized' },
            404: { description: 'No such itinerary.' },
          },
        },
      },
    },

    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: [
            'A key issued from the Wayline dashboard. Keys look like',
            '`wk_live_<id>_<secret>`.',
            '',
            `Rate limit: ${perKeyLimit} requests per ${windowMinutes} minute(s)`,
            'per key. The limit is reported in the `RateLimit` response',
            'headers.',
            '',
            'A `wk_test_` key behaves identically but its usage is metered',
            'separately and is not billed.',
          ].join(' '),
        },
      },

      responses: {
        BadRequest: {
          description: 'The request was not valid.',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
            },
          },
        },
        Unauthorized: {
          description: 'Missing or invalid API key.',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
            },
          },
        },
        RateLimited: {
          description: 'Too many requests for this key.',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
            },
          },
        },
      },

      schemas: {
        Error: {
          type: 'object',
          properties: {
            error: { type: 'string' },
            details: { type: 'array', items: { type: 'string' } },
            requestId: {
              type: 'string',
              description: 'Quote this when reporting a problem.',
            },
          },
          required: ['error'],
        },

        Health: {
          type: 'object',
          properties: {
            status: { type: 'string', enum: ['ok', 'degraded'] },
            version: { type: 'string' },
            planning: { type: 'string', enum: ['available', 'unavailable'] },
            persistence: { type: 'string', enum: ['durable', 'ephemeral'] },
            timestamp: { type: 'string', format: 'date-time' },
          },
        },

        ItineraryRequest: {
          type: 'object',
          required: ['cities'],
          properties: {
            cities: {
              type: 'array',
              minItems: 1,
              items: {
                type: 'object',
                required: ['name', 'days'],
                properties: {
                  name: { type: 'string', maxLength: 120 },
                  days: { type: 'integer', minimum: 1, maximum: 10 },
                },
              },
            },
            interests: { type: 'array', items: { type: 'string' }, default: [] },
            pace: {
              type: 'string',
              enum: ['relaxed', 'balanced', 'packed'],
              default: 'balanced',
            },
            budget: {
              type: 'string',
              enum: ['low', 'medium', 'high'],
              default: 'medium',
            },
            travellers: {
              type: 'integer',
              minimum: 1,
              maximum: 12,
              default: 2,
            },
            startDate: {
              type: 'string',
              format: 'date',
              description: 'YYYY-MM-DD. Without it, days have no calendar dates.',
            },
            anchor: {
              type: 'object',
              description:
                'Optional coordinates to disambiguate the destination.',
              properties: {
                lat: { type: 'number' },
                lng: { type: 'number' },
              },
            },
          },
        },

        Verification: {
          type: 'object',
          description: 'How this stop was checked, and whether it counts.',
          properties: {
            status: { type: 'string', enum: VERIFICATION_STATUSES },
            verified: {
              type: 'boolean',
              description: 'True for confirmed and corrected only.',
            },
            source: {
              type: ['string', 'null'],
              description: 'Which gazetteer answered.',
            },
            matchedName: { type: ['string', 'null'] },
            movedKm: {
              type: ['number', 'null'],
              description: 'How far the coordinates were corrected.',
            },
            note: { type: ['string', 'null'] },
          },
        },

        Stop: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            localName: {
              type: ['string', 'null'],
              description: 'The name in the local script, where known.',
            },
            category: { type: ['string', 'null'] },
            startTime: { type: 'string', examples: ['09:00'] },
            endTime: { type: 'string', examples: ['10:15'] },
            durationMinutes: { type: 'integer' },
            travelFromPreviousMinutes: { type: 'integer' },
            location: {
              type: 'object',
              properties: { lat: { type: 'number' }, lng: { type: 'number' } },
            },
            estimatedCost: { type: 'number' },
            verification: { $ref: '#/components/schemas/Verification' },
          },
        },

        Itinerary: {
          type: 'object',
          properties: {
            id: { type: ['string', 'null'] },
            destination: { type: 'string' },
            days: { type: 'integer' },
            startDate: { type: ['string', 'null'], format: 'date' },
            endDate: { type: ['string', 'null'], format: 'date' },
            travellers: { type: 'integer' },
            pace: { type: 'string' },
            budget: { type: 'string' },
            interests: { type: 'array', items: { type: 'string' } },
            verificationScore: {
              type: 'object',
              description:
                'A count of gazetteer lookups that succeeded. Not a rating.',
              properties: {
                verified: { type: 'integer' },
                total: { type: 'integer' },
                confirmed: { type: 'integer' },
                corrected: { type: 'integer' },
                unconfirmed: { type: 'integer' },
                unchecked: { type: 'integer' },
              },
            },
            summary: {
              type: 'object',
              properties: {
                stops: { type: 'integer' },
                distanceKm: { type: 'number' },
                travelMinutes: { type: 'integer' },
                estimatedCost: { type: 'number' },
                currency: { type: 'string' },
              },
            },
            itinerary: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  day: { type: 'integer' },
                  date: { type: ['string', 'null'], format: 'date' },
                  city: { type: ['string', 'null'] },
                  endsAt: { type: ['string', 'null'] },
                  distanceKm: { type: 'number' },
                  stops: {
                    type: 'array',
                    items: { $ref: '#/components/schemas/Stop' },
                  },
                },
              },
            },
            unscheduled: {
              type: 'array',
              description: 'Suggested but did not fit, with the reason.',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  reason: { type: ['string', 'null'] },
                },
              },
            },
            disclaimer: { type: 'string' },
          },
        },
      },
    },
  };
}

export default openApiDocument;
