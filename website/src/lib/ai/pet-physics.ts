export type PetSpecies = 'coral' | 'cat';

export type PetMode =
  | 'fall'
  | 'idle'
  | 'walk'
  | 'sit'
  | 'coffee'
  | 'sleep'
  | 'drag'
  | 'hop'
  | 'greet'
  | 'work'
  | 'celebrate'
  | 'dizzy'
  | 'curious';

export type Ledge = {
  id: string;
  x1: number;
  x2: number;
  y: number;
  priority: number;
  el: Element | null;
};

export type Viewport = {
  width: number;
  height: number;
};

export type PetState = {
  id: string;
  species: PetSpecies;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  facing: 1 | -1;
  mode: PetMode;
  modeTimer: number;
  walkPhase: number;
  blinkTimer: number;
  blinking: boolean;
  squashX: number;
  squashY: number;
  squashVx: number;
  squashVy: number;
  splatTimer: number;
  ledgeId: string | null;
  ledgeEl: Element | null;
  stackedOnId: string | null;
  carryingId: string | null;
  panic: boolean;
  emote: 'none' | 'heart' | 'zzz' | 'panic' | 'sparkle' | 'dizzy' | 'question' | 'steam';
};

export const GRAVITY = 1480;
export const MAX_FALL_SPEED = 1120;
export const TOP_SAFE_Y = 74;
export const WALL_BOUNCE = 0.45;
export const FLOOR_BOUNCE = 0.24;

export const PET_SPECS: readonly { id: string; species: PetSpecies; name: string; width: number; height: number; walkSpeed: number }[] = [
  { id: 'pet-coral', species: 'coral', name: '珊瑚小方', width: 44, height: 26, walkSpeed: 34 },
  { id: 'pet-cat', species: 'cat', name: '紫耳小猫', width: 40, height: 30, walkSpeed: 42 },
];

/** The vertical pixel position where another pet's feet rest when stacked on top of `base`. */
export function stackHeadY(base: PetState): number {
  return base.species === 'cat' ? base.y + 5 : base.y + 2;
}

export function createInitialPets(ledges: Ledge[], viewport: Viewport): PetState[] {
  const preferred = ledges.filter((ledge) => ledge.el !== null && ledge.y >= TOP_SAFE_Y + 24 && ledge.y <= viewport.height - 20);
  const firstLedge = preferred[0] ?? ledges[ledges.length - 1];
  const secondLedge = preferred[1] ?? firstLedge;

  return PET_SPECS.map((spec, index) => {
    const target = index === 0 ? firstLedge : secondLedge;
    const span = Math.max(0, target.x2 - target.x1 - spec.width - 16);
    const ratio = target === firstLedge && preferred.length <= 1 ? (index === 0 ? 0.22 : 0.62) : (index === 0 ? 0.26 : 0.68);
    const x = Math.max(8, Math.min(viewport.width - spec.width - 8, target.x1 + 8 + span * ratio));
    const dropOffset = 28 + index * 16;
    const y = Math.max(TOP_SAFE_Y, target.y - spec.height - dropOffset);

    return {
      id: spec.id,
      species: spec.species,
      name: spec.name,
      x,
      y,
      vx: 0,
      vy: 0,
      width: spec.width,
      height: spec.height,
      facing: index === 0 ? 1 : -1,
      mode: 'fall',
      modeTimer: 1.8 + index * 0.9,
      walkPhase: index * 1.4,
      blinkTimer: 2.0 + index * 1.3,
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
    };
  });
}

const LEDGE_SELECTORS: readonly { selector: string; priority: number; edge?: 'top' | 'bottom' }[] = [
  { selector: 'a[data-home-map]', priority: 100, edge: 'top' },
  { selector: 'section[aria-labelledby="atlas-title"] > div', priority: 85, edge: 'top' },
  { selector: '[data-graph-viewport]', priority: 90, edge: 'bottom' },
  { selector: '[aria-label="地图统计"]', priority: 80, edge: 'top' },
  { selector: 'section[aria-labelledby="feedback-form-title"]', priority: 92, edge: 'top' },
  { selector: '.update-entry', priority: 88, edge: 'top' },
  { selector: '.reading-header .content-meta', priority: 82, edge: 'bottom' },
  { selector: '.node-card', priority: 75, edge: 'top' },
  { selector: 'footer', priority: 60, edge: 'top' },
];

