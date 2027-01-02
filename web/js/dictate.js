// =========================================================================
// On-Device Whisper Dictation (MediaRecorder -> POST /api/notes/dictate)
// Works identically on iPhone Safari, iPad Safari, Opera, Chrome, and desktop
// =========================================================================

let mediaRecorder = null;
let mediaStream = null;
let audioChunks = [];
let timerInterval = null;
let recordingStartMs = 0;
let isRecording = false;
let isTranscribing = false;
let activeMimeType = 'audio/webm';

function pickSupportedMimeType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/mp4',
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
  ];
  for (const t of candidates) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return '';
}

function formatElapsed(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function updateWordCount() {
  const ta = document.getElementById('dictate-transcript');
  const countEl = document.getElementById('dictate-word-count');
  if (!ta || !countEl) return;
  const text = ta.value.trim();
  const words = text ? text.split(/\s+/).length : 0;
  countEl.textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
}

function setUI(mode, statusText) {
  const panel = document.querySelector('.dictate-panel');
  const btn = document.getElementById('btn-dictate-toggle');
  const txt = document.getElementById('dictate-status-text');
  if (panel) {
    panel.classList.toggle('is-recording', mode === 'recording');
    panel.classList.toggle('is-transcribing', mode === 'transcribing');
  }
  if (btn) {
    btn.disabled = mode === 'transcribing';
    btn.textContent = mode === 'recording'
      ? 'Stop & transcribe'
      : (mode === 'transcribing' ? 'Transcribing...' : 'Start recording');
  }
  if (txt && statusText) txt.textContent = statusText;
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function releaseStream() {
  if (mediaStream) {
    for (const track of mediaStream.getTracks()) {
      try { track.stop(); } catch (_) {}
    }
    mediaStream = null;
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read audio recording.'));
    reader.readAsDataURL(blob);
  });
}

function appendTranscript(text) {
  const ta = document.getElementById('dictate-transcript');
  const trimmed = String(text || '').trim();
  if (!ta || !trimmed) return;
  const cur = ta.value;
  const needsSpace = cur.length > 0 && !/\s$/.test(cur);
  ta.value = `${cur}${needsSpace ? ' ' : ''}${trimmed}`;
  updateWordCount();
}

export function stopWhisperDictation() {
  stopTimer();
  if (mediaRecorder && isRecording) {
    try { mediaRecorder.stop(); } catch (_) {}
    return;
  }
  isRecording = false;
  releaseStream();
  if (!isTranscribing) setUI('idle', 'Ready');
}

export function cancelWhisperDictation() {
  stopTimer();
  isRecording = false;
  if (mediaRecorder) {
    mediaRecorder.onstop = null;
    mediaRecorder.ondataavailable = null;
    try { if (mediaRecorder.state !== 'inactive') mediaRecorder.stop(); } catch (_) {}
    mediaRecorder = null;
  }
  audioChunks = [];
  releaseStream();
  if (!isTranscribing) setUI('idle', 'Ready');
}

export function setupWhisperDictation({ api, showToast, onInsert }) {
  const toggleBtn = document.getElementById('btn-dictate-toggle');
  const ta = document.getElementById('dictate-transcript');
  const clearBtn = document.getElementById('btn-dictate-clear');
  const copyBtn = document.getElementById('btn-dictate-copy');
  const insertBtn = document.getElementById('btn-dictate-insert');
  if (!toggleBtn || !ta || toggleBtn.dataset.bound === '1') return;
  toggleBtn.dataset.bound = '1';

  async function transcribeBlob(blob, mimeType) {
    isTranscribing = true;
    setUI('transcribing', 'Transcribing locally...');
    try {
      const dataUrl = await blobToBase64(blob);
      const res = await api('/api/notes/dictate', {
        method: 'POST',
        body: JSON.stringify({
          audio_base64: dataUrl,
          mime_type: mimeType || blob.type || 'audio/webm',
          language: 'en',
        }),
      });
      if (!res || !res.ok) {
        throw new Error((res && res.error) || 'Transcription failed.');
      }
      if (res.text) {
        appendTranscript(res.text);
        showToast('Transcribed with local Whisper.');
      } else {
        showToast('No speech detected in recording.');
      }
      setUI('idle', 'Ready');
    } catch (err) {
      setUI('idle', 'Error');
      showToast(`Dictation failed: ${err.message}`, true);
    } finally {
      isTranscribing = false;
    }
  }

  async function startRecording() {
    if (isRecording || isTranscribing) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('Audio recording is not supported in this browser.', true);
      setUI('idle', 'Unsupported');
      return;
    }

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (_) {
      showToast('Microphone permission denied. Allow microphone access in browser settings.', true);
      setUI('idle', 'Mic denied');
      return;
    }

    audioChunks = [];
    const preferredMime = pickSupportedMimeType();
    try {
      mediaRecorder = preferredMime
        ? new MediaRecorder(mediaStream, { mimeType: preferredMime })
        : new MediaRecorder(mediaStream);
    } catch (_) {
      mediaRecorder = new MediaRecorder(mediaStream);
    }
    activeMimeType = mediaRecorder.mimeType || preferredMime || 'audio/webm';

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) audioChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
      stopTimer();
      isRecording = false;
      const chunks = audioChunks.slice();
      const mime = activeMimeType;
      audioChunks = [];
      mediaRecorder = null;
      releaseStream();

      if (chunks.length === 0) {
        setUI('idle', 'Ready');
        return;
      }
      const blob = new Blob(chunks, { type: mime });
      if (blob.size < 200) {
        showToast('Recording was too short.', true);
        setUI('idle', 'Ready');
        return;
      }
      transcribeBlob(blob, mime);
    };

    isRecording = true;
    recordingStartMs = Date.now();
    setUI('recording', 'Recording 0:00');
    timerInterval = setInterval(() => {
      setUI('recording', `Recording ${formatElapsed(Date.now() - recordingStartMs)}`);
    }, 500);

    mediaRecorder.start();
  }

  toggleBtn.addEventListener('click', () => {
    if (isRecording) stopWhisperDictation();
    else startRecording();
  });

  ta.addEventListener('input', updateWordCount);

  clearBtn?.addEventListener('click', () => {
    ta.value = '';
    updateWordCount();
  });

  copyBtn?.addEventListener('click', async () => {
    const text = ta.value.trim();
    if (!text) {
      showToast('Nothing to copy yet.', true);
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied dictated text.');
    } catch (_) {
      showToast('Could not copy to clipboard.', true);
    }
  });

  insertBtn?.addEventListener('click', () => {
    const text = ta.value.trim();
    if (!text) {
      showToast('Record or type some text first.', true);
      return;
    }
    if (isRecording) cancelWhisperDictation();
    ta.value = '';
    updateWordCount();
    if (typeof onInsert === 'function') onInsert(text);
  });

  updateWordCount();
}
