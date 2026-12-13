import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Tool } from '../../core/models/tool-data.model';
import { DataService } from '@core/services/data.service';
import {
  buildCompleteLineageGraph,
  ConflictInfo,
  CycleInfo,
  DEP_COLORS,
  DEP_LABELS,
  DepType,
  ForceSimulation,
  generateFixedPackageJson,
  GraphEdge,
  GraphNode,
  ParsedPackage,
  parsePackageJsonOrLock
} from './graph-engine';
import { fetchTransitiveDependenciesBatch } from './registry-fetcher';

export interface SamplePreset {
  name: string;
  description: string;
  badge?: string;
  json: string;
  transitiveTree?: Record<string, { version: string; dependencies?: Record<string, string>; peerDependencies?: Record<string, string> }>;
}

@Component({
  selector: 'app-dep-graph-viewer',
  templateUrl: './dep-graph-viewer.html',
  styleUrls: ['./dep-graph-viewer.scss'],
  imports: [CommonModule, FormsModule]
})
export class DepGraphViewerComponent implements OnInit, OnDestroy {
  @ViewChild('graphContainer') graphContainerRef?: ElementRef<HTMLDivElement>;
  @ViewChild('graphSvg') graphSvgRef?: ElementRef<SVGSVGElement>;

  toolId = 'dep-graph-viewer';
  toolData: Tool | undefined;

  packageJsonInput = '';
  parsedPackage: ParsedPackage | null = null;
  errorMessage = '';

  nodes: GraphNode[] = [];
  edges: GraphEdge[] = [];
  cycles: CycleInfo[] = [];
  conflicts: ConflictInfo[] = [];
  simulation = new ForceSimulation();

  filters: Record<DepType, boolean> = {
    root: true,
    dependency: true,
    devDependency: true,
    peerDependency: true,
    optionalDependency: true
  };

  depColors = DEP_COLORS;
  depLabels = DEP_LABELS;
  depTypeKeys: DepType[] = ['root', 'dependency', 'devDependency', 'peerDependency', 'optionalDependency'];

  getDepColor(type: DepType): string {
    return this.depColors[type] || '#3b82f6';
  }

  // Viewport transforms
  zoom = 1;
  panX = 0;
  panY = 0;
  isPanning = false;
  panStartX = 0;
  panStartY = 0;

  // Interaction & Navigation
  draggedNode: GraphNode | null = null;
  hoveredNode: GraphNode | null = null;
  selectedNode: GraphNode | null = null;
  searchQuery = '';
  activeView: 'graph' | 'list' | 'advisor' = 'graph';
  maxDepth = 2;
  filterOnlyProblems = false;

  copiedMessage = '';
  copiedTimeout: any = null;
  isDragOver = false;

  // Registry Transitive Fetching
  isFetchingTransitive = false;
  fetchProgress = { current: 0, total: 0 };
  abortController: AbortController | null = null;

  // Fix Advisor Configuration
  packageManagerForFix: 'npm' | 'yarn' | 'pnpm' = 'npm';

