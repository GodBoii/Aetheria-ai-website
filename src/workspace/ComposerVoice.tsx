import { lazy, Suspense, useState, type ComponentType } from 'react';
import type { VoiceBeamProps } from 'voice-glow';
import type { VoiceStatus } from './useDictation';
import { useMotionPaused } from '../useMotionPaused';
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

function ProcessingBeam({ theme, paused, borderRadius }: { theme: Theme; paused: boolean; borderRadius: number }) {
  const [start] = useState(() => performance.now());
  return <VoiceBeam theme={theme} paused={paused} borderRadius={borderRadius} flow={0} style={{ height: '100%' }} children={null} motion={() => {
    const elapsed = performance.now() - start;
    const gather = Math.min(elapsed / 250, 1);
    return { gather, offset: gather * .85 * Math.sin(elapsed * 2 * Math.PI / 2200), heldLevel: .55 };
  }} />;
}

export function ComposerVoiceBeam({ status, theme, paused, borderRadius = 16 }: {
  status: VoiceStatus; theme: Theme; paused: boolean; borderRadius?: number;
}) {
  return (
    <div className="composer-voice-beam" aria-hidden="true">
      <Suspense>
        {status.phase === 'listening'
          ? <VoiceBeam stream={status.stream} level={status.mode === 'dictation' && status.speaking ? .65 : 0}
              colorVariant="colorful" theme={theme} paused={paused} borderRadius={borderRadius} style={{ height: '100%' }} children={null} />
          : <ProcessingBeam theme={theme} paused={paused} borderRadius={borderRadius} />}
      </Suspense>
    </div>
  );
}
