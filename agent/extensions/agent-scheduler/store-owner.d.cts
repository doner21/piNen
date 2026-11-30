import type { ExtensionHostAdapter } from '@earendil-works/pi-coding-agent';
export interface SchedulerPaths { readonly dir: string; readonly store: string; readonly lock: string; readonly leases: string; }
export function createFreshSchedulerLaunch(runtimeRoot: string): Promise<{ readonly capability: object; readonly directory: string }>;
export function createFreshSchedulerNamespace(capability: object): string;
export function sealSchedulerLaunch(capability: object, requestFile: string, bootstrapFile: string): void;
export function claimSchedulerHost(requestFile: string): object | undefined;
export function validateSchedulerRequest(owner: object, request: object): void;
export function reconcileSchedulerClaim(id: string, claimToken: string, restore: boolean): Promise<boolean>;
export function attachSchedulerRuntime(owner: object, runtime: object): void;
export function createSchedulerHostAdapter(owner: object): ExtensionHostAdapter;
export function registerSchedulerCleanup(grant: unknown, cleanup: () => Promise<void>, unavailable: () => void, hold?: () => Promise<() => void>): void;
export function admitSharedNamespace(directory: string): void;
export function validateSchedulerGeneration(grant: unknown, directory: string, view: object): void;
export function runSchedulerStorage<T>(grant: unknown, directory: string, view: object, fn: () => T | Promise<T>, forward: () => void): Promise<T>;
export function storagePaths(): SchedulerPaths;
export function assertStorage(): void;
/** Current native operation's optional-discovery disposition; grants no effects. */
export function schedulerDiscoveryDisposition(): 'retained-failure' | 'discover';
export function isRestrictedStorage(): boolean;
export function ownsSchedulerSessionFile(file: string): boolean;
export function observeSchedulerGenerations(): Promise<{ certainty: 'complete' | 'unknown'; observations: { cwd: string; sessionFile?: string; liveness: 'live' }[] }>;
export function serializeSchedulerMutation<T>(fn: () => Promise<T>): Promise<T>;
export function guardedSchedulerFileSystem(io: typeof import('node:fs/promises')): Pick<typeof import('node:fs/promises'), 'mkdir' | 'readFile' | 'readdir' | 'access' | 'stat' | 'writeFile' | 'rename' | 'unlink'> & {
 open(file: string, mode: 'wx'): Promise<{ writeFile(value: string, encoding?: string): Promise<void>; close(): Promise<void> }>;
 captureLease(file: string): () => Promise<void>;
};
export function stopSchedulerHost(owner: object): void;
export function closeSchedulerHost(owner: object, failure?: unknown): Promise<void>;
