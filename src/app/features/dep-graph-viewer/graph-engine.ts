import {
  areVersionsConflicting,
  cleanVersion,
  compareSemver,
  recommendUnifiedVersion
} from './semver-utils';

// ─── Graph Data Interfaces ────────────────────────────────────────────

export type DepType = 'root' | 'dependency' | 'devDependency' | 'peerDependency' | 'optionalDependency';

export interface GraphNode {
  id: string;
  label: string;
  type: DepType;
  version: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx: number | null;   // fixed x (when dragging/pinned)
  fy: number | null;   // fixed y
  radius: number;
  depth: number;       // 0 = root, 1 = direct, 2+ = transitive
  parentIds: string[];
  lineagePaths: string[][];
  isConflict: boolean;
  isCircular: boolean;
  cyclePaths?: string[][];
  conflictingVersions?: { version: string; parentId: string }[];
  suggestedVersion?: string;
  peerMismatches?: { peerName: string; requiredRange: string; actualVersion: string }[];
}

export interface GraphEdge {
  source: string;       // node id
  target: string;       // node id
  type: DepType;
  isCircular?: boolean;
  isConflict?: boolean;
}

export interface CycleInfo {
  id: string;
  path: string[];       // e.g. ['pkg-a', 'pkg-b', 'pkg-c', 'pkg-a']
  length: number;
  breakSuggestion: {
    packageName: string;
    action: string;
    recommendedVersion?: string;
    explanation: string;
  };
}

export interface ConflictInfo {
  packageName: string;
  currentVersions: { version: string; requestedBy: string; path: string[] }[];
  recommendedVersion: string;
  strategy: string;
  reason: string;
  buildRisk: string;
  overridesSnippet: string;
  installCommand: string;
}

export const DEP_COLORS: Record<DepType, string> = {
  root:                '#ef4444',
  dependency:          '#3b82f6',
  devDependency:       '#f59e0b',
  peerDependency:      '#8b5cf6',
  optionalDependency:  '#10b981',
};

export const DEP_LABELS: Record<DepType, string> = {
  root:                'Root Package',
  dependency:          'dependencies',
  devDependency:       'devDependencies',
  peerDependency:      'peerDependencies',
  optionalDependency:  'optionalDependencies',
};

// ─── Package & Lockfile Interfaces ────────────────────────────────────

export interface ParsedPackage {
  name: string;
  version: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  optionalDependencies: Record<string, string>;
  isLockfile?: boolean;
  transitiveTree?: Record<string, { version: string; dependencies?: Record<string, string>; peerDependencies?: Record<string, string> }>;
}

export function parsePackageJsonOrLock(content: string): ParsedPackage {
  const json = JSON.parse(content);

  // Check if this is a package-lock.json
  if (json.lockfileVersion !== undefined || (json.packages && typeof json.packages === 'object')) {
    return parseLockfile(json);
  }

  return {
    name: json.name || 'unknown-package',
    version: json.version || '0.0.0',
    dependencies: json.dependencies || {},
    devDependencies: json.devDependencies || {},
    peerDependencies: json.peerDependencies || {},
    optionalDependencies: json.optionalDependencies || {},
    isLockfile: false
  };
}

function parseLockfile(lock: any): ParsedPackage {
  const rootPkg = lock.packages ? lock.packages[''] : null;
  const name = rootPkg?.name || lock.name || 'root-project';
  const version = rootPkg?.version || lock.version || '1.0.0';

  const dependencies: Record<string, string> = rootPkg?.dependencies || lock.dependencies || {};
  const devDependencies: Record<string, string> = rootPkg?.devDependencies || {};
  const peerDependencies: Record<string, string> = rootPkg?.peerDependencies || {};
  const optionalDependencies: Record<string, string> = rootPkg?.optionalDependencies || {};

  const transitiveTree: Record<string, { version: string; dependencies?: Record<string, string>; peerDependencies?: Record<string, string> }> = {};

  if (lock.packages) {
    // npm lockfile v2 / v3
    for (const [key, val] of Object.entries<any>(lock.packages)) {
      if (!key || key === '') continue;
      // key is like "node_modules/express" or "node_modules/a/node_modules/b"
      const parts = key.split('node_modules/');
      const pkgName = parts[parts.length - 1];
      if (pkgName) {
        transitiveTree[pkgName] = {
          version: val.version || '0.0.0',
          dependencies: val.dependencies || {},
          peerDependencies: val.peerDependencies || {}
        };
      }
    }
  } else if (lock.dependencies) {
    // npm lockfile v1
    function walkV1(deps: Record<string, any>) {
      for (const [pkgName, val] of Object.entries(deps)) {
        transitiveTree[pkgName] = {
          version: val.version || '0.0.0',
          dependencies: val.requires || {},
          peerDependencies: {}
        };
        if (val.dependencies) {
          walkV1(val.dependencies);
        }
      }
    }
    walkV1(lock.dependencies);
  }

  return {
    name,
    version,
    dependencies,
    devDependencies,
    peerDependencies,
    optionalDependencies,
    isLockfile: true,
    transitiveTree
  };
}

