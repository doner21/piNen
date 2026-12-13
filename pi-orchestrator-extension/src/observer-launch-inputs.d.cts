import type { ChildProcessWithoutNullStreams, SpawnOptions } from 'node:child_process';

export function spawnObserver(nativeRoot: string, sourceHash: string, nativeAcquisitionFixture: boolean,
  pipeName: string, token: string, options: Pick<SpawnOptions, 'cwd' | 'env'>): ChildProcessWithoutNullStreams;
