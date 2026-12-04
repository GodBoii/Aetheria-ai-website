import { useEffect, useState, type RefObject } from 'react';

const phoneViewport = '(width < 600px), (pointer: coarse) and (orientation: landscape) and (max-width: 960px) and (max-height: 480px)';

export function usePhoneComposer(form: RefObject<HTMLFormElement | null>, active: boolean) {
  const [phone, setPhone] = useState(() => matchMedia(phoneViewport).matches);

  useEffect(() => {
    const media = matchMedia(phoneViewport);
    const update = () => setPhone(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    const composer = form.current;
    const workspace = composer?.closest<HTMLElement>('.aetheria-home');
    if (!phone || !active || !viewport || !composer || !workspace) return;
    const root = document.documentElement;
    let frame = 0;

    function update() {
      if (!viewport || !composer || !workspace) return;
      // The layout viewport can stay full-height behind the phone keyboard.
      const inset = viewport.scale === 1 ? Math.max(0, root.clientHeight - viewport.height - viewport.offsetTop) : 0;
      const bounds = composer.getBoundingClientRect();
      workspace.style.setProperty('--composer-keyboard-inset', `${Math.round(inset)}px`);
      workspace.style.setProperty('--phone-composer-height', `${Math.ceil(bounds.height)}px`);
      composer.style.setProperty('--composer-menu-space', `${Math.max(0, Math.floor(bounds.top - viewport.offsetTop - 18))}px`);
    }

    function queueUpdate() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    }

    update();
    const resize = new ResizeObserver(queueUpdate);
    resize.observe(composer);
    viewport.addEventListener('resize', queueUpdate);
    viewport.addEventListener('scroll', queueUpdate);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      viewport.removeEventListener('resize', queueUpdate);
      viewport.removeEventListener('scroll', queueUpdate);
      workspace.style.removeProperty('--composer-keyboard-inset');
      workspace.style.removeProperty('--phone-composer-height');
      composer.style.removeProperty('--composer-menu-space');
    };
  }, [active, form, phone]);

  return phone;
}
