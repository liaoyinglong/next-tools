import type { SgNode } from '@ast-grep/napi';

const TARGET = /^(createIsomorphicFn|createServerOnlyFn|createClientOnlyFn)$/;
type Scope = { name: string; start: number; end: number };
const isFunction = (node: SgNode) =>
  /^(?:function_declaration|function_expression|generator_function(?:_declaration)?|arrow_function|method_definition)$/.test(
    String(node.kind()),
  );
const isBlock = (node: SgNode) =>
  isFunction(node) ||
  [
    'program',
    'statement_block',
    'for_statement',
    'for_in_statement',
    'switch_body',
    'catch_clause',
    'class_body',
  ].includes(String(node.kind()));

function bindingNames(node: SgNode | null | undefined): string[] {
  if (!node) return [];
  const kind = String(node.kind());
  if (kind === 'identifier' || kind === 'shorthand_property_identifier_pattern')
    return TARGET.test(node.text()) ? [node.text()] : [];
  if (kind === 'assignment_pattern' || kind === 'object_assignment_pattern')
    return bindingNames(node.field('left'));
  if (kind === 'pair_pattern') return bindingNames(node.field('value'));
  if (kind === 'required_parameter' || kind === 'optional_parameter')
    return bindingNames(
      node.field('pattern') ??
        node.field('name') ??
        node.children().find((child) => child.isNamed()),
    );
  if (
    [
      'formal_parameters',
      'array_pattern',
      'object_pattern',
      'rest_pattern',
    ].includes(kind)
  )
    return node.children().flatMap(bindingNames);
  return [];
}

/** Match lexical bindings, not references with the same spelling. Imports of
 * the canonical names are allowed (including the runtime stubs used by
 * compileTransform); ordinary local bindings shadow those runtime helpers. */
export function collectShadows(root: SgNode) {
  const scopes: Scope[] = [];
  const add = (binding: SgNode | null | undefined, scope: SgNode) => {
    const { start, end } = scope.range();
    for (const name of bindingNames(binding))
      scopes.push({ name, start: start.index, end: end.index });
  };
  const nearest = (node: SgNode, test: (node: SgNode) => boolean) =>
    node.ancestors().find(test) ?? root;
  const visit = (node: SgNode) => {
    const kind = String(node.kind());
    if (isFunction(node)) {
      add(node.field('parameters') ?? node.field('parameter'), node);
      if (kind.endsWith('_declaration'))
        add(node.field('name'), nearest(node, isBlock));
      else if (kind !== 'method_definition') add(node.field('name'), node);
    } else if (kind === 'variable_declarator') {
      const declaration = node.parent();
      add(
        node.field('name'),
        nearest(
          node,
          declaration?.kind() === 'variable_declaration'
            ? (n) => isFunction(n) || n.kind() === 'program'
            : isBlock,
        ),
      );
    } else if (kind === 'for_in_statement' && node.field('kind')) {
      add(
        node.field('left'),
        node.field('kind')?.text() === 'var'
          ? nearest(node, (n) => isFunction(n) || n.kind() === 'program')
          : node,
      );
    } else if (kind === 'catch_clause') {
      add(node.field('parameter'), node);
    } else if (
      ['class_declaration', 'enum_declaration', 'function_signature'].includes(
        kind,
      )
    ) {
      add(node.field('name'), nearest(node, isBlock));
    } else if (kind === 'import_specifier') {
      const alias = node.field('alias');
      if (alias && alias.text() !== node.field('name')?.text())
        add(alias, root);
    } else if (kind === 'import_clause' || kind === 'namespace_import') {
      for (const child of node.children())
        if (child.kind() === 'identifier') add(child, root);
    }
    for (const child of node.children()) if (child.isNamed()) visit(child);
  };
  visit(root);
  return (name: string, index: number) =>
    scopes.some(
      (scope) =>
        scope.name === name && scope.start <= index && index < scope.end,
    );
}