// ─── Cycle Detection Algorithm ────────────────────────────────────────

export function detectCycles(edges: GraphEdge[]): CycleInfo[] {
  const adj = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (!adj.has(edge.source)) adj.set(edge.source, new Set());
    adj.get(edge.source)!.add(edge.target);
  }

  const visited = new Set<string>();
  const inStack = new Set<string>();
  const path: string[] = [];
  const cyclesMap = new Map<string, string[]>();

  function dfs(curr: string) {
    visited.add(curr);
    inStack.add(curr);
    path.push(curr);

    const neighbors = adj.get(curr) || new Set();
    for (const next of neighbors) {
      if (!visited.has(next)) {
        dfs(next);
      } else if (inStack.has(next)) {
        // Cycle detected from next to curr!
        const cycleStartIndex = path.indexOf(next);
        if (cycleStartIndex !== -1) {
          const cycle = path.slice(cycleStartIndex).concat(next);
          // Canonicalize cycle key to avoid duplicates
          const canonicalKey = getCanonicalCycleKey(cycle);
          if (!cyclesMap.has(canonicalKey)) {
            cyclesMap.set(canonicalKey, cycle);
          }
        }
      }
    }

    inStack.delete(curr);
    path.pop();
  }

  for (const node of adj.keys()) {
    if (!visited.has(node)) {
      dfs(node);
    }
  }

  const result: CycleInfo[] = [];
  let index = 1;

  for (const [, cyclePath] of cyclesMap.entries()) {
    const cycleLength = cyclePath.length - 1;
    // Suggest breaking at the dependency link that is least critical or can be decoupled
    const culprit = cyclePath[cyclePath.length - 2] || cyclePath[0];
    const target = cyclePath[cyclePath.length - 1] || cyclePath[1];

    result.push({
      id: `cycle-${index++}`,
      path: cyclePath,
      length: cycleLength,
      breakSuggestion: {
        packageName: culprit,
        action: `Decouple ${culprit} ➔ ${target}`,
        recommendedVersion: `Make '${target}' a peerDependency in '${culprit}' or upgrade '${culprit}' to a modern release without circular reference.`,
        explanation: `Circular dependency detected along loop: ${cyclePath.join(' ➔ ')}. This causes bundler recursion errors, infinite require() loops at runtime, and nondeterministic module initialization.`
      }
    });
  }

  return result;
}

function getCanonicalCycleKey(cycle: string[]): string {
  const nodes = cycle.slice(0, -1);
  if (nodes.length === 0) return '';
  let minIndex = 0;
  for (let i = 1; i < nodes.length; i++) {
    if (nodes[i] < nodes[minIndex]) {
      minIndex = i;
    }
  }
  const rotated = [...nodes.slice(minIndex), ...nodes.slice(0, minIndex)];
  return rotated.join('-->');
}

// ─── Conflict Detection & Lineage Resolution ──────────────────────────

export function detectConflicts(
  nodes: GraphNode[],
  rootPkg: ParsedPackage
): ConflictInfo[] {
  const versionMap = new Map<string, { version: string; requestedBy: string; path: string[] }[]>();

  for (const node of nodes) {
    if (node.type === 'root') continue;
    const list = versionMap.get(node.label) || [];
    list.push({
      version: node.version,
      requestedBy: node.parentIds[0] || rootPkg.name,
      path: node.lineagePaths[0] || [rootPkg.name, node.label]
    });
    versionMap.set(node.label, list);
  }

  const conflicts: ConflictInfo[] = [];

  for (const [pkgName, versions] of versionMap.entries()) {
    const uniqueVersions = Array.from(new Set(versions.map(v => cleanVersion(v.version))));
    if (uniqueVersions.length > 1) {
      // Check if versions actually conflict
      const hasConflict = uniqueVersions.some((v1, idx) =>
        uniqueVersions.slice(idx + 1).some(v2 => areVersionsConflicting(v1, v2))
      );

      if (hasConflict) {
        const rawVersions = versions.map(v => v.version);
        const recommendation = recommendUnifiedVersion(rawVersions);

        conflicts.push({
          packageName: pkgName,
          currentVersions: versions,
          recommendedVersion: recommendation.version,
          strategy: recommendation.strategy,
          reason: recommendation.reason,
          buildRisk: getBuildRiskDescription(pkgName, uniqueVersions),
          overridesSnippet: `"${pkgName}": "${recommendation.version}"`,
          installCommand: `npm install ${pkgName}@${recommendation.version} --save-exact`
        });
      }
    }
  }

  return conflicts;
}

