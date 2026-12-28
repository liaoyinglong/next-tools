import { createClientOnlyFn, createServerOnlyFn } from 'stub';

type Wrapper = (fn: () => number) => number;

export function run({ createServerOnlyFn }: { createServerOnlyFn: Wrapper }) {
  return createServerOnlyFn(() => 1);
}

export function runInBlock() {
  const results: number[] = [];
  {
    const createClientOnlyFn: Wrapper = (fn) => fn();
    results.push(createClientOnlyFn(() => 2));
  }
  return results;
}

export function readClient() {
  return createClientOnlyFn(() => 3)();
}

export function readServer() {
  return createServerOnlyFn(() => 4)();
}
