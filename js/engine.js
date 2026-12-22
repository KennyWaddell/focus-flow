const LEADING_PUNCT_RE = /^[^\p{L}\p{N}]+/u;
const TRAILING_PUNCT_RE = /[^\p{L}\p{N}]+$/u;

export function getPivotOffset(coreLength) {
  if (coreLength <= 1) return 0;
  if (coreLength <= 5) return 1;
  if (coreLength <= 9) return 2;
  if (coreLength <= 13) return 3;
  return 4;
}

export function splitORP(word) {
  const text = String(word || '');
  if (!text) return { prefix: '', pivot: '', suffix: '' };

  const chars = Array.from(text);
  const leadMatch = text.match(LEADING_PUNCT_RE);
  const trailMatch = text.match(TRAILING_PUNCT_RE);

  const leadLen = leadMatch ? Array.from(leadMatch[0]).length : 0;
  const trailLen = trailMatch ? Array.from(trailMatch[0]).length : 0;
  const coreLen = chars.length - leadLen - trailLen;

  let pivotIdx;
  if (coreLen <= 0) {
    pivotIdx = getPivotOffset(chars.length);
  } else {
    pivotIdx = leadLen + getPivotOffset(coreLen);
  }

  return {
    prefix: chars.slice(0, pivotIdx).join(''),
    pivot: chars[pivotIdx] || '',
    suffix: chars.slice(pivotIdx + 1).join('')
  };
}

export const PAUSE_PROFILES = {
  soft: { comma: 1.2, end: 1.45, len8: 1.15, len12: 1.35, len18: 1.5 },
  normal: { comma: 1.45, end: 2.0, len8: 1.3, len12: 1.6, len18: 1.9 },
  strong: { comma: 1.85, end: 2.6, len8: 1.6, len12: 2.0, len18: 2.5 },
  veryStrong: { comma: 3.0, end: 4.8, len8: 2.4, len12: 3.6, len18: 4.6 }
};

export function getWordDelayMs(word, wpm, pauseProfile = 'normal') {
  const safeWpm = Math.max(100, Math.min(1000, Number(wpm) || 300));
  const base = 60000 / safeWpm;
  const text = String(word || '');
  const len = Array.from(text).length;
  const profile = PAUSE_PROFILES[pauseProfile] || PAUSE_PROFILES.normal;

  let lenFactor = 1;
  if (len >= 18) lenFactor = profile.len18;
  else if (len >= 12) lenFactor = profile.len12;
  else if (len >= 8) lenFactor = profile.len8;

  let punctFactor = 1;
  if (/[.!?…]["'»”)\]]*$/.test(text)) {
    punctFactor = profile.end;
  } else if (/[,;:]["'»”)\]]*$/.test(text)) {
    punctFactor = profile.comma;
  }

  return Math.round(base * lenFactor * punctFactor);
}

export function createRsvpScheduler({ onWord, onSegmentEnd, getWpm, getPauseProfile }) {
  let timerId = null;
  let running = false;
  let tokens = [];
  let index = 0;
  let nextTargetMs = 0;

  function clearTimer() {
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
  }

  function step() {
    if (!running) return;
    if (index >= tokens.length) {
      running = false;
      clearTimer();
      onSegmentEnd();
      return;
    }

    const currentWord = tokens[index];
    const profile = typeof getPauseProfile === 'function' ? getPauseProfile() : 'normal';
    const delay = getWordDelayMs(currentWord, getWpm(), profile);
    onWord(currentWord, index);
    index += 1;

    if (index >= tokens.length) {
      timerId = window.setTimeout(() => {
        if (!running) return;
        running = false;
        clearTimer();
        onSegmentEnd();
      }, delay);
      return;
    }

    const now = performance.now();
    if (nextTargetMs < now - 250) {
      nextTargetMs = now;
    }
    nextTargetMs += delay;
    const wait = Math.max(0, nextTargetMs - now);
    timerId = window.setTimeout(step, wait);
  }

  return {
    setTokens(newTokens, startIndex = 0) {
      tokens = Array.isArray(newTokens) ? newTokens : [];
      index = Math.max(0, Math.min(tokens.length > 0 ? tokens.length - 1 : 0, startIndex));
    },
    getIndex() {
      return index;
    },
    getTokens() {
      return tokens;
    },
    setIndex(nextIndex) {
      if (tokens.length === 0) {
        index = 0;
        return;
      }
      index = Math.max(0, Math.min(tokens.length - 1, nextIndex));
    },
    isRunning() {
      return running;
    },
    start() {
      if (running || tokens.length === 0) return false;
      running = true;
      nextTargetMs = performance.now();
      step();
      return true;
    },
    pause() {
      running = false;
      clearTimer();
    },
    destroy() {
      running = false;
      clearTimer();
      tokens = [];
    }
  };
}
