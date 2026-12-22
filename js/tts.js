export function createTtsReader({ onStateChange } = {}) {
  const synth = typeof window !== 'undefined' && 'speechSynthesis' in window
    ? window.speechSynthesis
    : null;

  let voices = [];
  let selectedVoiceURI = '';
  let speaking = false;
  let voicesListenerAttached = false;
  let onVoicesReadyCb = null;

  function isSupported() {
    return Boolean(synth && typeof window.SpeechSynthesisUtterance === 'function');
  }

  function refreshVoices() {
    if (!isSupported()) return [];
    try {
      const list = synth.getVoices() || [];
      voices = list.slice().sort((a, b) => (a.lang || '').localeCompare(b.lang || ''));
    } catch {
      voices = [];
    }
    if (onVoicesReadyCb) onVoicesReadyCb(voices);
    return voices;
  }

  function init(onVoicesReady) {
    onVoicesReadyCb = typeof onVoicesReady === 'function' ? onVoicesReady : null;
    if (!isSupported()) return [];
    refreshVoices();
    if (!voicesListenerAttached && 'onvoiceschanged' in synth) {
      synth.addEventListener('voiceschanged', refreshVoices);
      voicesListenerAttached = true;
    }
    return voices;
  }

  function getVoices() {
    return voices;
  }

  function hasVoices() {
    return voices.length > 0;
  }

  function setVoiceURI(uri) {
    selectedVoiceURI = String(uri || '');
  }

  function pickVoice(langHint) {
    if (!voices.length) return null;
    if (selectedVoiceURI) {
      const found = voices.find((v) => v.voiceURI === selectedVoiceURI);
      if (found) return found;
    }
    const hint = String(langHint || 'es').toLowerCase().slice(0, 2);
    return voices.find((v) => (v.lang || '').toLowerCase().startsWith(hint)) || voices[0];
  }

  function notify() {
    if (typeof onStateChange === 'function') {
      onStateChange(speaking);
    }
  }

  function stop() {
    if (!isSupported()) return;
    speaking = false;
    try {
      synth.cancel();
    } catch {
      // Ignore cancel error
    }
    notify();
  }

  function speakText(text, { lang = 'es', wpm = 300, onEnd } = {}) {
    if (!isSupported() || !hasVoices()) return false;
    const clean = String(text || '').trim();
    if (!clean) return false;

    stop();

    const utterance = new window.SpeechSynthesisUtterance(clean);
    const voice = pickVoice(lang);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang || lang;
    } else {
      utterance.lang = lang;
    }

    // Rough mapping: 180-220 WPM ≈ 1.0x natural speech rate; clamped safely to [0.7, 1.8]
    const rate = Math.max(0.7, Math.min(1.8, (Number(wpm) || 220) / 220));
    utterance.rate = Number(rate.toFixed(2));

    utterance.onstart = () => {
      speaking = true;
      notify();
    };
    utterance.onend = () => {
      speaking = false;
      notify();
      if (typeof onEnd === 'function') onEnd();
    };
    utterance.onerror = () => {
      speaking = false;
      notify();
    };

    try {
      speaking = true;
      notify();
      synth.speak(utterance);
      return true;
    } catch {
      speaking = false;
      notify();
      return false;
    }
  }

  return {
    isSupported,
    init,
    refreshVoices,
    getVoices,
    hasVoices,
    setVoiceURI,
    isSpeaking: () => speaking,
    speakText,
    stop
  };
}