export function scanDomLedges(doc: Document, viewport: Viewport): Ledge[] {
  const ledges: Ledge[] = [];
  const seen = new Set<Element>();

  for (const { selector, priority, edge = 'top' } of LEDGE_SELECTORS) {
    const nodes = doc.querySelectorAll(selector);
    let idx = 0;
    for (const el of nodes) {
      if (seen.has(el)) continue;
      if (el.closest('dialog, [role="dialog"], #nd-nav, [hidden], [aria-hidden="true"]')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 110 || rect.height < 16) continue;
      const y = edge === 'bottom' ? rect.bottom : rect.top;
      if (y < TOP_SAFE_Y + 12 || y > viewport.height - 6) continue;
      const x1 = Math.max(0, rect.left);
      const x2 = Math.min(viewport.width, rect.right);
      if (x2 - x1 < 76) continue;

      seen.add(el);
      ledges.push({
        id: `${selector}:${idx++}`,
        x1,
        x2,
        y,
        priority,
        el,
      });
    }
  }

  ledges.sort((a, b) => b.priority - a.priority || a.y - b.y || a.x1 - b.x1);
  ledges.push({
    id: 'viewport-floor',
    x1: 0,
    x2: viewport.width,
    y: viewport.height,
    priority: 1,
    el: null,
  });

  return ledges;
}

function findMatchingLedge(pet: PetState, ledges: Ledge[]): Ledge | undefined {
  if (pet.ledgeEl) {
    const byEl = ledges.find((ledge) => ledge.el === pet.ledgeEl);
    if (byEl) return byEl;
  }
  if (pet.ledgeId) {
    return ledges.find((ledge) => ledge.id === pet.ledgeId);
  }
  return undefined;
}

function findAdjacentHopTarget(pet: PetState, current: Ledge, ledges: Ledge[]): Ledge | undefined {
  const petCenter = pet.x + pet.width / 2;
  let best: Ledge | undefined;
  let bestDist = Infinity;

  for (const candidate of ledges) {
    if (candidate === current || candidate.el === null) continue;
    if (Math.abs(candidate.y - current.y) > 42) continue;
    const gap = pet.facing > 0 ? candidate.x1 - current.x2 : current.x1 - candidate.x2;
    if (gap >= -8 && gap <= 84) {
      const targetCenter = pet.facing > 0 ? candidate.x1 + 32 : candidate.x2 - 32;
      const dist = Math.abs(targetCenter - petCenter);
      if (dist < bestDist) {
        bestDist = dist;
        best = candidate;
      }
    }
  }
  return best;
}

function isGroundedSurface(pet: PetState): boolean {
  return pet.mode !== 'drag' && pet.mode !== 'fall' && pet.mode !== 'hop' && !pet.stackedOnId;
}

function applyLandingSplat(pet: PetState, impactVy: number): void {
  const normalized = Math.min(1, Math.max(0, (impactVy - 140) / 760));
  const squish = 0.22 + normalized * 0.44; // 0.22 (small hop) .. 0.66 (hard drop)
  pet.squashX = 1 + squish;
  pet.squashY = Math.max(0.36, 1 - squish * 0.96);
  pet.squashVx = 0;
  pet.squashVy = 0;
  pet.splatTimer = 0.08 + normalized * 0.18;
}

