'use strict';
// Stockage JSON simple et atomique (adapté à un catalogue de quelques centaines de véhicules).
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SEED_FILE = path.join(__dirname, '..', 'data', 'seed.json');

let state = null;
let writeTimer = null;

function load() {
  if (state) return state;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) fs.copyFileSync(SEED_FILE, DB_FILE);
  state = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  for (const key of Object.keys(seed)) if (state[key] === undefined) state[key] = seed[key];
  state.settings = { ...seed.settings, ...state.settings };
  return state;
}

function flush() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, DB_FILE);
}

function save() {
  clearTimeout(writeTimer);
  writeTimer = setTimeout(flush, 50);
}

function saveNow() {
  clearTimeout(writeTimer);
  flush();
}

function uid(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

module.exports = { load, save, saveNow, uid, DATA_DIR };
