let activeRaf = 0;
let cancelActiveListeners: (() => void) | null = null;

function stopActiveScroll() {
  if (activeRaf) {
    cancelAnimationFrame(activeRaf);
    activeRaf = 0;
  }
  cancelActiveListeners?.();
  cancelActiveListeners = null;
}

function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Smoothly scrolls to a target Y coordinate; stops immediately on user input.
 */
export function smoothScrollTo(targetY: number) {
  stopActiveScroll();

  const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const clampedTarget = Math.max(0, Math.min(targetY, maxY));
  const startY = window.scrollY;
  const delta = clampedTarget - startY;

  if (Math.abs(delta) < 4) {
    window.scrollTo(0, clampedTarget);
    return;
  }

  const duration = Math.min(900, Math.max(380, Math.abs(delta) * 0.45));

  const onUserInterrupt = () => stopActiveScroll();
  const onKeyInterrupt = (e: KeyboardEvent) => {
    if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) {
      stopActiveScroll();
    }
  };

  window.addEventListener("wheel", onUserInterrupt, { passive: true });
  window.addEventListener("touchstart", onUserInterrupt, { passive: true });
  window.addEventListener("keydown", onKeyInterrupt);

  cancelActiveListeners = () => {
    window.removeEventListener("wheel", onUserInterrupt);
    window.removeEventListener("touchstart", onUserInterrupt);
    window.removeEventListener("keydown", onKeyInterrupt);
  };

  const startTime = performance.now();

  const step = (now: number) => {
    const elapsed = now - startTime;
    const progress = Math.min(1, elapsed / duration);
    const eased = easeInOutCubic(progress);
    window.scrollTo(0, startY + delta * eased);

    if (progress < 1) {
      activeRaf = requestAnimationFrame(step);
    } else {
      activeRaf = 0;
      cancelActiveListeners?.();
      cancelActiveListeners = null;
    }
  };

  activeRaf = requestAnimationFrame(step);
}