function stackOnto(top: PetState, base: PetState, rand: () => number, impactVy = 0): void {
  top.stackedOnId = base.id;
  base.carryingId = top.id;
  top.ledgeId = null;
  top.ledgeEl = null;
  top.vx = 0;
  top.vy = 0;
  top.panic = false;
  top.emote = 'none';
  top.mode = 'idle';
  top.modeTimer = 4.5 + rand() * 4.5;
  top.x = base.x + (base.width - top.width) / 2;
  top.y = stackHeadY(base) - top.height;

  applyLandingSplat(top, Math.max(220, impactVy));
  const baseSquish = Math.min(0.45, Math.max(0.24, impactVy / 1500));
  base.squashX = 1 + baseSquish;
  base.squashY = Math.max(0.55, 1 - baseSquish * 0.9);
  base.squashVx = 0;
  base.squashVy = 0;
  base.splatTimer = 0.12;
  if (base.mode === 'sleep') {
    base.mode = 'idle';
    base.emote = 'none';
    base.modeTimer = 2.0 + rand() * 2.0;
  }
}

export type StepOptions = {
  thinking?: boolean;
  typing?: boolean;
  activePetId?: string | null;
  reducedMotion?: boolean;
  random?: () => number;
};

export function stepPets(
  pets: PetState[],
  ledges: Ledge[],
  viewport: Viewport,
  rawDt: number,
  options: StepOptions = {},
): PetState[] {
  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  const rand = options.random ?? Math.random;
  const reduced = !!options.reducedMotion;
  const thinking = !!options.thinking;
  const typing = !!options.typing;
  const workerId =
    options.activePetId && pets.some((pet) => pet.id === options.activePetId)
      ? options.activePetId
      : pets[0]?.id ?? null;

  const prevBottoms = new Map<string, number>();
  for (const pet of pets) prevBottoms.set(pet.id, pet.y + pet.height);

  // Clone all pets first so cross-pet stacking references stay coherent.
  const nextPets = pets.map((source) => ({ ...source }));
  const byId = new Map(nextPets.map((pet) => [pet.id, pet]));

  // Keep carryingId / stackedOnId links consistent before stepping.
  for (const pet of nextPets) {
    if (pet.stackedOnId) {
      const base = byId.get(pet.stackedOnId);
      if (!base || pet.mode === 'drag' || !isGroundedSurface(base)) {
        if (base && base.carryingId === pet.id) base.carryingId = null;
        pet.stackedOnId = null;
        if (pet.mode !== 'drag') {
          pet.mode = 'fall';
          pet.vy = -65;
        }
      } else {
        base.carryingId = pet.id;
      }
    }
  }
  for (const pet of nextPets) {
    if (pet.carryingId) {
      const rider = byId.get(pet.carryingId);
      if (!rider || rider.stackedOnId !== pet.id) pet.carryingId = null;
    }
  }

  // Step base/free pets first, then stacked riders so riders follow their base's updated coordinates.
  const ordered = [...nextPets].sort((a, b) => Number(!!a.stackedOnId) - Number(!!b.stackedOnId));

  for (const pet of ordered) {
    const spec = PET_SPECS.find((item) => item.species === pet.species) ?? PET_SPECS[0];

    // Splat hold + bouncy damped spring rebound back to (1, 1).
    if (pet.splatTimer > 0) {
      pet.splatTimer = Math.max(0, pet.splatTimer - dt);
    } else {
      const stiffness = 210;
      const damping = 13;
      const ax = (1 - pet.squashX) * stiffness - pet.squashVx * damping;
      const ay = (1 - pet.squashY) * stiffness - pet.squashVy * damping;
      pet.squashVx += ax * dt;
      pet.squashVy += ay * dt;
      pet.squashX = Math.max(0.75, Math.min(1.75, pet.squashX + pet.squashVx * dt));
      pet.squashY = Math.max(0.32, Math.min(1.3, pet.squashY + pet.squashVy * dt));
      if (Math.abs(1 - pet.squashX) < 0.004 && Math.abs(pet.squashVx) < 0.02) {
        pet.squashX = 1;
        pet.squashVx = 0;
      }
      if (Math.abs(1 - pet.squashY) < 0.004 && Math.abs(pet.squashVy) < 0.02) {
        pet.squashY = 1;
        pet.squashVy = 0;
      }
    }

    // Blinking animation.
    pet.blinkTimer -= dt;
    if (pet.blinkTimer <= 0) {
      if (pet.blinking) {
        pet.blinking = false;
        pet.blinkTimer = 2.4 + rand() * 3.2;
      } else {
        pet.blinking = true;
        pet.blinkTimer = 0.13;
      }
    }

    if (pet.mode === 'drag') {
      pet.walkPhase += dt * 18;
      pet.splatTimer = 0;
      pet.panic = true;
      pet.emote = 'panic';
      continue;
    }

    // Rider perched on another pet's head.
    if (pet.stackedOnId) {
      const base = byId.get(pet.stackedOnId);
      if (!base || !isGroundedSurface(base)) {
        pet.stackedOnId = null;
        pet.mode = 'fall';
        pet.vy = -60;
        continue;
      }
      pet.x = Math.max(4, Math.min(viewport.width - pet.width - 4, base.x + (base.width - pet.width) / 2));
      pet.y = stackHeadY(base) - pet.height;
      pet.vx = 0;
      pet.vy = 0;
      pet.panic = false;

      if (thinking) {
        if (pet.id === workerId) {
          pet.mode = 'work';
          pet.emote = 'none';
          pet.facing = pet.x + pet.width + 26 > viewport.width ? -1 : 1;
          if (!reduced) pet.walkPhase += dt * 9;
          pet.modeTimer = 0.8;
        } else {
          pet.mode = 'sleep';
          pet.emote = 'zzz';
          pet.modeTimer = 1.4;
        }
        continue;
      }

      if (pet.mode === 'work') {
        // Celebrate right after finishing AI work!
        pet.mode = 'celebrate';
        pet.emote = 'sparkle';
        pet.modeTimer = 2.2;
        pet.squashX = 0.88;
        pet.squashY = 1.15;
        continue;
      }

      if (pet.mode === 'celebrate') {
        pet.emote = 'sparkle';
        if (!reduced) pet.walkPhase += dt * 8;
        pet.modeTimer -= dt;
        if (pet.modeTimer <= 0) {
          pet.mode = 'idle';
          pet.emote = 'none';
          pet.modeTimer = 2.0 + rand() * 2.5;
        }
        continue;
      }

      if (reduced) {
        pet.mode = 'idle';
        pet.emote = 'none';
        continue;
      }

      pet.modeTimer -= dt;
      if (pet.modeTimer <= 0) {
        const roll = rand();
        if (roll < 0.32) {
          // Playfully hop off the bottom pet's head!
          base.carryingId = null;
          pet.stackedOnId = null;
          pet.mode = 'hop';
          pet.facing = rand() < 0.5 ? 1 : -1;
          pet.vy = -225;
          pet.vx = pet.facing * 95;
          pet.squashX = 0.85;
          pet.squashY = 1.18;
        } else if (roll < 0.65) {
          pet.mode = 'sit';
          pet.emote = 'none';
          pet.modeTimer = 3.5 + rand() * 3.5;
        } else {
          pet.mode = 'idle';
          pet.emote = 'none';
          pet.facing = pet.facing === 1 ? -1 : 1;
          pet.modeTimer = 2.5 + rand() * 3.0;
        }
      }
      continue;
    }

    const isAirborne = pet.mode === 'fall' || pet.mode === 'hop';

    if (!isAirborne) {
      pet.panic = false;
      const ledge = findMatchingLedge(pet, ledges);
      if (!ledge || ledge.y < TOP_SAFE_Y + 6 || ledge.y > viewport.height + 8) {
        pet.ledgeId = null;
        pet.ledgeEl = null;
        pet.mode = 'fall';
        pet.vy = -55;
        pet.emote = 'none';
      } else {
        pet.y = ledge.y - pet.height;
        pet.ledgeId = ledge.id;
        pet.ledgeEl = ledge.el;

        const minX = Math.max(4, ledge.x1 + 6);
        const maxX = Math.min(viewport.width - pet.width - 4, ledge.x2 - pet.width - 6);
        if (pet.x < minX) pet.x = minX;
        if (pet.x > maxX) pet.x = maxX;

        if (thinking) {
          pet.vx = 0;
          pet.vy = 0;
          if (pet.id === workerId) {
            pet.mode = 'work';
            pet.emote = 'none';
            pet.facing = pet.x + pet.width + 26 > viewport.width ? -1 : 1;
            if (!reduced) pet.walkPhase += dt * 9;
            pet.modeTimer = 0.8;
          } else {
            pet.mode = 'sleep';
            pet.emote = 'zzz';
            pet.modeTimer = 1.4;
          }
          continue;
        }

        if (pet.mode === 'work') {
          // Just finished AI work: happy celebration!
          pet.mode = 'celebrate';
          pet.emote = 'sparkle';
          pet.modeTimer = 2.2;
          pet.squashX = 0.86;
          pet.squashY = 1.18;
          continue;
        }

        // User is actively typing a question: active pet listens curiously!
        if (typing && pet.id === workerId && pet.mode !== 'celebrate' && pet.mode !== 'dizzy') {
          pet.vx = 0;
          pet.mode = 'curious';
          pet.emote = 'question';
          pet.modeTimer = 0.6;
          continue;
        }

        if (reduced) {
          pet.mode = 'idle';
          pet.vx = 0;
          pet.vy = 0;
          pet.emote = 'none';
          continue;
        }

        const speedScale = pet.carryingId ? 0.62 : 1;
        pet.modeTimer -= dt;
        if (pet.mode === 'dizzy') {
          pet.vx = 0;
          pet.emote = 'dizzy';
          pet.walkPhase += dt * 7;
          if (pet.modeTimer <= 0) {
            pet.mode = 'idle';
            pet.emote = 'none';
            pet.modeTimer = 1.4 + rand() * 1.6;
          }
          continue;
        }
        if (pet.mode === 'celebrate') {
          pet.vx = 0;
          pet.emote = 'sparkle';
          pet.walkPhase += dt * 8;
          if (pet.modeTimer <= 0) {
            // Unwind with a cozy coffee break or return to idle.
            if (!pet.carryingId && rand() < 0.45) {
              pet.mode = 'coffee';
              pet.emote = 'steam';
              pet.modeTimer = 4.5 + rand() * 3.5;
            } else {
              pet.mode = 'idle';
              pet.emote = 'none';
              pet.modeTimer = 1.8 + rand() * 2.0;
            }
          }
          continue;
        }
        if (pet.mode === 'curious') {
          pet.vx = 0;
          pet.emote = 'question';
          if (pet.modeTimer <= 0) {
            pet.mode = 'idle';
            pet.emote = 'none';
            pet.modeTimer = 1.5 + rand() * 2.0;
          }
          continue;
        }
        if (pet.mode === 'coffee') {
          pet.vx = 0;
          pet.emote = 'steam';
          pet.walkPhase += dt * 3;
          if (pet.modeTimer <= 0) {
            pet.emote = 'none';
            pet.mode = 'idle';
            pet.modeTimer = 1.8 + rand() * 2.2;
          }
          continue;
        }
        if (pet.mode === 'walk') {
          pet.walkPhase += dt * 9.5 * speedScale;
          pet.x += pet.facing * spec.walkSpeed * speedScale * dt;
          pet.emote = 'none';

          const atLeft = pet.x <= minX;
          const atRight = pet.x >= maxX;
          if (atLeft || atRight) {
            pet.x = atLeft ? minX : maxX;
            const neighbor = !pet.carryingId ? findAdjacentHopTarget(pet, ledge, ledges) : undefined;
            if (neighbor && rand() < 0.42) {
              pet.mode = 'hop';
              pet.ledgeId = null;
              pet.ledgeEl = null;
              pet.vy = -310;
              pet.vx = pet.facing * 155;
              pet.squashX = 0.84;
              pet.squashY = 1.2;
              continue;
            }
            pet.facing = atLeft ? 1 : -1;
            if (rand() < 0.35) {
              pet.mode = 'idle';
              pet.modeTimer = 1.5 + rand() * 2.4;
            }
          } else if (pet.modeTimer <= 0) {
            const roll = rand();
            if (roll < 0.45) {
              pet.mode = 'idle';
              pet.modeTimer = 1.8 + rand() * 2.6;
            } else if (roll < 0.75) {
              pet.mode = 'sit';
              pet.modeTimer = 3.0 + rand() * 3.5;
            } else if (!pet.carryingId && roll < 0.88) {
              pet.mode = 'hop';
              pet.ledgeId = null;
              pet.ledgeEl = null;
              pet.vy = -255;
              pet.vx = pet.facing * (45 + rand() * 55);
              pet.squashX = 0.85;
              pet.squashY = 1.18;
            } else {
              pet.facing = pet.facing === 1 ? -1 : 1;
              pet.modeTimer = 2.0 + rand() * 2.5;
            }
          }
        } else if (pet.mode === 'idle') {
          pet.emote = 'none';
          if (pet.modeTimer <= 0) {
            const roll = rand();
            if (roll < 0.58) {
              pet.mode = 'walk';
              if (rand() < 0.4) pet.facing = pet.facing === 1 ? -1 : 1;
              pet.modeTimer = 2.2 + rand() * 3.4;
            } else if (roll < 0.85) {
              pet.mode = 'sit';
              pet.modeTimer = 3.2 + rand() * 4.0;
            } else if (!pet.carryingId) {
              pet.mode = 'hop';
              pet.ledgeId = null;
              pet.ledgeEl = null;
              pet.vy = -240;
              pet.vx = (rand() - 0.5) * 90;
              pet.squashX = 0.86;
              pet.squashY = 1.16;
            } else {
              pet.modeTimer = 2.0;
            }
          }
        } else if (pet.mode === 'sit') {
          pet.emote = 'none';
          if (pet.modeTimer <= 0) {
            const roll = rand();
            if (!pet.carryingId && roll < 0.34) {
              pet.mode = 'coffee';
              pet.emote = 'steam';
              pet.modeTimer = 4.5 + rand() * 4.0;
            } else if (!pet.carryingId && roll < 0.68) {
              pet.mode = 'sleep';
              pet.emote = 'zzz';
              pet.modeTimer = 5.0 + rand() * 5.0;
            } else {
              pet.mode = 'walk';
              pet.modeTimer = 2.5 + rand() * 3.0;
            }
          }
        } else if (pet.mode === 'sleep') {
          pet.emote = 'zzz';
          if (pet.modeTimer <= 0) {
            pet.emote = 'none';
            pet.mode = 'idle';
            pet.modeTimer = 1.6 + rand() * 1.8;
          }
        } else if (pet.mode === 'greet') {
          pet.emote = 'heart';
          if (pet.modeTimer <= 0) {
            pet.emote = 'none';
            pet.facing = pet.facing === 1 ? -1 : 1;
            pet.mode = 'walk';
            pet.modeTimer = 2.0 + rand() * 2.5;
          }
        }
        continue;
      }
    }

    // Airborne physics: gravity + air drag + wall bounce + stacking onto other pet + horizontal ledge landing.
    const prevBottom = prevBottoms.get(pet.id) ?? pet.y + pet.height;
    pet.vy = Math.min(MAX_FALL_SPEED, pet.vy + GRAVITY * dt);
    pet.vx *= Math.pow(0.84, dt);
    pet.x += pet.vx * dt;
    pet.y += pet.vy * dt;
    pet.walkPhase += dt * (pet.panic ? 18 : 11);
    if (pet.mode === 'fall' && pet.vy > 340) {
      pet.panic = true;
      pet.emote = 'panic';
    }

    if (Math.abs(pet.vx) > 25) {
      pet.facing = pet.vx > 0 ? 1 : -1;
    }

    if (pet.x < 4) {
      pet.x = 4;
      pet.vx = Math.abs(pet.vx) * WALL_BOUNCE;
      pet.facing = 1;
    } else if (pet.x + pet.width > viewport.width - 4) {
      pet.x = Math.max(4, viewport.width - pet.width - 4);
      pet.vx = -Math.abs(pet.vx) * WALL_BOUNCE;
      pet.facing = -1;
    }

    if (pet.y < TOP_SAFE_Y) {
      pet.y = TOP_SAFE_Y;
      if (pet.vy < 0) pet.vy = Math.abs(pet.vy) * 0.25;
    }

    const nextBottom = pet.y + pet.height;
    const centerX = pet.x + pet.width / 2;

    // 1. Check landing on top of another grounded pet -> STACK!
    let stacked = false;
    if (pet.vy >= 0) {
      for (const other of nextPets) {
        if (other.id === pet.id || other.carryingId || !isGroundedSurface(other)) continue;
        const headY = stackHeadY(other);
        const horizOverlap = centerX >= other.x - 4 && centerX <= other.x + other.width + 4;
        const crossedHead = prevBottom <= headY + 14 && nextBottom >= headY - 4;
        const droppedOnBody = pet.y < other.y + other.height && nextBottom > other.y && Math.abs(centerX - (other.x + other.width / 2)) < (pet.width + other.width) * 0.45;
        if (horizOverlap && (crossedHead || droppedOnBody)) {
          stackOnto(pet, other, rand, pet.vy);
          stacked = true;
          break;
        }
      }
    }
    if (stacked) continue;

    // 2. Check one-way horizontal ledge landing.
    if (pet.vy >= 0) {
      let landed: Ledge | undefined;
      for (const ledge of ledges) {
        if (centerX < ledge.x1 + 4 || centerX > ledge.x2 - 4) continue;
        if (prevBottom <= ledge.y + 10 && nextBottom >= ledge.y) {
          if (!landed || ledge.y < landed.y) landed = ledge;
        }
      }

      if (landed) {
        const impact = pet.vy;
        const hardDrop = impact > 520;
        pet.y = landed.y - pet.height;
        applyLandingSplat(pet, impact);
        pet.vy = 0;
        pet.vx = 0;
        pet.panic = false;
        pet.ledgeId = landed.id;
        pet.ledgeEl = landed.el;
        if (hardDrop && !reduced) {
          pet.mode = 'dizzy';
          pet.emote = 'dizzy';
          pet.modeTimer = 1.4;
        } else {
          pet.emote = 'none';
          pet.mode = 'idle';
          pet.modeTimer = 1.2 + rand() * 2.2;
        }
      } else if (nextBottom >= viewport.height) {
        const impact = pet.vy;
        const hardDrop = impact > 520;
        pet.y = viewport.height - pet.height;
        applyLandingSplat(pet, impact);
        pet.vy = 0;
        pet.vx = 0;
        pet.panic = false;
        pet.ledgeId = 'viewport-floor';
        pet.ledgeEl = null;
        if (hardDrop && !reduced) {
          pet.mode = 'dizzy';
          pet.emote = 'dizzy';
          pet.modeTimer = 1.4;
        } else {
          pet.emote = 'none';
          pet.mode = 'idle';
          pet.modeTimer = 1.4 + rand() * 2.0;
        }
      }
    }
  }

  // Solid-body collision resolution: ensure two unstacked pets NEVER overlap!
  if (nextPets.length >= 2) {
    const [a, b] = nextPets;
    const independent = a.stackedOnId !== b.id && b.stackedOnId !== a.id && a.mode !== 'drag' && b.mode !== 'drag';
    if (independent) {
      const gap = 4;
      const overlapX = a.x < b.x + b.width + gap && a.x + a.width + gap > b.x;
      const overlapY = a.y < b.y + b.height && a.y + a.height > b.y;

      if (overlapX && overlapY) {
        const aGrounded = isGroundedSurface(a);
        const bGrounded = isGroundedSurface(b);

        // If one fell/dropped right onto the other, stack cleanly instead of overlapping.
        if (!aGrounded && bGrounded && a.y + a.height * 0.65 <= b.y + b.height * 0.65) {
          stackOnto(a, b, rand, Math.abs(a.vy));
        } else if (!bGrounded && aGrounded && b.y + b.height * 0.65 <= a.y + a.height * 0.65) {
          stackOnto(b, a, rand, Math.abs(b.vy));
        } else {
          // Separate horizontally so their bodies never intersect.
          const aCenter = a.x + a.width / 2;
          const bCenter = b.x + b.width / 2;
          const leftPet = aCenter <= bCenter ? a : b;
          const rightPet = aCenter <= bCenter ? b : a;
          const overlap = leftPet.x + leftPet.width + gap - rightPet.x;

          if (overlap > 0) {
            const half = overlap / 2;
            leftPet.x -= half;
            rightPet.x += half;

            // Clamp within their current ledges or viewport.
            for (const p of [leftPet, rightPet]) {
              const ledge = findMatchingLedge(p, ledges);
              const minX = ledge ? Math.max(4, ledge.x1 + 6) : 4;
              const maxX = ledge ? Math.min(viewport.width - p.width - 4, ledge.x2 - p.width - 6) : viewport.width - p.width - 4;
              if (p.x < minX) p.x = minX;
              if (p.x > maxX) p.x = maxX;
            }
            // If clamping still left overlap (narrow ledge), shift the other pet out.
            const residual = leftPet.x + leftPet.width + gap - rightPet.x;
            if (residual > 0) {
              if (rightPet.x + residual <= viewport.width - rightPet.width - 4) {
                rightPet.x += residual;
              } else if (leftPet.x - residual >= 4) {
                leftPet.x -= residual;
              } else if (aGrounded && bGrounded) {
                // Ultra-narrow space: stack instead of overlapping!
                stackOnto(rightPet, leftPet, rand, 0);
              }
            }
          }

          if (leftPet.stackedOnId !== rightPet.id && rightPet.stackedOnId !== leftPet.id) {
            if (!aGrounded || !bGrounded) {
              const speed = Math.max(60, Math.abs(leftPet.vx) * 0.5, Math.abs(rightPet.vx) * 0.5);
              if (!isGroundedSurface(leftPet)) leftPet.vx = -speed;
              if (!isGroundedSurface(rightPet)) rightPet.vx = speed;
            } else if (!reduced && !thinking && (leftPet.mode === 'walk' || rightPet.mode === 'walk')) {
              // Gentle bump & greet when walking into each other on the same horizontal line!
              leftPet.mode = 'greet';
              rightPet.mode = 'greet';
              leftPet.facing = 1;
              rightPet.facing = -1;
              leftPet.modeTimer = 1.6;
              rightPet.modeTimer = 1.6;
              leftPet.emote = 'heart';
              rightPet.emote = 'none';
            }
          }
        }
      }
    }
  }

  return nextPets;
}

