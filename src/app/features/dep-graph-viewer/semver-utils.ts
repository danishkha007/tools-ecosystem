// ─── Lightweight Semver Utilities ─────────────────────────────────────

export interface SemverParsed {
  major: number;
  minor: number;
  patch: number;
  prerelease?: string;
  raw: string;
}

export function cleanVersion(v: string): string {
  if (!v) return '0.0.0';
  // Remove ^, ~, >=, <=, >, <, =, v, etc.
  return v.replace(/^[~^>=<v\s]+/, '').trim().split(' ')[0] || '0.0.0';
}

export function parseSemver(v: string): SemverParsed {
  const cleaned = cleanVersion(v);
  const parts = cleaned.split('-');
  const numbers = parts[0].split('.').map(n => parseInt(n, 10) || 0);

  return {
    major: numbers[0] !== undefined ? numbers[0] : 0,
    minor: numbers[1] !== undefined ? numbers[1] : 0,
    patch: numbers[2] !== undefined ? numbers[2] : 0,
    prerelease: parts[1],
    raw: v
  };
}

export function compareSemver(v1: string, v2: string): number {
  const s1 = parseSemver(v1);
  const s2 = parseSemver(v2);

  if (s1.major !== s2.major) return s1.major - s2.major;
  if (s1.minor !== s2.minor) return s1.minor - s2.minor;
  if (s1.patch !== s2.patch) return s1.patch - s2.patch;
  return 0;
}

export function areVersionsConflicting(v1: string, v2: string): boolean {
  if (!v1 || !v2) return false;
  const s1 = parseSemver(v1);
  const s2 = parseSemver(v2);

  // Different major versions are almost always breaking changes in npm semver
  if (s1.major !== s2.major) return true;

  // If major is 0, minor versions are also breaking in semver convention (0.1 vs 0.2)
  if (s1.major === 0 && s1.minor !== s2.minor) return true;

  // Exact mismatch without ranges
  const isRange1 = v1.startsWith('^') || v1.startsWith('~') || v1.includes('>') || v1.includes('*');
  const isRange2 = v2.startsWith('^') || v2.startsWith('~') || v2.includes('>') || v2.includes('*');

  if (!isRange1 && !isRange2 && (s1.minor !== s2.minor || s1.patch !== s2.patch)) {
    return true;
  }

  return false;
}

/**
 * Finds the highest version among a list of version strings
 */
export function findHighestVersion(versions: string[]): string {
  if (versions.length === 0) return 'latest';
  return [...versions].sort((a, b) => compareSemver(b, a))[0];
}

/**
 * Given multiple conflicting versions of a dependency, recommends a single unifying version
 */
export function recommendUnifiedVersion(versions: string[]): {
  version: string;
  strategy: 'highest-compatible' | 'major-alignment' | 'latest';
  reason: string;
} {
  if (versions.length === 0) {
    return { version: 'latest', strategy: 'latest', reason: 'No versions provided' };
  }

  const parsedList = versions.map(v => parseSemver(v));
  const majors = Array.from(new Set(parsedList.map(p => p.major))).sort((a, b) => b - a);

  const highestRaw = findHighestVersion(versions);
  const highestClean = cleanVersion(highestRaw);

  if (majors.length > 1) {
    return {
      version: `^${highestClean}`,
      strategy: 'major-alignment',
      reason: `Aligns across major versions ${majors.join(', ')} to the highest version (^${highestClean}) to resolve multi-instance collisions.`
    };
  }

  return {
    version: `^${highestClean}`,
    strategy: 'highest-compatible',
    reason: `Safely satisfies minor/patch versions within major v${majors[0]} by picking ^${highestClean}.`
  };
}