function getBuildRiskDescription(pkgName: string, versions: string[]): string {
  const name = pkgName.toLowerCase();
  if (name.includes('react') || name === 'react' || name === 'react-dom') {
    return 'CRITICAL: Multiple copies of React cause "Invalid Hook Call" runtime crashes and broken Context providers.';
  }
  if (name.includes('angular') || name.startsWith('@angular/')) {
    return 'CRITICAL: Multi-version Angular packages cause InjectionToken mismatches and Ivy compiler build crashes.';
  }
  if (name.includes('rxjs') || name === 'rxjs') {
    return 'HIGH: Duplicate RxJS instances cause Observable instanceof failures and pipe() operator incompatibilities.';
  }
  if (name.includes('typescript') || name.startsWith('@types/')) {
    return 'HIGH: Multiple TypeScript definition versions lead to TS2322 / TS2339 duplicate identifier and type collisions.';
  }
  return `Found ${versions.length} distinct versions (${versions.join(', ')}). May cause ERESOLVE build errors and bundle size bloat.`;
}

// ─── Build Graph from Parsed Package with Multi-Depth & Conflicts ─────

export function buildCompleteLineageGraph(
  pkg: ParsedPackage,
  filters: Record<DepType, boolean>,
  maxDepth = 2
): {
  nodes: GraphNode[];
  edges: GraphEdge[];
  cycles: CycleInfo[];
  conflicts: ConflictInfo[];
} {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const visitedNodes = new Map<string, GraphNode>();

  // 1. Root Node
  const rootNode: GraphNode = {
    id: pkg.name,
    label: pkg.name,
    type: 'root',
    version: pkg.version,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    fx: 0,
    fy: 0,
    radius: 24,
    depth: 0,
    parentIds: [],
    lineagePaths: [[pkg.name]],
    isConflict: false,
    isCircular: false
  };
  nodes.push(rootNode);
  visitedNodes.set(pkg.name, rootNode);

  // Helper to add dependency node
  function addDependency(
    name: string,
    version: string,
    type: DepType,
    parent: GraphNode,
    currentDepth: number,
    currentPath: string[]
  ) {
    if (!filters[type] && type !== 'root') return;
    if (currentDepth > maxDepth) return;

    const fullPath = [...currentPath, name];
    const existing = visitedNodes.get(name);

    if (existing) {
      if (!existing.parentIds.includes(parent.id)) {
        existing.parentIds.push(parent.id);
        existing.lineagePaths.push(fullPath);
      }
      // Add edge
      const edgeExists = edges.some(e => e.source === parent.id && e.target === existing.id);
      if (!edgeExists) {
        edges.push({ source: parent.id, target: existing.id, type });
      }
      return;
    }

    const node: GraphNode = {
      id: name,
      label: name,
      type,
      version: version || '0.0.0',
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      fx: null,
      fy: null,
      radius: currentDepth === 1 ? 14 : 10,
      depth: currentDepth,
      parentIds: [parent.id],
      lineagePaths: [fullPath],
      isConflict: false,
      isCircular: false
    };

    nodes.push(node);
    visitedNodes.set(name, node);
    edges.push({ source: parent.id, target: node.id, type });

    // Check if we have transitive tree info for this package (e.g. from lockfile or presets)
    if (pkg.transitiveTree && pkg.transitiveTree[name] && currentDepth < maxDepth) {
      const childData = pkg.transitiveTree[name];
      if (childData.dependencies) {
        for (const [subName, subVer] of Object.entries(childData.dependencies)) {
          addDependency(subName, subVer, 'dependency', node, currentDepth + 1, fullPath);
        }
      }
    }
  }

  // Add Direct Dependencies (Depth 1)
  const addDirectGroup = (deps: Record<string, string>, type: DepType) => {
    for (const [name, version] of Object.entries(deps)) {
      addDependency(name, version, type, rootNode, 1, [pkg.name]);
    }
  };

  addDirectGroup(pkg.dependencies, 'dependency');
  addDirectGroup(pkg.devDependencies, 'devDependency');
  addDirectGroup(pkg.peerDependencies, 'peerDependency');
  addDirectGroup(pkg.optionalDependencies, 'optionalDependency');

  // Detect Cycles
  const cycles = detectCycles(edges);
  const cycleNodesSet = new Set<string>();
  const cycleEdgesSet = new Set<string>();

  for (const cycle of cycles) {
    for (let i = 0; i < cycle.path.length; i++) {
      cycleNodesSet.add(cycle.path[i]);
      if (i < cycle.path.length - 1) {
        cycleEdgesSet.add(`${cycle.path[i]}->${cycle.path[i + 1]}`);
      }
    }
  }

  for (const node of nodes) {
    if (cycleNodesSet.has(node.id)) {
      node.isCircular = true;
      node.cyclePaths = cycles.filter(c => c.path.includes(node.id)).map(c => c.path);
    }
  }

  for (const edge of edges) {
    if (cycleEdgesSet.has(`${edge.source}->${edge.target}`)) {
      edge.isCircular = true;
    }
  }

  // Detect Conflicts
  const conflicts = detectConflicts(nodes, pkg);
  const conflictPkgNames = new Set(conflicts.map(c => c.packageName));

  for (const node of nodes) {
    if (conflictPkgNames.has(node.label)) {
      node.isConflict = true;
      const c = conflicts.find(conf => conf.packageName === node.label);
      if (c) {
        node.suggestedVersion = c.recommendedVersion;
        node.conflictingVersions = c.currentVersions.map(v => ({
          version: v.version,
          parentId: v.requestedBy
        }));
      }
    }
  }

  for (const edge of edges) {
    const targetNode = visitedNodes.get(edge.target);
    if (targetNode?.isConflict) {
      edge.isConflict = true;
    }
  }

  // Initial circular layout
  applyInitialHierarchyLayout(nodes, edges, 0, 0);

  return { nodes, edges, cycles, conflicts };
}

