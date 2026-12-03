import { useEffect, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { isRecord } from '../onboarding/model';

type VoiceMode = 'dictation' | 'smart';
type VoiceStatus = { mode: VoiceMode; phase: 'listening' | 'transcribing' };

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

export function useDictation({ request, onText, onError }: { request: ApiRequest; onText: (value: string) => void; onError: (message: string) => void }) {
  const [status, setStatus] = useState<VoiceStatus>();
  const recording = useRef<{ stop: () => void }>(null);
  const inProgress = useRef<AbortController>(null);

  function discard() {
    inProgress.current?.abort();
    inProgress.current = null;
    recording.current?.stop();
    recording.current = null;
    setStatus(undefined);
  }

  useEffect(() => () => {
    inProgress.current?.abort();
    recording.current?.stop();
  }, []);

  async function toggle(mode: VoiceMode) {
    if (recording.current) {
      recording.current.stop();
      return;
    }
    if (inProgress.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onError('Voice input is unavailable in this browser.');
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    inProgress.current = controller;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (signal.aborted) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      let recorder: MediaRecorder;
      try { recorder = new MediaRecorder(stream); }
      catch (error) {
        stream.getTracks().forEach(track => track.stop());
        throw error;
      }
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => { if (!signal.aborted) onError('Voice recording failed. Try again.'); discard(); };
      const timer = window.setTimeout(stop, 116_000);
      function stop() {
        window.clearTimeout(timer);
        if (recorder.state !== 'inactive') recorder.stop();
        stream.getTracks().forEach(track => track.stop());
      }
      recorder.onstop = () => {
        recording.current = null;
        if (signal.aborted) return;
        setStatus({ mode, phase: 'transcribing' });
        void audioWav(new Blob(chunks, { type: recorder.mimeType })).then(audio => {
          signal.throwIfAborted();
          return request('/api/mic/transcribe', { method: 'POST', body: { audio, format: 'wav', language: 'en' }, signal });
        }).then(result => {
          if (signal.aborted) return;
          const text = isRecord(result) ? result.text ?? result.raw_text : null;
          if (typeof text !== 'string' || !text.trim()) throw new Error('No speech detected.');
          onText(text.trim());
        }).catch(error => {
          if (!signal.aborted) onError(error instanceof Error ? error.message : 'Voice input could not be transcribed.');
        }).finally(() => {
          if (inProgress.current === controller) {
            inProgress.current = null;
            setStatus(undefined);
          }
        });
      };
      try { recorder.start(); }
      catch (error) {
        stop();
        throw error;
      }
      recording.current = { stop };
      setStatus({ mode, phase: 'listening' });
    } catch (error) {
      if (!signal.aborted) onError(error instanceof Error ? error.message : 'Microphone access failed.');
      if (inProgress.current === controller) inProgress.current = null;
    }
  }
  return { status, toggle, discard };
}
