#!/usr/bin/env node
/**
 * One command that checks the whole repository, and prints what it
 * actually measured.
 *
 * WHY THE NUMBERS ARE PARSED RATHER THAN DECLARED
 * A test count written into a README or a badge is a claim that starts
 * rotting the moment it is written - this repository shipped a badge
 * claiming a test count that the suite had long since passed. Everything
 * this script reports is read out of the run it just performed, so the
 * only way for it to be wrong is for the run itself to be wrong.
 *
 * WHAT "LINT" MEANS HERE, HONESTLY
 * There is no ESLint configuration in this repository yet. Rather than
 * print "lint: ok" and mean nothing by it, the first stage parses every
 * server source file with Node's own parser, and the client is parsed
 * and module-resolved by the production build in the third. That catches
 * syntax errors, bad imports and unresolved modules. It does NOT catch
 * what a real linter would - unused variables, missing hook
 * dependencies, shadowed names. See CONTRIBUTING.md.
 *
 * Usage:  npm run verify
 */

import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ESC = String.fromCharCode(27);
const colour = process.stdout.isTTY;
const dim = (s) => (colour ? `${ESC}[2m${s}${ESC}[0m` : s);
const bold = (s) => (colour ? `${ESC}[1m${s}${ESC}[0m` : s);

/** Strip ANSI colour, so output can be matched as plain text. */
const stripAnsi = (text) =>
  String(text).split(new RegExp(ESC + '\\[[0-9;]*m')).join('');

/** Run a command, capture its output, never throw. */
function run(command, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      /*
       * A shell ONLY for `npm`, which on Windows is a .cmd and cannot be
       * spawned directly. Using it for everything broke the parse stage:
       * process.execPath is "C:/Program Files/nodejs/node.exe", and a
       * shell splits that at the space into a command called "C:/Program".
       */
      shell: process.platform === 'win32' && command === 'npm',
      env: {
        ...process.env,
        // The suite must not need a model key, and CI must not spend one.
        LLM_PROVIDER: 'mock',
        AUTH_SECRET:
          process.env.AUTH_SECRET || 'verify-only-signing-secret-32-chars-min',
      },
    });

    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ code, out }));
    child.on('error', (err) => resolve({ code: 1, out: String(err) }));
  });
}

/** Every .js file under a directory, skipping node_modules and dotdirs. */
async function sourceFiles(dir) {
  const found = [];
  async function walk(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith('.js')) found.push(full);
    }
  }
  await walk(dir);
  return found;
}

const stages = [];
const record = (name, ok, detail) => {
  stages.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (detail) console.log(`      ${dim(detail)}`);
};

console.log(bold('\nWayline - verify\n'));

/* ------------------------- 1. parse the server ------------------------ */

const serverDir = path.join(ROOT, 'server');
const files = await sourceFiles(serverDir);
const parseFailures = [];

for (const file of files) {
  const { code, out } = await run(process.execPath, ['--check', file], ROOT);
  if (code !== 0) {
    parseFailures.push(
      `${path.relative(ROOT, file)}: ${stripAnsi(out).split('\n')[0]}`
    );
  }
}

record(
  'server sources parse',
  parseFailures.length === 0,
  parseFailures.length
    ? parseFailures.slice(0, 5).join('; ')
    : `${files.length} .js files parsed with node --check ` +
        `(not a substitute for ESLint - see CONTRIBUTING.md)`
);

/* ----------------------------- 2. tests ------------------------------- */

const tests = await run('npm', ['test', '--silent'], serverDir);
const testOut = stripAnsi(tests.out);

/*
 * node:test prefixes its summary lines with a three-byte information
 * symbol, so the anchor is the word, not the start of the line. An
 * earlier CI guard used "^. skipped" and never matched anything.
 */
const stat = (word) => {
  const match = testOut.match(new RegExp(word + '\\s+(\\d+)'));
  return match ? Number(match[1]) : null;
};

const total = stat('tests');
const pass = stat('pass');
const fail = stat('fail');
const skipped = stat('skipped');

record(
  'server tests',
  tests.code === 0 && fail === 0,
  total === null
    ? 'could not read the summary from the test output'
    : `${total} tests - ${pass} pass, ${fail} fail, ${skipped} skipped` +
        (skipped ? ' (skips need a real service; see docs/unverified.md)' : '')
);

/* ----------------------------- 3. build ------------------------------- */

const clientDir = path.join(ROOT, 'client');
const build = await run('npm', ['run', 'build', '--silent'], clientDir);

/**
 * The entry chunk's gzip size, which is the number that matters.
 *
 * Vite colours its output, so the raw text is full of ANSI escapes and a
 * plain "size kB ... gzip: size kB" pattern never matched until the
 * escapes were stripped.
 */
const entry = stripAnsi(build.out).match(
  /index-[\w-]+\.js\s+([\d.]+)\s*kB[^\r\n]*?gzip:\s*([\d.]+)\s*kB/
);

record(
  'client build',
  build.code === 0,
  build.code === 0
    ? entry
      ? `entry ${entry[1]} kB raw, ${entry[2]} kB gzip`
      : 'built, but the entry chunk size could not be read from the output'
    : stripAnsi(build.out).split('\n').slice(-6).join(' ').slice(0, 300)
);

/* ----------------------------- verdict -------------------------------- */

const failed = stages.filter((s) => !s.ok);
const when = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

console.log(
  `\n${bold(failed.length ? 'FAILED' : 'OK')}  ` +
    `${stages.length - failed.length}/${stages.length} stages passed` +
    `   ${dim(when)}\n`
);

if (failed.length) {
  console.log('Failed stages: ' + failed.map((s) => s.name).join(', ') + '\n');
}

/*
 * The UI harness is deliberately NOT part of this. It needs both servers
 * running and reaches real Wikimedia and OpenStreetMap over the network,
 * so it belongs in its own command rather than inside the check someone
 * runs before every commit.
 */
console.log(
  dim('Not included: the Playwright UI harness (needs both servers running).')
);
console.log(dim('  cd client && npm run test:ui\n'));

process.exit(failed.length ? 1 : 0);
