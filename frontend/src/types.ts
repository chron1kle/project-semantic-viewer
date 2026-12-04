export type Dict<T> = Record<string, T>;

export type ViewId = 'features' | 'feature-chain' | 'stage' | 'flow' | 'types' | 'evidence' | 'runtime' | 'hierarchy';

/** Parent/child bundle coordination data emitted by the compiler (kept loose for forward compatibility). */
export interface BundleRef {
  id?: string | null;
  name?: string | null;
  path?: string | null;
  resolvedPath?: string | null;
  [key: string]: any;
}

export interface BundleParentRef extends BundleRef {
  role?: string | null;
  exists?: boolean;
}

export interface BundleChild extends BundleRef {
  declaredId?: string | null;
  role?: string | null;
  responsibilities?: any[];
  boundaries?: Record<string, any> | any[] | null;
  declaredContracts?: string[];
  nonGoals?: any[];
  status?: string | null;
  depth?: number;
  featureCount?: number;
  features?: Array<{ id?: string; name?: string }>;
  contracts?: string[];
  childCount?: number;
  subBundles?: BundleChild[];
}

export interface BundleBoundaryIssue {
  code?: string;
  severity?: string;
  source?: string;
  target?: string;
  ref?: string;
  file?: string;
  boundary?: string;
  message?: string;
  [key: string]: any;
}

export interface BundleVerification {
  status?: string | null;
  checkedLinks?: number;
  sharedContracts?: string[];
  issues?: BundleBoundaryIssue[];
  [key: string]: any;
}

export interface BundleDiscovery {
  rootDir?: string;
  status?: string | null;
  topLevelCount?: number;
  recommendation?: Record<string, any> | null;
  [key: string]: any;
}

export interface BundleHierarchy {
  role?: string | null;
  root?: BundleRef | null;
  parentBundle?: BundleParentRef | null;
  subBundleCount?: number;
  totalDescendants?: number;
  subBundles?: BundleChild[];
  flatSubBundles?: BundleChild[];
  boundaryVerification?: BundleVerification | null;
  discovery?: BundleDiscovery | null;
  [key: string]: any;
}

export interface NavState {
  view: ViewId;
  feature?: string | null;
  stage?: string | null;
  module?: string | null;
  type?: string | null;
  symbol?: string | null;
}

export interface BuildInfo {
  projectId: string;
  sourceRevision: string;
  compilerVersion: string;
  provider?: string;
  generatedAt: string;
  mode?: string;
  extractor?: string;
}

export interface DeclaredBranch {
  condition: string;
  mapsTo?: string;
  compensation?: string;
  explain?: string;
  observed?: boolean;
  decisionIds?: string[];
  guarantee?: string;
}

export interface Feature {
  id: string; name: string; description?: string;
  actors: string[]; channels: string[]; input: string | { contract?: string };
  scenarios: string[]; outcomes: string[];
}

export interface StageDef {
  id: string; name: string; after?: string; inputs?: string[]; outputs?: string[];
  reads?: string[]; writes?: string[]; effects?: string[];
  stateTransition?: { entity: string; from: string; to: string };
  failures?: Array<{ condition: string; mapsTo: string; compensation?: string; requiresCompensation?: boolean }>;
  branches?: DeclaredBranch[];
  preconditions?: string[];
  postconditions?: string[];
}

export interface Scenario {
  id: string; name: string; feature: string; trigger: Record<string, any>;
  context: Record<string, any>; input: string; stages: StageDef[]; outcome: string;
}

export interface Outcome {
  id: string; name: string; kind: string; externalOutput: Record<string, any>;
  reachingScenarios?: string[];
  exits?: any[];
}

export interface Binding {
  stage: string; scenario?: string; feature?: string; file?: string; line?: number;
  symbol?: string | null; symbolName?: string | null; status: string;
  guarantee?: string | null; source?: string; explain?: string | null;
  branches?: DeclaredBranch[];
  preconditions?: string[];
  postconditions?: string[];
}

export interface Evidence {
  id: string; kind: string; guarantee?: string; level?: string; stage?: string; scenario?: string;
  factIds?: string[]; location?: any; implementationUnit?: string;
}

export interface Diagnostic {
  code: string; severity: string; message: string; phase?: string; layer?: string;
  feature?: string; scenario?: string; stage?: string; outcome?: string; scope?: string; guarantee?: string | null;
  missing?: string[]; extra?: string[]; orderChanged?: string[];
}

export interface PathLayer { stages: string[]; missing: string[]; extra: string[]; orderChanged: string[]; status: string; }
export interface ScenarioPath {
  declared: string[]; staticAnnotated: string[]; staticSliced: string[]; tested: string[]; runtime: string[];
  comparison: { status: string; layers: Record<string, PathLayer>; issues: any[] };
  guarantees?: Record<string,string>;
  slice?: { root: string | null; nodes: string[]; edges: number; truncated: boolean };
}

export interface ParamInfo {
  name: string;
  type?: string | null;
  optional?: boolean;
  rest?: boolean;
}

export interface TypeRefInfo {
  name: string;
  role: string;
  typeText?: string | null;
  resolvedId?: string | null;
}

