'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import Icon from '@/components/editorial/Icon';
import { isTTSSupported, speakText, stopSpeaking } from '@/lib/tts';
import { haptic } from '@/lib/haptics';
import { toast } from '@/lib/toast';
import { playChime, primeAudio, vibrateAlarm } from '@/lib/cooking/alarm';
import {
  buildIngredientMatchers,
  formatClock,
  formatDurationLabel,
  ingredientsInStep,
  parseSeeti,
  shortLabel,
  timerSuggestionsForStep,
} from '@/lib/cooking/parse';
import {
  clearResumeStep,
  cookKeys,
  loadResumeStep,
  readJSON,
  removeKey,
  saveResumeStep,
  writeJSON,
} from '@/lib/cooking/storage';
import { useWakeLock } from './useWakeLock';
import { remainingMs, useCookTimers, type CookTimer } from './useCookTimers';
import { samagriKey, useSamagriChecks } from './useSamagriChecks';
import TimerTray from './TimerTray';
import SeetiCard from './SeetiCard';
import SamagriSheet from './SamagriSheet';
import Celebration, { type CelebrationStatus } from './Celebration';
import { ListIcon } from './CookIcons';
import type { CookingModeProps } from './types';
import s from './CookingMode.module.css';

type Phase = 'resume' | 'cooking' | 'celebrate';

interface SeetiState {
  counts: Record<string, number>;
  targets: Record<string, number>;
}

const EMPTY_SEETI: SeetiState = { counts: {}, targets: {} };
const DEFAULT_SEETI_TARGET = 3;
const SWIPE_DISTANCE = 60;
const LONG_STEP_CHARS = 170;

/**
 * Full-screen, one-step-at-a-time Cook Mode.
 *
 * Mount it once per recipe page and toggle `open`. Timers, the seeti counter
 * and the samagri list live in hooks that stay mounted while the page does, so
 * a timer still rings (toast + chime) after Cook Mode is closed — but only
 * while the recipe page itself stays open. Navigating away unmounts it; timers
 * are restored from sessionStorage when she comes back to the same recipe.
 */
