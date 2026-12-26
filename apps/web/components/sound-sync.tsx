'use client';

import { usePrefs } from '@/lib/preferences';
import { configureSound, playSound, restoreSound, unlockAudio } from '@/lib/sound';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

const PRESSED = 'button, a[href], summary, [role="button"], [role="option"]';
const CHANGED = 'select, input[type="checkbox"], input[type="radio"]';

/**
 * One rule for every control, so that none is silent: a click for what is
 * pressed or chosen, `data-sound="close"` on what closes or cancels, and
 * `data-sound="none"` on a part of the page that plays its own.
 */
function interactionSound(e: Event, client: QueryClient) {
  const target = e.target;
  if (!e.isTrusted || !(target instanceof Element)) return;
  const control = target.closest<HTMLElement>(e.type === 'click' ? PRESSED : CHANGED);
  const own = target.closest<HTMLElement>('[data-sound]')?.dataset.sound;
  if (own === 'none' || (!control && !own) || control?.matches(':disabled')) return;
  const close = own === 'close' && e.type === 'click';
  // Sending a form always ends with its own sound: done, or an error.
  if (!close && control instanceof HTMLButtonElement && control.type === 'submit' && control.form) return;
  // After the handlers: a more specific sound they play takes the place of this one.
  setTimeout(() => {
    if (close) return playSound('close');
    // Something is being saved: the sound of the result is about to come.
    if (client.isMutating({ predicate: (m) => !m.meta?.silent }) > 0) return;
    playSound('click');
  }, 0);
}

/** Keeps the UI sound engine in sync with the user's saved preferences. */
export function SoundSync() {
  const { soundEnabled, soundVolume, soundStyle, soundClicks } = usePrefs();
  useEffect(() => {
    configureSound({ enabled: soundEnabled, volume: soundVolume, style: soundStyle, clicks: soundClicks });
  }, [soundEnabled, soundVolume, soundStyle, soundClicks]);
  return null;
}

/** The sounds of the whole app, login included: outside the gate, before it. */
export function InteractionSounds() {
  const client = useQueryClient();
  useEffect(() => {
    restoreSound();
    const h = (e: Event) => interactionSound(e, client);
    // Capture phase: also what stops its events, or is gone once pressed.
    window.addEventListener('click', h, true);
    window.addEventListener('change', h, true);
    return () => {
      window.removeEventListener('click', h, true);
      window.removeEventListener('change', h, true);
    };
  }, [client]);

  // Warm up the audio context on the first user gesture (capture phase, so it
  // runs before any handler that plays a sound) → the first tone is full volume.
  useEffect(() => {
    const h = () => unlockAudio();
    const opts = { once: true, capture: true } as const;
    window.addEventListener('pointerdown', h, opts);
    window.addEventListener('keydown', h, opts);
    return () => {
      window.removeEventListener('pointerdown', h, true);
      window.removeEventListener('keydown', h, true);
    };
  }, []);
  return null;
}
