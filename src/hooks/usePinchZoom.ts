/**
 * Zvětšování výkresu dvěma prsty (tablet, telefon). Bod mezi prsty zůstává
 * na místě; posouvání jedním prstem obstará nativní posuv kontejneru.
 *
 * Kontejner musí mít `touch-action: pan-x pan-y`, jinak by prohlížeč
 * zvětšoval celou stránku.
 */
import { useEffect, useRef, type RefObject } from 'react';

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;

export function pinchZoomValue(startZoom: number, startDistance: number, distance: number): number {
  if (!(startDistance > 0)) return startZoom;
  const z = startZoom * (distance / startDistance);
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
}

export function usePinchZoom(
  containerRef: RefObject<HTMLElement>,
  zoom: number,
  setZoom: (zoom: number) => void,
  enabled = true,
) {
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const setZoomRef = useRef(setZoom);
  setZoomRef.current = setZoom;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !enabled) return;
    let start: { distance: number; zoom: number; focusX: number; focusY: number; scrollLeft: number; scrollTop: number } | null = null;

    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      const rect = el.getBoundingClientRect();
      start = {
        distance: dist(e.touches),
        zoom: zoomRef.current,
        focusX: (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left,
        focusY: (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top,
        scrollLeft: el.scrollLeft,
        scrollTop: el.scrollTop,
      };
    };
    const onMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2) return;
      e.preventDefault();
      const next = pinchZoomValue(start.zoom, start.distance, dist(e.touches));
      const ratio = next / start.zoom;
      setZoomRef.current(next);
      // Bod pod prsty: (posuv + bod) se zvětší v poměru, posuv se dorovná.
      const left = (start.scrollLeft + start.focusX) * ratio - start.focusX;
      const top = (start.scrollTop + start.focusY) * ratio - start.focusY;
      requestAnimationFrame(() => { el.scrollLeft = left; el.scrollTop = top; });
    };
    const onEnd = (e: TouchEvent) => { if (e.touches.length < 2) start = null; };

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [containerRef, enabled]);
}