export interface TypeMember {
  name: string;
  kind: string;
  type?: string | null;
  optional?: boolean;
  readonly?: boolean;
  static?: boolean;
  visibility?: string | null;
  doc?: string | null;
  line?: number;
}

export interface TypeUsage {
  symbol: string;
  symbolName?: string | null;
  role: string;
  typeText?: string | null;
  line?: number;
  file?: string;
  symbolKind?: string | null;
  stages?: Array<{ id: string; name: string; feature?: string }>;
}

export interface TypeRecord {
  id: string;
  name: string;
  kind: string;
  file: string;
  line: number;
  endLine?: number;
  exported?: boolean;
  doc?: string | null;
  typeText?: string | null;
  extends?: string[];
  implements?: string[];
  members?: TypeMember[];
  usedBy?: TypeUsage[];
  guarantee?: string;
}

export interface SymbolRecord {
  id: string;
  name: string;
  kind: string;
  file: string;
  line: number;
  endLine: number;
  exported?: boolean;
  signature?: string | null;
  doc?: string | null;
  params?: ParamInfo[];
  returnType?: string | null;
  async?: boolean;
  typeText?: string | null;
  members?: TypeMember[];
  extends?: string[];
  implements?: string[];
  typeRefs?: TypeRefInfo[];
  exits?: Array<{ kind: string; text?: string | null; line?: number; errorType?: string | null }>;
  signatureHash?: string;
}

export interface DecisionCall {
  callee: string;
  targetSymbol?: string | null;
  line?: number;
  conditionPath?: string | null;
}

export interface DecisionExit {
  kind: string;
  text?: string | null;
  line?: number;
  errorType?: string | null;
}

export interface DecisionArm {
  arm: string;
  line?: number;
  endLine?: number;
  calls?: DecisionCall[];
  exits?: DecisionExit[];
  childDecision?: string | null;
}

export interface Decision {
  id: string;
  symbol: string;
  kind: string;
  condition?: string | null;
  file?: string;
  line: number;
  endLine?: number;
  parent?: string | null;
  parentArm?: string | null;
  depth?: number;
  arms: DecisionArm[];
  guarantee?: string;
}

export interface CallRecord {
  id: string;
  subject: string;
  predicate?: string;
  object: string;
  objectBase?: string | null;
  file?: string;
  targetSymbol?: string | null;
  location?: { file?: string; line?: number; column?: number; endLine?: number };
  branchId?: string | null;
  conditionPath?: string | null;
}

export interface ImplementationSummary {
  symbol: string;
  symbolName?: string;
  kind?: string;
  file?: string;
  line?: number;
  endLine?: number;
  signature?: string | null;
  doc?: string | null;
  params?: ParamInfo[];
  returnType?: string | null;
  async?: boolean;
  exits?: Array<{ kind: string; text?: string | null; line?: number; errorType?: string | null }>;
  decisionIds?: string[];
  decisionCount?: number;
  branchCount?: number;
  typeRefs?: TypeRefInfo[];
  typeCount?: number;
  callCount?: number;
  guarantee?: string;
}

export interface StageEntity extends StageDef {
  scenario?: string;
  feature?: string;
  outcome?: string;
  order?: string[];
  binding?: Binding | null;
  bindings?: Binding[];
  evidence?: Evidence[];
  folding?: { source?: string; confidence?: string; sliceHit?: boolean };
  branches?: DeclaredBranch[];
  branchAlignment?: DeclaredBranch[];
  implementation?: ImplementationSummary | null;
}

export interface ImplementationGraph {
  symbols: SymbolRecord[];
  calls: CallRecord[];
  references: any[];
  facts: any[];
  decisions?: Decision[];
  types?: TypeRecord[];
}

export interface RuntimeModule {
  id: string; name: string; kind?: string; explain?: string;
  symbols: any[]; symbolIds: string[]; conditions: string[];
  inputs?: any[]; outputs?: any[]; inputSources: any[]; outputConsumers: any[];
  consumers: string[]; contracts: string[]; stateLinks: any[];
  features: string[]; stages: string[]; evidenceIds: string[];
  callers: any[]; callees: any[]; guarantee: string; unresolvedSymbols: string[];
  diagnostics: any[];
  decisionIds?: string[];
  decisionCount?: number;
  branches?: Array<{ condition: string; arms: string[]; line?: number }>;
  typeIds?: string[];
}

export interface Twin {
  format: string; formatVersion: string;
  build: BuildInfo; project: Record<string, any>;
  features: Dict<Feature>; scenarios: Dict<Scenario>; stages: Dict<StageEntity>;
  outcomes: Dict<Outcome>; actors: Dict<any>; channels: Dict<any>;
  contracts: Dict<any>; resources: Dict<any>; effects: Dict<any>;
  runtimeModules: Dict<RuntimeModule>; paths: Dict<ScenarioPath>;
  diagnostics: Diagnostic[];
  coverage: Record<string, any>;
  implementationGraph: ImplementationGraph;
  bindings: Binding[]; evidence: Evidence[]; claims: any[];
  hierarchy: any[]; files: Dict<any>; views: any[];
  entrypoints?: { scenarios?: any[] };
  interfaces?: Dict<any>;
  testReport?: any;
  bundleHierarchy?: BundleHierarchy | null;
}
