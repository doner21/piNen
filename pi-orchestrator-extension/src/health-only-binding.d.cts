export interface HealthOnlyBound {
  started: number;
  deadline: number;
}

interface ModelRoutes {
  host: string;
  planner: string;
  coder: string;
  reviewer: string;
}

interface HealthOnlyBinding {
  schemaVersion: 1;
  kind: 'owner917-health-only';
  launchId: string;
  bound: HealthOnlyBound;
  configPath: string;
  configSha256: string;
  command: string;
  commandSha256: string;
  sourceRoot: string;
  originalSource: string;
  workspace: string;
  evidenceRoots: readonly string[];
  modelRoutes: ModelRoutes;
  runDir: string;
  runsRoot: string;
  revision: string;
  files: readonly { relative: string; sha256: string }[];
}

export function checkBound(bound: HealthOnlyBound, signal?: AbortSignal, now?: () => number): void;
export function releaseHealthOnlyRoot(release: () => void, bound: HealthOnlyBound, signal?: AbortSignal, now?: () => number): void;
export function physical(path: string): string;
export function validatePreparationRoots(request: { sourceRoot: string; cwd: string; evidenceRoots: readonly string[]; runDir: string; launchId: string }, root: string): void;
export function publishAggregateEvidence(fd: number, evidence: unknown, bound: HealthOnlyBound, signal?: AbortSignal, now?: () => number): number;
export function preparedIntent(environment?: NodeJS.ProcessEnv): boolean;
export function preparedSession(sourceRoot: string, environment?: NodeJS.ProcessEnv): {
  initial: HealthOnlyBinding;
  claim(command: string, cwd: string, signal?: AbortSignal): HealthOnlyBinding;
} | undefined;
export function diagnostic<T extends string>(stage: T, error: unknown, publicPath?: string): {
  stage: T;
  systemCode: 'ENOENT' | 'EACCES' | 'EPERM' | 'EEXIST' | 'EINVAL' | 'EIO' | 'ENOSPC' | null;
  publicPath?: string;
};
