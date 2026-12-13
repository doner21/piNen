export function assertHealthOnlyRequest(request: unknown): void;
export function assertHealthOnlyHost(ctx: {
  model?: { provider: string; id: string };
  thinkingLevel?: string;
}): void;
export function withHealthOnlyFence<T>(operation: () => T, routes?: { planner: string; coder: string }): Promise<{
  value: Awaited<T>;
  facts: Readonly<{ requests: number; admittedHealthRequests: number; realRoleRequests: number }>;
}>;
