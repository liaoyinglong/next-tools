import { type Edit, Lang, type SgNode, parse } from '@ast-grep/napi';
import MagicString from 'magic-string';
import { collectShadows } from './shadowing';

export type Dune2Consumer = 'server' | 'client';

export interface TransformContext {
  filename: string;
  consumer: Dune2Consumer;
  render: (node: SgNode) => string;
}

export interface TransformRule {
  pattern: string;
  replace: (match: SgNode, context: TransformContext) => string;
}

export type RuleTransform = (
  root: SgNode,
  edits: Edit[],
  filename: string,
  consumer?: Dune2Consumer,
) => void;

export const TRIGGER =
  /\b(?:createIsomorphicFn|createServerOnlyFn|createClientOnlyFn)\b/;

export function detectLang(filename: string): Lang {
  if (/\.(tsx|jsx)$/.test(filename)) return Lang.Tsx;
  if (/\.(m|c)?ts$/.test(filename)) return Lang.TypeScript;
  return Lang.JavaScript;
}

type Candidate = {
  node: SgNode;
  start: number;
  end: number;
  rule: TransformRule;
};
const knownTransforms = new WeakMap<RuleTransform, TransformRule[]>();

/** Compose substitutions from one AST. An outer match takes priority, but
 * nested matches in the selected branch are rendered before it is inserted;
 * nested matches in a discarded branch never appear in the output. */
function composeRules(
  root: SgNode,
  rules: TransformRule[],
  filename: string,
  consumer: Dune2Consumer,
): Edit[] {
  const candidates: Candidate[] = [];
  const shadowed = collectShadows(root);
  for (const rule of rules) {
    const name = rule.pattern.slice(0, rule.pattern.indexOf('('));
    for (const node of root.findAll(rule.pattern)) {
      const { start, end } = node.range();
      if (!shadowed(name, start.index))
        candidates.push({ node, start: start.index, end: end.index, rule });
    }
  }
  candidates.sort((a, b) => a.start - b.start || b.end - a.end);
  function subset(start: number, end: number) {
    const selected: Candidate[] = [];
    let cursor = start;
    for (const match of candidates) {
      if (match.start < cursor || match.end > end) continue;
      selected.push(match);
      cursor = match.end;
    }
    return selected;
  }
  const context: TransformContext = {
    filename,
    consumer,
    render(node) {
      const { start, end } = node.range();
      let cursor = start.index;
      let result = '';
      const source = node.text();
      for (const match of subset(start.index, end.index)) {
        result +=
          source.slice(cursor - start.index, match.start - start.index) +
          replacement(match);
        cursor = match.end;
      }
      return result + source.slice(cursor - start.index);
    },
  };
  function replacement(match: Candidate) {
    const result = match.rule.replace(match.node, context);
    const parent = match.node.parent()?.kind();
    // Calls have high precedence; the substituted branch may be an arrow,
    // function, conditional, sequence, etc. Group it in expression contexts
    // where precedence or grammar could change.
    return !parent ||
      [
        'variable_declarator',
        'return_statement',
        'arguments',
        'pair',
        'parenthesized_expression',
        'export_statement',
      ].includes(String(parent))
      ? result
      : `(${result})`;
  }
  const { start, end } = root.range();
  return subset(start.index, end.index).map((match) =>
    match.node.replace(replacement(match)),
  );
}

export function createRuleTransform(rules: TransformRule[]): RuleTransform {
  const transform: RuleTransform = (
    root,
    edits,
    filename,
    consumer = 'server',
  ) => {
    edits.push(...composeRules(root, rules, filename, consumer));
  };
  knownTransforms.set(transform, rules);
  return transform;
}

export function collectTransformEdits(
  root: SgNode,
  transforms: RuleTransform[],
  filename: string,
  consumer: Dune2Consumer,
): Edit[] {
  const edits = composeRules(
    root,
    transforms.flatMap((transform) => knownTransforms.get(transform) ?? []),
    filename,
    consumer,
  );
  for (const transform of transforms) {
    if (!knownTransforms.has(transform))
      transform(root, edits, filename, consumer);
  }
  return edits;
}

export function compileTransform(
  code: string,
  filename: string,
  transform: RuleTransform,
  consumer: Dune2Consumer = 'server',
): string {
  const root = parse(detectLang(filename), code).root();
  const edits = collectTransformEdits(root, [transform], filename, consumer);
  return root.commitEdits(edits);
}

/**
 * 用 MagicString 重放 ast-grep edits 生成 sourcemap。
 *
 * 注意：@ast-grep/napi 的类型声明声称 Pos.index 是 UTF-8 字节偏移，
 * 但实际返回的是 UTF-16 码元索引（与 JS 字符串下标一致），可与
 * MagicString 直接配合，不要做字节换算。
 *
 * 重放结果与 commitEdits 产物做自校验，不一致（或异常）时返回 null，
 * 宁可没有 sourcemap 也不返回错误的映射。
 */
export function buildSourcemapFromEdits(
  code: string,
  transformed: string,
  edits: Edit[],
  id: string,
) {
  const ms = new MagicString(code);
  for (const { startPos, endPos, insertedText } of edits) {
    if (startPos === endPos) {
      ms.appendLeft(startPos, insertedText);
    } else {
      ms.overwrite(startPos, endPos, insertedText);
    }
  }
  if (ms.toString() !== transformed) {
    return null;
  }
  return ms.generateMap({ source: id, includeContent: true, hires: true });
}