// ─── Hierarchy / Concentric Layout ────────────────────────────────────

function applyInitialHierarchyLayout(nodes: GraphNode[], edges: GraphEdge[], cx: number, cy: number): void {
  const depthGroups = new Map<number, GraphNode[]>();

  for (const node of nodes) {
    if (node.type === 'root') {
      node.x = cx;
      node.y = cy;
      node.fx = cx;
      node.fy = cy;
      continue;
    }
    const d = node.depth || 1;
    const list = depthGroups.get(d) || [];
    list.push(node);
    depthGroups.set(d, list);
  }

  depthGroups.forEach((group, depth) => {
    // Compact radii so all nodes stay in view initially
    let baseRadius = 85;
    if (depth === 1) {
      baseRadius = 90 + Math.min(group.length * 3.5, 45);
    } else if (depth === 2) {
      baseRadius = 165 + Math.min(group.length * 2.5, 45);
    } else if (depth === 3) {
      baseRadius = 235 + Math.min(group.length * 2, 40);
    } else {
      baseRadius = 235 + (depth - 3) * 65;
    }

    const angleStep = (2 * Math.PI) / group.length;

    group.forEach((node, idx) => {
      const angle = idx * angleStep - Math.PI / 2;
      const jitter = (idx % 2 === 0 ? 1 : -1) * 12;
      const r = baseRadius + jitter;
      node.x = cx + r * Math.cos(angle);
      node.y = cy + r * Math.sin(angle);
      node.vx = 0;
      node.vy = 0;
    });
  });
}

// ─── Auto-Fix Package.json Generator ──────────────────────────────────

