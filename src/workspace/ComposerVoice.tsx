import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import type { VoiceBeamProps } from 'voice-glow';
import type { VoiceStatus } from './useDictation';
import './composer-voice.css';

const VoiceRing = lazy(() => import('voice-ring').then(
  module => ({ default: module.VoiceRing }),
  () => ({ default: () => <span className="composer-ring-fallback" /> }),
));
const VoiceBeam = lazy<ComponentType<VoiceBeamProps>>(() => import('voice-glow').then(
  module => ({ default: module.VoiceBeam }),
  () => ({ default: () => null }),
));
type Theme = 'dark' | 'light';

export function DictationWave({ speaking }: { speaking: boolean }) {
  return <span className="composer-dictation-wave" data-speaking={speaking} aria-hidden="true">
    <i /><i /><i /><i /><i />
  </span>;
}

function useMotionPaused() {
  const [paused, setPaused] = useState(() => document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    function update() { setPaused(document.hidden || motion.matches); }
    motion.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      motion.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return paused;
}

export function SmartVoiceRing({ status, theme }: { status: VoiceStatus; theme: Theme }) {
  const paused = useMotionPaused();
  return (
    <span className="composer-smart-ring" aria-hidden="true">
      <Suspense fallback={<span className="composer-ring-fallback" />}>
        <VoiceRing type="ring" size={64} theme={theme} paused={paused}
          state={status.phase === 'listening' ? 'listening' : 'processing'} stream={status.mode === 'smart' && status.phase === 'listening' ? status.stream : undefined} />
      </Suspense>
    </span>
  );
}

function ProcessingBeam({ theme, paused }: { theme: Theme; paused: boolean }) {
  const [start] = useState(() => performance.now());
  return <VoiceBeam theme={theme} paused={paused} borderRadius={16} flow={0} style={{ height: '100%' }} children={null} motion={() => {
    const elapsed = performance.now() - start;
    const gather = Math.min(elapsed / 250, 1);
    return { gather, offset: gather * .85 * Math.sin(elapsed * 2 * Math.PI / 2200), heldLevel: .55 };
  }} />;
}

export function SmartVoiceBeam({ status, theme }: { status: VoiceStatus; theme: Theme }) {
  const paused = useMotionPaused();
  return (
    <div className="composer-smart-beam" aria-hidden="true">
      <Suspense>
        {status.mode === 'smart' && status.phase === 'listening'
          ? <VoiceBeam stream={status.stream} theme={theme} paused={paused} borderRadius={16} style={{ height: '100%' }} children={null} />
          : <ProcessingBeam theme={theme} paused={paused} />}
      </Suspense>
    </div>
  );
}
