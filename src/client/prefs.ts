import { useCallback, useEffect, useRef, useState } from 'react';

export interface Prefs {
  reduceMotion: boolean;
  sound: boolean;
}

const KEY = 'cm-prefs';

function systemReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 只讀使用者明確改過的欄位；沒改過的欄位跟隨系統設定或預設值。 */
function loadExplicit(): Partial<Prefs> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as Partial<Prefs>;
    const out: Partial<Prefs> = {};
    if (typeof p.reduceMotion === 'boolean') out.reduceMotion = p.reduceMotion;
    if (typeof p.sound === 'boolean') out.sound = p.sound;
    return out;
  } catch {
    return {};
  }
}

export function usePrefs(): [Prefs, (patch: Partial<Prefs>) => void] {
  const explicit = useRef<Partial<Prefs>>(loadExplicit());
  const [prefs, setPrefs] = useState<Prefs>(() => ({
    reduceMotion: explicit.current.reduceMotion ?? systemReducedMotion(),
    sound: explicit.current.sound ?? true,
  }));
  useEffect(() => {
    document.documentElement.dataset.motion = prefs.reduceMotion ? 'reduce' : 'full';
  }, [prefs.reduceMotion]);
  const update = useCallback((patch: Partial<Prefs>) => {
    explicit.current = { ...explicit.current, ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(explicit.current));
    } catch {
      // 偏好只存在本頁。
    }
    setPrefs((p) => ({ ...p, ...patch }));
  }, []);
  return [prefs, update];
}

let ctx: AudioContext | null = null;

export type BeepKind = 'turn' | 'error' | 'place' | 'lamp' | 'crystal' | 'book';

const BEEP_FREQ: Record<BeepKind, number> = { turn: 660, error: 220, place: 440, lamp: 330, crystal: 1320, book: 520 };

export function beep(kind: BeepKind): void {
  try {
    ctx ??= new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = BEEP_FREQ[kind];
    osc.type = kind === 'error' ? 'square' : kind === 'lamp' ? 'triangle' : 'sine';
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.2);
  } catch {
    // 瀏覽器不允許播放時略過音效。
  }
}