  presets: SamplePreset[] = [
    {
      name: '⚠️ Conflicts & Cycles (Demo)',
      description: 'Reproduces duplicate RxJS, React version divergence, and circular loop',
      badge: 'Test Fixes',
      json: JSON.stringify(
        {
          name: 'enterprise-web-portal',
          version: '3.2.0',
          dependencies: {
            '@angular/core': '^18.2.0',
            '@angular/common': '^18.2.0',
            rxjs: '~7.8.0',
            'legacy-analytics-sdk': '^1.4.0',
            'builder-core': '^2.1.0',
            'state-manager': '^1.0.0'
          },
          devDependencies: {
            typescript: '~5.4.0',
            'builder-plugin': '^2.1.0'
          },
          peerDependencies: {
            rxjs: '^6.6.7'
          },
          optionalDependencies: {}
        },
        null,
        2
      ),
      transitiveTree: {
        'legacy-analytics-sdk': {
          version: '1.4.0',
          dependencies: {
            rxjs: '6.6.7',
            lodash: '3.10.1'
          }
        },
        'state-manager': {
          version: '1.0.0',
          dependencies: {
            rxjs: '^7.8.1',
            lodash: '^4.17.21'
          }
        },
        'builder-core': {
          version: '2.1.0',
          dependencies: {
            'builder-plugin': '^2.1.0',
            tslib: '^2.6.0'
          }
        },
        'builder-plugin': {
          version: '2.1.0',
          dependencies: {
            'builder-core': '^2.1.0'
          }
        }
      }
    },
    {
      name: 'Fullstack App',
      description: 'Angular, Node, Express, TypeScript',
      json: JSON.stringify(
        {
          name: 'tools-ecosystem',
          version: '1.0.0',
          dependencies: {
            '@angular/core': '^21.2.10',
            '@angular/common': '^21.2.10',
            '@angular/material': '^21.2.3',
            '@angular/router': '^21.2.10',
            express: '^5.1.0',
            rxjs: '~7.8.0',
            qrcode: '^1.5.4',
            'pdf-lib': '^1.17.1'
          },
          devDependencies: {
            '@angular/cli': '^21.2.3',
            '@angular/compiler-cli': '^21.2.10',
            typescript: '~5.9.2',
            prettier: '^3.8.1',
            vitest: '^4.0.8',
            '@types/node': '^20.17.19'
          },
          peerDependencies: {
            '@angular/cdk': '^21.2.3'
          },
          optionalDependencies: {}
        },
        null,
        2
      ),
      transitiveTree: {
        '@angular/material': {
          version: '21.2.3',
          dependencies: {
            '@angular/cdk': '21.2.3',
            tslib: '^2.3.0'
          }
        },
        express: {
          version: '5.1.0',
          dependencies: {
            'router': '^2.0.0',
            'cookie-parser': '^1.4.6'
          }
        }
      }
    },
    {
      name: 'React 19 App',
      description: 'React 19, Vite, Tailwind, Redux',
      json: JSON.stringify(
        {
          name: 'analytics-dashboard',
          version: '2.4.0',
          dependencies: {
            react: '^19.0.0',
            'react-dom': '^19.0.0',
            '@reduxjs/toolkit': '^2.2.1',
            'react-redux': '^9.1.0',
            'lucide-react': '^0.359.0',
            axios: '^1.6.8',
            recharts: '^2.12.3'
          },
          devDependencies: {
            vite: '^5.1.6',
            tailwindcss: '^3.4.1',
            typescript: '^5.4.2',
            eslint: '^8.57.0'
          },
          peerDependencies: {},
          optionalDependencies: {}
        },
        null,
        2
      )
    }
  ];

  constructor(private dataService: DataService) {
    this.toolData = this.dataService.getToolDataById(this.toolId);
  }

  ngOnInit(): void {
    this.simulation.onTick = () => {};
    // Load default preset with conflict demo so user instantly sees full capabilities
    this.loadPreset(this.presets[0]);
  }

  ngOnDestroy(): void {
    this.simulation.stop();
    if (this.copiedTimeout) {
      clearTimeout(this.copiedTimeout);
    }
    if (this.abortController) {
      this.abortController.abort();
    }
  }

  loadPreset(preset: SamplePreset): void {
    this.packageJsonInput = preset.json;
    this.parseAndRender(preset.transitiveTree);
  }

  parseAndRender(transitiveTreeOverride?: Record<string, any>): void {
    this.errorMessage = '';
    this.selectedNode = null;
    this.hoveredNode = null;

    if (!this.packageJsonInput.trim()) {
      this.parsedPackage = null;
      this.nodes = [];
      this.edges = [];
      this.cycles = [];
      this.conflicts = [];
      this.simulation.stop();
      return;
    }

    try {
      this.parsedPackage = parsePackageJsonOrLock(this.packageJsonInput);

      if (transitiveTreeOverride) {
        this.parsedPackage.transitiveTree = {
          ...(this.parsedPackage.transitiveTree || {}),
          ...transitiveTreeOverride
        };
      }

      this.recomputeGraph();
    } catch (err) {
      this.errorMessage = err instanceof Error ? err.message : 'Invalid JSON format in package.json or lockfile';
      this.parsedPackage = null;
      this.nodes = [];
      this.edges = [];
      this.cycles = [];
      this.conflicts = [];
      this.simulation.stop();
    }
  }

