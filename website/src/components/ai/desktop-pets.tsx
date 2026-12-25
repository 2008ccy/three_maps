'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createInitialPets,
  resolveDropStack,
  scanDomLedges,
  stepPets,
  type Ledge,
  type PetState,
  type Viewport,
} from '@/lib/ai/pet-physics';
import { PixelDizzy, PixelHeart, PixelPetSprite, PixelQuestion, PixelSleepZ, PixelSparkle } from './pixel-pets';
import styles from './map-assistant.module.css';

type DesktopPetsProps = {
  pathname: string;
  open: boolean;
  configured: boolean;
  thinking: boolean;
  typing?: boolean;
  activePetId: string;
  recallCount: number;
  onPetClick: (petId: string) => void;
};

type DragSession = {
  petId: string;
  pointerId: number;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
  moved: boolean;
  samples: { x: number; y: number; t: number }[];
};

const SSR_FALLBACK_PETS: PetState[] = [
  {
    id: 'pet-coral',
    species: 'coral',
    name: '珊瑚小方',
    x: -100,
    y: -100,
    vx: 0,
    vy: 0,
    width: 44,
    height: 26,
    facing: 1,
    mode: 'idle',
    modeTimer: 2,
    walkPhase: 0,
    blinkTimer: 3,
    blinking: false,
    squashX: 1,
    squashY: 1,
    squashVx: 0,
    squashVy: 0,
    splatTimer: 0,
    ledgeId: null,
    ledgeEl: null,
    stackedOnId: null,
    carryingId: null,
    panic: false,
    emote: 'none',
  },
  {
    id: 'pet-cat',
    species: 'cat',
    name: '紫耳小猫',
    x: -100,
    y: -100,
    vx: 0,
    vy: 0,
    width: 40,
    height: 30,
    facing: -1,
    mode: 'idle',
    modeTimer: 2,
    walkPhase: 1,
    blinkTimer: 4,
    blinking: false,
    squashX: 1,
    squashY: 1,
    squashVx: 0,
    squashVy: 0,
    splatTimer: 0,
    ledgeId: null,
    ledgeEl: null,
    stackedOnId: null,
    carryingId: null,
    panic: false,
    emote: 'none',
  },
];

