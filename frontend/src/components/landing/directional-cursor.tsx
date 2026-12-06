"use client";

import { useEffect, useRef } from "react";

const INTERACTIVE_SELECTOR =
  'a, button, [role="button"], [role="tab"], [role="slider"], [role="option"], [role="menuitem"], select, summary, label[for], .cursor-pointer';
const TEXT_INPUT_SELECTOR =
  'input:not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"]';

const IDLE_RESET_MS = 3000;
const UPRIGHT_ANGLE = -Math.PI / 2; // Pointing straight up (-90 deg)
const HAND_TILT_DEG = -12; // Resting slight ergonomic tilt
const MAX_HAND_SWAY_DEG = 16; // Smooth pendulum sway range around resting tilt

const GHOST_SPECS = [
  { followRate: 22, blur: "1px", opacityScale: 0.56, stretchAdd: 0.24, color: "#E6FFB8" },
  { followRate: 16, blur: "2px", opacityScale: 0.44, stretchAdd: 0.3, color: "#C7F88C" },
  { followRate: 12, blur: "3px", opacityScale: 0.34, stretchAdd: 0.36, color: "#B5F36D" },
  { followRate: 9, blur: "4.5px", opacityScale: 0.25, stretchAdd: 0.42, color: "#8EC355" },
  { followRate: 6.8, blur: "6px", opacityScale: 0.17, stretchAdd: 0.48, color: "#749949" },
  { followRate: 5.0, blur: "8px", opacityScale: 0.11, stretchAdd: 0.54, color: "#4F6B32" },
] as const;

const GHOST_ARROW_PATH = "M29.5 16L6 5.5L12 16L6 26.5L29.5 16Z";

interface GhostState {
  x: number;
  y: number;
  angle: number;
}

/**
 * Custom directional arrow cursor exclusively for the landing page.
 * - Points smoothly along the real-time cursor movement vector using shortest-arc
 *   angular damping, and smoothly reverts to upright (-90 deg) after 3s idle.
 * - Renders 6 GPU-composited pre-blurred directional echoes + velocity streak
 *   for a long, fluid motion-blur trail along straight and curved swipes.
 * - Smoothly cross-morphs into a slightly-tilted (-12 deg) pointer hand over
 *   clickable elements with a gentle fingertip-pivoted pendulum sway as you move.
 * - Automatically disables on coarse/touch pointers and `prefers-reduced-motion`,
 *   restores native I-beam cursor over text inputs, and cleans up on unmount.
 */