  recomputeGraph(): void {
    if (!this.parsedPackage) return;

    const graph = buildCompleteLineageGraph(this.parsedPackage, this.filters, this.maxDepth);
    this.nodes = graph.nodes;
    this.edges = graph.edges;
    this.cycles = graph.cycles;
    this.conflicts = graph.conflicts;

    this.simulation.setGraph(this.displayNodes, this.displayEdges);
    this.simulation.preWarm(70);

    this.fitToView();
    setTimeout(() => {
      this.fitToView();
    }, 50);
    setTimeout(() => {
      this.fitToView();
    }, 150);
  }

  // ─── Filtered Graph Elements ──────────────────────────────────────────

  get displayNodes(): GraphNode[] {
    if (!this.filterOnlyProblems) return this.nodes;
    return this.nodes.filter(n => n.type === 'root' || n.isConflict || n.isCircular);
  }

  get displayEdges(): GraphEdge[] {
    if (!this.filterOnlyProblems) return this.edges;
    const nodeIds = new Set(this.displayNodes.map(n => n.id));
    return this.edges.filter(e => nodeIds.has(e.source) && nodeIds.has(e.target));
  }

  setDepth(depth: number): void {
    this.maxDepth = depth;
    this.recomputeGraph();
  }

  toggleProblemFilter(): void {
    this.filterOnlyProblems = !this.filterOnlyProblems;
    this.simulation.setGraph(this.displayNodes, this.displayEdges);
    this.simulation.start();
  }

  toggleFilter(type: DepType): void {
    this.filters[type] = !this.filters[type];
    this.recomputeGraph();
  }

  // ─── Online Transitive Lineage Fetcher ────────────────────────────────

  async fetchTransitiveLineage(): Promise<void> {
    if (!this.parsedPackage) return;
    this.isFetchingTransitive = true;
    this.abortController = new AbortController();

    const directDeps: { name: string; version: string }[] = [];
    const collect = (dict: Record<string, string>) => {
      for (const [name, version] of Object.entries(dict)) {
        directDeps.push({ name, version });
      }
    };

    collect(this.parsedPackage.dependencies);
    collect(this.parsedPackage.devDependencies);

    this.fetchProgress = { current: 0, total: directDeps.length };

    try {
      const fetched = await fetchTransitiveDependenciesBatch(
        directDeps,
        (loaded, total) => {
          this.fetchProgress = { current: loaded, total };
        },
        this.abortController.signal
      );

      this.parsedPackage.transitiveTree = {
        ...(this.parsedPackage.transitiveTree || {}),
        ...fetched
      };

      this.maxDepth = Math.max(this.maxDepth, 2);
      this.recomputeGraph();
      this.showToast('Transitive lineage loaded successfully!');
    } catch {
      this.showToast('Failed to fetch some transitive dependencies.');
    } finally {
      this.isFetchingTransitive = false;
      this.abortController = null;
    }
  }

