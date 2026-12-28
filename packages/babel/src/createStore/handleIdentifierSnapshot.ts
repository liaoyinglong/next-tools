import type { NodePath } from '@babel/traverse';
import type {
  CallExpression,
  FunctionDeclaration,
  Identifier,
  MemberExpression,
  Node,
  OptionalMemberExpression,
  VariableDeclarator,
} from '@babel/types';
import * as t from '@babel/types';
import { handleSelectorArgument } from './shared';

/**
 * 处理 store.useSnapshot() 的变量声明
 * 示例: const state = store.useSnapshot()
 * 将会转换为:
 * function selector(state) { return { _prop: state.a.b } }
 * const state = store.useShallowSnapshot(selector)
 */
export function handleIdentifierSnapshot(path: NodePath<VariableDeclarator>) {
  if (handleSnapshotMemberInitializer(path)) {
    return;
  }

  const { id, init } = path.node;

  // 预检查：确保是 useSnapshot 调用 且变量是标识符
  if (!t.isIdentifier(id)) {
    return;
  }
  const snapshotCall = getUseSnapshotCall(init);
  if (!snapshotCall) {
    return;
  }

  // 如果已经有 selector 参数，则需要检查返回值类型
  // 如果返回值是对象类型，则转换为 useShallowSnapshot
  if (snapshotCall.call.arguments.length > 0) {
    if (handleSelectorArgument(snapshotCall.call)) {
      snapshotCall.callee.property.name = 'useShallowSnapshot';
    }
    return;
  }

  // 初始化成员访问器数组和访问器映射
  // memberAccessors 用于存储所有的成员访问表达式
  // accessorMap 用于缓存已处理过的访问路径，避免重复创建
  const memberAccessors: MemberAccessor[] = [];
  const accessorMap = new Map<string, string>();
  {
    // 获取变量的绑定信息，用于查找所有引用
    const binding = path.scope.getOwnBinding(id.name);
    if (!binding?.constant) return;

    // 存储所有有效的成员表达式访问
    const arr: ValidMemberExpressionMatch[] = [];

    // 第一次遍历：收集所有有效的成员表达式
    binding?.referencePaths.forEach((refPath) => {
      const { memberExprStart, nodePath, accessKey } = findMemberExpression(
        refPath,
        path,
      );
      if (memberExprStart && nodePath && accessKey) {
        arr.push({ memberExprStart, nodePath, accessKey });
      }
    });

    // 如果存在无效的成员表达式访问，则不进行转换
    if (!arr.length || arr.length !== binding?.referencePaths.length) {
      return;
    }

    // 第二次遍历：处理每个成员表达式
    // 1. 为每个唯一的访问路径生成标识符
    // 2. 收集成员访问器信息
    // 3. 替换原始表达式为新的访问方式
    arr.forEach((item) => {
      const { memberExprStart, nodePath, accessKey } = item;
      let key = accessorMap.get(accessKey);
      if (!key) {
        // 使用访问路径作为属性名，如 'a', 'c.name'
        key = accessKey.slice(1);
        accessorMap.set(accessKey, key);
        memberAccessors.push({
          node: t.cloneDeepWithoutLoc(
            memberExprStart,
          ) as MemberAccessor['node'],
          key,
        });
      }

      // 替换原始的成员表达式为新的访问方式
      const isComputed = key.includes('.');
      nodePath.replaceWith(
        t.memberExpression(
          t.cloneWithoutLoc(id),
          isComputed ? t.stringLiteral(key) : t.identifier(key),
          isComputed,
        ),
      );
    });

    if (!memberAccessors.length) {
      return;
    }
  }

  // 生成选择器函数
  // 创建一个新的函数，返回包含所有访问路径的对象
  const selectorName = path.scope.generateUidIdentifier('selector_');
  const selector = t.functionDeclaration(
    selectorName,
    [t.identifier(id.name)],
    t.blockStatement([
      t.returnStatement(
        t.objectExpression(
          memberAccessors.map((accessor) => {
            const isComputed = accessor.key.includes('.');
            const propKey = isComputed
              ? t.stringLiteral(accessor.key)
              : t.identifier(accessor.key);
            return t.objectProperty(propKey, accessor.node);
          }),
        ),
      ),
    ]),
  );

  insertSelector(path, selector);

  // 修改原始调用为 useShallowSnapshot
  snapshotCall.callee.property.name = 'useShallowSnapshot';
  snapshotCall.call.arguments = [selectorName];
}

type MemberAccessor = {
  node: MemberExpression | OptionalMemberExpression;
  key: string;
};

type MemberExpressionResult = {
  memberExprStart: MemberAccessor['node'] | undefined;
  nodePath: NodePath | null;
  accessKey: string;
};

type ValidMemberExpressionMatch = {
  memberExprStart: MemberAccessor['node'];
  nodePath: NodePath;
  accessKey: string;
};

type SnapshotCallee =
  | (MemberExpression & { property: Identifier })
  | (OptionalMemberExpression & { property: Identifier });

type SnapshotCall = {
  call: CallExpression;
  callee: SnapshotCallee;
};

