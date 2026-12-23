export function parseVersion(v) {
  if (typeof v !== "string" || !/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(v)) return null;
  const parts = v.split(".").map(Number);
  if (parts.some((n) => n > 65535) || parts.every((n) => n === 0)) return null;
  return parts;
}

export function compareVersions(a, b) {
  for (let i = 0; i < 4; i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

export function isNewer(a, b) {
  return compareVersions(parseVersion(a), parseVersion(b)) > 0;
}
