import { createRuleTransform, type TransformRule } from './shared';

/**
 * Environment-target transform for `createIsomorphicFn().server(s).client(c)`.
 *
 * Replaces the chain with the selected consumer branch, or `() => {}` when
 * the selected branch is missing. Longer patterns are tried first; any match
 * nested inside an already-replaced range is skipped.
 */
const rules: TransformRule[] = [
  {
    pattern: 'createIsomorphicFn().server($S).client($C)',
    replace: (m, { consumer, render }) =>
      consumer === 'server'
        ? render(m.getMatch('S')!)
        : render(m.getMatch('C')!),
  },
  {
    pattern: 'createIsomorphicFn().client($C).server($S)',
    replace: (m, { consumer, render }) =>
      consumer === 'server'
        ? render(m.getMatch('S')!)
        : render(m.getMatch('C')!),
  },
  {
    pattern: 'createIsomorphicFn().server($S)',
    replace: (m, { consumer, render }) =>
      consumer === 'server' ? render(m.getMatch('S')!) : '() => {}',
  },
  {
    pattern: 'createIsomorphicFn().client($C)',
    replace: (m, { consumer, render }) =>
      consumer === 'client' ? render(m.getMatch('C')!) : '() => {}',
  },
  {
    pattern: 'createIsomorphicFn()',
    replace: () => '() => {}',
  },
];

export const createIsomorphicFnTransform = createRuleTransform(rules);