function currentViewport(): Viewport {
  return {
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

export function DesktopPets({ pathname, open, configured, thinking, typing = false, activePetId, recallCount, onPetClick }: DesktopPetsProps) {
  const [mounted, setMounted] = useState(false);
  const [pets, setPets] = useState<PetState[]>(SSR_FALLBACK_PETS);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const petsRef = useRef<PetState[]>(SSR_FALLBACK_PETS);
  const ledgesRef = useRef<Ledge[]>([]);
  const dragRef = useRef<DragSession | null>(null);
  const thinkingRef = useRef(thinking);
  const typingRef = useRef(typing);
  const activePetIdRef = useRef(activePetId);
  const reducedMotionRef = useRef(false);

  useEffect(() => {
    thinkingRef.current = thinking;
  }, [thinking]);

  useEffect(() => {
    typingRef.current = typing;
  }, [typing]);

  useEffect(() => {
    activePetIdRef.current = activePetId;
  }, [activePetId]);

  const placeOnPageLedges = useCallback(() => {
    const vp = currentViewport();
    const ledges = scanDomLedges(document, vp);
    ledgesRef.current = ledges;
    const initial = createInitialPets(ledges, vp);
    petsRef.current = initial;
    setPets(initial);
    setMounted(true);
  }, []);

  // Re-place pets nicely on stable horizontal lines on mount, route change, or recall.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      placeOnPageLedges();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [pathname, recallCount, placeOnPageLedges]);

  // Main physics + animation loop.
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotionRef.current = media.matches;
    const onMediaChange = (event: MediaQueryListEvent) => {
      reducedMotionRef.current = event.matches;
    };
    media.addEventListener('change', onMediaChange);

    let rafId = 0;
    let lastTime = performance.now();
    let lastLedgeScan = 0;

    const refreshLedges = () => {
      ledgesRef.current = scanDomLedges(document, currentViewport());
    };

    const tick = (now: number) => {
      const dt = (now - lastTime) / 1000;
      lastTime = now;

      if (!document.hidden) {
        if (now - lastLedgeScan > 180) {
          refreshLedges();
          lastLedgeScan = now;
        }
        const vp = currentViewport();
        const next = stepPets(petsRef.current, ledgesRef.current, vp, dt, {
          thinking: thinkingRef.current,
          typing: typingRef.current,
          activePetId: activePetIdRef.current,
          reducedMotion: reducedMotionRef.current,
        });
        petsRef.current = next;
        setPets(next);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const onScrollOrResize = () => {
      refreshLedges();
      lastLedgeScan = performance.now();
    };

    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScrollOrResize);
      window.removeEventListener('resize', onScrollOrResize);
      media.removeEventListener('change', onMediaChange);
    };
  }, []);

  function handlePointerDown(pet: PetState, event: React.PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const now = performance.now();
    dragRef.current = {
      petId: pet.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: event.clientX - pet.x,
      offsetY: event.clientY - pet.y,
      moved: false,
      samples: [{ x: event.clientX, y: event.clientY, t: now }],
    };
    const next = petsRef.current.map((item) => {
      if (item.id === pet.id) {
        return {
          ...item,
          mode: 'drag' as const,
          vx: 0,
          vy: 0,
          ledgeId: null,
          ledgeEl: null,
          stackedOnId: null,
          carryingId: null,
          panic: true,
          emote: 'panic' as const,
        };
      }
      if (item.stackedOnId === pet.id) {
        return { ...item, stackedOnId: null, mode: 'fall' as const, vy: -70, panic: true, emote: 'panic' as const };
      }
      if (item.carryingId === pet.id) {
        return { ...item, carryingId: null };
      }
      return item;
    });
    petsRef.current = next;
    setPets(next);
  }

  function handlePointerMove(pet: PetState, event: React.PointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.petId !== pet.id || drag.pointerId !== event.pointerId) return;
    const dist = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
    if (dist >= 6) drag.moved = true;

    const now = performance.now();
    drag.samples.push({ x: event.clientX, y: event.clientY, t: now });
    while (drag.samples.length > 1 && now - drag.samples[0].t > 90) {
      drag.samples.shift();
    }

    const vp = currentViewport();
    const nx = Math.max(4, Math.min(vp.width - pet.width - 4, event.clientX - drag.offsetX));
    const ny = Math.max(74, Math.min(vp.height - pet.height, event.clientY - drag.offsetY));
    const next = petsRef.current.map((item) =>
      item.id === pet.id
        ? {
            ...item,
            x: nx,
            y: ny,
            facing: event.movementX > 1 ? (1 as const) : event.movementX < -1 ? (-1 as const) : item.facing,
          }
        : item,
    );
    petsRef.current = next;
    setPets(next);
  }

  function handlePointerUp(pet: PetState, event: React.PointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.petId !== pet.id || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Capture may already be released.
    }

    if (!drag.moved) {
      // Plain click: if AI is currently working, swap worker/sleeper immediately; otherwise cute happy hop!
      const next = petsRef.current.map((item) => {
        if (thinkingRef.current) {
          if (item.id === pet.id) {
            return {
              ...item,
              mode: 'work' as const,
              vx: 0,
              vy: 0,
              panic: false,
              emote: 'none' as const,
            };
          }
          return {
            ...item,
            mode: 'sleep' as const,
            vx: 0,
            vy: 0,
            panic: false,
            emote: 'zzz' as const,
          };
        }
        return item.id === pet.id
          ? {
              ...item,
              mode: 'hop' as const,
              vy: -185,
              vx: 0,
              panic: false,
              emote: 'none' as const,
              squashX: 0.86,
              squashY: 1.18,
            }
          : item;
      });
      activePetIdRef.current = pet.id;
      petsRef.current = next;
      setPets(next);
      onPetClick(pet.id);
      return;
    }

    // Drag & drop/throw: stack immediately if placed onto the other pet, otherwise fall with gravity & panic!
    const first = drag.samples[0];
    const last = drag.samples[drag.samples.length - 1];
    const dt = Math.max(0.016, (last.t - first.t) / 1000);
    const vx = Math.max(-880, Math.min(880, (last.x - first.x) / dt));
    const vy = Math.max(-820, Math.min(820, (last.y - first.y) / dt));

    ledgesRef.current = scanDomLedges(document, currentViewport());

    const next = resolveDropStack(petsRef.current, pet.id, vx, vy);
    petsRef.current = next;
    setPets(next);
  }

  function handleKeyDown(petId: string, event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activePetIdRef.current = petId;
      onPetClick(petId);
    }
  }

  return (
    <div className={styles.petStage} aria-hidden={!mounted || undefined}>
      {pets.map((pet, index) => {
        const isPrimary = index === 0;
        const isDragging = pet.mode === 'drag';
        const isPanic = pet.panic || isDragging;
        const isSquashed = pet.splatTimer > 0 || pet.squashY < 0.78;
        const isGrounded = pet.mode !== 'fall' && pet.mode !== 'hop' && pet.mode !== 'drag';
        const showTooltip = !open && !isDragging && hoveredId === pet.id;
        const zIndex = isDragging ? 3 : pet.stackedOnId ? 2 : 1;

        return (
          <button
            key={pet.id}
            type="button"
            className={styles.petButton}
            data-ai-trigger={isPrimary ? '' : undefined}
            data-pet={pet.species}
            data-mode={pet.mode}
            data-working={pet.mode === 'work' || undefined}
            data-sleeping={pet.mode === 'sleep' || undefined}
            data-panic={isPanic || undefined}
            data-splat={isSquashed || undefined}
            data-stacked={pet.stackedOnId ? 'top' : pet.carryingId ? 'base' : undefined}
            data-configured={configured || undefined}
            data-grounded={isGrounded || undefined}
            aria-label={open ? '关闭地图 AI 问答' : `点击${pet.name}打开地图 AI 问答（可拖拽抛掷）`}
            aria-expanded={open}
            style={{
              width: pet.width,
              height: pet.height,
              zIndex,
              transform: `translate3d(${pet.x}px, ${pet.y}px, 0) scale(${pet.squashX}, ${pet.squashY})`,
              visibility: mounted ? 'visible' : 'hidden',
            }}
            onPointerDown={(event) => handlePointerDown(pet, event)}
            onPointerMove={(event) => handlePointerMove(pet, event)}
            onPointerUp={(event) => handlePointerUp(pet, event)}
            onPointerCancel={(event) => handlePointerUp(pet, event)}
            onKeyDown={(event) => handleKeyDown(pet.id, event)}
            onMouseEnter={() => setHoveredId(pet.id)}
            onMouseLeave={() => setHoveredId((curr) => (curr === pet.id ? null : curr))}
          >
            {showTooltip && (
              <span className={styles.petTooltip} role="presentation">
                点我问地图 · 可拖拽
              </span>
            )}
            {!isPanic && (pet.mode === 'sleep' || pet.emote === 'zzz') && (
              <span className={styles.petEmote} aria-hidden="true">
                <PixelSleepZ />
              </span>
            )}
            {!isPanic && (pet.mode === 'celebrate' || pet.emote === 'sparkle') && (
              <span className={styles.petEmote} aria-hidden="true">
                <PixelSparkle />
              </span>
            )}
            {!isPanic && (pet.mode === 'dizzy' || pet.emote === 'dizzy') && (
              <span className={styles.petEmote} aria-hidden="true">
                <PixelDizzy />
              </span>
            )}
            {!isPanic && (pet.mode === 'curious' || pet.emote === 'question') && (
              <span className={styles.petEmote} aria-hidden="true">
                <PixelQuestion />
              </span>
            )}
            {!isPanic && pet.mode === 'greet' && pet.emote === 'heart' && (
              <span className={styles.petHeart} aria-hidden="true">
                <PixelHeart />
              </span>
            )}
            <span className={styles.petBody}>
              <PixelPetSprite
                species={pet.species}
                mode={pet.mode}
                facing={pet.facing}
                walkPhase={pet.walkPhase}
                blinking={pet.blinking}
                panic={isPanic}
                carrying={!!pet.carryingId}
                squashed={isSquashed}
                thinking={thinking}
              />
            </span>
          </button>
        );
      })}
    </div>
  );
}
