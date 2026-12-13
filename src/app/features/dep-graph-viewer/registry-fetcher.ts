import { cleanVersion } from './semver-utils';

export interface FetchedManifest {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

const manifestCache = new Map<string, FetchedManifest>();

export async function fetchPackageManifest(
  name: string,
  rawVersion: string,
  signal?: AbortSignal
): Promise<FetchedManifest | null> {
  const version = cleanVersion(rawVersion) || 'latest';
  const cacheKey = `${name}@${version}`;

  if (manifestCache.has(cacheKey)) {
    return manifestCache.get(cacheKey)!;
  }

  // Try jsDelivr first (super fast CDN with CORS enabled)
  try {
    const url = `https://cdn.jsdelivr.net/npm/${name}@${version}/package.json`;
    const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (res.ok) {
      const data = await res.json();
      const manifest: FetchedManifest = {
        name: data.name || name,
        version: data.version || version,
        dependencies: data.dependencies || {},
        peerDependencies: data.peerDependencies || {}
      };
      manifestCache.set(cacheKey, manifest);
      return manifest;
    }
  } catch {
    // Fallback to npm registry
  }

  // Fallback to registry.npmjs.org
  try {
    const encodedName = encodeURIComponent(name);
    const url = `https://registry.npmjs.org/${encodedName}/${version === 'latest' ? 'latest' : version}`;
    const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (res.ok) {
      const data = await res.json();
      const manifest: FetchedManifest = {
        name: data.name || name,
        version: data.version || version,
        dependencies: data.dependencies || {},
        peerDependencies: data.peerDependencies || {}
      };
      manifestCache.set(cacheKey, manifest);
      return manifest;
    }
  } catch {
    // Return empty manifest if offline or not found
  }

  return null;
}

export async function fetchTransitiveDependenciesBatch(
  packages: { name: string; version: string }[],
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal
): Promise<Record<string, FetchedManifest>> {
  const result: Record<string, FetchedManifest> = {};
  const total = packages.length;
  let loaded = 0;

  const concurrency = 6;
  const queue = [...packages];

  async function worker() {
    while (queue.length > 0 && !signal?.aborted) {
      const item = queue.shift();
      if (!item) break;

      const manifest = await fetchPackageManifest(item.name, item.version, signal);
      if (manifest) {
        result[item.name] = manifest;
      }
      loaded++;
      if (onProgress) {
        onProgress(loaded, total);
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, total) }, () => worker());
  await Promise.all(workers);

  return result;
}
