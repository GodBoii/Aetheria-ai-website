import { useId } from 'react';

const starters = [
  {
    title: 'Cinematic opening', detail: 'Slow pan · 15 sec',
    prompt: 'Create a 15-second cinematic opening. Pan slowly over misty mountains at sunrise, with soft ambient sound and a fade to black.',
    artwork: (id: string) => <>
      <defs><linearGradient id={id} x2="0" y2="1"><stop stopColor="#8878d2"/><stop offset=".68" stopColor="#ffbe99"/></linearGradient></defs>
      <rect width="96" height="54" fill={`url(#${id})`}/><circle cx="63" cy="24" r="10" fill="#fff1cb"/>
      <path fill="#996887" d="M0 28 21 15 47 33 83 22 96 29V54H0Z"/>
      <path fill="#553d73" d="M0 18 36 32 60 41 96 23V54H0Z"/>
      <path fill="#241f42" d="M0 30 47 47 96 32V54H0Z"/>
    </>,
  },
  {
    title: 'Kinetic typography', detail: 'Animated titles · 8 sec',
    prompt: 'Animate the words “In motion” for 8 seconds. Slide the letters into place on the beat, hold for a moment, then loop seamlessly.',
    artwork: () => <>
      <rect width="96" height="54" fill="#c0acf9"/>
      <g transform="skewX(-12)" fontFamily="Arial, sans-serif" fontSize="29" fontWeight="900" letterSpacing="-2" fill="#241846">
        <text x="9" y="24">IN</text><text x="15" y="48" textLength="85" lengthAdjust="spacingAndGlyphs">MOTION</text>
      </g><path stroke="#241846" strokeWidth="3" d="M39 15H89m-7-7 7 7-7 7"/>
    </>,
  },
  {
    title: 'Product reveal', detail: 'Studio lighting · 10 sec',
    prompt: 'Make a 10-second product reveal with a rotating close-up, a sweep of studio light and a clean final shot. The product is ',
    artwork: (id: string) => <>
      <defs><linearGradient id={id} x2="1" y2=".3"><stop stopColor="#386365"/><stop offset=".5" stopColor="#dcfff2"/><stop offset="1" stopColor="#699d93"/></linearGradient></defs>
      <rect width="96" height="54" fill="#143b40"/>
      <ellipse cx="48" cy="54" rx="40" ry="7" fill="#82cbbb"/>
      <g transform="rotate(24 48 25)"><rect x="34" y="6" width="28" height="38" rx="5" fill={`url(#${id})`}/>
      <ellipse cx="48" cy="8" rx="13" ry="3" fill="#e1fff7"/><circle cx="48" cy="26" r="5" fill="#204945"/></g>
    </>,
  },
];

export function CreationStart({ state, onPrompt, onNewChat }: {
  state: 'loading' | 'running' | 'ready';
  onPrompt: (prompt: string) => void;
  onNewChat: () => void;
}) {
  const prefix = useId();
  return <section className="creation-start">
    <h2 aria-live="polite">{state === 'loading' ? 'Loading videos…' : state === 'running' ? 'Edit in progress' : 'Start a video'}</h2>
    {state === 'running' && <p>Your video will appear here when it’s ready.</p>}
    {state === 'ready' && <>
      <p>Describe your idea or pick a prompt to edit.</p>
      <div className="creation-starters" role="group" aria-label="Video prompts">
        {starters.map((item, index) => <button type="button" key={item.title} onClick={() => onPrompt(item.prompt)}>
          <svg aria-hidden="true" viewBox="0 0 96 54">{item.artwork(prefix + index)}</svg>
          <span>{item.title}<small>{item.detail}</small></span>
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 15 15 5M5 5h10v10" />
          </svg>
        </button>)}
      </div>
    </>}
    <footer><button type="button" onClick={onNewChat}>New chat</button></footer>
  </section>;
}
