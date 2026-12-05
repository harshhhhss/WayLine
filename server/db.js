/**
 * Optional MongoDB connection.
 *
 * MongoDB is a nice-to-have: it only persists finished trips. If MONGO_URI is
 * absent or the connection fails, the API keeps working and simply does not
 * save anything.
 */

import mongoose from 'mongoose';

let connected = false;

export function isConnected() {
  return connected && mongoose.connection.readyState === 1;
}

export async function connectDatabase() {
  const uri = process.env.MONGO_URI;

  if (!uri) {
    console.warn('[db] MONGO_URI not set - trips will not be saved.');
    return false;
  }

  mongoose.connection.on('disconnected', () => {
    connected = false;
    console.warn('[db] disconnected - trips will not be saved.');
  });
  mongoose.connection.on('reconnected', () => {
    connected = true;
    console.log('[db] reconnected.');
  });

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 5000,
    });
    connected = true;
    console.log('[db] connected to MongoDB.');
    return true;
  } catch (err) {
    connected = false;
    console.warn(
      `[db] could not connect (${err.message}) - trips will not be saved.`
    );
    return false;
  }
}

export default { connectDatabase, isConnected };
