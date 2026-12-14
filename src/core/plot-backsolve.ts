type Point = { readonly x: number; readonly y: number };

export function solveTrace(points: readonly Point[], value: number, axis: 'x' | 'y' = 'x', nearX = 0): Point | null {
  let best: Point | null = null;
  let distance = Infinity;
  for (let i = 1; i < points.length; i++) {
    const a = points[i-1]!, b = points[i]!;
    const delta = b[axis] - a[axis];
    if (!delta) continue;
    const t = (value - a[axis]) / delta;
    if (!(t >= 0 && t <= 1)) continue;
    const x = a.x + (b.x - a.x) * t;
    if (Math.abs(x-nearX) < distance) {
      best = { x, y: a.y + (b.y - a.y) * t };
      distance = Math.abs(x-nearX);
      if (axis === 'x') break;
    }
  }
  return best;
}

/** Signed integral, clipped to the subinterval, including partial trapezoids. */
export function integrateTrace(points: readonly Point[], start: number, end: number) {
  const lo = Math.min(start,end), hi = Math.max(start,end);
  let area = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i-1]!, b = points[i]!;
    const left = Math.max(lo,a.x), right = Math.min(hi,b.x);
    if (!(left < right)) continue;
    const slope = (b.y-a.y) / (b.x-a.x);
    area += (right-left) * (a.y + ((left-a.x)+(right-a.x)) * slope / 2);
  }
  return start > end ? -area : area;
}
