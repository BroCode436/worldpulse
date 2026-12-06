import * as THREE from 'three'

export const EARTH_RADIUS = 1.0

/**
 * Convert geographic latitude/longitude (degrees) + altitude into Three.js sphere coordinates.
 * Matches standard equirectangular UV mapping on SphereGeometry rotated by -PI/2 around Y.
 */
export function latLonToVector3(lat: number, lon: number, radius = EARTH_RADIUS): THREE.Vector3 {
  const phi = THREE.MathUtils.degToRad(90 - lat)
  const theta = THREE.MathUtils.degToRad(lon + 180)

  const x = -radius * Math.sin(phi) * Math.cos(theta)
  const z = radius * Math.sin(phi) * Math.sin(theta)
  const y = radius * Math.cos(phi)
  return new THREE.Vector3(x, y, z)
}

/**
 * Convert a 3D point on the unit Earth sphere back into latitude & longitude (degrees).
 */
export function vector3ToLatLon(vec: THREE.Vector3): { lat: number; lon: number } {
  const n = vec.clone().normalize()
  const lat = 90 - THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(n.y, -1, 1)))
  const lon = THREE.MathUtils.radToDeg(Math.atan2(n.z, -n.x)) - 180
  const wrappedLon = ((lon + 540) % 360) - 180
  return { lat, lon: wrappedLon }
}

/**
 * Compute real-time subsolar direction vector (Earth-centered sun direction) from UTC Date.
 * Uses accurate solar declination & Greenwich Mean Sidereal Time approximation.
 */
export function getSunDirection(utcDate: Date = new Date()): THREE.Vector3 {
  const startOfYear = Date.UTC(utcDate.getUTCFullYear(), 0, 1, 0, 0, 0)
  const dayOfYear = (utcDate.getTime() - startOfYear) / 86400000 + 1
  const utcHours =
    utcDate.getUTCHours() +
    utcDate.getUTCMinutes() / 60 +
    utcDate.getUTCSeconds() / 3600

  // Approximate solar declination in degrees (-23.44 to +23.44)
  const declDeg = -23.44 * Math.cos(THREE.MathUtils.degToRad((360 / 365.24) * (dayOfYear + 10)))
  // Subsolar longitude: at 12:00 UTC sun is near 0° longitude, moving westward 15°/hr
  const subsolarLon = ((12 - utcHours) * 15 + 540) % 360 - 180

  return latLonToVector3(declDeg, subsolarLon, 1.0).normalize()
}

/**
 * Build elevated great-circle arc points between coordinate waypoints.
 */
export function buildGreatCircleArc(
  waypoints: number[][],
  baseRadius = EARTH_RADIUS + 0.008,
  arcLift = 0.012
): THREE.Vector3[] {
  if (waypoints.length < 2) return []
  const points: THREE.Vector3[] = []

  for (let i = 0; i < waypoints.length - 1; i++) {
    const [lat1, lon1, alt1] = waypoints[i]
    const [lat2, lon2, alt2] = waypoints[i + 1]
    const r1 = baseRadius + (alt1 ? Math.min(0.12, alt1 * 0.00018) : 0)
    const r2 = baseRadius + (alt2 ? Math.min(0.12, alt2 * 0.00018) : 0)
    const v1 = latLonToVector3(lat1, lon1, 1).normalize()
    const v2 = latLonToVector3(lat2, lon2, 1).normalize()

    const segments = 10
    for (let s = 0; s <= segments; s++) {
      if (i > 0 && s === 0) continue
      const t = s / segments
      const interp = new THREE.Vector3().lerpVectors(v1, v2, t).normalize()
      const r = THREE.MathUtils.lerp(r1, r2, t) + Math.sin(t * Math.PI) * arcLift
      points.push(interp.multiplyScalar(r))
    }
  }
  return points
}
