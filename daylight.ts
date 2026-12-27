// Sunrise and sunset worked out from the date and place, so the no-internet checker can do it too.
// NOAA's hourly "isDaytime" is a fixed 6 AM to 6 PM, which is over an hour off in a Florida December.
const RAD = Math.PI / 180, DAY = 86_400_000, J2000 = Date.UTC(2000, 0, 1, 12)

// The standard sunrise equation, good to a couple of minutes at this latitude.
export function sun(at: number, lat: number, lon: number) {
  const n = Math.round((at - J2000) / DAY + lon / 360)          // the solar day nearest this moment
  const mean = n - lon / 360
  const M = (357.5291 + 0.98560028 * mean) % 360
  const center = 1.9148 * Math.sin(M * RAD) + 0.02 * Math.sin(2 * M * RAD) + 0.0003 * Math.sin(3 * M * RAD)
  const L = (M + center + 282.9372) % 360
  const noon = mean + 0.0053 * Math.sin(M * RAD) - 0.0069 * Math.sin(2 * L * RAD)
  const tilt = Math.asin(Math.sin(L * RAD) * Math.sin(23.44 * RAD))
  // -0.833 degrees: the sun's top edge touching the horizon, bent by the air.
  const half = Math.acos((Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * Math.sin(tilt)) / (Math.cos(lat * RAD) * Math.cos(tilt))) / RAD / 360
  return { rise: J2000 + (noon - half) * DAY, set: J2000 + (noon + half) * DAY }
}

export const LAT = 27.6386, LON = -80.3973   // Vero Beach

// True only when the whole hour is between sunrise and sunset.
export function inDaylight(start: number, end = start + 3_600_000, lat = LAT, lon = LON) {
  const { rise, set } = sun((start + end) / 2, lat, lon)
  return start >= rise && end <= set
}