  cancelTransitiveFetch(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.isFetchingTransitive = false;
    }
  }

  // ─── File Upload & Drag-and-Drop ──────────────────────────────────────

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      this.readFile(input.files[0]);
    }
  }

  onFileDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver = false;
    if (event.dataTransfer?.files && event.dataTransfer.files.length > 0) {
      this.readFile(event.dataTransfer.files[0]);
    }
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver = true;
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver = false;
  }

  private readFile(file: File): void {
    const reader = new FileReader();
    reader.onload = e => {
      this.packageJsonInput = e.target?.result as string;
      this.parseAndRender();
      this.showToast(`Loaded ${file.name}`);
    };
    reader.readAsText(file);
  }

  // ─── Pan & Zoom ───────────────────────────────────────────────────────

  onWheel(event: WheelEvent): void {
    event.preventDefault();
    const zoomFactor = event.deltaY < 0 ? 1.12 : 0.89;
    const newZoom = Math.min(Math.max(this.zoom * zoomFactor, 0.15), 3.5);

    const rect = this.graphSvgRef?.nativeElement.getBoundingClientRect();
    if (rect) {
      const mouseX = event.clientX - rect.left;
      const mouseY = event.clientY - rect.top;
      this.panX = mouseX - (mouseX - this.panX) * (newZoom / this.zoom);
      this.panY = mouseY - (mouseY - this.panY) * (newZoom / this.zoom);
    }

    this.zoom = newZoom;
  }

  zoomIn(): void {
    this.zoom = Math.min(this.zoom * 1.25, 3.5);
  }

  zoomOut(): void {
    this.zoom = Math.max(this.zoom * 0.8, 0.15);
  }

  resetView(): void {
    this.fitToView();
  }

  fitToView(): void {
    if (this.displayNodes.length === 0) return;
    const container = this.graphContainerRef?.nativeElement;
    const rect = container?.getBoundingClientRect();
    const width = (rect && rect.width > 100) ? rect.width : (container?.clientWidth || 800);
    const height = (rect && rect.height > 100) ? rect.height : (container?.clientHeight || 600);

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const node of this.displayNodes) {
      minX = Math.min(minX, node.x - (node.radius + 36));
      maxX = Math.max(maxX, node.x + (node.radius + 36));
      minY = Math.min(minY, node.y - (node.radius + 20));
      maxY = Math.max(maxY, node.y + (node.radius + 36));
    }

    const graphWidth = maxX - minX + 60;
    const graphHeight = maxY - minY + 60;
    const scaleX = width / Math.max(graphWidth, 100);
    const scaleY = height / Math.max(graphHeight, 100);

    // Initial zoom fits all balls comfortably in view, default around 0.85 - 1.25
    this.zoom = Math.min(Math.max(Math.min(scaleX, scaleY), 0.35), 1.25);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    this.panX = width / 2 - centerX * this.zoom;
    this.panY = height / 2 - centerY * this.zoom;
  }

  // ─── Mouse Dragging & Panning ─────────────────────────────────────────

  onBackgroundMouseDown(event: MouseEvent): void {
    if ((event.target as HTMLElement).closest('.graph-node')) return;
    this.isPanning = true;
    this.panStartX = event.clientX - this.panX;
    this.panStartY = event.clientY - this.panY;
  }

  onNodeMouseDown(event: MouseEvent, node: GraphNode): void {
    event.stopPropagation();
    this.draggedNode = node;
    node.fx = node.x;
    node.fy = node.y;
    this.simulation.start();
  }

  @HostListener('document:mousemove', ['$event'])
  onMouseMove(event: MouseEvent): void {
    if (this.isPanning) {
      this.panX = event.clientX - this.panStartX;
      this.panY = event.clientY - this.panStartY;
    } else if (this.draggedNode) {
      const rect = this.graphSvgRef?.nativeElement.getBoundingClientRect();
      if (rect) {
        const mouseX = event.clientX - rect.left;
        const mouseY = event.clientY - rect.top;
        this.draggedNode.fx = (mouseX - this.panX) / this.zoom;
        this.draggedNode.fy = (mouseY - this.panY) / this.zoom;
        this.draggedNode.x = this.draggedNode.fx;
        this.draggedNode.y = this.draggedNode.fy;
      }
    }
  }

  @HostListener('document:mouseup')
  onMouseUp(): void {
    this.isPanning = false;
    if (this.draggedNode) {
      // Keep node at dragged position so user can custom stretch and organize the graph!
      this.draggedNode.fx = this.draggedNode.x;
      this.draggedNode.fy = this.draggedNode.y;
      this.draggedNode = null;
    }
  }

  selectNode(node: GraphNode): void {
    this.selectedNode = this.selectedNode?.id === node.id ? null : node;
  }

  closeNodeDrawer(): void {
    this.selectedNode = null;
  }

  reheatSimulation(): void {
    // Unpin nodes and re-warm into compact initial cluster
    for (const node of this.nodes) {
      if (node.type !== 'root') {
        node.fx = null;
        node.fy = null;
      }
    }
    this.simulation.preWarm(40);
    this.simulation.start();
    this.fitToView();
    this.showToast('Re-clustered layout');
  }


  getEdgeCoordinates(edge: GraphEdge): { x1: number; y1: number; x2: number; y2: number } {
    const sourceNode = this.nodes.find(n => n.id === edge.source);
    const targetNode = this.nodes.find(n => n.id === edge.target);
    return {
      x1: sourceNode ? sourceNode.x : 0,
      y1: sourceNode ? sourceNode.y : 0,
      x2: targetNode ? targetNode.x : 0,
      y2: targetNode ? targetNode.y : 0
    };
  }

  // ─── Search & Highlighting ────────────────────────────────────────────

  isNodeHighlighted(node: GraphNode): boolean {
    if (!this.searchQuery.trim()) return false;
    return node.label.toLowerCase().includes(this.searchQuery.toLowerCase());
  }

  isNodeDimmed(node: GraphNode): boolean {
    if (!this.searchQuery.trim()) return false;
    return !this.isNodeHighlighted(node);
  }

  getCount(type: DepType): number {
    if (!this.parsedPackage) return 0;
    switch (type) {
      case 'dependency':
        return Object.keys(this.parsedPackage.dependencies).length;
      case 'devDependency':
        return Object.keys(this.parsedPackage.devDependencies).length;
      case 'peerDependency':
        return Object.keys(this.parsedPackage.peerDependencies).length;
      case 'optionalDependency':
        return Object.keys(this.parsedPackage.optionalDependencies).length;
      default:
        return 0;
    }
  }

  get visibleNodesList(): GraphNode[] {
    return this.nodes
      .filter(n => n.type !== 'root')
      .filter(n => {
        if (this.filterOnlyProblems && !n.isConflict && !n.isCircular) return false;
        if (!this.searchQuery.trim()) return true;
        return n.label.toLowerCase().includes(this.searchQuery.toLowerCase());
      })
      .sort((a, b) => {
        if (a.isConflict !== b.isConflict) return a.isConflict ? -1 : 1;
        if (a.isCircular !== b.isCircular) return a.isCircular ? -1 : 1;
        return a.label.localeCompare(b.label);
      });
  }

  // ─── Auto-Fix Actions ─────────────────────────────────────────────────

  get fixedPackageJson(): string {
    return generateFixedPackageJson(
      this.packageJsonInput,
      this.conflicts,
      this.packageManagerForFix
    );
  }

  applyAutoFixToPackageJson(): void {
    this.packageJsonInput = this.fixedPackageJson;
    this.parseAndRender(this.parsedPackage?.transitiveTree);
    this.showToast('Applied recommended overrides & fixes to package.json!');
  }

  downloadFixedPackageJson(): void {
    const blob = new Blob([this.fixedPackageJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'package.json';
    a.click();
    URL.revokeObjectURL(url);
    this.showToast('Downloaded fixed package.json');
  }

  focusAdvisorOnConflict(pkgName: string): void {
    this.activeView = 'advisor';
    this.searchQuery = pkgName;
  }

  // ─── Clipboard Utilities ──────────────────────────────────────────────

  async copyText(text: string, label: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.showToast(`Copied ${label}!`);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      this.showToast(`Copied ${label}!`);
    }
  }

  copyInstallCommand(node: GraphNode): void {
    const flag = node.type === 'devDependency' ? ' -D' : node.type === 'peerDependency' ? ' --save-peer' : '';
    const cmd = `npm install${flag} ${node.label}@${node.suggestedVersion || node.version}`;
    this.copyText(cmd, 'install command');
  }

  copyAllOverrides(): void {
    const snippet: Record<string, string> = {};
    for (const c of this.conflicts) {
      snippet[c.packageName] = c.recommendedVersion;
    }
    const blockKey = this.packageManagerForFix === 'yarn' ? 'resolutions' : 'overrides';
    const json = JSON.stringify({ [blockKey]: snippet }, null, 2);
    this.copyText(json, `${blockKey} block`);
  }

  private showToast(msg: string): void {
    this.copiedMessage = msg;
    if (this.copiedTimeout) clearTimeout(this.copiedTimeout);
    this.copiedTimeout = setTimeout(() => {
      this.copiedMessage = '';
    }, 2400);
  }
}
