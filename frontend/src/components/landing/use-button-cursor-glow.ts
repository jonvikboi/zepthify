"use client";

import { useEffect } from "react";

const BUTTON_SELECTOR = ".z-btn-outline-glow, .z-pill-outline-glow";
const PROXIMITY_PX = 96;
const LERP_FACTOR = 0.16;

/**
 * Smoothly tracks the cursor across all landing page buttons using damped
 * inertial interpolation (requestAnimationFrame sleeps automatically when idle).
 * Updates `--gx`, `--gy`, and `--ga` directly on button elements with zero
 * React re-renders.
 */
export function useButtonCursorGlow() {
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    let targetX = -9999;
    let targetY = -9999;
    let smoothX = -9999;
    let smoothY = -9999;
    let pointerActive = false;
    let rafId = 0;

    const updateButtons = () => {
      const elements = document.querySelectorAll<HTMLElement>(BUTTON_SELECTOR);
      for (let i = 0; i < elements.length; i++) {
        const el = elements[i];
        if (!pointerActive) {
          el.style.setProperty("--ga", "0");
          continue;
        }

        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;

        const localX = smoothX - rect.left;
        const localY = smoothY - rect.top;

        // Shortest distance from smooth cursor to the button's bounding box
        const dx = Math.max(rect.left - smoothX, 0, smoothX - rect.right);
        const dy = Math.max(rect.top - smoothY, 0, smoothY - rect.bottom);
        const dist = Math.hypot(dx, dy);

        if (dist <= PROXIMITY_PX) {
          const proximity = 1 - dist / PROXIMITY_PX;
          const intensity = proximity * proximity; // smooth quadratic falloff
          el.style.setProperty("--gx", `${localX.toFixed(1)}px`);
          el.style.setProperty("--gy", `${localY.toFixed(1)}px`);
          el.style.setProperty("--ga", intensity.toFixed(3));
        } else {
          el.style.setProperty("--ga", "0");
        }
      }
    };

    const tick = () => {
      rafId = 0;
      if (!pointerActive) {
        updateButtons();
        return;
      }

      const dx = targetX - smoothX;
      const dy = targetY - smoothY;
      smoothX += dx * LERP_FACTOR;
      smoothY += dy * LERP_FACTOR;

      updateButtons();

      if (Math.hypot(dx, dy) > 0.35) {
        rafId = requestAnimationFrame(tick);
      } else {
        smoothX = targetX;
        smoothY = targetY;
        updateButtons();
      }
    };

    const scheduleTick = () => {
      if (!rafId) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!pointerActive) {
        smoothX = event.clientX;
        smoothY = event.clientY;
        pointerActive = true;
      }
      targetX = event.clientX;
      targetY = event.clientY;
      scheduleTick();
    };

    const onPointerLeaveWindow = () => {
      pointerActive = false;
      scheduleTick();
    };

    const onScroll = () => {
      if (pointerActive) {
        scheduleTick();
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerleave", onPointerLeaveWindow);
    window.addEventListener("blur", onPointerLeaveWindow);
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerleave", onPointerLeaveWindow);
      window.removeEventListener("blur", onPointerLeaveWindow);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);
}
