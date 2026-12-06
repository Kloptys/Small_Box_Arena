// Authors: Emre Eken (Owner), Mert Cimbar (Support), Çağan Kırmızı (Support), Selin Koç (Support)
/**
 * Small-Box Arena // Deterministic 2D Vector & Collision Geometry
 * Zero DOM dependencies — runs identically in Node.js and Browser.
 */

// Mutable 2D vector class shared across physics and client calculations
export class Vector2D {
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }

  set(x, y) {
    this.x = x;
    this.y = y;
    return this;
  }

  copy() {
    return new Vector2D(this.x, this.y);
  }

  add(v) {
    this.x += v.x;
    this.y += v.y;
    return this;
  }

  sub(v) {
    this.x -= v.x;
    this.y -= v.y;
    return this;
  }

  mult(n) {
    this.x *= n;
    this.y *= n;
    return this;
  }

  div(n) {
    if (n !== 0) {
      this.x /= n;
      this.y /= n;
    }
    return this;
  }

  magSq() {
    return this.x * this.x + this.y * this.y;
  }

  mag() {
    return Math.sqrt(this.magSq());
  }

  heading() {
    return Math.atan2(this.y, this.x);
  }

  normalise() {
    const m = this.mag();
    if (m !== 0) this.div(m);
    return this;
  }

  // Clamp vector length to max if exceeded
  limit(max) {
    const mSq = this.magSq();
    if (mSq > max * max) {
      this.normalise().mult(max);
    }
    return this;
  }

  // Return dot product with vector v
  dot(v) {
    return this.x * v.x + this.y * v.y;
  }

  // Return Euclidean distance to vector v
  dist(v) {
    const dx = this.x - v.x;
    const dy = this.y - v.y;
    return Math.sqrt(dx * dx + dy * dy);
  }
}

/**
 * Quantizes floating-point numbers to compact JSON payloads without losing simulation fidelity.
 */
export function round2(n) {
  return Math.round(n * 100) / 100;
}

export function round3(n) {
  return Math.round(n * 1000) / 1000;
}

// [Contributor: Mert Cimbar] Scalar, shortest-angle, and cubic Hermite interpolation helpers
/**
 * Linear interpolation between a and b.
 */
export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Shortest-angle interpolation (radians) for smooth rotational blending.
 */
export function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Cubic Hermite spline interpolation using positions (p0, p1) and velocities (v0, v1)
 * scaled over time interval dtTicks (in 60Hz ticks).
 */
export function hermite(p0, v0, p1, v1, t, dtTicks = 1) {
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return h00 * p0 + h10 * (v0 * dtTicks) + h01 * p1 + h11 * (v1 * dtTicks);
}

// [Contributor: Çağan Kırmızı] Swept segment collision distance for dash and bolt checks
/**
 * Distance from point (px, py) to line segment (ax, ay)-(bx, by), for swept dash/projectile checks.
 */
export function pointToSegmentDist(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq === 0) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / abLenSq));
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  return Math.hypot(px - cx, py - cy);
}

// [Contributor: Selin Koç] Regular hexagon boundary radius lookup by polar angle
/**
 * Hexagon boundary radius at polar angle theta for circumradius R.
 */
export function getHexRadius(R, theta) {
  let t = theta % (Math.PI / 3);
  if (t < 0) t += Math.PI / 3;
  return (R * Math.cos(Math.PI / 6)) / Math.cos(t - Math.PI / 6);
}