/** Called when the user releases a dragged pet: stack immediately if dropped directly onto the other pet. */
export function resolveDropStack(pets: PetState[], droppedId: string, vx: number, vy: number, random: () => number = Math.random): PetState[] {
  const next = pets.map((pet) => ({ ...pet }));
  const dropped = next.find((pet) => pet.id === droppedId);
  if (!dropped) return next;

  const other = next.find((pet) => pet.id !== droppedId);
  const speed = Math.hypot(vx, vy);

  if (other && isGroundedSurface(other) && !other.carryingId && speed < 360) {
    const dCenter = dropped.x + dropped.width / 2;
    const oCenter = other.x + other.width / 2;
    const nearX = Math.abs(dCenter - oCenter) < (dropped.width + other.width) * 0.58;
    const nearY = dropped.y + dropped.height >= other.y - 18 && dropped.y <= other.y + other.height + 6;
    if (nearX && nearY) {
      stackOnto(dropped, other, random, Math.max(120, Math.abs(vy)));
      return next;
    }
  }

  dropped.mode = 'fall';
  dropped.vx = vx;
  dropped.vy = vy;
  dropped.ledgeId = null;
  dropped.ledgeEl = null;
  dropped.stackedOnId = null;
  dropped.panic = true;
  dropped.emote = 'panic';
  return next;
}