export function generateFixedPackageJson(
  originalJson: string,
  conflicts: ConflictInfo[],
  packageManager: 'npm' | 'yarn' | 'pnpm' = 'npm'
): string {
  try {
    const parsed = JSON.parse(originalJson);

    // Build overrides / resolutions map
    const fixes: Record<string, string> = {};
    for (const conflict of conflicts) {
      fixes[conflict.packageName] = conflict.recommendedVersion;

      // If it exists in direct dependencies, update it there too
      if (parsed.dependencies && parsed.dependencies[conflict.packageName]) {
        parsed.dependencies[conflict.packageName] = conflict.recommendedVersion;
      }
      if (parsed.devDependencies && parsed.devDependencies[conflict.packageName]) {
        parsed.devDependencies[conflict.packageName] = conflict.recommendedVersion;
      }
    }

    if (packageManager === 'npm') {
      parsed.overrides = { ...(parsed.overrides || {}), ...fixes };
    } else if (packageManager === 'yarn') {
      parsed.resolutions = { ...(parsed.resolutions || {}), ...fixes };
    } else if (packageManager === 'pnpm') {
      parsed.pnpm = parsed.pnpm || {};
      parsed.pnpm.overrides = { ...(parsed.pnpm.overrides || {}), ...fixes };
    }

    return JSON.stringify(parsed, null, 2);
  } catch {
    return originalJson;
  }
}

// ─── Force Simulation ─────────────────────────────────────────────────

export class ForceSimulation {
  nodes: GraphNode[] = [];
  edges: GraphEdge[] = [];

  private repulsion = 1500;
  private springConstant = 0.035;
  private targetSpringLength = 80;
  private centerGravity = 0.025;
  private damping = 0.82;
  private minVelocity = 0.2;
  private maxVelocity = 9;

  private running = false;
  private frameId: number | null = null;
  private tickCount = 0;
  private maxTicks = 250;

  onTick: (() => void) | null = null;

  setGraph(nodes: GraphNode[], edges: GraphEdge[]): void {
    this.nodes = nodes;
    this.edges = edges;
    this.tickCount = 0;
  }

  preWarm(ticks = 60): void {
    for (let i = 0; i < ticks; i++) {
      this.tick();
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.tickCount = 0;
    this.loop();
  }

  stop(): void {
    this.running = false;
    if (this.frameId !== null) {
      cancelAnimationFrame(this.frameId);
      this.frameId = null;
    }
  }

  get isRunning(): boolean {
    return this.running;
  }

  private loop = (): void => {
    if (!this.running) return;

    this.tick();
    this.tickCount++;

    if (this.onTick) this.onTick();

    if (this.tickCount >= this.maxTicks || this.isSettled()) {
      this.stop();
      if (this.onTick) this.onTick();
      return;
    }

    this.frameId = requestAnimationFrame(this.loop);
  };

  private tick(): void {
    const nodes = this.nodes;
    const n = nodes.length;

    // 1. Repulsion between all node pairs with softening
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = nodes[i];
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 1) { dist = 1; dx = Math.random() - 0.5; dy = Math.random() - 0.5; }

        // Softened repulsion prevents excessive explosive forces
        const force = Math.min(this.repulsion / (dist * dist + 600), 8);
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;

        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }

    // 2. Spring attraction/repulsion along edges towards target length
    for (const edge of this.edges) {
      const a = nodes.find(node => node.id === edge.source);
      const b = nodes.find(node => node.id === edge.target);
      if (!a || !b) continue;

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 1) continue;

      // Hooke's law: force proportional to displacement from target rest length
      const displacement = dist - this.targetSpringLength;
      const force = displacement * this.springConstant;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;

      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    // 3. Center gravity to keep graph framed within bounds
    for (const node of nodes) {
      node.vx -= node.x * this.centerGravity;
      node.vy -= node.y * this.centerGravity;
    }

    // 4. Apply velocity with damping and speed clamping
    for (const node of nodes) {
      if (node.fx !== null) {
        node.x = node.fx;
        node.vx = 0;
      } else {
        node.vx *= this.damping;
        // Clamp speed to prevent nodes launching away
        const speed = Math.sqrt(node.vx * node.vx + node.vy * node.vy);
        if (speed > this.maxVelocity) {
          node.vx = (node.vx / speed) * this.maxVelocity;
          node.vy = (node.vy / speed) * this.maxVelocity;
        }
        node.x += node.vx;
      }

      if (node.fy !== null) {
        node.y = node.fy;
        node.vy = 0;
      } else {
        node.vy *= this.damping;
        const speed = Math.sqrt(node.vx * node.vx + node.vy * node.vy);
        if (speed > this.maxVelocity) {
          node.vx = (node.vx / speed) * this.maxVelocity;
          node.vy = (node.vy / speed) * this.maxVelocity;
        }
        node.y += node.vy;
      }
    }
  }

  private isSettled(): boolean {
    let totalV = 0;
    for (const node of this.nodes) {
      totalV += Math.abs(node.vx) + Math.abs(node.vy);
    }
    return totalV / Math.max(this.nodes.length, 1) < this.minVelocity;
  }
}

