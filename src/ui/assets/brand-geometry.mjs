export const BRAND_GRID = 32;
export const BRAND_PLATE = { inset: 0.8, radius: 6.7, highlight: 0.52 };

// The same bevels and liquid boundaries are used by the SVG and raster renderers.
const FLASK_POINTS = [
  [12.6, 4.5], [19.4, 4.5], [19.4, 11.7], [27.4, 25.1],
  [25.35, 27.5], [6.65, 27.5], [4.6, 25.1], [12.6, 11.7],
];
export const FLASK_PATH = `M${FLASK_POINTS.map(([x, y]) => `${x} ${y}`).join('L')}Z`;
export const BRAND_LAYERS = [
  { y: 13.6, opacity: 0.96 },
  { y: 15.6, opacity: 0.78 },
  { y: 18.5, opacity: 0.60 },
  { y: 21.4, opacity: 0.44 },
  { y: 24.3, opacity: 0.28 },
];

export function flaskSides(y) {
  const edges = [];
  for (let i = 0; i < FLASK_POINTS.length; i++) {
    const [ax, ay] = FLASK_POINTS[i];
    const [bx, by] = FLASK_POINTS[(i + 1) % FLASK_POINTS.length];
    if ((ay > y) === (by > y)) continue;
    edges.push(ax + (y - ay) * (bx - ax) / (by - ay));
  }
  return edges.sort((a, b) => a - b);
}
