import { useEffect, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { isRecord } from '../onboarding/model';

type VoiceMode = 'dictation' | 'smart';
export type VoiceStatus =
  | { mode: VoiceMode; phase: 'starting' | 'transcribing' }
  | { mode: 'dictation'; phase: 'listening'; speaking: boolean; stream?: MediaStream }
  | { mode: 'smart'; phase: 'listening'; stream: MediaStream };

interface BrowserRecognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

declare global {
  interface Window {
    SpeechRecognition?: new () => BrowserRecognizer;
    webkitSpeechRecognition?: new () => BrowserRecognizer;
  }
}

const dictationErrors: Record<string, string> = {
  'not-allowed': 'Allow microphone access in your browser to use dictation.',
  'service-not-allowed': 'The browser’s speech service is unavailable. Try Chrome or use the smart mic.',
  'audio-capture': 'No microphone is available. Check your browser’s microphone settings.',
  'no-speech': 'No speech detected. Try again.',
  network: 'The browser’s speech service could not connect. Try Chrome or use the smart mic.',
  'language-not-supported': 'Dictation is unavailable for your browser’s current language.',
};

const noDictationText = 'No speech was transcribed. Try again or use your keyboard’s microphone.';
const dictationStopTimeoutMs = 5_000;

interface VoiceSession {
  mode: VoiceMode;
  stop: () => void;
  cancel: () => void;
}

async function audioWav(blob: Blob) {
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    const targetRate = 16_000;
    const output = new OfflineAudioContext(1, Math.max(1, Math.ceil(audio.duration * targetRate)), targetRate);
    const source = output.createBufferSource();
    source.buffer = audio;
    source.connect(output.destination);
    source.start();
    const samples = (await output.startRendering()).getChannelData(0);
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    function tag(offset: number, text: string) {
      for (let index = 0; index < text.length; index++) view.setUint8(offset + index, text.charCodeAt(index));
    }
    tag(0, 'RIFF');
    view.setUint32(4, buffer.byteLength - 8, true);
    tag(8, 'WAVE');
    tag(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, targetRate, true);
    view.setUint32(28, targetRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    tag(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    samples.forEach((sample, index) => view.setInt16(44 + index * 2, Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), true));
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') resolve(reader.result.split(',')[1] ?? '');
        else reject(new Error('Could not encode voice input.'));
      };
      reader.onerror = () => reject(reader.error ?? new Error('Could not encode voice input.'));
      reader.readAsDataURL(new Blob([buffer], { type: 'audio/wav' }));
    });
  } finally {
    await context.close();
  }
}

