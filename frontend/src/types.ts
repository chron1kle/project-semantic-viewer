export type Dict<T> = Record<string, T>;

export interface BuildInfo {
  projectId: string;
  sourceRevision: string;
  compilerVersion: string;
  provider: string;
  generatedAt: string;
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
}
export interface Scenario {
  id: string; name: string; feature: string; trigger: Record<string, any>;
  context: Record<string, any>; input: string; stages: StageDef[]; outcome: string;
}
export interface Outcome {
  id: string; name: string; kind: string; externalOutput: Record<string, any>;
  reachingScenarios?: string[]; exits?: any[];
}
export interface Binding {
  stage: string; scenario?: string; feature?: string; file?: string; line?: number;
  symbol?: string | null; symbolName?: string | null; status: string;
  guarantee?: string | null; source?: string; explain?: string | null;
}
export interface Evidence { id: string; kind: string; guarantee?: string; level?: string; stage?: string; scenario?: string; factIds?: string[]; location?: any; }
export interface Diagnostic {
  code: string; severity: string; message: string; phase?: string; layer?: string;
  feature?: string; scenario?: string; stage?: string; outcome?: string; scope?: string; guarantee?: string | null;
  missing?: string[]; extra?: string[]; orderChanged?: string[];
}
export interface PathLayer { stages: string[]; missing: string[]; extra: string[]; orderChanged: string[]; status: string; }
export interface ScenarioPath {
  declared: string[]; staticAnnotated: string[]; staticSliced: string[]; tested: string[]; runtime: string[];
  comparison: { status: string; layers: Record<string, PathLayer>; issues: any[] };
  guarantees?: Record<string,string>; slice?: { root: string | null; nodes: string[]; edges: number; truncated: boolean };
}
export interface RuntimeModule {
  id: string; name: string; kind?: string; explain?: string;
  symbols: string[]; symbolIds: string[]; conditions: string[];
  inputs?: any[]; outputs?: any[]; inputSources: any[]; outputConsumers: any[];
  consumers: string[]; contracts: string[]; stateLinks: any[];
  features: string[]; stages: string[]; evidenceIds: string[];
  callers: any[]; callees: any[]; guarantee: string; unresolvedSymbols: string[];
  diagnostics: any[];
}
export interface Twin {
  format: string; formatVersion: string;
  build: BuildInfo; project: Record<string, any>;
  features: Dict<Feature>; scenarios: Dict<Scenario>; stages: Dict<any>;
  outcomes: Dict<Outcome>; actors: Dict<any>; channels: Dict<any>;
  contracts: Dict<any>; resources: Dict<any>; effects: Dict<any>;
  runtimeModules: Dict<RuntimeModule>; paths: Dict<ScenarioPath>;
  diagnostics: Diagnostic[];
  coverage: Record<string, any>;
  implementationGraph: { symbols: any[]; calls: any[]; references: any[]; facts: any[] };
  bindings: Binding[]; evidence: Evidence[]; claims: any[];
  hierarchy: any[]; files: Dict<any>; views: any[];
}
