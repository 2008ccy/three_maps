'use client';

import type { PetMode, PetSpecies } from '@/lib/ai/pet-physics';

type SpriteProps = {
  species: PetSpecies;
  mode: PetMode;
  facing: 1 | -1;
  walkPhase: number;
  blinking: boolean;
  panic: boolean;
  carrying: boolean;
  squashed: boolean;
  thinking?: boolean;
};

/** Crisp pixel-art floating Z icon matching the sleeping pet reference. */
export function PixelSleepZ() {
  return (
    <svg width="16" height="13" viewBox="0 0 8 6.5" shapeRendering="crispEdges" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <rect x="0.5" y="1" width="5" height="1" fill="#ccc7bc" />
      <rect x="3.5" y="2" width="1.2" height="1" fill="#ccc7bc" />
      <rect x="2.3" y="3" width="1.2" height="1" fill="#ccc7bc" />
      <rect x="1.2" y="4" width="1.2" height="1" fill="#ccc7bc" />
      <rect x="0.5" y="5" width="5" height="1" fill="#ccc7bc" />
      <rect x="6.5" y="0.2" width="1" height="1" fill="#a8a399" />
    </svg>
  );
}

/** Crisp pixel-art pink heart for greeting / bonding. */
export function PixelHeart() {
  return (
    <svg width="13" height="11" viewBox="0 0 7 6" shapeRendering="crispEdges" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <rect x="1" y="0" width="2" height="1" fill="#f08ca2" />
      <rect x="4" y="0" width="2" height="1" fill="#f08ca2" />
      <rect x="0" y="1" width="7" height="2" fill="#f08ca2" />
      <rect x="1" y="1" width="1" height="1" fill="#ffc2d0" />
      <rect x="1" y="3" width="5" height="1" fill="#e6748e" />
      <rect x="2" y="4" width="3" height="1" fill="#e6748e" />
      <rect x="3" y="5" width="1" height="1" fill="#d9627d" />
    </svg>
  );
}

/** Crisp pixel-art celebration sparkle star when AI completes a task. */
export function PixelSparkle() {
  return (
    <svg width="16" height="13" viewBox="0 0 9 7" shapeRendering="crispEdges" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <rect x="3" y="0" width="1" height="5" fill="#f6d57a" />
      <rect x="1" y="2" width="5" height="1" fill="#f6d57a" />
      <rect x="3" y="2" width="1" height="1" fill="#fff3c4" />
      <rect x="7" y="0" width="1" height="1" fill="#8bb9ff" />
      <rect x="0" y="5" width="1" height="1" fill="#f0a2b0" />
      <rect x="7" y="4" width="1" height="2" fill="#f6d57a" />
      <rect x="6" y="5" width="3" height="1" fill="#f6d57a" />
    </svg>
  );
}

/** Crisp pixel-art dizzy stars after a hard drop. */
export function PixelDizzy() {
  return (
    <svg width="18" height="10" viewBox="0 0 9 5" shapeRendering="crispEdges" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <rect x="0" y="2" width="1" height="1" fill="#f6d57a" />
      <rect x="1" y="1" width="1" height="3" fill="#f6d57a" />
      <rect x="2" y="2" width="1" height="1" fill="#f6d57a" />
      <rect x="4" y="0" width="1" height="1" fill="#dcd6c8" />
      <rect x="6" y="2" width="1" height="1" fill="#f6d57a" />
      <rect x="7" y="1" width="1" height="3" fill="#f6d57a" />
      <rect x="8" y="2" width="1" height="1" fill="#f6d57a" />
    </svg>
  );
}

/** Crisp pixel-art question mark when curiously listening to user typing. */
export function PixelQuestion() {
  return (
    <svg width="10" height="13" viewBox="0 0 5 7" shapeRendering="crispEdges" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <rect x="1" y="0" width="3" height="1" fill="#a5c2ff" />
      <rect x="0" y="1" width="1" height="1" fill="#a5c2ff" />
      <rect x="4" y="1" width="1" height="2" fill="#a5c2ff" />
      <rect x="2" y="3" width="2" height="1" fill="#a5c2ff" />
      <rect x="2" y="4" width="1" height="1" fill="#a5c2ff" />
      <rect x="2" y="6" width="1" height="1" fill="#d4e2ff" />
    </svg>
  );
}