export function DirectionalCursor() {
  const containerRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const handRef = useRef<HTMLDivElement>(null);
  const streakRef = useRef<HTMLDivElement>(null);
  const ghostRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const isCoarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
    const noHover = window.matchMedia?.("(hover: none)").matches ?? false;
    const reduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    if (isCoarse || noHover || reduced) {
      return;
    }

    const html = document.documentElement;
    html.classList.add("z-custom-cursor-active");

    let targetX = -100;
    let targetY = -100;
    let x = -100;
    let y = -100;
    let prevTargetX = -100;
    let prevTargetY = -100;

    let smoothVx = 0;
    let smoothVy = 0;

    let angle = UPRIGHT_ANGLE;
    let targetAngle = UPRIGHT_ANGLE;

    const ghosts: GhostState[] = GHOST_SPECS.map(() => ({
      x: -100,
      y: -100,
      angle: UPRIGHT_ANGLE,
    }));

    let visible = false;
    let overInteractive = false;
    let overTextInput = false;
    let pressed = false;
    let pressScale = 1;
    let handBlend = 0; // 0 = directional arrow, 1 = slightly-tilted swaying hand
    let handSway = 0; // Gentle damped sway in degrees around HAND_TILT_DEG
    let lastTime = performance.now();
    let rafId = 0;
    let idleTimer: number | null = null;

    const clearIdleTimer = () => {
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const shortestAngleDiff = (to: number, from: number) => {
      let diff = to - from;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      return diff;
    };

    const applyVisuals = (speed: number) => {
      const container = containerRef.current;
      const head = headRef.current;
      const hand = handRef.current;
      const streak = streakRef.current;
      if (!container || !head || !hand) return;

      const showCursor = visible && !overTextInput;
      container.style.opacity = showCursor ? "1" : "0";
      if (!showCursor) return;

      const deg = (angle * 180) / Math.PI;
      const speedNorm = Math.min(1, Math.max(0, (speed - 2.0) / 32));
      const arrowVisibility = Math.max(0, 1 - handBlend);

      // 1. Directional arrow fades & shrinks smoothly out while transitioning to hand
      const arrowScale = pressScale * (1 - handBlend * 0.34);
      const stretchX = arrowScale * (1 + speedNorm * 0.24 * arrowVisibility);
      const stretchY = arrowScale * (1 - speedNorm * 0.08 * arrowVisibility);

      head.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${deg.toFixed(2)}deg) scale(${stretchX.toFixed(3)}, ${stretchY.toFixed(3)})`;
      head.style.opacity = arrowVisibility.toFixed(3);

      // 2. Slightly-tilted pointer hand with smooth fingertip-pivoted pendulum sway
      const handScale = pressScale * (0.72 + handBlend * 0.28);
      const handDeg = HAND_TILT_DEG + handSway;
      hand.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${handDeg.toFixed(2)}deg) scale(${handScale.toFixed(3)})`;
      hand.style.opacity = handBlend.toFixed(3);

      // 3. Velocity streak & 6 motion-blur echoes fade cleanly when hand is active
      if (streak) {
        const tailLen = 20 + speedNorm * 82;
        streak.style.width = `${tailLen.toFixed(1)}px`;
        streak.style.opacity = (speedNorm * 0.78 * arrowVisibility).toFixed(3);
      }

      for (let i = 0; i < GHOST_SPECS.length; i++) {
        const el = ghostRefs.current[i];
        if (!el) continue;
        const spec = GHOST_SPECS[i];
        const g = ghosts[i];
        const gDeg = (g.angle * 180) / Math.PI;
        const gxScale = arrowScale * (1 + speedNorm * spec.stretchAdd);
        const gyScale = arrowScale * (1 - speedNorm * (0.08 + i * 0.02));
        el.style.transform = `translate3d(${g.x.toFixed(2)}px, ${g.y.toFixed(2)}px, 0) rotate(${gDeg.toFixed(2)}deg) scale(${gxScale.toFixed(3)}, ${gyScale.toFixed(3)})`;
        el.style.opacity = (
          speedNorm *
          spec.opacityScale *
          arrowVisibility
        ).toFixed(3);
      }
    };

    const tick = (now: number) => {
      rafId = 0;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const posFactor = 1 - Math.exp(-32 * dt);
      const angleFactor = 1 - Math.exp(-16 * dt);
      const scaleFactor = 1 - Math.exp(-20 * dt);
      const handFactor = 1 - Math.exp(-18 * dt);
      const swayFactor = 1 - Math.exp(-10 * dt);

      const rawVx = targetX - prevTargetX;
      const rawVy = targetY - prevTargetY;
      prevTargetX = targetX;
      prevTargetY = targetY;

      smoothVx = smoothVx * 0.62 + rawVx * 0.38;
      smoothVy = smoothVy * 0.62 + rawVy * 0.38;

      x += (targetX - x) * posFactor;
      y += (targetY - y) * posFactor;

      const moveSpeed = Math.hypot(smoothVx, smoothVy);
      const headSpeed = Math.hypot(targetX - x, targetY - y) + moveSpeed;

      if (moveSpeed > 1.4 && !overInteractive) {
        targetAngle = Math.atan2(smoothVy, smoothVx);
      }

      const angleDiff = shortestAngleDiff(targetAngle, angle);
      angle += angleDiff * angleFactor;

      const targetHand = overInteractive ? 1 : 0;
      handBlend += (targetHand - handBlend) * handFactor;

      // Gentle pendulum sway driven by horizontal movement, returning smoothly to 0 at rest
      const targetSway = overInteractive
        ? Math.max(
            -MAX_HAND_SWAY_DEG,
            Math.min(MAX_HAND_SWAY_DEG, smoothVx * 0.85)
          )
        : 0;
      handSway += (targetSway - handSway) * swayFactor;

      // Chain all 6 echoes sequentially for a long, curved motion-blur ribbon
      let leaderX = x;
      let leaderY = y;
      let leaderAngle = angle;
      for (let i = 0; i < GHOST_SPECS.length; i++) {
        const g = ghosts[i];
        const f = 1 - Math.exp(-GHOST_SPECS[i].followRate * dt);
        g.x += (leaderX - g.x) * f;
        g.y += (leaderY - g.y) * f;
        g.angle += shortestAngleDiff(leaderAngle, g.angle) * f;
        leaderX = g.x;
        leaderY = g.y;
        leaderAngle = g.angle;
      }

      const targetPress = pressed ? 0.86 : 1;
      pressScale += (targetPress - pressScale) * scaleFactor;

      applyVisuals(headSpeed);

      const lastGhost = ghosts[ghosts.length - 1];
      const unsettled =
        visible &&
        (Math.hypot(targetX - x, targetY - y) > 0.15 ||
          Math.hypot(x - lastGhost.x, y - lastGhost.y) > 0.25 ||
          Math.abs(angleDiff) > 0.005 ||
          Math.abs(targetHand - handBlend) > 0.005 ||
          Math.abs(targetSway - handSway) > 0.05 ||
          Math.abs(targetPress - pressScale) > 0.005 ||
          moveSpeed > 0.2);

      if (unsettled) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const wake = () => {
      if (!rafId) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    const scheduleIdleUpright = () => {
      clearIdleTimer();
      idleTimer = window.setTimeout(() => {
        targetAngle = UPRIGHT_ANGLE;
        wake();
      }, IDLE_RESET_MS);
    };

    const inspectTarget = (target: EventTarget | null) => {
      if (!(target instanceof Element)) {
        overInteractive = false;
        overTextInput = false;
        return;
      }
      overTextInput = Boolean(target.closest(TEXT_INPUT_SELECTOR));
      overInteractive =
        !overTextInput && Boolean(target.closest(INTERACTIVE_SELECTOR));
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      if (!visible) {
        x = targetX = prevTargetX = event.clientX;
        y = targetY = prevTargetY = event.clientY;
        for (const g of ghosts) {
          g.x = x;
          g.y = y;
          g.angle = angle;
        }
        visible = true;
      } else {
        targetX = event.clientX;
        targetY = event.clientY;
      }
      inspectTarget(event.target);
      scheduleIdleUpright();
      wake();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      pressed = true;
      inspectTarget(event.target);
      scheduleIdleUpright();
      wake();
    };

    const onPointerUp = () => {
      pressed = false;
      wake();
    };

    const onPointerLeave = () => {
      clearIdleTimer();
      visible = false;
      pressed = false;
      applyVisuals(0);
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave);
    window.addEventListener("blur", onPointerLeave);

    return () => {
      clearIdleTimer();
      cancelAnimationFrame(rafId);
      html.classList.remove("z-custom-cursor-active");
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("blur", onPointerLeave);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[120] overflow-hidden opacity-0 transition-opacity duration-200"
    >
      {/* 6 Pre-blurred Directional Motion-Blur Trail Echoes (40x40, far -> near) */}
      {[...GHOST_SPECS].reverse().map((spec, revIdx) => {
        const index = GHOST_SPECS.length - 1 - revIdx;
        return (
          <div
            key={index}
            ref={(el) => {
              ghostRefs.current[index] = el;
            }}
            className="fixed left-0 top-0 -ml-[35px] -mt-[20px] h-10 w-10 opacity-0"
            style={{
              filter: `blur(${spec.blur})`,
              transformOrigin: "35px 20px",
              willChange: "transform, opacity",
            }}
          >
            <svg viewBox="0 0 32 32" fill="none" className="h-full w-full">
              <path d={GHOST_ARROW_PATH} fill={spec.color} />
            </svg>
          </div>
        );
      })}

      {/* Primary Crisp Directional Arrow Cursor (40x40, tip anchored at 35,20) */}
      <div
        ref={headRef}
        className="fixed left-0 top-0 -ml-[35px] -mt-[20px] flex h-10 w-10 items-center justify-center"
        style={{ transformOrigin: "35px 20px", willChange: "transform, opacity" }}
      >
        {/* Velocity-elongated luminous lime motion streak directly behind arrow notch */}
        <div
          ref={streakRef}
          className="pointer-events-none absolute right-[24px] top-1/2 h-[5px] w-5 -translate-y-1/2 rounded-full opacity-0 blur-[3px]"
          style={{
            background:
              "linear-gradient(to left, rgba(181, 243, 109, 0.95), rgba(116, 153, 73, 0.45) 55%, transparent)",
          }}
        />

        <svg
          viewBox="0 0 32 32"
          fill="none"
          className="h-10 w-10 drop-shadow-[0_2px_8px_rgba(0,0,0,0.7)]"
        >
          {/* Aerodynamic high-contrast obsidian-outlined ivory arrowhead */}
          <path
            d="M29.5 16L6 5.5L12 16L6 26.5L29.5 16Z"
            fill="#F4F4F5"
            stroke="#080809"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          {/* Inner Zepthify lime directional core wedge */}
          <path
            d="M23 16L11.2 10.9L14.2 16L11.2 21.1L23 16Z"
            fill="#B5F36D"
          />
        </svg>
      </div>

      {/* Slightly-Tilted (-12deg) Swaying Pointer Hand Cursor (40x40, fingertip anchored at 15,5) */}
      <div
        ref={handRef}
        className="fixed left-0 top-0 -ml-[15px] -mt-[5px] flex h-10 w-10 items-center justify-center opacity-0"
        style={{ transformOrigin: "15px 5px", willChange: "transform, opacity" }}
      >
        <svg
          viewBox="0 0 32 32"
          fill="none"
          className="h-10 w-10 drop-shadow-[0_3px_9px_rgba(0,0,0,0.72)]"
        >
          {/* Crisp obsidian-outlined ivory pointing hand */}
          <path
            d="M12 3.2C10.55 3.2 9.4 4.35 9.4 5.8V15.4L7.75 13.75C6.7 12.7 5.0 12.7 3.95 13.75C2.9 14.8 2.9 16.5 3.95 17.55L9.8 24.4C11.15 26.0 13.1 26.9 15.2 26.9H19.4C23.15 26.9 26.2 23.85 26.2 20.1V13.8C26.2 12.35 25.05 11.2 23.6 11.2C22.9 11.2 22.25 11.48 21.78 11.94C21.55 10.75 20.5 9.85 19.25 9.85C18.5 9.85 17.83 10.18 17.36 10.7C17.05 9.55 16.0 8.7 14.75 8.7C14.68 8.7 14.62 8.7 14.55 8.71V5.8C14.55 4.35 13.45 3.2 12 3.2Z"
            fill="#F4F4F5"
            stroke="#080809"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          {/* Subtle finger knuckle division lines */}
          <path
            d="M14.55 12.4V16.6M18.35 12.6V16.6M22.05 13.5V16.6"
            stroke="#080809"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeOpacity="0.45"
          />
          {/* Signature Zepthify lime cuff accent */}
          <rect
            x="11.2"
            y="24.2"
            width="10.4"
            height="3.2"
            rx="1.6"
            fill="#B5F36D"
            stroke="#080809"
            strokeWidth="1.4"
          />
        </svg>
      </div>
    </div>
  );
}
