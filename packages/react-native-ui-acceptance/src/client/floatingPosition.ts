export interface FloatingPoint { x: number; y: number }
export interface FloatingSize { width: number; height: number }

const MARGIN = 12;

/** Keep the complete button inside the measured safe area, even after it resizes. */
export function clampFloatingPosition(point: FloatingPoint, area: FloatingSize, button: FloatingSize): FloatingPoint {
  const maxX = Math.max(0, area.width - button.width);
  const maxY = Math.max(0, area.height - button.height);
  const insetX = Math.min(MARGIN, maxX / 2);
  const insetY = Math.min(MARGIN, maxY / 2);
  return {
    x: Math.max(insetX, Math.min(point.x, maxX - insetX)),
    y: Math.max(insetY, Math.min(point.y, maxY - insetY)),
  };
}

export function initialFloatingPosition(area: FloatingSize, button: FloatingSize): FloatingPoint {
  return clampFloatingPosition({ x: area.width - button.width - 16, y: area.height - button.height - 100 }, area, button);
}