/**
 * Crisp pixel-art sprites inspired by obsidian-prism & Antigravity desktop mascots:
 * - coral: terracotta blocky buddy with side arms, 4 stubby legs
 * - cat: lavender pixel cat with pointed ears, 4 stubby legs, curled tail
 * Expressions:
 * - work: mini pixel laptop + tapping paw + blue pixel sparks
 * - sleep: flat closed eyes + floating pixel Z
 * - celebrate: happy ^ ^ eyes + cheering arms/tail + pixel sparkle stars
 * - coffee: cozy hot coffee mug with rising steam pixels + relaxed eyes
 * - dizzy: pixel X X eyes + orbiting dizzy stars after hard landing
 * - curious: inquisitive tilted eyes + floating pixel ?
 * - greet: gentle happy eyes + pixel pink heart
 * - panic: 2x2 black square eyes + raised hooked arms + rapid leg kicking
 */
export function PixelPetSprite({ species, mode, facing, walkPhase, blinking, panic, carrying, squashed, thinking }: SpriteProps) {
  const step = Math.floor(walkPhase) % 2;
  const sparkFrame = Math.floor(walkPhase * 1.4) % 3;
  const isWalking = mode === 'walk';
  const isPanic = panic || mode === 'drag';
  const isAir = mode === 'fall' || mode === 'hop' || mode === 'drag';
  const isWorking = mode === 'work' && !isPanic && !isAir;
  const isCelebrating = mode === 'celebrate' && !isPanic && !isAir;
  const isCoffee = mode === 'coffee' && !carrying && !isPanic && !isAir;
  const isDizzy = mode === 'dizzy' && !isPanic && !isAir;
  const isCurious = mode === 'curious' && !isPanic && !isAir;
  const isGreeting = mode === 'greet' && !isPanic && !isAir;
  const isSleeping = mode === 'sleep' && !carrying && !isPanic && !isAir;
  const isSitting = (mode === 'sit' || isSleeping || isCoffee) && !carrying;
  const eyeClosed = !isPanic && !isWorking && !isCelebrating && !isDizzy && !isCurious && (blinking || isSleeping);
  const eyeShift = isPanic || isGreeting || isCelebrating || isDizzy || isCurious || thinking ? 0 : facing > 0 ? 0.5 : -0.5;
  const typeBob = step === 0 ? 0 : 0.55;
  const cheerBob = step === 0 ? -0.45 : 0.15;

  const legA = isWalking ? (step === 0 ? -1 : 0) : isAir ? (step === 0 ? -1 : 0.7) : 0;
  const legB = isWalking ? (step === 1 ? -1 : 0) : isAir ? (step === 1 ? -1 : 0.7) : 0;

  if (species === 'coral') {
    const bodyY = isCelebrating ? 0.8 + cheerBob : isSitting ? 1.4 : carrying ? 1.2 : 0.8;
    const armY = isAir ? 3.2 : bodyY + 4.4;
    const panicArmLift = step === 0 ? 0 : 0.5;
    const outerKick = step === 0 ? 2.2 : 1.0;
    const innerKick = step === 0 ? 1.0 : 2.2;

    return (
      <svg
        width="44"
        height="26"
        viewBox="0 0 16 9.2"
        shapeRendering="crispEdges"
        aria-hidden="true"
        style={{
          display: 'block',
          overflow: 'visible',
          transform: (isWorking || isCoffee) && facing === -1 ? 'scaleX(-1)' : undefined,
        }}
      >
        {/* Main rectangular body */}
        <rect x="2" y={bodyY} width="12" height={isSitting ? 6.8 : carrying ? 6.8 : 7.2} fill="#d87a5e" />

        {/* Arms & props */}
        {isPanic ? (
          <>
            <rect x="0" y={bodyY - 1.8 + panicArmLift} width="2" height="1.8" fill="#d87a5e" />
            <rect x="0" y={bodyY + panicArmLift} width="1" height="1.0" fill="#d87a5e" />
            <rect x="14" y={bodyY - 1.8 + panicArmLift} width="2" height="1.8" fill="#d87a5e" />
            <rect x="15" y={bodyY + panicArmLift} width="1" height="1.0" fill="#d87a5e" />
          </>
        ) : isCelebrating ? (
          <>
            {/* Raised cheering arms */}
            <rect x="0" y={bodyY + 0.6 + (step === 0 ? -0.6 : 0.2)} width="2" height="1.8" fill="#d87a5e" />
            <rect x="14" y={bodyY + 0.6 + (step === 0 ? 0.2 : -0.6)} width="2" height="1.8" fill="#d87a5e" />
          </>
        ) : isWorking ? (
          <>
            <rect x="0" y={bodyY + 4.4} width="2" height="1.8" fill="#d87a5e" />
            <g>
              <rect x="13.8" y="7.1" width="7.0" height="2.1" fill="#dcd6c8" />
              <rect x="13.8" y="7.1" width="7.0" height="0.7" fill="#eee9de" />
              <rect x="15.2" y="8.1" width="2.4" height="0.8" fill="#7c776d" />
              <rect x="19.8" y="7.1" width="1.0" height="2.1" fill="#b7b0a2" />
              <rect x="13.8" y={bodyY + 4.3 + typeBob} width="3.0" height="1.5" fill="#d87a5e" />
              <rect x="15.8" y={bodyY + 4.6 + typeBob} width="1.1" height="1.2" fill="#c7694d" />
              <rect x={16.8 + (sparkFrame === 1 ? 0.5 : 0)} y={5.6 - (sparkFrame === 0 ? 0.4 : 0)} width="1.0" height="0.9" fill="#6da5ff" />
              <rect x={18.4} y={4.6 + (sparkFrame === 2 ? 0.5 : 0)} width="1.0" height="0.9" fill="#9bc3ff" />
              <rect x={19.6} y={3.7 + (sparkFrame === 1 ? 0.4 : 0)} width="0.9" height="0.9" fill="#5b95f5" />
            </g>
          </>
        ) : isCoffee ? (
          <>
            <rect x="0" y={bodyY + 4.4} width="2" height="1.8" fill="#d87a5e" />
            <rect x="14" y={bodyY + 4.2} width="2" height="1.6" fill="#d87a5e" />
            {/* Cozy pixel coffee cup + rising steam */}
            <g>
              <rect x="15.2" y="5.6" width="3.4" height="3.4" fill="#ece6d4" />
              <rect x="15.2" y="5.6" width="3.4" height="0.7" fill="#7a543c" />
              <rect x="15.2" y="8.3" width="3.4" height="0.7" fill="#b7b0a2" />
              <rect x="18.6" y="6.4" width="0.9" height="1.7" fill="#ece6d4" />
              <rect x="16.0" y={4.2 - (sparkFrame === 0 ? 0.4 : 0)} width="0.8" height="0.9" fill="#d4cfc4" opacity="0.75" />
              <rect x="17.2" y={3.4 - (sparkFrame === 1 ? 0.4 : 0)} width="0.8" height="0.9" fill="#d4cfc4" opacity="0.55" />
            </g>
          </>
        ) : (
          <>
            <rect x="0" y={armY} width="2" height="1.8" fill="#d87a5e" />
            <rect x="14" y={armY} width="2" height="1.8" fill="#d87a5e" />
          </>
        )}

        {/* Eyes */}
        {isPanic ? (
          <>
            <rect x="3.1" y={bodyY + 1.8} width="2" height="2" fill="#18181c" />
            <rect x="10.9" y={bodyY + 1.8} width="2" height="2" fill="#18181c" />
          </>
        ) : isDizzy ? (
          <>
            {/* Pixel X X dizzy eyes */}
            <rect x="4.0" y={bodyY + 1.8} width="0.9" height="0.9" fill="#18181c" />
            <rect x="5.8" y={bodyY + 1.8} width="0.9" height="0.9" fill="#18181c" />
            <rect x="4.9" y={bodyY + 2.7} width="0.9" height="0.9" fill="#18181c" />
            <rect x="4.0" y={bodyY + 3.6} width="0.9" height="0.9" fill="#18181c" />
            <rect x="5.8" y={bodyY + 3.6} width="0.9" height="0.9" fill="#18181c" />

            <rect x="9.3" y={bodyY + 1.8} width="0.9" height="0.9" fill="#18181c" />
            <rect x="11.1" y={bodyY + 1.8} width="0.9" height="0.9" fill="#18181c" />
            <rect x="10.2" y={bodyY + 2.7} width="0.9" height="0.9" fill="#18181c" />
            <rect x="9.3" y={bodyY + 3.6} width="0.9" height="0.9" fill="#18181c" />
            <rect x="11.1" y={bodyY + 3.6} width="0.9" height="0.9" fill="#18181c" />
          </>
        ) : isCelebrating || isGreeting ? (
          <>
            {/* Happy pixel ^ ^ arch eyes */}
            <rect x="4.2" y={bodyY + 2.7} width="0.9" height="0.9" fill="#18181c" />
            <rect x="5.1" y={bodyY + 1.8} width="1.0" height="0.9" fill="#18181c" />
            <rect x="6.1" y={bodyY + 2.7} width="0.9" height="0.9" fill="#18181c" />

            <rect x="9.0" y={bodyY + 2.7} width="0.9" height="0.9" fill="#18181c" />
            <rect x="9.9" y={bodyY + 1.8} width="1.0" height="0.9" fill="#18181c" />
            <rect x="10.9" y={bodyY + 2.7} width="0.9" height="0.9" fill="#18181c" />
          </>
        ) : isCurious ? (
          <>
            {/* Curious asymmetric listening eyes */}
            <rect x="4.8" y={bodyY + 2.1} width="1.1" height="1.7" fill="#18181c" />
            <rect x="10.1" y={bodyY + 1.6} width="1.3" height="2.3" fill="#18181c" />
          </>
        ) : isCoffee ? (
          <>
            {/* Cozy half-closed relaxed eyes */}
            <rect x="4.8" y={bodyY + 2.5} width="1.6" height="1.0" fill="#18181c" />
            <rect x="9.8" y={bodyY + 2.5} width="1.6" height="1.0" fill="#18181c" />
          </>
        ) : squashed ? (
          <>
            <rect x="4.6" y={bodyY + 3.0} width="1.8" height="0.8" fill="#18181c" />
            <rect x="9.6" y={bodyY + 3.0} width="1.8" height="0.8" fill="#18181c" />
          </>
        ) : isSleeping ? (
          <>
            <rect x="4.3" y={bodyY + 1.4} width="2.0" height="0.9" fill="#18181c" />
            <rect x="9.7" y={bodyY + 1.4} width="2.0" height="0.9" fill="#18181c" />
          </>
        ) : eyeClosed ? (
          <>
            <rect x={5 + eyeShift} y={bodyY + 3} width="1.2" height="0.6" fill="#18181c" />
            <rect x={10 + eyeShift} y={bodyY + 3} width="1.2" height="0.6" fill="#18181c" />
          </>
        ) : isWorking ? (
          <>
            <rect x="6.2" y={bodyY + 2.0} width="1.1" height="2.0" fill="#18181c" />
            <rect x="11.2" y={bodyY + 2.0} width="1.1" height="2.0" fill="#18181c" />
          </>
        ) : carrying ? (
          <>
            <rect x={5 + eyeShift} y={bodyY + 2.6} width="1.2" height="1.2" fill="#18181c" />
            <rect x={10 + eyeShift} y={bodyY + 2.6} width="1.2" height="1.2" fill="#18181c" />
          </>
        ) : (
          <>
            <rect x={5 + eyeShift} y={bodyY + 2} width="1" height="2" fill="#18181c" />
            <rect x={10 + eyeShift} y={bodyY + 2} width="1" height="2" fill="#18181c" />
          </>
        )}

        {/* Four stubby legs */}
        {isPanic ? (
          <>
            <rect x="2" y="8" width="1.1" height={outerKick} fill="#d87a5e" />
            <rect x="6" y="8" width="1.1" height={innerKick} fill="#d87a5e" />
            <rect x="8.9" y="8" width="1.1" height={innerKick} fill="#d87a5e" />
            <rect x="12.9" y="8" width="1.1" height={outerKick} fill="#d87a5e" />
          </>
        ) : isSleeping || isCoffee ? (
          <>
            <rect x="3.2" y="8.2" width="1.1" height="1.0" fill="#d87a5e" />
            <rect x="5.4" y="8.2" width="1.1" height="1.0" fill="#d87a5e" />
            <rect x="9.5" y="8.2" width="1.1" height="1.0" fill="#d87a5e" />
            <rect x="11.7" y="8.2" width="1.1" height="1.0" fill="#d87a5e" />
          </>
        ) : !isSitting ? (
          <>
            <rect x="3" y={8 + legA * 0.35} width="1.1" height="1.2" fill="#e5977f" />
            <rect x="5" y={8 + legB * 0.35} width="1.1" height="1.2" fill="#e5977f" />
            <rect x="10" y={8 + legA * 0.35} width="1.1" height="1.2" fill="#e5977f" />
            <rect x="12" y={8 + legB * 0.35} width="1.1" height="1.2" fill="#e5977f" />
          </>
        ) : (
          <>
            <rect x="3" y="8.6" width="1.4" height="0.6" fill="#e5977f" />
            <rect x="11.6" y="8.6" width="1.4" height="0.6" fill="#e5977f" />
          </>
        )}
      </svg>
    );
  }

  // Lavender pixel cat (mirrored cleanly when facing left)
  const bodyY = isCelebrating ? 2.2 + cheerBob : isSitting ? 2.8 : carrying ? 2.6 : 2.2;
  const tailWag = isPanic ? (step === 0 ? -1.0 : 0.4) : isCelebrating ? (step === 0 ? -0.9 : 0.2) : step === 0 ? 0 : -0.5;
  const catOuterKick = step === 0 ? 2.5 : 1.1;
  const catInnerKick = step === 0 ? 1.1 : 2.5;

  return (
    <svg
      width="40"
      height="30"
      viewBox="0 0 15 11.2"
      shapeRendering="crispEdges"
      aria-hidden="true"
      style={{
        display: 'block',
        overflow: 'visible',
        transform: facing === -1 ? 'scaleX(-1)' : undefined,
      }}
    >
      {/* Pointed cat ears (perked slightly unevenly when curious) */}
      <rect x="0" y={bodyY - 2} width="1" height="2" fill="#9580e2" />
      <rect x="1" y={bodyY - 1} width="1" height="1" fill="#9580e2" />
      <rect x="10" y={bodyY - 1} width="1" height="1" fill="#9580e2" />
      <rect x="11" y={bodyY - (isCurious ? 2.4 : 2)} width="1" height={isCurious ? 2.4 : 2} fill="#9580e2" />
      {/* Main body */}
      <rect x="0" y={bodyY} width="12" height={carrying ? 6.8 : 7.2} fill="#9580e2" />

      {/* Working laptop / Coffee mug / Curled tail */}
      {isWorking ? (
        <g>
          <rect x="9.6" y="8.9" width="7.2" height="2.3" fill="#dcd6c8" />
          <rect x="9.6" y="8.9" width="7.2" height="0.7" fill="#eee9de" />
          <rect x="11.2" y="9.9" width="2.4" height="0.9" fill="#7c776d" />
          <rect x="15.8" y="8.9" width="1.0" height="2.3" fill="#b7b0a2" />
          <rect x="11.5" y={bodyY + 4.3 + typeBob} width="3.0" height="1.5" fill="#9580e2" />
          <rect x="13.4" y={bodyY + 4.6 + typeBob} width="1.2" height="1.1" fill="#7d67cf" />
          <rect x={14.1 + (sparkFrame === 1 ? 0.4 : 0)} y={6.9 - (sparkFrame === 0 ? 0.4 : 0)} width="1.0" height="0.9" fill="#6da5ff" />
          <rect x={15.5} y={5.9 + (sparkFrame === 2 ? 0.5 : 0)} width="1.0" height="0.9" fill="#9bc3ff" />
          <rect x={16.7} y={5.0 + (sparkFrame === 1 ? 0.4 : 0)} width="0.9" height="0.9" fill="#5b95f5" />
        </g>
      ) : isCoffee ? (
        <g>
          {/* Tail curled calmly behind */}
          <rect x="12" y={bodyY + 5.2} width="1.4" height="1" fill="#9580e2" />
          {/* Hot pixel coffee mug + steam */}
          <rect x="11.8" y="7.4" width="3.6" height="3.6" fill="#ece6d4" />
          <rect x="11.8" y="7.4" width="3.6" height="0.7" fill="#7a543c" />
          <rect x="11.8" y="10.2" width="3.6" height="0.8" fill="#b7b0a2" />
          <rect x="15.4" y="8.3" width="0.9" height="1.8" fill="#ece6d4" />
          <rect x="12.7" y={5.9 - (sparkFrame === 0 ? 0.4 : 0)} width="0.8" height="0.9" fill="#d4cfc4" opacity="0.75" />
          <rect x="13.9" y={5.1 - (sparkFrame === 1 ? 0.4 : 0)} width="0.8" height="0.9" fill="#d4cfc4" opacity="0.55" />
        </g>
      ) : (
        <>
          <rect x="12" y={bodyY + 5.2} width="2" height="1" fill="#9580e2" />
          <rect x="13" y={bodyY + 2.0 + tailWag} width="1.1" height="4.0" fill="#9580e2" />
          <rect x="13" y={bodyY + 1.0 + tailWag} width="1.1" height="1" fill="#7c66cc" />
        </>
      )}

      {/* Eyes */}
      {isPanic ? (
        <>
          <rect x="1.2" y={bodyY + 1.8} width="2" height="2" fill="#18181c" />
          <rect x="8.8" y={bodyY + 1.8} width="2" height="2" fill="#18181c" />
        </>
      ) : isDizzy ? (
        <>
          <rect x="1.8" y={bodyY + 2.0} width="0.9" height="0.9" fill="#18181c" />
          <rect x="3.5" y={bodyY + 2.0} width="0.9" height="0.9" fill="#18181c" />
          <rect x="2.65" y={bodyY + 2.9} width="0.9" height="0.9" fill="#18181c" />
          <rect x="1.8" y={bodyY + 3.8} width="0.9" height="0.9" fill="#18181c" />
          <rect x="3.5" y={bodyY + 3.8} width="0.9" height="0.9" fill="#18181c" />

          <rect x="7.5" y={bodyY + 2.0} width="0.9" height="0.9" fill="#18181c" />
          <rect x="9.2" y={bodyY + 2.0} width="0.9" height="0.9" fill="#18181c" />
          <rect x="8.35" y={bodyY + 2.9} width="0.9" height="0.9" fill="#18181c" />
          <rect x="7.5" y={bodyY + 3.8} width="0.9" height="0.9" fill="#18181c" />
          <rect x="9.2" y={bodyY + 3.8} width="0.9" height="0.9" fill="#18181c" />
        </>
      ) : isCelebrating || isGreeting ? (
        <>
          {/* Happy pixel ^ ^ arch eyes */}
          <rect x="1.9" y={bodyY + 3.0} width="0.9" height="0.9" fill="#18181c" />
          <rect x="2.8" y={bodyY + 2.1} width="1.0" height="0.9" fill="#18181c" />
          <rect x="3.8" y={bodyY + 3.0} width="0.9" height="0.9" fill="#18181c" />

          <rect x="7.4" y={bodyY + 3.0} width="0.9" height="0.9" fill="#18181c" />
          <rect x="8.3" y={bodyY + 2.1} width="1.0" height="0.9" fill="#18181c" />
          <rect x="9.3" y={bodyY + 3.0} width="0.9" height="0.9" fill="#18181c" />
        </>
      ) : isCurious ? (
        <>
          <rect x="2.2" y={bodyY + 2.3} width="1.1" height="1.7" fill="#18181c" />
          <rect x="8.1" y={bodyY + 1.8} width="1.3" height="2.3" fill="#18181c" />
        </>
      ) : isCoffee ? (
        <>
          <rect x="2.1" y={bodyY + 2.8} width="1.6" height="1.0" fill="#18181c" />
          <rect x="8.0" y={bodyY + 2.8} width="1.6" height="1.0" fill="#18181c" />
        </>
      ) : squashed ? (
        <>
          <rect x="1.9" y={bodyY + 3.1} width="1.8" height="0.8" fill="#18181c" />
          <rect x="7.9" y={bodyY + 3.1} width="1.8" height="0.8" fill="#18181c" />
        </>
      ) : isSleeping ? (
        <>
          <rect x="2.0" y={bodyY + 1.7} width="2.0" height="0.9" fill="#18181c" />
          <rect x="7.8" y={bodyY + 1.7} width="2.0" height="0.9" fill="#18181c" />
        </>
      ) : eyeClosed ? (
        <>
          <rect x="2.2" y={bodyY + 3} width="1.2" height="0.6" fill="#18181c" />
          <rect x="8.2" y={bodyY + 3} width="1.2" height="0.6" fill="#18181c" />
        </>
      ) : isWorking ? (
        <>
          <rect x="3.2" y={bodyY + 2.2} width="1.1" height="2.0" fill="#18181c" />
          <rect x="9.1" y={bodyY + 2.2} width="1.1" height="2.0" fill="#18181c" />
        </>
      ) : carrying ? (
        <>
          <rect x="2.2" y={bodyY + 2.6} width="1.2" height="1.2" fill="#18181c" />
          <rect x="8.2" y={bodyY + 2.6} width="1.2" height="1.2" fill="#18181c" />
        </>
      ) : (
        <>
          <rect x="2.2" y={bodyY + 2.2} width="1" height="2" fill="#18181c" />
          <rect x="8.2" y={bodyY + 2.2} width="1" height="2" fill="#18181c" />
        </>
      )}

      {/* Four short cat legs */}
      {isPanic ? (
        <>
          <rect x="0" y="9.4" width="1.1" height={catOuterKick} fill="#9580e2" />
          <rect x="4" y="9.4" width="1.1" height={catInnerKick} fill="#9580e2" />
          <rect x="6.9" y="9.4" width="1.1" height={catInnerKick} fill="#9580e2" />
          <rect x="10.9" y="9.4" width="1.1" height={catOuterKick} fill="#9580e2" />
        </>
      ) : isSleeping || isCoffee ? (
        <>
          <rect x="1.2" y="10.0" width="1.1" height="1.2" fill="#9580e2" />
          <rect x="3.2" y="10.0" width="1.1" height="1.2" fill="#9580e2" />
          <rect x="7.0" y="10.0" width="1.1" height="1.2" fill="#9580e2" />
          <rect x="9.0" y="10.0" width="1.1" height="1.2" fill="#9580e2" />
        </>
      ) : !isSitting ? (
        <>
          <rect x="1" y={9.4 + legA * 0.45} width="1.1" height="1.8" fill="#a896ee" />
          <rect x="3" y={9.4 + legB * 0.45} width="1.1" height="1.8" fill="#a896ee" />
          <rect x="7" y={9.4 + legA * 0.45} width="1.1" height="1.8" fill="#a896ee" />
          <rect x="9" y={9.4 + legB * 0.45} width="1.1" height="1.8" fill="#a896ee" />
        </>
      ) : (
        <>
          <rect x="1" y="10.2" width="1.4" height="1" fill="#a896ee" />
          <rect x="7.6" y="10.2" width="1.4" height="1" fill="#a896ee" />
        </>
      )}
    </svg>
  );
}
