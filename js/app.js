import { applyTranslations, t } from './i18n.js';
import {
  computeFileSignature,
  getProgress,
  isStorageAvailable,
  listRecentDocuments,
  loadSettings,
  removeDocumentRecord,
  resetSettings,
  saveProgress,
  saveSettings,
  upsertDocument
} from './storage.js';
import { createRsvpScheduler, getWordDelayMs, splitORP } from './engine.js';
import { createAmbientPlayer } from './ambient.js';
import { createTtsReader } from './tts.js';
import { extractEpubChapterTokens } from './epub-adapter.js';
import { closePdf, openPdf, readPdfPage } from './pdf-adapter.js';

const APP_VERSION = 'v0.1.0';

const FONT_STACKS = {
  mono: 'ui-monospace, "Cascadia Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace',
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "DejaVu Sans", sans-serif',
  serif: 'Georgia, "Liberation Serif", "DejaVu Serif", serif',
  cambria: 'Cambria, Caladea, "Liberation Serif", Georgia, serif',
  palatino: '"Palatino Linotype", Palatino, "Book Antiqua", "URW Palladio L", Georgia, serif',
  verdana: 'Verdana, "DejaVu Sans", "Liberation Sans", sans-serif'
};

const SAVE_INTERVAL_MS = 10000;

