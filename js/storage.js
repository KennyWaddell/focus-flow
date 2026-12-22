import { detectLanguage } from './i18n.js';

const SETTINGS_KEY = 'focus-flow:settings';
const DB_NAME = 'focus-flow-db';
const DB_VERSION = 1;
const STORE_DOCUMENTS = 'documents';
const STORE_PROGRESS = 'progress';
const SIGNATURE_SLICE = 64 * 1024;

const DEFAULT_SETTINGS = {
  lang: detectLanguage(),
  theme: 'dark',
  font: 'mono',
  fontSize: 40,
  wpm: 300,
  pauseProfile: 'normal',
  ambientMode: 'brown',
  ambientVol: 25,
  ttsVoice: ''
};

let memorySettings = { ...DEFAULT_SETTINGS };
let dbPromise = null;
let storageAvailable = true;

function clampNumber(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeSettings(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS };
  return {
    lang: raw.lang === 'en' ? 'en' : 'es',
    theme: ['dark', 'light', 'warm'].includes(raw.theme) ? raw.theme : DEFAULT_SETTINGS.theme,
    font: ['mono', 'sans', 'serif', 'cambria', 'palatino', 'verdana'].includes(raw.font) ? raw.font : DEFAULT_SETTINGS.font,
    fontSize: clampNumber(raw.fontSize, 24, 96, DEFAULT_SETTINGS.fontSize),
    wpm: clampNumber(raw.wpm, 100, 1000, DEFAULT_SETTINGS.wpm),
    pauseProfile: ['soft', 'normal', 'strong', 'veryStrong'].includes(raw.pauseProfile) ? raw.pauseProfile : DEFAULT_SETTINGS.pauseProfile,
    ambientMode: raw.ambientMode === 'rain' ? 'rain' : 'brown',
    ambientVol: clampNumber(raw.ambientVol, 0, 100, DEFAULT_SETTINGS.ambientVol),
    ttsVoice: typeof raw.ttsVoice === 'string' ? raw.ttsVoice.slice(0, 200) : ''
  };
}

export function loadSettings() {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...memorySettings };
    const parsed = JSON.parse(raw);
    memorySettings = sanitizeSettings(parsed);
    return { ...memorySettings };
  } catch {
    return { ...memorySettings };
  }
}

export function saveSettings(partial) {
  memorySettings = sanitizeSettings({ ...memorySettings, ...partial });
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(memorySettings));
  } catch {
    // Fallback silent to memorySettings
  }
  return { ...memorySettings };
}

export function resetSettings() {
  const currentLang = memorySettings.lang;
  memorySettings = { ...DEFAULT_SETTINGS, lang: currentLang };
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(memorySettings));
  } catch {
    // Fallback silent
  }
  return { ...memorySettings };
}

export function isStorageAvailable() {
  return storageAvailable;
}

function openDB() {
  if (!storageAvailable || !('indexedDB' in window)) {
    storageAvailable = false;
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    let request;
    try {
      request = window.indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      storageAvailable = false;
      resolve(null);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_DOCUMENTS)) {
        db.createObjectStore(STORE_DOCUMENTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PROGRESS)) {
        db.createObjectStore(STORE_PROGRESS, { keyPath: 'docId' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      storageAvailable = false;
      resolve(null);
    };
    request.onblocked = () => resolve(null);
  });

  return dbPromise;
}

function bufferToHex(buf) {
  const bytes = new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function computeFileSignature(file) {
  const size = file.size;
  const head = new Uint8Array(await file.slice(0, Math.min(SIGNATURE_SLICE, size)).arrayBuffer());
  const tailStart = Math.max(0, size - SIGNATURE_SLICE);
  const tail = size > SIGNATURE_SLICE
    ? new Uint8Array(await file.slice(tailStart, size).arrayBuffer())
    : new Uint8Array(0);
  const meta = new TextEncoder().encode(`:${size}:`);

  const combined = new Uint8Array(head.length + meta.length + tail.length);
  combined.set(head, 0);
  combined.set(meta, head.length);
  combined.set(tail, head.length + meta.length);

  if (window.crypto && window.crypto.subtle) {
    const digest = await window.crypto.subtle.digest('SHA-256', combined);
    return bufferToHex(digest);
  }
  return `fallback-${size}-${file.name}`;
}

export async function upsertDocument(meta) {
  const db = await openDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_DOCUMENTS, 'readwrite');
      tx.objectStore(STORE_DOCUMENTS).put({
        id: String(meta.id),
        name: String(meta.name || ''),
        format: String(meta.format || 'txt'),
        size: Number(meta.size) || 0,
        totalSegments: Math.max(0, Number(meta.totalSegments) || 0),
        addedAt: Number(meta.addedAt) || Date.now()
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      storageAvailable = false;
      resolve(false);
    }
  });
}