export default function CookingMode({
  open,
  recipeId,
  recipeName,
  steps,
  ingredients,
  servingsLabel,
  onFinish,
  onClose,
  celebrateCta = 'Theek hai',
}: CookingModeProps) {
  const totalSteps = steps.length;
  const lastIdx = Math.max(0, totalSteps - 1);

  const [mounted, setMounted] = useState(false);
  const [phase, setPhase] = useState<Phase>('cooking');
  const [resumeFrom, setResumeFrom] = useState<number | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [dir, setDir] = useState<'next' | 'prev'>('next');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [ttsOk, setTtsOk] = useState(false);
  const [readAloud, setReadAloud] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [alert, setAlert] = useState<{ id: string; text: string } | null>(null);
  const [liveText, setLiveText] = useState('');
  const [seeti, setSeeti] = useState<SeetiState>(EMPTY_SEETI);
  const [seetiLoaded, setSeetiLoaded] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [saveStatus, setSaveStatus] = useState<CelebrationStatus>('saving');

  const rootRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const samagriBtnRef = useRef<HTMLButtonElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const openRef = useRef(open);
  const swipeRef = useRef<{ x: number; y: number; id: number; axis: 'x' | 'y' | null } | null>(null);
  const suppressClickRef = useRef(false);
  // Bumped per save attempt so a late result from an older attempt is ignored.
  const saveSeqRef = useRef(0);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    setMounted(true);
    setTtsOk(isTTSSupported());
    setReadAloud(readJSON<boolean>('local', cookKeys.readAloud) === true);
  }, []);

  // ── derived per-step info (parse once per recipe) ──
  const ingredientNamesKey = ingredients.map((i) => i.name).join('\u0000');
  const matchers = useMemo(
    () => buildIngredientMatchers(ingredientNamesKey ? ingredientNamesKey.split('\u0000') : []),
    [ingredientNamesKey],
  );
  const stepInfo = useMemo(
    () =>
      steps.map((step) => {
        const mentioned = ingredientsInStep(step.instruction, matchers);
        return {
          timers: timerSuggestionsForStep(step),
          seeti: parseSeeti(step.instruction),
          ingredientIdx: mentioned,
          firstMention: mentioned.length > 0 ? mentioned[0] : null,
        };
      }),
    [steps, matchers],
  );

  // ── samagri ──
  const { checked, toggle: toggleCheck, reset: resetChecks } = useSamagriChecks(recipeId);
  const readyCount = ingredients.reduce((n, ing, i) => n + (checked.has(samagriKey(i, ing.name)) ? 1 : 0), 0);

  // ── timers ──
  const onTimerFinished = useCallback((t: CookTimer) => {
    vibrateAlarm();
    playChime();
    const spoken = `Step ${t.stepIndex + 1} ka samay ho gaya`;
    speakText(spoken);
    const text = `${spoken} — ${t.label}`;
    setLiveText(text);
    if (openRef.current) setAlert({ id: t.id, text });
    else toast(text, { duration: 9000 });
  }, []);

  const { timers, now, addTimer, pauseTimer, resumeTimer, restartTimer, removeTimer, clearInactive } = useCookTimers(
    recipeId,
    onTimerFinished,
  );
  const anyRunning = timers.some((t) => t.status === 'running');

  // ── seeti (sessionStorage) ──
  useEffect(() => {
    const saved = readJSON<SeetiState>('session', cookKeys.seeti(recipeId));
    setSeeti(
      saved && typeof saved === 'object' && saved.counts && saved.targets
        ? { counts: { ...saved.counts }, targets: { ...saved.targets } }
        : EMPTY_SEETI,
    );
    setSeetiLoaded(true);
  }, [recipeId]);

  useEffect(() => {
    if (!seetiLoaded) return;
    if (Object.keys(seeti.counts).length === 0 && Object.keys(seeti.targets).length === 0) {
      removeKey('session', cookKeys.seeti(recipeId));
    } else {
      writeJSON('session', cookKeys.seeti(recipeId), seeti);
    }
  }, [seeti, seetiLoaded, recipeId]);

  // ── wake lock (only while visible on screen) ──
  const wake = useWakeLock(open);

  // ── open / close lifecycle ──
  // Decide resume-vs-fresh *during render* on the open transition, so the first
  // painted frame is already right (no flash of the old step / celebration).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      const saved = loadResumeStep(recipeId, totalSteps);
      if (saved != null && saved > 0) {
        setResumeFrom(saved);
        setPhase('resume');
      } else {
        setResumeFrom(null);
        setStepIdx(0);
        setPhase('cooking');
      }
      setDir('next');
      setSheetOpen(false);
      setConfirmOpen(false);
      setAlert(null);
      setDragX(0);
      setSaveStatus('saving');
    }
  }

  useEffect(() => {
    if (!open) return;

    prevFocusRef.current = (document.activeElement as HTMLElement | null) ?? null;

    const body = document.body;
    const html = document.documentElement;
    const prevBody = body.style.overflow;
    const prevHtml = html.style.overflow;
    body.style.overflow = 'hidden';
    html.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => titleRef.current?.focus(), 30);

    return () => {
      window.clearTimeout(focusTimer);
      body.style.overflow = prevBody;
      html.style.overflow = prevHtml;
      stopSpeaking();
      setSpeaking(false);
      const prev = prevFocusRef.current;
      prevFocusRef.current = null;
      if (prev && typeof prev.focus === 'function') window.setTimeout(() => prev.focus(), 0);
    };
    // Only re-run when the overlay opens/closes for a recipe.
  }, [open, recipeId, totalSteps]);

  // Never keep talking after the component goes away (navigating off the page).
  useEffect(() => () => stopSpeaking(), []);

  // Remember where we are (12h resume window).
  useEffect(() => {
    if (open && phase === 'cooking' && totalSteps > 0) saveResumeStep(recipeId, stepIdx);
  }, [open, phase, stepIdx, recipeId, totalSteps]);

  // ── read-aloud ──
  // Read steps through a ref so a parent re-render (new array, same steps)
  // never restarts the read-aloud effect below.
  const stepsRef = useRef(steps);
  useEffect(() => {
    stepsRef.current = steps;
  }, [steps]);

  const speakStep = useCallback((idx: number) => {
    const step = stepsRef.current[idx];
    if (!step) return;
    speakText(`Step ${idx + 1}. ${step.instruction}`, {
      onend: () => setSpeaking(false),
      onerror: () => setSpeaking(false),
    });
    setSpeaking(true);
  }, []);

  // Every step change silences the previous step; auto-read the new one if on.
  useEffect(() => {
    stopSpeaking();
    setSpeaking(false);
    if (!open || phase !== 'cooking' || !readAloud) return;
    const t = window.setTimeout(() => speakStep(stepIdx), 350);
    return () => window.clearTimeout(t);
  }, [open, phase, stepIdx, readAloud, speakStep]);

  function toggleReadAloud() {
    const next = !readAloud;
    setReadAloud(next);
    writeJSON('local', cookKeys.readAloud, next);
    haptic('tap');
  }

  function replay() {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    speakStep(stepIdx);
  }

  // ── navigation ──
  // Run the page's save and let the celebration reflect what actually happened.
  const runSave = useCallback(async () => {
    const seq = ++saveSeqRef.current;
    if (!onFinish) {
      setSaveStatus('saved');
      return;
    }
    setSaveStatus('saving');
    let status: CelebrationStatus;
    try {
      const res = await onFinish();
      status = res ?? 'saved';
    } catch {
      status = 'failed';
    }
    if (seq !== saveSeqRef.current) return;
    setSaveStatus(status);
    if (status === 'failed') {
      haptic('warning');
      // Celebration already closed? Then this is the only place she'd hear of it.
      if (!openRef.current) toast.error('Abhi save nahi ho paaya — "Bana liya!" dobara dabaiye.', 4500);
    }
  }, [onFinish]);

  const finish = useCallback(() => {
    haptic('success');
    stopSpeaking();
    setSpeaking(false);
    clearResumeStep(recipeId);
    resetChecks();
    setSeeti(EMPTY_SEETI);
    clearInactive();
    setSheetOpen(false);
    setConfirmOpen(false);
    setAlert(null);
    setPhase('celebrate');
    void runSave();
  }, [recipeId, resetChecks, clearInactive, runSave]);

  const goNext = useCallback(() => {
    if (stepIdx < lastIdx) {
      haptic('tap');
      setDir('next');
      setStepIdx(stepIdx + 1);
    } else {
      finish();
    }
  }, [stepIdx, lastIdx, finish]);

  const goPrev = useCallback(() => {
    if (stepIdx > 0) {
      haptic('tap');
      setDir('prev');
      setStepIdx(stepIdx - 1);
    }
  }, [stepIdx]);

  const requestClose = useCallback(() => {
    if (phase === 'celebrate') {
      onClose('finished');
      return;
    }
    if (phase === 'cooking' && (stepIdx > 0 || anyRunning)) {
      setConfirmOpen(true);
      return;
    }
    onClose('dismissed');
  }, [phase, stepIdx, anyRunning, onClose]);

  const closeSheet = useCallback(() => {
    setSheetOpen(false);
    window.setTimeout(() => samagriBtnRef.current?.focus(), 0);
  }, []);

  // Escape + arrow keys
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (confirmOpen) setConfirmOpen(false);
        else if (sheetOpen) closeSheet();
        else requestClose();
        return;
      }
      if (phase !== 'cooking' || sheetOpen || confirmOpen) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (e.key === 'ArrowRight' && stepIdx < lastIdx) {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, confirmOpen, sheetOpen, phase, stepIdx, lastIdx, goNext, goPrev, requestClose, closeSheet]);

  // Focus trap — Tab cycles inside the topmost layer.
  function onRootKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'Tab' || !rootRef.current) return;
    const root = rootRef.current;
    const layer =
      root.querySelector<HTMLElement>('[data-cook-layer="confirm"]') ??
      root.querySelector<HTMLElement>('[data-cook-layer="celebrate"]') ??
      root.querySelector<HTMLElement>('[data-cook-layer="sheet"]') ??
      root;
    const focusables = Array.from(
      layer.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'),
    );
    if (focusables.length === 0) {
      e.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (!active || !layer.contains(active)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  // ── swipe (horizontal only; vertical stays native scroll via touch-action: pan-y) ──
  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (phase !== 'cooking') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    swipeRef.current = { x: e.clientX, y: e.clientY, id: e.pointerId, axis: null };
  }
  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const st = swipeRef.current;
    if (!st || st.id !== e.pointerId) return;
    const dx = e.clientX - st.x;
    const dy = e.clientY - st.y;
    if (!st.axis && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
      st.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y';
      if (st.axis === 'x') {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore — capture is a nicety
        }
      }
    }
    if (st.axis === 'x') {
      // resist at the ends so it feels anchored
      const atEdge = (dx > 0 && stepIdx === 0) || (dx < 0 && stepIdx === lastIdx);
      const damp = atEdge ? 0.12 : 0.35;
      setDragX(Math.max(-70, Math.min(70, dx * damp)));
    }
  }
  function endSwipe(e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) {
    const st = swipeRef.current;
    swipeRef.current = null;
    setDragX(0);
    if (!st || st.id !== e.pointerId || st.axis !== 'x') return;
    const dx = e.clientX - st.x;
    if (Math.abs(dx) > 10) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }
    if (cancelled) return;
    // swipe never "finishes" the recipe — that stays a deliberate tap
    if (dx <= -SWIPE_DISTANCE && stepIdx < lastIdx) goNext();
    else if (dx >= SWIPE_DISTANCE) goPrev();
  }
  function onClickCapture(e: ReactMouseEvent<HTMLDivElement>) {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickRef.current = false;
    }
  }

  // ── seeti actions ──
  function seetiTarget(idx: number): number {
    const custom = seeti.targets[String(idx)];
    if (typeof custom === 'number' && custom > 0) return custom;
    return stepInfo[idx]?.seeti?.max ?? DEFAULT_SEETI_TARGET;
  }
  function addSeeti(idx: number) {
    primeAudio();
    haptic('tap');
    const key = String(idx);
    const target = seetiTarget(idx);
    const next = (seeti.counts[key] ?? 0) + 1;
    setSeeti((prev) => ({ ...prev, counts: { ...prev.counts, [key]: next } }));
    if (next >= target) {
      haptic('success');
      playChime();
      speakText(`${target} seeti ho gayi. Gas band karein aur pressure apne aap utarne dein.`);
      setLiveText(`${target} seeti poori ho gayi`);
    }
  }
  function undoSeeti(idx: number) {
    const key = String(idx);
    setSeeti((prev) => ({ ...prev, counts: { ...prev.counts, [key]: Math.max(0, (prev.counts[key] ?? 0) - 1) } }));
  }
  function resetSeeti(idx: number) {
    const key = String(idx);
    setSeeti((prev) => ({ ...prev, counts: { ...prev.counts, [key]: 0 } }));
  }
  function setSeetiTarget(idx: number, n: number) {
    const key = String(idx);
    haptic('tap');
    setSeeti((prev) => ({ ...prev, targets: { ...prev.targets, [key]: n } }));
  }

  // ── timer helpers ──
  function timerLabelFor(idx: number): string {
    const info = stepInfo[idx];
    if (info && info.firstMention != null && ingredients[info.firstMention]) return ingredients[info.firstMention].name;
    return shortLabel(steps[idx]?.instruction ?? '') || `Step ${idx + 1}`;
  }

  function startResume(fromStep: number | null) {
    haptic('tap');
    setDir('next');
    setStepIdx(fromStep ?? 0);
    if (fromStep == null) clearResumeStep(recipeId);
    setPhase('cooking');
    window.setTimeout(() => titleRef.current?.focus(), 30);
  }

  if (!mounted || !open || totalSteps === 0) return null;

  const step = steps[stepIdx];
  const info = stepInfo[stepIdx];
  const isLast = stepIdx === lastIdx;
  const longText = (step?.instruction.length ?? 0) > LONG_STEP_CHARS;

  const overlay = (
    <div
      ref={rootRef}
      className={s.root}
      role="dialog"
      aria-modal="true"
      aria-labelledby="cook-mode-title"
      onKeyDown={onRootKeyDown}
    >
      {/* screen-reader announcements (timer finished, seeti done) */}
      <div className={s.srOnly} aria-live="assertive" aria-atomic="true">
        {liveText}
      </div>

      {/* top bar */}
      <div className={s.topBar}>
        <button type="button" className={s.iconBtn} onClick={requestClose} aria-label="Cooking band karein">
          <Icon name="close" size={22} />
        </button>
        <div className={s.titleBlock}>
          <div className={s.recipeName}>{recipeName}</div>
          <h2 id="cook-mode-title" ref={titleRef} tabIndex={-1} className={`${s.stepOf} ${s.focusTitle}`} style={{ margin: 0 }}>
            {phase === 'resume' ? 'Kahan se shuru karein?' : `Step ${stepIdx + 1} / ${totalSteps}`}
          </h2>
        </div>
        {ingredients.length > 0 ? (
          <button
            ref={samagriBtnRef}
            type="button"
            className={`${s.iconBtn} ${s.samagriBtn}`}
            onClick={() => {
              haptic('tap');
              setSheetOpen(true);
            }}
            aria-label={`Samagri dekhein, ${readyCount} / ${ingredients.length} taiyaar`}
          >
            <ListIcon size={20} />
            <span className={s.samagriCount}>
              {readyCount}/{ingredients.length}
            </span>
          </button>
        ) : (
          <span style={{ width: 48, flexShrink: 0 }} aria-hidden="true" />
        )}
      </div>

      {phase === 'resume' ? (
        <div className={s.resume}>
          <div className={s.overline}>Wapas swagat hai</div>
          <p className={s.resumeBig}>Step {(resumeFrom ?? 0) + 1} se jaari rakhein?</p>
          <p className={s.cardSub} style={{ fontSize: 14.5 }}>
            Pichli baar ka step:
          </p>
          <p className={s.resumePreview}>{steps[resumeFrom ?? 0]?.instruction}</p>
          <div className={s.dialogActions}>
            <button type="button" className={s.primaryBtn} onClick={() => startResume(resumeFrom)}>
              <Icon name="play" size={20} color="#fff" /> Step {(resumeFrom ?? 0) + 1} se jaari rakhein
            </button>
            <button type="button" className={s.ghostBtn} style={{ minHeight: 56 }} onClick={() => startResume(null)}>
              <Icon name="refresh" size={18} /> Shuru se
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* progress */}
          <div
            className={s.progress}
            role="progressbar"
            aria-label="Pragati"
            aria-valuemin={1}
            aria-valuemax={totalSteps}
            aria-valuenow={stepIdx + 1}
            aria-valuetext={`Step ${stepIdx + 1} / ${totalSteps}`}
          >
            {steps.map((st, i) => (
              <span
                key={`${st.step}-${i}`}
                className={`${s.seg} ${i < stepIdx ? s.segDone : ''} ${i === stepIdx ? s.segNow : ''}`}
              />
            ))}
          </div>

          {/* status: wake lock + read-aloud */}
          <div className={s.statusRow}>
            {wake.supported && wake.locked ? (
              <span className={s.wakeChip}>
                <Icon name="sun" size={14} color="var(--green)" /> Screen jagi rahegi
              </span>
            ) : (
              <span />
            )}
            {ttsOk && (
              <button
                type="button"
                className={s.toggle}
                role="switch"
                aria-checked={readAloud}
                onClick={toggleReadAloud}
                aria-label="Bol kar sunaiye — har step apne aap padh kar sunayein"
              >
                Bol kar sunaiye
                <span className={`${s.track} ${readAloud ? s.trackOn : ''}`} aria-hidden="true" />
              </button>
            )}
          </div>

          {/* the step */}
          <div
            className={s.stage}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e: ReactPointerEvent<HTMLDivElement>) => endSwipe(e, false)}
            onPointerCancel={(e: ReactPointerEvent<HTMLDivElement>) => endSwipe(e, true)}
            onClickCapture={onClickCapture}
          >
            <div
              style={{
                transform: dragX ? `translateX(${dragX}px)` : undefined,
                transition: dragX ? 'none' : 'transform 200ms ease',
              }}
            >
              <div key={stepIdx} className={`${s.stepWrap} ${dir === 'next' ? s.enterNext : s.enterPrev}`}>
                <div className={s.stepHead}>
                  <div>
                    <div className={s.overline}>Step</div>
                    <span className={s.stepNum}>{String(stepIdx + 1).padStart(2, '0')}</span>
                    <span className={s.stepNumOf}>/ {String(totalSteps).padStart(2, '0')}</span>
                  </div>
                  {ttsOk && (
                    <button
                      type="button"
                      className={`${s.iconBtn} ${speaking ? s.replayOn : ''}`}
                      style={{ width: 56, height: 56 }}
                      onClick={replay}
                      aria-label={speaking ? 'Awaaz band karein' : 'Yeh step phir se sunein'}
                      aria-pressed={speaking}
                    >
                      <Icon name="speaker" size={24} color={speaking ? '#fff' : 'var(--hero-dk)'} />
                    </button>
                  )}
                </div>

                <p className={`${s.stepText} ${longText ? s.stepTextLong : ''}`}>{step?.instruction}</p>

                {/* ingredients this step uses */}
                {info && info.ingredientIdx.length > 0 && (
                  <>
                    <div className={s.sectionLabel}>Is step mein:</div>
                    <div className={s.chips}>
                      {info.ingredientIdx.map((i) => {
                        const ing = ingredients[i];
                        if (!ing) return null;
                        const key = samagriKey(i, ing.name);
                        const on = checked.has(key);
                        return (
                          <button
                            key={key}
                            type="button"
                            className={`${s.chip} ${on ? s.chipOn : ''}`}
                            aria-pressed={on}
                            aria-label={`${ing.name} ${ing.qty}${on ? ', taiyaar' : ''}`}
                            onClick={() => {
                              haptic('tap');
                              toggleCheck(key);
                            }}
                          >
                            {on && <Icon name="check" size={16} color="var(--green)" sw={2.4} />}
                            <span>{ing.name}</span>
                            {ing.qty && <span className={s.chipQty}>{ing.qty}</span>}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}

                {/* timers for this step */}
                {info && info.timers.length > 0 && (
                  <section className={s.card} aria-label="Ghadi">
                    <div className={s.cardHead}>
                      <Icon name="clock" size={20} color="var(--hero-dk)" />
                      Ghadi
                    </div>
                    <p className={s.cardSub}>
                      {info.timers[0].source === 'step' ? 'Is step ka samay' : 'Step mein likha samay'} — ghadi lagayein, baaki
                      steps dekhte rahiye. Samay hone par awaaz aayegi.
                    </p>
                    <div className={s.timerStarts}>
                      {info.timers.map((sug) => {
                        const durationMs = sug.seconds * 1000;
                        const existing = timers.find((t) => t.stepIndex === stepIdx && t.durationMs === durationMs);
                        const label = formatDurationLabel(sug.seconds);
                        if (existing && existing.status === 'running') {
                          return (
                            <div key={sug.seconds} className={`${s.timerStart} ${s.timerRunning}`}>
                              <Icon name="clock" size={20} color="var(--green)" />
                              Chal rahi hai · {formatClock(remainingMs(existing, now))}
                            </div>
                          );
                        }
                        if (existing && existing.status === 'paused') {
                          return (
                            <button
                              key={sug.seconds}
                              type="button"
                              className={s.timerStart}
                              onClick={() => {
                                haptic('tap');
                                resumeTimer(existing.id);
                              }}
                            >
                              <Icon name="play" size={20} color="var(--hero-dk)" /> Phir chalayein · {formatClock(existing.remainingMs)}
                            </button>
                          );
                        }
                        return (
                          <button
                            key={sug.seconds}
                            type="button"
                            className={s.timerStart}
                            onClick={() => {
                              haptic('tap');
                              if (existing) restartTimer(existing.id);
                              else addTimer(stepIdx, timerLabelFor(stepIdx), sug.seconds);
                            }}
                            aria-label={`${label} ki ghadi lagayein`}
                          >
                            <Icon name="clock" size={20} color="var(--hero-dk)" />
                            {existing ? `Dobara · ${label}` : label}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* pressure-cooker whistles */}
                {info && info.seeti && (
                  <SeetiCard
                    info={info.seeti}
                    count={seeti.counts[String(stepIdx)] ?? 0}
                    target={seetiTarget(stepIdx)}
                    onAdd={() => addSeeti(stepIdx)}
                    onUndo={() => undoSeeti(stepIdx)}
                    onReset={() => resetSeeti(stepIdx)}
                    onTarget={(n) => setSeetiTarget(stepIdx, n)}
                  />
                )}
              </div>
            </div>
          </div>

          {/* all running timers, visible on every step */}
          <TimerTray
            timers={timers}
            now={now}
            onPause={(id) => {
              haptic('tap');
              pauseTimer(id);
            }}
            onResume={(id) => {
              haptic('tap');
              resumeTimer(id);
            }}
            onRestart={(id) => {
              haptic('tap');
              restartTimer(id);
            }}
            onRemove={(id) => {
              haptic('tap');
              removeTimer(id);
              if (alert?.id === id) setAlert(null);
            }}
          />

          {/* thumb-zone nav */}
          <div className={s.bottomBar}>
            <button
              type="button"
              className={`${s.navBtn} ${s.navPrev}`}
              onClick={goPrev}
              disabled={stepIdx === 0}
              aria-label="Pichla step"
            >
              <Icon name="back" size={22} /> Pichla
            </button>
            <button
              type="button"
              className={`${s.navBtn} ${s.navNext} ${isLast ? s.navFinish : ''}`}
              onClick={goNext}
              aria-label={isLast ? 'Bana liya! Cooking poori karein' : 'Agla step'}
            >
              {isLast ? (
                <>
                  <Icon name="check" size={22} color="#fff" sw={2.4} /> Bana liya!
                </>
              ) : (
                <>
                  Agla <Icon name="chevR" size={22} color="#fff" sw={2.2} />
                </>
              )}
            </button>
          </div>
        </>
      )}

      {/* timer finished banner */}
      {alert && phase !== 'celebrate' && (
        <div className={s.banner}>
          <Icon name="bell" size={24} color="#fff" />
          <div className={s.bannerText}>{alert.text}</div>
          <button
            type="button"
            className={s.bannerBtn}
            onClick={() => {
              stopSpeaking();
              setAlert(null);
            }}
          >
            Theek hai
          </button>
        </div>
      )}

      {/* samagri sheet */}
      {sheetOpen && (
        <SamagriSheet
          ingredients={ingredients}
          servingsLabel={servingsLabel}
          checked={checked}
          onToggle={(key) => {
            haptic('tap');
            toggleCheck(key);
          }}
          onReset={resetChecks}
          onClose={closeSheet}
        />
      )}

      {/* close confirm */}
      {confirmOpen && (
        <>
          <div className={s.backdrop} onClick={() => setConfirmOpen(false)} aria-hidden="true" />
          <ConfirmClose
            anyRunning={anyRunning}
            onStay={() => setConfirmOpen(false)}
            onLeave={() => {
              setConfirmOpen(false);
              onClose('dismissed');
            }}
          />
        </>
      )}

      {phase === 'celebrate' && (
        <Celebration
          recipeName={recipeName}
          ctaLabel={celebrateCta}
          status={saveStatus}
          onDone={() => onClose('finished')}
          onRetry={() => {
            haptic('tap');
            void runSave();
          }}
          onLogin={() => onClose('login')}
        />
      )}
    </div>
  );

  return createPortal(overlay, document.body);
}

function ConfirmClose({ anyRunning, onStay, onLeave }: { anyRunning: boolean; onStay: () => void; onLeave: () => void }) {
  const stayRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    stayRef.current?.focus();
  }, []);
  return (
    <div className={s.dialogCard} role="alertdialog" aria-modal="true" aria-labelledby="cook-confirm-title" aria-describedby="cook-confirm-text" data-cook-layer="confirm">
      <h2 id="cook-confirm-title" className={s.dialogTitle}>
        Cooking rok dein?
      </h2>
      <p id="cook-confirm-text" className={s.dialogText}>
        Aapka step yaad rahega — 12 ghante tak wahin se jaari rakh sakte hain.
        {anyRunning
          ? ' Chalti ghadiyan tabhi bajengi jab tak yeh recipe page khula rahe — doosre page par jaane se awaaz nahi aayegi. Isi recipe par wapas aane par ghadiyan phir dikhengi.'
          : ''}
      </p>
      <div className={s.dialogActions}>
        <button ref={stayRef} type="button" className={s.primaryBtn} onClick={onStay}>
          Nahi, jaari rakhein
        </button>
        <button type="button" className={s.ghostBtn} style={{ minHeight: 52 }} onClick={onLeave}>
          Haan, band karein
        </button>
      </div>
    </div>
  );
}
