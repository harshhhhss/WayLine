/**
 * The in-memory store, against the shared contract.
 *
 * This is the REFERENCE implementation - the tenancy suite and the v1 API
 * suite both run on it, so whatever it does is what the product means.
 * The same contract runs against Mongo in store-mongo.test.js, which is
 * how "the Mongo store behaves identically" becomes a claim with evidence
 * behind it rather than an intention.
 */

import test from 'node:test';

import { createMemoryStore } from '../stores/index.js';
import { runStoreContract } from './store-contract.js';

runStoreContract(test, {
  label: 'memory',
  // A brand new store per test; nothing is inherited.
  makeStore: async () => createMemoryStore(),
});