function handleSnapshotMemberInitializer(path: NodePath<VariableDeclarator>) {
  const { id, init } = path.node;
  if (!t.isIdentifier(id)) {
    return false;
  }
  if (!t.isMemberExpression(init) && !t.isOptionalMemberExpression(init)) {
    return false;
  }
  if (
    init.computed ||
    !t.isIdentifier(init.property) ||
    init.property.name === '__proto__'
  ) {
    return false;
  }
  const snapshotCall = getUseSnapshotCall(init.object);
  if (!snapshotCall) {
    return false;
  }
  if (snapshotCall.call.arguments.length > 0) {
    return false;
  }

  const selectorName = path.scope.generateUidIdentifier('selector_');
  const selectorParam = t.identifier('state');
  const selector = t.functionDeclaration(
    selectorName,
    [selectorParam],
    t.blockStatement([
      t.returnStatement(
        t.objectExpression([
          t.objectProperty(
            t.identifier(init.property.name),
            t.memberExpression(
              t.cloneWithoutLoc(selectorParam),
              t.identifier(init.property.name),
            ),
          ),
        ]),
      ),
    ]),
  );

  insertSelector(path, selector);
  snapshotCall.callee.property.name = 'useShallowSnapshot';
  snapshotCall.call.arguments = [selectorName];
  return true;
}

function getUseSnapshotCall(
  node: Node | null | undefined,
): SnapshotCall | null {
  if (!t.isCallExpression(node)) {
    return null;
  }
  const { callee } = node;
  if (!t.isMemberExpression(callee) && !t.isOptionalMemberExpression(callee)) {
    return null;
  }
  if (
    callee.computed ||
    !t.isIdentifier(callee.property) ||
    callee.property.name !== 'useSnapshot'
  ) {
    return null;
  }
  return { call: node, callee: callee as SnapshotCallee };
}

function insertSelector(
  path: NodePath<VariableDeclarator>,
  selector: FunctionDeclaration,
) {
  // 将 selector 函数提升到组件外部，使其更持久化
  const funcParent =
    path.findParent(
      (p) =>
        p.isFunctionDeclaration() ||
        p.isFunctionExpression() ||
        p.isArrowFunctionExpression(),
    ) ?? path.parentPath;
  if (!funcParent) {
    return;
  }

  let insertTarget: NodePath | null = funcParent;
  while (insertTarget && !insertTarget.isStatement()) {
    insertTarget = insertTarget.parentPath;
  }
  (insertTarget ?? funcParent).insertBefore(selector);
}

/**
 * 查找成员表达式链
 * 例如: a.b.c 会找到最后一个成员表达式 a.b.c
 *
 * @param path - 当前节点路径
 * @returns {
 *   memberExprStart - 成员表达式的起始节点
 *   nodePath - 当前节点路径
 *   accessKey - 完整的访问路径字符串
 * }
 */
function findMemberExpression(
  path: NodePath,
  declaration: NodePath,
): MemberExpressionResult {
  let current: NodePath | null = path;
  let memberExprStart: MemberAccessor['node'] | undefined;
  let accessKey = '';
  const declarationFunction = declaration.getFunctionParent();
  // Accesses in a branch or deferred callback must not be eagerly evaluated
  // by a hoisted selector. Select the first property and leave the rest of
  // the expression in its original control-flow context.
  let guarded = path.getFunctionParent() !== declarationFunction;
  for (
    let ancestor = path.parentPath;
    ancestor && ancestor !== declarationFunction;
    ancestor = ancestor.parentPath
  ) {
    if (
      ancestor.isLogicalExpression() ||
      ancestor.isConditionalExpression() ||
      ancestor.isIfStatement() ||
      ancestor.isSwitchStatement() ||
      ancestor.isTryStatement() ||
      ancestor.isLoop()
    )
      guarded = true;
  }

  while (current?.parentPath) {
    const parent: NodePath = current.parentPath;
    const node = parent.node;

    if (
      (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) &&
      node.object === current.node &&
      !node.computed &&
      t.isIdentifier(node.property) &&
      node.property.name !== '__proto__'
    ) {
      // 如果该成员表达式是 CallExpression 的 callee，说明是方法调用，停止收集
      const grandParent = parent.parentPath;
      if (
        grandParent &&
        (t.isCallExpression(grandParent.node) ||
          t.isOptionalCallExpression(grandParent.node) ||
          t.isTaggedTemplateExpression(grandParent.node)) &&
        ('callee' in grandParent.node
          ? grandParent.node.callee === node
          : grandParent.node.tag === node)
      ) {
        break;
      }
      memberExprStart = node;
      current = parent;
      accessKey += '.' + node.property.name;
      if (guarded) break;
    } else {
      break; // 如果不是成员表达式，立即停止向上查找
    }
  }

  // A write (including a nested property write) must still target the
  // original snapshot; replacing the lvalue with a selector result is unsafe.
  let access = current;
  while (
    access?.parentPath &&
    (access.parentPath.isMemberExpression() ||
      access.parentPath.isOptionalMemberExpression())
  )
    access = access.parentPath;
  const parent = access?.parentPath;
  if (
    parent &&
    ((parent.isAssignmentExpression() && parent.node.left === access?.node) ||
      parent.isUpdateExpression() ||
      parent.isUnaryExpression({ operator: 'delete' }))
  ) {
    return { memberExprStart: undefined, nodePath: null, accessKey: '' };
  }
  return { memberExprStart, nodePath: current, accessKey };
}
