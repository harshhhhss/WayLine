/**
 * Optional MongoDB connection.
 *
 * MongoDB is a nice-to-have: it only persists finished trips. If MONGO_URI is
 * absent or the connection fails, the API keeps working and simply does not
 * save anything.
 *
 * Everything here goes through the shared logger rather than console, so a
 * production deployment running LOG_FORMAT=json gets parseable lines all the
 * way down. A single stray console.log is enough to break a log pipeline's
 * parser, and the connection messages are exactly the ones an operator
 * greps for during an incident.
 */

import mongoose from 'mongoose';

import { createLogger } from './services/logger.js';

const log = createLogger({ module: 'db' });

let connected = false;

export function isConnected() {
  return connected && mongoose.connection.readyState === 1;
}

export async function connectDatabase(uri = process.env.MONGO_URI) {
  if (!uri) {
    log.warn('MONGO_URI not set - trips will not be saved');
    return false;
  }

  mongoose.connection.on('disconnected', () => {
    connected = false;
    log.warn('disconnected - trips will not be saved');
  });

  mongoose.connection.on('reconnected', () => {
    connected = true;
    log.info('reconnected');
  });

  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    connected = true;
    log.info('connected to MongoDB');
    return true;
  } catch (err) {
    connected = false;
    // The URI carries credentials, so only the driver's message is logged -
    // and that goes through the logger's redaction pass on the way out.
    log.warn('could not connect - trips will not be saved', {
      error: err.message,
    });
    return false;
  }
}

export default { connectDatabase, isConnected };