document.addEventListener('DOMContentLoaded', () => {
  const el = {
    btnHome: document.getElementById('btn-home'),
    appVersionBadge: document.getElementById('app-version-badge'),
    btnAmbient: document.getElementById('btn-ambient'),
    btnToggleTips: document.getElementById('btn-toggle-tips'),
    tipsPanel: document.getElementById('tips-panel'),
    btnToggleSettings: document.getElementById('btn-toggle-settings'),
    settingsPanel: document.getElementById('settings-panel'),
    btnFullscreen: document.getElementById('btn-fullscreen'),
    selectLang: document.getElementById('select-lang'),
    selectTheme: document.getElementById('select-theme'),
    selectFont: document.getElementById('select-font'),
    rangeSize: document.getElementById('range-size'),
    sizeValue: document.getElementById('size-value'),
    btnResetAll: document.getElementById('btn-reset-all'),
    selectAmbientMode: document.getElementById('select-ambient-mode'),
    rangeAmbientVol: document.getElementById('range-ambient-vol'),
    ambientVolValue: document.getElementById('ambient-vol-value'),
    selectPauseProfile: document.getElementById('select-pause-profile'),
    ttsVoiceField: document.getElementById('tts-voice-field'),
    selectTtsVoice: document.getElementById('select-tts-voice'),
    ttsStatusNote: document.getElementById('tts-status-note'),

    loaderPanel: document.getElementById('loader-panel'),
    loaderStatus: document.getElementById('loader-status'),
    recentPanel: document.getElementById('recent-panel'),
    recentList: document.getElementById('recent-list'),
    fileInput: document.getElementById('file-input'),
    btnTogglePaste: document.getElementById('btn-toggle-paste'),
    pasteBox: document.getElementById('paste-box'),
    pasteInput: document.getElementById('paste-input'),
    btnLoadPaste: document.getElementById('btn-load-paste'),

    readerPanel: document.getElementById('reader-panel'),
    docName: document.getElementById('doc-name'),
    docEncoding: document.getElementById('doc-encoding'),
    btnToc: document.getElementById('btn-toc'),
    tocPanel: document.getElementById('toc-panel'),
    tocList: document.getElementById('toc-list'),
    btnRestartDoc: document.getElementById('btn-restart-doc'),
    btnChangeDoc: document.getElementById('btn-change-doc'),
    statusBanner: document.getElementById('status-banner'),

    rsvpStage: document.getElementById('rsvp-stage'),
    orpWord: document.getElementById('orp-word'),
    orpPrefix: document.getElementById('orp-prefix'),
    orpPivot: document.getElementById('orp-pivot'),
    orpSuffix: document.getElementById('orp-suffix'),

    progressFill: document.getElementById('progress-fill'),
    progressText: document.getElementById('progress-text'),
    etaText: document.getElementById('eta-text'),
    segmentText: document.getElementById('segment-text'),
    storageIndicator: document.getElementById('storage-indicator'),

    btnPrevPara: document.getElementById('btn-prev-para'),
    btnPrevWord: document.getElementById('btn-prev-word'),
    btnPlayPause: document.getElementById('btn-play-pause'),
    btnNextWord: document.getElementById('btn-next-word'),
    btnNextPara: document.getElementById('btn-next-para'),

    btnWpmDown: document.getElementById('btn-wpm-down'),
    rangeWpm: document.getElementById('range-wpm'),
    wpmDisplay: document.getElementById('wpm-display'),
    btnWpmUp: document.getElementById('btn-wpm-up'),
    btnWpmReset: document.getElementById('btn-wpm-reset'),
    btnTts: document.getElementById('btn-tts'),
    btnToggleContext: document.getElementById('btn-toggle-context'),
    contextPanel: document.getElementById('context-panel'),
    contextWords: document.getElementById('context-words')
  };

  let settings = loadSettings();
  const ambient = createAmbientPlayer({
    initialMode: settings.ambientMode,
    initialVolume: settings.ambientVol / 100
  });
  const tts = createTtsReader({
    onStateChange: () => updateTtsButton()
  });
  if (settings.ttsVoice) tts.setVoiceURI(settings.ttsVoice);
  let worker = null;
  let requestSeq = 0;
  let pendingRequests = new Map();
  let saveTimerId = null;
  let lastContextParaIdx = -1;
  let lastActiveCtxNode = null;

  const docState = {
    docId: null,
    name: '',
    file: null,
    format: 'txt',
    isMarkdown: false,
    encoding: 'utf-8',
    segmentIndex: 0,
    totalChapters: 0,
    toc: [],
    segmentOffset: 0,
    nextOffset: 0,
    segmentOffsets: [0],
    isEOF: true,
    paraStarts: [0],
    currentWordIndex: 0
  };

  function showBanner(text, autoHideMs = 4500) {
    if (!text) {
      el.statusBanner.hidden = true;
      el.statusBanner.textContent = '';
      return;
    }
    el.statusBanner.textContent = text;
    el.statusBanner.hidden = false;
    if (autoHideMs > 0) {
      window.setTimeout(() => {
        if (el.statusBanner.textContent === text) {
          el.statusBanner.hidden = true;
        }
      }, autoHideMs);
    }
  }

  function updateAmbientButton() {
    if (!ambient.isSupported()) {
      el.btnAmbient.hidden = true;
      return;
    }
    const on = ambient.isActive();
    el.btnAmbient.textContent = on ? '🔊' : '🔇';
    el.btnAmbient.setAttribute('aria-pressed', String(on));
    const labelKey = on ? 'ambientOnAria' : 'ambientOffAria';
    const titleKey = on ? 'ambientOnTitle' : 'ambientOffTitle';
    el.btnAmbient.setAttribute('aria-label', t(settings.lang, labelKey));
    el.btnAmbient.setAttribute('title', t(settings.lang, titleKey));
  }

  function setLoading(isLoading) {
    el.fileInput.disabled = isLoading;
    el.btnLoadPaste.disabled = isLoading;
    el.btnLoadPaste.setAttribute('aria-disabled', String(isLoading));
    if (isLoading) {
      el.loaderStatus.textContent = t(settings.lang, 'loadingMsg');
      el.loaderStatus.hidden = false;
    } else {
      el.loaderStatus.hidden = true;
      el.loaderStatus.textContent = '';
    }
  }

  function updateTtsButton() {
    const speaking = tts.isSpeaking();
    el.btnTts.textContent = t(settings.lang, speaking ? 'ttsStop' : 'ttsRead');
    el.btnTts.setAttribute('aria-pressed', String(speaking));
  }

  function populateTtsVoices(voices) {
    if (!tts.isSupported() || !voices || voices.length === 0) {
      el.btnTts.hidden = true;
      el.ttsVoiceField.hidden = true;
      el.ttsStatusNote.textContent = t(settings.lang, 'ttsNoVoices');
      el.ttsStatusNote.hidden = false;
      return;
    }

    el.ttsStatusNote.hidden = true;
    el.btnTts.hidden = false;
    el.ttsVoiceField.hidden = false;

    const frag = document.createDocumentFragment();
    for (let i = 0; i < voices.length; i += 1) {
      const v = voices[i];
      const opt = document.createElement('option');
      opt.value = v.voiceURI;
      opt.textContent = `${v.name} (${v.lang})`;
      frag.appendChild(opt);
    }
    el.selectTtsVoice.textContent = '';
    el.selectTtsVoice.appendChild(frag);

    if (settings.ttsVoice && voices.some((v) => v.voiceURI === settings.ttsVoice)) {
      el.selectTtsVoice.value = settings.ttsVoice;
    } else if (voices.length > 0) {
      el.selectTtsVoice.value = voices[0].voiceURI;
    }
    updateTtsButton();
  }

  function formatEta(wordIndex, totalWords) {
    const tokens = scheduler.getTokens();
    if (!tokens.length || totalWords <= 0) return '';

    let totalMs = 0;
    const start = Math.min(tokens.length, Math.max(0, wordIndex + 1));
    for (let i = start; i < tokens.length; i += 1) {
      totalMs += getWordDelayMs(tokens[i], settings.wpm, settings.pauseProfile);
    }

    const remainingInSeg = Math.max(0, tokens.length - start);
    if ((docState.format === 'epub' || docState.format === 'pdf') && docState.totalChapters > 0) {
      const unitsLeft = Math.max(0, docState.totalChapters - (docState.segmentIndex + 1));
      if (unitsLeft > 0) {
        let unitMs = 0;
        for (let i = 0; i < tokens.length; i += 1) {
          unitMs += getWordDelayMs(tokens[i], settings.wpm, settings.pauseProfile);
        }
        totalMs += unitsLeft * unitMs;
      }
    } else if (docState.file && !docState.isEOF) {
      const segBytes = Math.max(1, docState.nextOffset - docState.segmentOffset);
      const wordsPerByte = tokens.length / segBytes;
      const bytesLeft = Math.max(0, docState.file.size - docState.nextOffset);
      const avgMsPerWord = remainingInSeg > 0
        ? totalMs / remainingInSeg
        : getWordDelayMs('palabra', settings.wpm, settings.pauseProfile);
      totalMs += bytesLeft * wordsPerByte * avgMsPerWord;
    }

    const totalSec = Math.max(1, Math.round(totalMs / 1000));
    if (totalSec < 60) return `~${totalSec} s`;

    const minutes = Math.round(totalSec / 60);
    if (minutes >= 60) {
      const h = Math.floor(minutes / 60);
      const m = minutes % 60;
      return m > 0 ? `~${h} h ${m} min` : `~${h} h`;
    }
    return `~${minutes} min`;
  }

  async function renderRecentDocuments() {
    const recents = await listRecentDocuments(6);
    if (!recents.length) {
      el.recentPanel.hidden = true;
      el.recentList.textContent = '';
      return;
    }

    const frag = document.createDocumentFragment();
    for (let i = 0; i < recents.length; i += 1) {
      const item = recents[i];
      const li = document.createElement('li');
      li.className = 'recent-item';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'recent-open';
      openBtn.addEventListener('click', () => {
        el.fileInput.click();
      });

      const nameSpan = document.createElement('span');
      nameSpan.className = 'recent-name';
      nameSpan.textContent = item.name;

      const metaSpan = document.createElement('span');
      metaSpan.className = 'recent-meta';
      metaSpan.textContent = `${item.format.toUpperCase()} · ${item.pct}% · ${item.wpm} WPM`;

      openBtn.appendChild(nameSpan);
      openBtn.appendChild(metaSpan);

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-ghost btn-small recent-remove';
      rmBtn.textContent = '×';
      rmBtn.setAttribute('aria-label', t(settings.lang, 'recentRemoveAria'));
      rmBtn.addEventListener('click', async () => {
        await removeDocumentRecord(item.id);
        renderRecentDocuments();
      });

      li.appendChild(openBtn);
      li.appendChild(rmBtn);
      frag.appendChild(li);
    }

    el.recentList.textContent = '';
    el.recentList.appendChild(frag);
    el.recentPanel.hidden = false;
  }

  function applySettingsToUI() {
    document.documentElement.setAttribute('data-theme', settings.theme);
    document.documentElement.style.setProperty('--reader-font', FONT_STACKS[settings.font] || FONT_STACKS.mono);
    document.documentElement.style.setProperty('--reader-size', `${settings.fontSize}px`);

    el.selectLang.value = settings.lang;
    el.selectTheme.value = settings.theme;
    el.selectFont.value = settings.font;
    el.rangeSize.value = String(settings.fontSize);
    el.sizeValue.textContent = `${settings.fontSize}px`;
    el.selectAmbientMode.value = settings.ambientMode;
    el.rangeAmbientVol.value = String(settings.ambientVol);
    el.ambientVolValue.textContent = `${settings.ambientVol}%`;
    el.selectPauseProfile.value = settings.pauseProfile;
    el.rangeWpm.value = String(settings.wpm);
    el.wpmDisplay.textContent = `${settings.wpm} WPM`;

    applyTranslations(settings.lang);
    updateAmbientButton();
    updatePlayButton();
    updateTtsButton();
    if (!el.ttsStatusNote.hidden) {
      el.ttsStatusNote.textContent = t(settings.lang, 'ttsNoVoices');
    }
    el.etaText.textContent = formatEta(docState.currentWordIndex, scheduler.getTokens().length);
    updateSegmentMeta();
  }

  function updatePlayButton() {
    const running = scheduler.isRunning();
    el.btnPlayPause.textContent = t(settings.lang, running ? 'pause' : 'play');
    el.btnPlayPause.setAttribute('aria-pressed', String(running));
  }

  function renderWord(word, wordIndex) {
    docState.currentWordIndex = wordIndex;
    const { prefix, pivot, suffix } = splitORP(word);
    el.orpPrefix.textContent = prefix;
    el.orpPivot.textContent = pivot;
    el.orpSuffix.textContent = suffix;

    // Evita recortes en palabras muy largas con tamaño de fuente grande
    const len = Array.from(String(word || '')).length;
    if (len > 12) {
      const stageWidth = el.rsvpStage.clientWidth || 320;
      const fitted = Math.floor((stageWidth * 0.85) / (len * 0.65));
      const size = Math.max(20, Math.min(settings.fontSize, fitted));
      el.orpWord.style.setProperty('--word-size', `${size}px`);
    } else {
      el.orpWord.style.removeProperty('--word-size');
    }

    const total = scheduler.getTokens().length;
    el.progressText.textContent = total > 0 ? `${wordIndex + 1} / ${total}` : '0 / 0';
    el.etaText.textContent = formatEta(wordIndex, total);
    const pct = total > 0 ? Math.min(100, ((wordIndex + 1) / total) * 100) : 0;
    el.progressFill.style.width = `${pct.toFixed(1)}%`;

    if (!el.contextPanel.hidden) {
      updateContextView(wordIndex);
    }
  }

  function renderToc() {
    if ((docState.format !== 'epub' && docState.format !== 'pdf') || docState.totalChapters <= 0) {
      el.btnToc.hidden = true;
      el.tocPanel.hidden = true;
      el.tocList.textContent = '';
      return;
    }

    el.btnToc.hidden = false;
    el.btnToc.textContent = t(settings.lang, docState.format === 'pdf' ? 'pagesBtn' : 'tocBtn');
    const unitLabel = t(settings.lang, docState.format === 'pdf' ? 'pageLabel' : 'chapterLabel');
    const entries = docState.format === 'epub' && docState.toc.length > 0
      ? docState.toc
      : Array.from({ length: docState.totalChapters }, (_, idx) => ({
          title: `${unitLabel} ${idx + 1}`,
          chapterIndex: idx
        }));

    const frag = document.createDocumentFragment();
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toc-item-btn';
      if (entry.chapterIndex === docState.segmentIndex) {
        btn.classList.add('is-active');
      }
      btn.textContent = entry.title;
      btn.addEventListener('click', async () => {
        scheduler.pause();
        tts.stop();
        updatePlayButton();
        el.tocPanel.hidden = true;
        el.btnToc.setAttribute('aria-expanded', 'false');
        const ok = docState.format === 'pdf'
          ? await loadPdfPage(entry.chapterIndex, 0, false, 1)
          : await loadEpubChapter(entry.chapterIndex, 0, false, 1);
        if (ok) flushProgress();
      });
      li.appendChild(btn);
      frag.appendChild(li);
    }

    el.tocList.textContent = '';
    el.tocList.appendChild(frag);
  }

  function updateSegmentMeta() {
    if (!docState.docId) {
      el.segmentText.textContent = '';
      return;
    }
    if ((docState.format === 'epub' || docState.format === 'pdf') && docState.totalChapters > 0) {
      const unitLabel = t(settings.lang, docState.format === 'pdf' ? 'pageLabel' : 'chapterLabel');
      el.segmentText.textContent = `${unitLabel} ${docState.segmentIndex + 1} / ${docState.totalChapters}`;
      return;
    }
    const label = t(settings.lang, 'segmentLabel');
    el.segmentText.textContent = `${label} ${docState.segmentIndex + 1}`;
  }

  function findParagraphRange(wordIndex) {
    const tokens = scheduler.getTokens();
    const starts = docState.paraStarts;
    if (!tokens.length || !starts.length) {
      return { paraIdx: 0, start: 0, end: tokens.length };
    }
    let paraIdx = 0;
    for (let i = 0; i < starts.length; i += 1) {
      if (starts[i] <= wordIndex) paraIdx = i;
      else break;
    }
    const start = starts[paraIdx];
    const end = paraIdx + 1 < starts.length ? starts[paraIdx + 1] : tokens.length;
    return { paraIdx, start, end };
  }

  function updateContextView(wordIndex) {
    const tokens = scheduler.getTokens();
    if (!tokens.length) {
      el.contextWords.textContent = '';
      lastContextParaIdx = -1;
      lastActiveCtxNode = null;
      return;
    }

    const { paraIdx, start, end } = findParagraphRange(wordIndex);

    if (paraIdx !== lastContextParaIdx) {
      const frag = document.createDocumentFragment();
      for (let i = start; i < end; i += 1) {
        const span = document.createElement('span');
        span.className = 'ctx-word';
        span.dataset.idx = String(i);
        span.textContent = tokens[i];
        frag.appendChild(span);
      }
      el.contextWords.textContent = '';
      el.contextWords.appendChild(frag);
      lastContextParaIdx = paraIdx;
      lastActiveCtxNode = null;
    }

    if (lastActiveCtxNode) {
      lastActiveCtxNode.classList.remove('is-current');
    }
    const target = el.contextWords.querySelector(`[data-idx="${wordIndex}"]`);
    if (target) {
      target.classList.add('is-current');
      lastActiveCtxNode = target;
    }
  }

  function clearSaveTimer() {
    if (saveTimerId !== null) {
      window.clearTimeout(saveTimerId);
      saveTimerId = null;
    }
  }

  async function flushProgress() {
    clearSaveTimer();
    if (!docState.docId || !docState.file) return;
    const ok = await saveProgress({
      docId: docState.docId,
      segmentIndex: docState.segmentIndex,
      segmentOffset: docState.segmentOffset,
      wordIndex: docState.currentWordIndex,
      segmentWordCount: scheduler.getTokens().length,
      nextOffset: docState.nextOffset,
      wpm: settings.wpm
    });
    if (!isStorageAvailable()) {
      el.storageIndicator.textContent = t(settings.lang, 'ramOnlyBadge');
      return;
    }
    if (ok) {
      el.storageIndicator.textContent = t(settings.lang, 'savedLabel');
    }
  }

  function scheduleSave() {
    if (saveTimerId !== null || !docState.file) return;
    saveTimerId = window.setTimeout(() => {
      saveTimerId = null;
      flushProgress();
    }, SAVE_INTERVAL_MS);
  }

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker('./js/parser-worker.js');
    worker.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      const entry = pendingRequests.get(msg.requestId);
      if (!entry) return;
      pendingRequests.delete(msg.requestId);
      if (msg.type === 'error') {
        entry.reject(new Error(msg.message || 'Worker error'));
      } else {
        entry.resolve(msg);
      }
    });
    worker.addEventListener('error', () => {
      pendingRequests.forEach((entry) => entry.reject(new Error('Worker crashed')));
      pendingRequests.clear();
    });
    return worker;
  }

  function sendWorkerRequest(payload) {
    const w = ensureWorker();
    requestSeq += 1;
    const requestId = requestSeq;
    return new Promise((resolve, reject) => {
      pendingRequests.set(requestId, { resolve, reject });
      w.postMessage({ ...payload, requestId });
    });
  }

  async function loadPdfPage(pageIndex, targetWord = 'start', autoStart = false, direction = 1) {
    if (!docState.file || docState.format !== 'pdf') return false;
    let idx = pageIndex;
    let emptyStreak = 0;

    while (idx >= 0 && idx < docState.totalChapters) {
      try {
        const { tokens, paraStarts } = await readPdfPage(idx);
        if (!tokens.length) {
          emptyStreak += 1;
          if (emptyStreak >= 5 && docState.segmentIndex === 0 && idx >= 4) {
            showBanner(t(settings.lang, 'pdfScannedMsg'), 0);
            return false;
          }
          idx += direction >= 0 ? 1 : -1;
          continue;
        }

        docState.segmentIndex = idx;
        docState.segmentOffset = 0;
        docState.nextOffset = 0;
        docState.isEOF = idx >= docState.totalChapters - 1;
        docState.paraStarts = paraStarts;

        el.docEncoding.textContent = 'PDF';
        el.docEncoding.hidden = false;

        let startIdx = 0;
        if (targetWord === 'end') {
          startIdx = tokens.length - 1;
        } else if (targetWord === 'lastPara') {
          startIdx = paraStarts.length > 0 ? paraStarts[paraStarts.length - 1] : 0;
        } else if (Number.isInteger(targetWord)) {
          startIdx = Math.max(0, Math.min(tokens.length - 1, targetWord));
        }

        lastContextParaIdx = -1;
        scheduler.setTokens(tokens, startIdx);
        renderWord(tokens[startIdx], startIdx);
        updateSegmentMeta();
        if (!el.tocPanel.hidden) renderToc();

        if (autoStart) {
          scheduler.start();
          updatePlayButton();
        }
        return true;
      } catch {
        showBanner(t(settings.lang, 'pdfErrorMsg'), 0);
        return false;
      }
    }

    if (emptyStreak > 0) {
      showBanner(t(settings.lang, 'pdfScannedMsg'), 0);
    }
    return false;
  }

  async function loadEpubChapter(chapterIndex, targetWord = 'start', autoStart = false, direction = 1) {
    if (!docState.file || docState.format !== 'epub') return false;
    let idx = chapterIndex;
    while (idx >= 0 && idx < docState.totalChapters) {
      try {
        const res = await sendWorkerRequest({
          type: 'epubReadChapter',
          chapterIndex: idx
        });
        const { tokens, paraStarts } = extractEpubChapterTokens(res.xhtml);
        if (!tokens.length) {
          idx += direction >= 0 ? 1 : -1;
          continue;
        }

        docState.segmentIndex = idx;
        docState.segmentOffset = 0;
        docState.nextOffset = 0;
        docState.isEOF = idx >= docState.totalChapters - 1;
        docState.paraStarts = paraStarts;

        el.docEncoding.textContent = 'EPUB';
        el.docEncoding.hidden = false;

        let startIdx = 0;
        if (targetWord === 'end') {
          startIdx = tokens.length - 1;
        } else if (targetWord === 'lastPara') {
          startIdx = paraStarts.length > 0 ? paraStarts[paraStarts.length - 1] : 0;
        } else if (Number.isInteger(targetWord)) {
          startIdx = Math.max(0, Math.min(tokens.length - 1, targetWord));
        }

        lastContextParaIdx = -1;
        scheduler.setTokens(tokens, startIdx);
        renderWord(tokens[startIdx], startIdx);
        updateSegmentMeta();
        if (!el.tocPanel.hidden) renderToc();

        if (autoStart) {
          scheduler.start();
          updatePlayButton();
        }
        return true;
      } catch {
        showBanner(t(settings.lang, 'epubErrorMsg'), 0);
        return false;
      }
    }
    return false;
  }

  async function loadFileSegment(offset, segmentIndex, targetWord = 'start', autoStart = false) {
    if (!docState.file) return false;
    try {
      const res = await sendWorkerRequest({
        type: 'readSegment',
        file: docState.file,
        offset,
        isMarkdown: docState.isMarkdown,
        preferredEncoding: docState.encoding === 'windows-1252' ? 'windows-1252' : undefined
      });

      if (!res.tokens || res.tokens.length === 0) {
        if (!res.isEOF) {
          return loadFileSegment(res.nextOffset, segmentIndex, targetWord, autoStart);
        }
        return false;
      }

      docState.segmentIndex = segmentIndex;
      docState.segmentOffset = res.startOffset;
      docState.nextOffset = res.nextOffset;
      docState.isEOF = res.isEOF;
      docState.encoding = res.encoding || 'utf-8';
      docState.paraStarts = res.paraStarts || [0];

      if (docState.segmentOffsets.length <= segmentIndex) {
        docState.segmentOffsets[segmentIndex] = res.startOffset;
      }

      el.docEncoding.textContent = docState.encoding.toUpperCase();
      el.docEncoding.hidden = false;

      let startIdx = 0;
      if (targetWord === 'end') {
        startIdx = res.tokens.length - 1;
      } else if (targetWord === 'lastPara') {
        const starts = docState.paraStarts;
        startIdx = starts.length > 0 ? starts[starts.length - 1] : 0;
      } else if (Number.isInteger(targetWord)) {
        startIdx = Math.max(0, Math.min(res.tokens.length - 1, targetWord));
      }

      lastContextParaIdx = -1;
      scheduler.setTokens(res.tokens, startIdx);
      renderWord(res.tokens[startIdx], startIdx);
      updateSegmentMeta();

      if (autoStart) {
        scheduler.start();
        updatePlayButton();
      }
      return true;
    } catch {
      showBanner(t(settings.lang, 'fileErrorMsg'), 0);
      return false;
    }
  }

  const scheduler = createRsvpScheduler({
    getWpm: () => settings.wpm,
    getPauseProfile: () => settings.pauseProfile,
    onWord: (word, idx) => {
      renderWord(word, idx);
      scheduleSave();
    },
    onSegmentEnd: async () => {
      if (docState.format === 'epub' && docState.segmentIndex < docState.totalChapters - 1) {
        const ok = await loadEpubChapter(docState.segmentIndex + 1, 'start', true, 1);
        if (ok) {
          flushProgress();
          return;
        }
      } else if (docState.format === 'pdf' && docState.segmentIndex < docState.totalChapters - 1) {
        const ok = await loadPdfPage(docState.segmentIndex + 1, 'start', true, 1);
        if (ok) {
          flushProgress();
          return;
        }
      } else if (docState.file && docState.format !== 'epub' && docState.format !== 'pdf' && !docState.isEOF) {
        const ok = await loadFileSegment(docState.nextOffset, docState.segmentIndex + 1, 'start', true);
        if (ok) {
          flushProgress();
          return;
        }
      }
      updatePlayButton();
      flushProgress();
      showBanner(t(settings.lang, 'endMsg'), 4000);
    }
  });

  function togglePlayPause() {
    if (!docState.docId) return;
    if (scheduler.isRunning()) {
      scheduler.pause();
      updatePlayButton();
      flushProgress();
    } else {
      const tokens = scheduler.getTokens();
      if (!tokens.length) return;
      tts.stop();
      if (docState.currentWordIndex >= tokens.length - 1 && docState.isEOF) {
        scheduler.setIndex(0);
      } else {
        scheduler.setIndex(docState.currentWordIndex);
      }
      scheduler.start();
      updatePlayButton();
    }
  }

  function toggleTts() {
    if (!docState.docId || !tts.hasVoices()) return;
    if (tts.isSpeaking()) {
      tts.stop();
      return;
    }
    if (scheduler.isRunning()) {
      scheduler.pause();
      updatePlayButton();
    }
    const tokens = scheduler.getTokens();
    if (!tokens.length) return;
    const { end } = findParagraphRange(docState.currentWordIndex);
    const slice = tokens.slice(docState.currentWordIndex, end).join(' ');
    tts.speakText(slice, {
      lang: settings.lang,
      wpm: settings.wpm
    });
  }

  async function restartDocument() {
    if (!docState.docId) return;
    scheduler.pause();
    tts.stop();
    updatePlayButton();

    if (docState.format === 'pdf') {
      const ok = await loadPdfPage(0, 0, false, 1);
      if (ok) {
        await flushProgress();
        showBanner(t(settings.lang, 'restartedMsg'), 2500);
      }
      return;
    }

    if (docState.format === 'epub') {
      const ok = await loadEpubChapter(0, 0, false, 1);
      if (ok) {
        await flushProgress();
        showBanner(t(settings.lang, 'restartedMsg'), 2500);
      }
      return;
    }

    if (docState.file) {
      docState.segmentOffsets = [0];
      const ok = await loadFileSegment(0, 0, 0, false);
      if (ok) {
        await flushProgress();
        showBanner(t(settings.lang, 'restartedMsg'), 2500);
      }
      return;
    }

    const tokens = scheduler.getTokens();
    if (!tokens.length) return;
    lastContextParaIdx = -1;
    scheduler.setIndex(0);
    renderWord(tokens[0], 0);
    showBanner(t(settings.lang, 'restartedMsg'), 2500);
  }

  function stepWord(delta) {
    const tokens = scheduler.getTokens();
    if (!tokens.length) return;
    const wasRunning = scheduler.isRunning();
    if (wasRunning) {
      scheduler.pause();
      updatePlayButton();
    }

    const next = docState.currentWordIndex + delta;
    if (next >= 0 && next < tokens.length) {
      scheduler.setIndex(next);
      renderWord(tokens[next], next);
      flushProgress();
      return;
    }

    if (delta > 0 && docState.format === 'pdf' && docState.segmentIndex < docState.totalChapters - 1) {
      loadPdfPage(docState.segmentIndex + 1, 'start', false, 1).then(flushProgress);
    } else if (delta < 0 && docState.format === 'pdf' && docState.segmentIndex > 0) {
      loadPdfPage(docState.segmentIndex - 1, 'end', false, -1).then(flushProgress);
    } else if (delta > 0 && docState.format === 'epub' && docState.segmentIndex < docState.totalChapters - 1) {
      loadEpubChapter(docState.segmentIndex + 1, 'start', false, 1).then(flushProgress);
    } else if (delta < 0 && docState.format === 'epub' && docState.segmentIndex > 0) {
      loadEpubChapter(docState.segmentIndex - 1, 'end', false, -1).then(flushProgress);
    } else if (delta > 0 && docState.file && !docState.isEOF) {
      loadFileSegment(docState.nextOffset, docState.segmentIndex + 1, 'start', false).then(flushProgress);
    } else if (delta < 0 && docState.file && docState.segmentIndex > 0) {
      const prevIdx = docState.segmentIndex - 1;
      const prevOffset = docState.segmentOffsets[prevIdx] ?? 0;
      loadFileSegment(prevOffset, prevIdx, 'end', false).then(flushProgress);
    }
  }

  function stepParagraph(delta) {
    const tokens = scheduler.getTokens();
    const starts = docState.paraStarts;
    if (!tokens.length || !starts.length) return;

    if (scheduler.isRunning()) {
      scheduler.pause();
      updatePlayButton();
    }

    const { paraIdx } = findParagraphRange(docState.currentWordIndex);
    if (delta < 0 && docState.currentWordIndex > starts[paraIdx]) {
      const wordIdx = starts[paraIdx];
      scheduler.setIndex(wordIdx);
      renderWord(tokens[wordIdx], wordIdx);
      flushProgress();
      return;
    }

    const targetPara = paraIdx + delta;

    if (targetPara >= 0 && targetPara < starts.length) {
      const wordIdx = starts[targetPara];
      scheduler.setIndex(wordIdx);
      renderWord(tokens[wordIdx], wordIdx);
      flushProgress();
      return;
    }

    if (delta > 0 && docState.format === 'pdf' && docState.segmentIndex < docState.totalChapters - 1) {
      loadPdfPage(docState.segmentIndex + 1, 'start', false, 1).then(flushProgress);
    } else if (delta < 0 && docState.format === 'pdf' && docState.segmentIndex > 0) {
      loadPdfPage(docState.segmentIndex - 1, 'lastPara', false, -1).then(flushProgress);
    } else if (delta > 0 && docState.format === 'epub' && docState.segmentIndex < docState.totalChapters - 1) {
      loadEpubChapter(docState.segmentIndex + 1, 'start', false, 1).then(flushProgress);
    } else if (delta < 0 && docState.format === 'epub' && docState.segmentIndex > 0) {
      loadEpubChapter(docState.segmentIndex - 1, 'lastPara', false, -1).then(flushProgress);
    } else if (delta > 0 && docState.file && !docState.isEOF) {
      loadFileSegment(docState.nextOffset, docState.segmentIndex + 1, 'start', false).then(flushProgress);
    } else if (delta < 0 && docState.file && docState.segmentIndex > 0) {
      const prevIdx = docState.segmentIndex - 1;
      const prevOffset = docState.segmentOffsets[prevIdx] ?? 0;
      loadFileSegment(prevOffset, prevIdx, 'lastPara', false).then(flushProgress);
    }
  }

  function setWpm(nextWpm) {
    const clamped = Math.max(100, Math.min(1000, Math.round(nextWpm / 25) * 25));
    settings = saveSettings({ wpm: clamped });
    el.rangeWpm.value = String(settings.wpm);
    el.wpmDisplay.textContent = `${settings.wpm} WPM`;
    el.etaText.textContent = formatEta(docState.currentWordIndex, scheduler.getTokens().length);
  }

  function toggleContext() {
    const opening = el.contextPanel.hidden;
    el.contextPanel.hidden = !opening;
    el.btnToggleContext.setAttribute('aria-expanded', String(opening));
    if (opening) {
      lastContextParaIdx = -1;
      updateContextView(docState.currentWordIndex);
    }
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  function goHome() {
    scheduler.pause();
    tts.stop();
    flushProgress();
    closePdf();
    updatePlayButton();
    el.settingsPanel.hidden = true;
    el.btnToggleSettings.setAttribute('aria-expanded', 'false');
    el.tipsPanel.hidden = true;
    el.btnToggleTips.setAttribute('aria-expanded', 'false');
    el.tocPanel.hidden = true;
    el.btnToc.setAttribute('aria-expanded', 'false');
    el.readerPanel.hidden = true;
    el.loaderPanel.hidden = false;
    renderRecentDocuments();
    window.scrollTo(0, 0);
  }

  function openReaderView() {
    el.loaderPanel.hidden = true;
    el.readerPanel.hidden = false;
    el.docName.textContent = docState.name;
    el.storageIndicator.textContent = isStorageAvailable() ? '' : t(settings.lang, 'ramOnlyBadge');
  }

  async function handleFileSelected(file) {
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    const isPdf = lowerName.endsWith('.pdf') || file.type === 'application/pdf';
    const isEpub = lowerName.endsWith('.epub') || file.type === 'application/epub+zip';
    const isMarkdown = lowerName.endsWith('.md') || lowerName.endsWith('.markdown');
    const isTxt = lowerName.endsWith('.txt') || file.type === 'text/plain' || file.type === 'text/markdown';
    if (!isTxt && !isMarkdown && !isEpub && !isPdf) {
      showBanner(t(settings.lang, 'unsupportedFormat'), 5000);
      return;
    }

    scheduler.pause();
    tts.stop();
    await closePdf();
    updatePlayButton();
    showBanner('');
    setLoading(true);

    try {
      const sig = await computeFileSignature(file);
      docState.docId = sig;
      docState.name = file.name;
      docState.file = file;
      docState.format = isPdf ? 'pdf' : (isEpub ? 'epub' : (isMarkdown ? 'md' : 'txt'));
      docState.isMarkdown = isMarkdown;
      docState.encoding = 'utf-8';
      docState.totalChapters = 0;
      docState.toc = [];
      docState.segmentOffsets = [0];

      let totalSegments = 0;
      let displayTitle = file.name;
      if (isEpub) {
        const meta = await sendWorkerRequest({ type: 'epubOpen', file });
        totalSegments = meta.totalChapters || 0;
        docState.totalChapters = totalSegments;
        docState.toc = Array.isArray(meta.toc) ? meta.toc : [];
        if (meta.title) displayTitle = `${meta.title} (${file.name})`;
        docState.name = displayTitle;
      } else if (isPdf) {
        const meta = await openPdf(file);
        totalSegments = meta.totalPages || 0;
        docState.totalChapters = totalSegments;
        if (meta.title) displayTitle = `${meta.title} (${file.name})`;
        docState.name = displayTitle;
      }

      await upsertDocument({
        id: sig,
        name: displayTitle,
        format: docState.format,
        size: file.size,
        totalSegments
      });

      const saved = await getProgress(sig);
      if (!isStorageAvailable()) {
        showBanner(t(settings.lang, 'ramOnlyMsg'), 0);
      }

      let startOffset = 0;
      let startSeg = 0;
      let startWord = 0;
      if (saved) {
        startOffset = saved.segmentOffset;
        startSeg = saved.segmentIndex;
        startWord = saved.wordIndex;
        docState.segmentOffsets[startSeg] = startOffset;
        setWpm(saved.wpm);
      }

      let loaded = false;
      if (isPdf) {
        loaded = await loadPdfPage(Math.min(startSeg, Math.max(0, totalSegments - 1)), startWord, false, 1);
      } else if (isEpub) {
        loaded = await loadEpubChapter(Math.min(startSeg, Math.max(0, totalSegments - 1)), startWord, false, 1);
      } else {
        loaded = await loadFileSegment(startOffset, startSeg, startWord, false);
      }

      if (!loaded) {
        if (!isPdf || el.statusBanner.hidden) {
          showBanner(t(settings.lang, 'emptyTextMsg'), 5000);
        }
        return;
      }

      openReaderView();
      renderToc();
      if (saved && (saved.segmentIndex > 0 || saved.segmentOffset > 0 || saved.wordIndex > 0)) {
        showBanner(t(settings.lang, 'resumedMsg'), 3500);
      }
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'EPUB_DRM') {
        showBanner(t(settings.lang, 'epubDrmMsg'), 0);
      } else if (code === 'PDF_ENCRYPTED') {
        showBanner(t(settings.lang, 'pdfEncryptedMsg'), 0);
      } else if (isPdf) {
        showBanner(t(settings.lang, 'pdfErrorMsg'), 5000);
      } else if (isEpub) {
        showBanner(t(settings.lang, 'epubErrorMsg'), 5000);
      } else {
        showBanner(t(settings.lang, 'fileErrorMsg'), 5000);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handlePasteLoad() {
    const text = el.pasteInput.value.trim();
    if (!text) {
      showBanner(t(settings.lang, 'emptyTextMsg'), 4000);
      return;
    }

    scheduler.pause();
    updatePlayButton();
    showBanner('');

    try {
      const res = await sendWorkerRequest({
        type: 'parseText',
        text,
        isMarkdown: false
      });
      if (!res.tokens || res.tokens.length === 0) {
        showBanner(t(settings.lang, 'emptyTextMsg'), 4000);
        return;
      }

      docState.docId = 'pasted-text';
      docState.name = t(settings.lang, 'pastedDocName');
      docState.file = null;
      docState.format = 'txt';
      docState.isMarkdown = false;
      docState.encoding = 'utf-8';
      docState.segmentIndex = 0;
      docState.totalChapters = 0;
      docState.toc = [];
      docState.segmentOffset = 0;
      docState.isEOF = true;
      docState.paraStarts = res.paraStarts || [0];

      el.docEncoding.hidden = true;
      renderToc();
      lastContextParaIdx = -1;
      scheduler.setTokens(res.tokens, 0);
      renderWord(res.tokens[0], 0);
      updateSegmentMeta();
      openReaderView();
    } catch {
      showBanner(t(settings.lang, 'fileErrorMsg'), 4000);
    }
  }

  el.btnAmbient.addEventListener('click', async () => {
    await ambient.toggle();
    updateAmbientButton();
  });

  el.btnToggleTips.addEventListener('click', () => {
    const opening = el.tipsPanel.hidden;
    el.tipsPanel.hidden = !opening;
    el.btnToggleTips.setAttribute('aria-expanded', String(opening));
  });

  el.btnToggleSettings.addEventListener('click', () => {
    const opening = el.settingsPanel.hidden;
    el.settingsPanel.hidden = !opening;
    el.btnToggleSettings.setAttribute('aria-expanded', String(opening));
  });

  el.btnFullscreen.addEventListener('click', toggleFullscreen);

  el.selectLang.addEventListener('change', () => {
    settings = saveSettings({ lang: el.selectLang.value });
    el.appVersionBadge.textContent = APP_VERSION;
  applySettingsToUI();
  });

  el.selectTheme.addEventListener('change', () => {
    settings = saveSettings({ theme: el.selectTheme.value });
    el.appVersionBadge.textContent = APP_VERSION;
  applySettingsToUI();
  });

  el.selectFont.addEventListener('change', () => {
    settings = saveSettings({ font: el.selectFont.value });
    el.appVersionBadge.textContent = APP_VERSION;
  applySettingsToUI();
  });

  el.rangeSize.addEventListener('input', () => {
    const size = Number(el.rangeSize.value);
    settings = saveSettings({ fontSize: size });
    document.documentElement.style.setProperty('--reader-size', `${settings.fontSize}px`);
    el.sizeValue.textContent = `${settings.fontSize}px`;
  });

  el.btnResetAll.addEventListener('click', () => {
    settings = resetSettings();
    ambient.setMode(settings.ambientMode);
    ambient.setVolume(settings.ambientVol / 100);
    tts.setVoiceURI('');
    applySettingsToUI();
  });

  el.selectAmbientMode.addEventListener('change', () => {
    const mode = el.selectAmbientMode.value;
    settings = saveSettings({ ambientMode: mode });
    ambient.setMode(mode);
  });

  el.rangeAmbientVol.addEventListener('input', () => {
    const vol = Number(el.rangeAmbientVol.value);
    settings = saveSettings({ ambientVol: vol });
    el.ambientVolValue.textContent = `${settings.ambientVol}%`;
    ambient.setVolume(settings.ambientVol / 100);
  });

  el.selectPauseProfile.addEventListener('change', () => {
    settings = saveSettings({ pauseProfile: el.selectPauseProfile.value });
    el.etaText.textContent = formatEta(docState.currentWordIndex, scheduler.getTokens().length);
  });

  el.selectTtsVoice.addEventListener('change', () => {
    const uri = el.selectTtsVoice.value;
    settings = saveSettings({ ttsVoice: uri });
    tts.setVoiceURI(uri);
  });

  el.fileInput.addEventListener('change', () => {
    const file = el.fileInput.files && el.fileInput.files[0];
    handleFileSelected(file);
    el.fileInput.value = '';
  });

  el.btnTogglePaste.addEventListener('click', () => {
    el.pasteBox.hidden = !el.pasteBox.hidden;
    if (!el.pasteBox.hidden) el.pasteInput.focus();
  });

  el.btnLoadPaste.addEventListener('click', handlePasteLoad);

  el.btnHome.addEventListener('click', goHome);

  el.btnToc.addEventListener('click', () => {
    const opening = el.tocPanel.hidden;
    el.tocPanel.hidden = !opening;
    el.btnToc.setAttribute('aria-expanded', String(opening));
    if (opening) renderToc();
  });

  el.btnRestartDoc.addEventListener('click', restartDocument);
  el.btnChangeDoc.addEventListener('click', goHome);

  el.btnPlayPause.addEventListener('click', togglePlayPause);
  el.btnTts.addEventListener('click', toggleTts);
  el.btnPrevWord.addEventListener('click', () => stepWord(-1));
  el.btnNextWord.addEventListener('click', () => stepWord(1));
  el.btnPrevPara.addEventListener('click', () => stepParagraph(-1));
  el.btnNextPara.addEventListener('click', () => stepParagraph(1));

  el.btnWpmDown.addEventListener('click', () => setWpm(settings.wpm - 25));
  el.btnWpmUp.addEventListener('click', () => setWpm(settings.wpm + 25));
  el.btnWpmReset.addEventListener('click', () => setWpm(300));
  el.rangeWpm.addEventListener('input', () => setWpm(Number(el.rangeWpm.value)));
  el.btnToggleContext.addEventListener('click', toggleContext);

  el.contextWords.addEventListener('click', (event) => {
    const target = event.target.closest('.ctx-word');
    if (!target) return;
    const idx = Number(target.dataset.idx);
    const tokens = scheduler.getTokens();
    if (!Number.isInteger(idx) || idx < 0 || idx >= tokens.length) return;
    if (scheduler.isRunning()) {
      scheduler.pause();
      updatePlayButton();
    }
    scheduler.setIndex(idx);
    renderWord(tokens[idx], idx);
    flushProgress();
  });

  el.rsvpStage.addEventListener('pointerup', (event) => {
    if (!docState.docId) return;
    const rect = el.rsvpStage.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / rect.width;
    if (ratio < 0.3) stepWord(-1);
    else if (ratio > 0.7) stepWord(1);
    else togglePlayPause();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !el.tipsPanel.hidden) {
      event.preventDefault();
      el.tipsPanel.hidden = true;
      el.btnToggleTips.setAttribute('aria-expanded', 'false');
      el.btnToggleTips.focus();
      return;
    }

    if (event.key === 'Escape' && !el.settingsPanel.hidden) {
      event.preventDefault();
      el.settingsPanel.hidden = true;
      el.btnToggleSettings.setAttribute('aria-expanded', 'false');
      el.btnToggleSettings.focus();
      return;
    }

    if (event.key === 'Escape' && !el.tocPanel.hidden) {
      event.preventDefault();
      el.tocPanel.hidden = true;
      el.btnToc.setAttribute('aria-expanded', 'false');
      el.btnToc.focus();
      return;
    }

    if (event.key === 'm' || event.key === 'M') {
      const tag = event.target && event.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      event.preventDefault();
      ambient.toggle().then(updateAmbientButton);
      return;
    }

    if (el.readerPanel.hidden) return;
    const tag = event.target && event.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const mod = event.ctrlKey || event.altKey || event.shiftKey;

    if (event.code === 'Space') {
      event.preventDefault();
      togglePlayPause();
    } else if (event.code === 'ArrowUp') {
      event.preventDefault();
      setWpm(settings.wpm + 25);
    } else if (event.code === 'ArrowDown') {
      event.preventDefault();
      setWpm(settings.wpm - 25);
    } else if (event.code === 'ArrowLeft') {
      event.preventDefault();
      if (mod) stepParagraph(-1);
      else stepWord(-1);
    } else if (event.code === 'ArrowRight') {
      event.preventDefault();
      if (mod) stepParagraph(1);
      else stepWord(1);
    } else if (event.key === 'r' || event.key === 'R') {
      event.preventDefault();
      restartDocument();
    } else if (event.key === 'v' || event.key === 'V') {
      event.preventDefault();
      toggleContext();
    } else if (event.key === 'f' || event.key === 'F') {
      event.preventDefault();
      toggleFullscreen();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (tts.isSpeaking()) tts.stop();
      if (scheduler.isRunning()) {
        scheduler.pause();
        updatePlayButton();
        flushProgress();
      }
    }
  });

  window.addEventListener('pagehide', () => {
    tts.stop();
    flushProgress();
  });

  el.appVersionBadge.textContent = APP_VERSION;
  applySettingsToUI();
  tts.init(populateTtsVoices);
  renderRecentDocuments();

  if (
    'serviceWorker' in navigator &&
    (window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1')
  ) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
});