export async function getProgress(docId) {
  const db = await openDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PROGRESS, 'readonly');
      const req = tx.objectStore(STORE_PROGRESS).get(String(docId));
      req.onsuccess = () => {
        const res = req.result;
        if (!res || typeof res !== 'object') {
          resolve(null);
          return;
        }
        resolve({
          docId: String(res.docId),
          segmentIndex: Number.isInteger(res.segmentIndex) ? Math.max(0, res.segmentIndex) : 0,
          segmentOffset: Number.isInteger(res.segmentOffset) ? Math.max(0, res.segmentOffset) : 0,
          wordIndex: Number.isInteger(res.wordIndex) ? Math.max(0, res.wordIndex) : 0,
          segmentWordCount: Number.isInteger(res.segmentWordCount) ? Math.max(0, res.segmentWordCount) : 0,
          nextOffset: Number.isInteger(res.nextOffset) ? Math.max(0, res.nextOffset) : 0,
          wpm: clampNumber(res.wpm, 100, 1000, DEFAULT_SETTINGS.wpm),
          updatedAt: Number(res.updatedAt) || 0
        });
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveProgress(payload) {
  const db = await openDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PROGRESS, 'readwrite');
      tx.objectStore(STORE_PROGRESS).put({
        docId: String(payload.docId),
        segmentIndex: Math.max(0, Number(payload.segmentIndex) || 0),
        segmentOffset: Math.max(0, Number(payload.segmentOffset) || 0),
        wordIndex: Math.max(0, Number(payload.wordIndex) || 0),
        segmentWordCount: Math.max(0, Number(payload.segmentWordCount) || 0),
        nextOffset: Math.max(0, Number(payload.nextOffset) || 0),
        wpm: clampNumber(payload.wpm, 100, 1000, DEFAULT_SETTINGS.wpm),
        updatedAt: Date.now()
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      storageAvailable = false;
      resolve(false);
    }
  });
}

function getAllFromStore(db, storeName) {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function listRecentDocuments(limit = 6) {
  const db = await openDB();
  if (!db) return [];
  const [docs, progresses] = await Promise.all([
    getAllFromStore(db, STORE_DOCUMENTS),
    getAllFromStore(db, STORE_PROGRESS)
  ]);

  const progressMap = new Map();
  for (let i = 0; i < progresses.length; i += 1) {
    const p = progresses[i];
    if (p && p.docId) progressMap.set(String(p.docId), p);
  }

  const merged = docs.map((doc) => {
    const p = progressMap.get(String(doc.id));
    const size = Math.max(0, Number(doc.size) || 0);
    let pct = 0;
    const totalSegments = Math.max(0, Number(doc.totalSegments) || 0);
    if (p && (doc.format === 'epub' || doc.format === 'pdf') && totalSegments > 0) {
      const segIdx = Math.max(0, Number(p.segmentIndex) || 0);
      const wordCount = Math.max(1, Number(p.segmentWordCount) || 1);
      const wordIdx = Math.max(0, Math.min(wordCount, (Number(p.wordIndex) || 0) + 1));
      pct = Math.min(100, Math.max(0, Math.round(((segIdx + (wordIdx / wordCount)) / totalSegments) * 100)));
    } else if (p && size > 0) {
      const segStart = Math.max(0, Number(p.segmentOffset) || 0);
      const segEnd = Math.max(segStart, Number(p.nextOffset) || size);
      const wordCount = Math.max(1, Number(p.segmentWordCount) || 1);
      const wordIdx = Math.max(0, Math.min(wordCount, (Number(p.wordIndex) || 0) + 1));
      const approxBytes = segStart + ((segEnd - segStart) * (wordIdx / wordCount));
      pct = Math.min(100, Math.max(0, Math.round((approxBytes / size) * 100)));
    }
    return {
      id: String(doc.id),
      name: String(doc.name || ''),
      format: String(doc.format || 'txt'),
      size,
      pct,
      wpm: p ? clampNumber(p.wpm, 100, 1000, DEFAULT_SETTINGS.wpm) : DEFAULT_SETTINGS.wpm,
      updatedAt: p ? (Number(p.updatedAt) || Number(doc.addedAt) || 0) : (Number(doc.addedAt) || 0)
    };
  });

  merged.sort((a, b) => b.updatedAt - a.updatedAt);
  return merged.slice(0, Math.max(1, limit));
}

export async function removeDocumentRecord(docId) {
  const db = await openDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_DOCUMENTS, STORE_PROGRESS], 'readwrite');
      tx.objectStore(STORE_DOCUMENTS).delete(String(docId));
      tx.objectStore(STORE_PROGRESS).delete(String(docId));
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}
