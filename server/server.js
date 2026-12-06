import 'dotenv/config';

import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';

import { connectDatabase, isConnected } from './db.js';
import tripsRouter from './routes/trips.js';
import rescheduleRouter from './routes/reschedule.js';
import transportRouter from './routes/transport.js';
import hotelsRouter from './routes/hotels.js';
import placesRouter from './routes/places.js';
import photosRouter from './routes/photos.js';
import { isGeminiConfigured } from './services/gemini.js';
import { describeProviders } from './services/providers/index.js';
import { hasAffiliate } from './services/providers/deeplinks.js';
import { hasContact, userAgent } from './services/identity.js';

const app = express();
const PORT = Number(process.env.PORT) || 5000;

app.use(cors());
app.use(express.json({ limit: '256kb' }));

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    uptimeSec: Math.round(process.uptime()),
    mongo: isConnected() ? 'connected' : 'disconnected',
    gemini: isGeminiConfigured() ? 'configured' : 'missing GEMINI_API_KEY',
    model: process.env.GEMINI_MODEL || 'gemini-flash-lite-latest',
    providers: describeProviders(),
    affiliate: hasAffiliate(),
    currency: 'INR',
    timestamp: new Date().toISOString(),
  });
});

// Mounted before tripsRouter: its '/:id' route would otherwise swallow
// '/reschedule' as a trip id.
app.use('/api/trips', rescheduleRouter);
app.use('/api/trips', tripsRouter);
app.use('/api/transport', transportRouter);
app.use('/api/hotels', hotelsRouter);
app.use('/api/places', placesRouter);
app.use('/api/photos', photosRouter);

app.use((req, res) => {
  res.status(404).json({ error: `No route for ${req.method} ${req.originalUrl}` });
});

// Malformed JSON bodies and anything unhandled above.
app.use((err, req, res, next) => {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body is not valid JSON.' });
  }
  console.error('[error]', err);
  return res.status(500).json({ error: 'Internal server error.' });
});

async function start() {
  // Never fatal: planning works without a database.
  await connectDatabase();

  if (!hasContact()) {
    console.warn(
      `[wayline] WAYLINE_CONTACT is not set, so outbound requests identify as ` +
        `"${userAgent()}". Nominatim and Overpass ask for a contact so they ` +
        `can reach a human before blocking traffic - set it in server/.env.`
    );
  }

  if (!isGeminiConfigured()) {
    console.warn(
      '[gemini] GEMINI_API_KEY is not set - POST /api/trips/plan will return 503 until you add it to server/.env.'
    );
  }

  const server = app.listen(PORT, () => {
    console.log(`[server] Wayline API listening on http://localhost:${PORT}`);
  });

  const shutdown = async (signal) => {
    console.log(`\n[server] ${signal} received, shutting down.`);
    server.close(async () => {
      try {
        await mongoose.connection.close();
      } catch {
        /* nothing to close */
      }
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start();

export default app;
