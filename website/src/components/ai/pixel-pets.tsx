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

/**
 * Crisp pixel-art sprites modeled directly after the user's two desktop pets:
 * - coral: terracotta blocky buddy with side arms, tall eyes, 4 stubby legs
 * - cat: lavender pixel cat with pointed ears, tall eyes, 4 stubby legs, curled tail (+ coffee mug when sitting)
 * Includes:
 * - upright pixel-crisp panic pose when held/falling (2x2 wide square black eyes, raised hooked arms, rapid vertical leg kicking)
 * - squished carrying expression when the other pet is stacked on its head
 */
export function PixelPetSprite({ species, mode, facing, walkPhase, blinking, panic, carrying, squashed, thinking }: SpriteProps) {
  const step = Math.floor(walkPhase) % 2;
  const isWalking = mode === 'walk';
  const isPanic = panic || mode === 'drag';
  const isAir = mode === 'fall' || mode === 'hop' || mode === 'drag';
  const isSleeping = mode === 'sleep' && !carrying;
  const isSitting = (mode === 'sit' || isSleeping) && !carrying;
  const eyeClosed = !isPanic && (blinking || isSleeping);
  const eyeShift = isPanic || mode === 'greet' || thinking ? 0 : facing > 0 ? 0.5 : -0.5;

  // Normal walk vs rapid alternating vertical kicking in panic.
  const legA = isWalking ? (step === 0 ? -1 : 0) : isAir ? (step === 0 ? -1 : 0.7) : 0;
  const legB = isWalking ? (step === 1 ? -1 : 0) : isAir ? (step === 1 ? -1 : 0.7) : 0;

  if (species === 'coral') {
    const bodyY = isSitting ? 1.6 : carrying ? 1.2 : 0.8;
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
        style={{ display: 'block', overflow: 'visible' }}
      >
        {/* Main rectangular body */}
        <rect x="2" y={bodyY} width="12" height={isSitting ? 7 : carrying ? 6.8 : 7.2} fill="#d87a5e" />

        {/* Side arms: raised hooked hands above corners when panicked (matching reference), side nubs otherwise */}
        {isPanic ? (
          <>
            <rect x="0" y={bodyY - 1.8 + panicArmLift} width="2" height="1.8" fill="#d87a5e" />
            <rect x="0" y={bodyY + panicArmLift} width="1" height="1.0" fill="#d87a5e" />
            <rect x="14" y={bodyY - 1.8 + panicArmLift} width="2" height="1.8" fill="#d87a5e" />
            <rect x="15" y={bodyY + panicArmLift} width="1" height="1.0" fill="#d87a5e" />
          </>
        ) : (
          <>
            <rect x="0" y={armY} width="2" height="1.8" fill="#d87a5e" />
            <rect x="14" y={armY} width="2" height="1.8" fill="#d87a5e" />
          </>
        )}

        {/* Eyes: 2x2 square black blocks when panicked, squished when carrying, normal vertical slits otherwise */}
        {isPanic ? (
          <>
            <rect x="3.1" y={bodyY + 1.8} width="2" height="2" fill="#18181c" />
            <rect x="10.9" y={bodyY + 1.8} width="2" height="2" fill="#18181c" />
          </>
        ) : squashed ? (
          <>
            <rect x="4.6" y={bodyY + 3.0} width="1.8" height="0.8" fill="#18181c" />
            <rect x="9.6" y={bodyY + 3.0} width="1.8" height="0.8" fill="#18181c" />
          </>
        ) : eyeClosed ? (
          <>
            <rect x={5 + eyeShift} y={bodyY + 3} width="1.2" height="0.6" fill="#18181c" />
            <rect x={10 + eyeShift} y={bodyY + 3} width="1.2" height="0.6" fill="#18181c" />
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

        {/* Four stubby legs: rapid outer/inner alternating vertical kicks when panicked */}
        {isPanic ? (
          <>
            <rect x="2" y="8" width="1.1" height={outerKick} fill="#d87a5e" />
            <rect x="6" y="8" width="1.1" height={innerKick} fill="#d87a5e" />
            <rect x="8.9" y="8" width="1.1" height={innerKick} fill="#d87a5e" />
            <rect x="12.9" y="8" width="1.1" height={outerKick} fill="#d87a5e" />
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

  // Lavender pixel cat (mirrored cleanly when facing left so the tail stays on its back)
  const bodyY = isSitting ? 3.0 : carrying ? 2.6 : 2.2;
  const tailWag = isPanic ? (step === 0 ? -1.0 : 0.4) : step === 0 ? 0 : -0.5;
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
      {/* Cute little pixel coffee mug behind the cat when sitting/sleeping */}
      {isSitting && (
        <g opacity="0.92">
          <rect x="9" y="7.2" width="4" height="4" fill="#ece6d4" />
          <rect x="9" y="10.2" width="4" height="1" fill="#9c9688" />
          <rect x="13" y="8.2" width="1" height="2" fill="#ece6d4" />
        </g>
      )}
      {/* Pointed cat ears */}
      <rect x="0" y={bodyY - 2} width="1" height="2" fill="#9580e2" />
      <rect x="1" y={bodyY - 1} width="1" height="1" fill="#9580e2" />
      <rect x="10" y={bodyY - 1} width="1" height="1" fill="#9580e2" />
      <rect x="11" y={bodyY - 2} width="1" height="2" fill="#9580e2" />
      {/* Main body */}
      <rect x="0" y={bodyY} width="12" height={carrying ? 6.8 : 7.2} fill="#9580e2" />
      {/* Curled upward pixel tail */}
      <rect x="12" y={bodyY + 5.2} width="2" height="1" fill="#9580e2" />
      <rect x="13" y={bodyY + 2.0 + tailWag} width="1.1" height="4.0" fill="#9580e2" />
      <rect x="13" y={bodyY + 1.0 + tailWag} width="1.1" height="1" fill="#7c66cc" />
      {/* Eyes: 2x2 square black blocks when panicked */}
      {isPanic ? (
        <>
          <rect x="1.2" y={bodyY + 1.8} width="2" height="2" fill="#18181c" />
          <rect x="8.8" y={bodyY + 1.8} width="2" height="2" fill="#18181c" />
        </>
      ) : squashed ? (
        <>
          <rect x="1.9" y={bodyY + 3.1} width="1.8" height="0.8" fill="#18181c" />
          <rect x="7.9" y={bodyY + 3.1} width="1.8" height="0.8" fill="#18181c" />
        </>
      ) : eyeClosed ? (
        <>
          <rect x="2.2" y={bodyY + 3} width="1.2" height="0.6" fill="#18181c" />
          <rect x="8.2" y={bodyY + 3} width="1.2" height="0.6" fill="#18181c" />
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
      {/* Four short cat legs: rapid outer/inner vertical kicks when panicked */}
      {isPanic ? (
        <>
          <rect x="0" y="9.4" width="1.1" height={catOuterKick} fill="#9580e2" />
          <rect x="4" y="9.4" width="1.1" height={catInnerKick} fill="#9580e2" />
          <rect x="6.9" y="9.4" width="1.1" height={catInnerKick} fill="#9580e2" />
          <rect x="10.9" y="9.4" width="1.1" height={catOuterKick} fill="#9580e2" />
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
