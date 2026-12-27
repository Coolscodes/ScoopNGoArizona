// Drive estimates without a mapping service. Pure.
//
// Valley streets run north to south and east to west, so the road distance is
// close to the east to west gap plus the north to south gap. Longer drives
// average faster, because they use arterials and freeways. The speeds were set by
// comparing random Valley routes with real road times, without traffic.

export type Point = [lat: number, lng: number];

const METERS_PER_MILE = 1609.344;

export function gridMeters(a: Point, b: Point): number {
  const perDegree = 111_195;
  const ns = Math.abs(a[0] - b[0]) * perDegree;
  const ew = Math.abs(a[1] - b[1]) * perDegree * Math.cos((((a[0] + b[0]) / 2) * Math.PI) / 180);
  return ns + ew;
}

export function driveSeconds(meters: number): number {
  const miles = meters / METERS_PER_MILE;
  const local = Math.min(miles, 5);
  return (local / 23 + (miles - local) / 45) * 3600;
}
