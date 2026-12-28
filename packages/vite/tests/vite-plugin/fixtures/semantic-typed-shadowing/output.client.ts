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
  return (() => 3)();
}

export function readServer() {
  return (() => {
    throw new Error(
      'createServerOnlyFn() functions can only be called on the server!',
    );
  })();
}
