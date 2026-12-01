import { useCallback, useEffect, useState } from 'react';

export interface Prefs {
  reduceMotion: boolean;
  sound: boolean;
}

const KEY = 'cm-prefs';

function systemReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Prefs>;
      return { reduceMotion: p.reduceMotion === true, sound: p.sound !== false };
    }
  } catch {
    // 讀不到偏好就用預設值。
  }
  return { reduceMotion: systemReducedMotion(), sound: true };
}

export function usePrefs(): [Prefs, (patch: Partial<Prefs>) => void] {
  const [prefs, setPrefs] = useState<Prefs>(load);
  useEffect(() => {
    document.documentElement.dataset.motion = prefs.reduceMotion ? 'reduce' : 'full';
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      // 偏好只存在本頁。
    }
  }, [prefs]);
  const update = useCallback((patch: Partial<Prefs>) => setPrefs((p) => ({ ...p, ...patch })), []);
  return [prefs, update];
}

let ctx: AudioContext | null = null;

export function beep(kind: 'turn' | 'error' | 'place'): void {
  try {
    ctx ??= new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const freq = { turn: 660, error: 220, place: 440 }[kind];
    osc.frequency.value = freq;
    osc.type = kind === 'error' ? 'square' : 'sine';
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.2);
  } catch {
    // 瀏覽器不允許播放時略過音效。
  }
}