export function useComposerVoice({ request, active, onText, onError }: {
  request: ApiRequest;
  active: boolean;
  onText: (value: string, mode: VoiceMode) => void;
  onError: (message: string) => void;
}) {
  const [status, setStatus] = useState<VoiceStatus>();
  const [interimTranscript, setInterimTranscript] = useState('');
  const current = useRef<VoiceSession>(null);

  function finish(session: VoiceSession, error?: string) {
    if (current.current !== session) return;
    current.current = null;
    setStatus(undefined);
    setInterimTranscript('');
    if (error) onError(error);
  }

  useEffect(() => {
    if (!active) {
      setStatus(undefined);
      setInterimTranscript('');
    }
    return () => {
      const session = current.current;
      current.current = null;
      session?.cancel();
    };
  }, [active]);

  function startDictation() {
    const Recognizer = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recognizer) {
      onError('This browser doesn’t support speech dictation. Try Chrome or use the smart mic.');
      return;
    }
    const recognition = new Recognizer();
    recognition.lang = navigator.language || 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;
    let stopping = false;
    let speaking = false;
    let receivedFinalText = false;
    let stopTimeout: number | undefined;
    let stream: MediaStream | undefined;
    function releaseMeter() {
      stream?.getTracks().forEach(track => track.stop());
      stream = undefined;
    }
    const session: VoiceSession = {
      mode: 'dictation',
      stop() {
        if (stopping) return;
        stopping = true;
        releaseMeter();
        setStatus({ mode: 'dictation', phase: 'transcribing' });
        stopTimeout = window.setTimeout(() => {
          finish(session, 'The browser’s speech service did not finish. Try again or use your keyboard’s microphone.');
          recognition.abort();
        }, dictationStopTimeoutMs);
        recognition.stop();
      },
      cancel() {
        window.clearTimeout(stopTimeout);
        releaseMeter();
        recognition.abort();
      },
    };
    function listen() {
      if (current.current === session && !stopping) setStatus({ mode: 'dictation', phase: 'listening', speaking, stream });
    }
    recognition.onstart = () => {
      listen();
      if (current.current !== session || stopping) return;
      // On touch-first devices, let speech recognition own the microphone.
      if (window.matchMedia('(pointer: coarse)').matches) return;
      const meter = navigator.mediaDevices?.getUserMedia({ audio: true });
      // Speech events still drive the glow if the browser cannot share the microphone.
      void meter?.then(input => {
        if (current.current !== session || stopping) {
          input.getTracks().forEach(track => track.stop());
          return;
        }
        stream = input;
        listen();
      }).catch(() => {});
    };
    recognition.onspeechstart = () => { speaking = true; listen(); };
    recognition.onspeechend = () => { speaking = false; listen(); };
    recognition.onend = () => {
      window.clearTimeout(stopTimeout);
      releaseMeter();
      finish(session, receivedFinalText ? undefined : noDictationText);
    };
    recognition.onerror = ({ error }) => {
      window.clearTimeout(stopTimeout);
      releaseMeter();
      finish(session, error === 'aborted' ? undefined : dictationErrors[error] ?? 'Dictation failed. Try again.');
    };
    recognition.onresult = ({ resultIndex, results }) => {
      if (current.current !== session) return;
      const finalized: string[] = [];
      const interim: string[] = [];
      for (let index = 0; index < results.length; index++) {
        const { 0: { transcript }, isFinal } = results[index];
        const phrase = transcript.trim();
        if (!phrase) continue;
        if (!isFinal) interim.push(phrase);
        else if (index >= resultIndex) finalized.push(phrase);
      }
      if (finalized.length) {
        receivedFinalText = true;
        onText(finalized.join(' '), 'dictation');
      }
      setInterimTranscript(interim.join(' '));
    };
    current.current = session;
    setStatus({ mode: 'dictation', phase: 'starting' });
    try { recognition.start(); }
    catch { finish(session, 'Could not start dictation. Check your microphone permissions.'); }
  }

  async function startSmart() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onError('Smart voice input is unavailable in this browser.');
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let stream: MediaStream | undefined;
    let recorder: MediaRecorder | undefined;
    let timer: number | undefined;
    function stopRecording() {
      window.clearTimeout(timer);
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      stream?.getTracks().forEach(track => track.stop());
    }
    const session: VoiceSession = {
      mode: 'smart',
      stop: stopRecording,
      cancel() { controller.abort(); stopRecording(); },
    };
    current.current = session;
    setStatus({ mode: 'smart', phase: 'starting' });
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (signal.aborted) {
        stopRecording();
        return;
      }
      recorder = new MediaRecorder(stream);
      const mimeType = recorder.mimeType;
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => {
        finish(session, 'Voice recording failed. Try again.');
        session.cancel();
      };
      recorder.onstop = () => {
        stopRecording();
        if (signal.aborted) return;
        if (!chunks.length) {
          finish(session, 'No audio was recorded. Try again.');
          return;
        }
        setStatus({ mode: 'smart', phase: 'transcribing' });
        void audioWav(new Blob(chunks, { type: mimeType })).then(audio => {
          signal.throwIfAborted();
          return request('/api/mic/transcribe', { timeoutMs: 105_000, method: 'POST', body: { audio, format: 'wav', language: /^[a-z]{2}(?=-|$)/.exec(navigator.language.toLowerCase())?.[0] ?? '' }, signal });
        }).then(result => {
          if (signal.aborted) return;
          const text = isRecord(result) ? result.text ?? result.raw_text : null;
          if (typeof text !== 'string' || !text.trim()) throw new Error('No speech detected.');
          onText(text.trim(), 'smart');
        }).catch(error => {
          if (!signal.aborted) finish(session, error instanceof Error ? error.message : 'Voice input could not be transcribed.');
        }).finally(() => {
          finish(session);
        });
      };
      recorder.start();
      timer = window.setTimeout(stopRecording, 116_000);
      setStatus({ mode: 'smart', phase: 'listening', stream });
    } catch (error) {
      stopRecording();
      if (!signal.aborted) finish(session, error instanceof Error ? error.message : 'Microphone access failed.');
    }
  }

  function toggle(mode: VoiceMode) {
    if (current.current) {
      const session = current.current;
      if (session.mode !== mode) return;
      if (status?.phase === 'listening') session.stop();
      else if (status?.phase === 'starting') {
        finish(session);
        session.cancel();
      }
      return;
    }
    if (!active) return;
    onError('');
    if (mode === 'dictation') startDictation();
    else void startSmart();
  }

  return { status, interimTranscript, toggle };
}
