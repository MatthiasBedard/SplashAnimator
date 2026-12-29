import type TS from 'typescript';

/** The TypeScript compiler, handed in so it is only loaded where scripts are compiled. */
export type Compiler = typeof TS;

/** The names in a file that nothing in the file declares: globals, as far as the file knows. */
export function globalReferences(ts: Compiler, file: TS.SourceFile): Set<TS.Node> {
  const found = new Set<TS.Node>();
  type Scope = Set<string>;
  const bind = (name: TS.BindingName, into: Scope): void => {
    if (ts.isIdentifier(name)) into.add(name.text);
    else for (const e of name.elements) if (ts.isBindingElement(e)) bind(e.name, into);
  };
  /** `var` belongs to the whole function, wherever it stands. */
  const hoist = (node: TS.Node, into: Scope): void => {
    if (ts.isVariableDeclarationList(node) && !(node.flags & ts.NodeFlags.BlockScoped)) for (const d of node.declarations) bind(d.name, into);
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
    ts.forEachChild(node, (child) => hoist(child, into));
  };
  const declare = (statements: readonly TS.Node[], into: Scope): void => {
    for (const s of statements) {
      if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) bind(d.name, into);
      else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isEnumDeclaration(s) || ts.isModuleDeclaration(s) || ts.isImportEqualsDeclaration(s)) && s.name)
        into.add(s.name.text);
      else if (ts.isImportDeclaration(s) && s.importClause) {
        const { name, namedBindings } = s.importClause;
        if (name) into.add(name.text);
        if (namedBindings && ts.isNamespaceImport(namedBindings)) into.add(namedBindings.name.text);
        else if (namedBindings) for (const e of (namedBindings as TS.NamedImports).elements) into.add(e.name.text);
      }
    }
  };
  function walk(node: TS.Node, scopes: readonly Scope[]): void {
    if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return;
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isIdentifier(node)) {
      if (!scopes.some((s) => s.has(node.text)) && refers(node)) found.add(node);
      return;
    }
    let inner = scopes;
    const open = (): Scope => {
      const scope: Scope = new Set();
      inner = [...inner, scope];
      return scope;
    };
    if (ts.isFunctionLike(node)) {
      const scope = open();
      scope.add('arguments');
      if (ts.isFunctionExpression(node) && node.name) scope.add(node.name.text);
      for (const p of node.parameters) bind(p.name, scope);
      const { body } = node as TS.FunctionLikeDeclaration;
      if (body) {
        hoist(body, scope);
        if (ts.isBlock(body)) declare(body.statements, scope);
      }
    } else if (ts.isClassLike(node)) {
      if (node.name) open().add(node.name.text);
    } else if (ts.isBlock(node) || ts.isModuleBlock(node) || ts.isSourceFile(node)) {
      const scope = open();
      declare(node.statements, scope);
      if (ts.isSourceFile(node)) hoist(node, scope);
    } else if (ts.isCaseBlock(node)) declare(node.clauses.flatMap((c) => [...c.statements]), open());
    else if ((ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) && node.initializer && ts.isVariableDeclarationList(node.initializer)) {
      const scope = open();
      for (const d of node.initializer.declarations) bind(d.name, scope);
    } else if (ts.isCatchClause(node) && node.variableDeclaration) bind(node.variableDeclaration.name, open());
    else if (ts.isEnumDeclaration(node)) {
      const scope = open();
      for (const m of node.members) if (ts.isIdentifier(m.name)) scope.add(m.name.text);
    }
    ts.forEachChild(node, (child) => walk(child, inner));
  }
  /** Does this name stand for a value, rather than label a property or a declaration? */
  function refers(node: TS.Identifier): boolean {
    const p = node.parent;
    if (!p) return false;
    if (ts.isPropertyAccessExpression(p)) return p.expression === node;
    if (ts.isQualifiedName(p) || ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p) || ts.isMetaProperty(p)) return false;
    if (ts.isPropertyAssignment(p)) return p.initializer === node;
    if (ts.isBindingElement(p)) return p.initializer === node;
    if (ts.isShorthandPropertyAssignment(p)) return true;
    if (ts.isExportAssignment(p) || ts.isExpressionWithTypeArguments(p)) return true;
    if (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isPropertyDeclaration(p) || ts.isEnumMember(p)) return p.initializer === node;
    if (ts.isMethodDeclaration(p) || ts.isGetAccessor(p) || ts.isSetAccessor(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) ||
      ts.isClassLike(p) || ts.isEnumDeclaration(p) || ts.isModuleDeclaration(p) || ts.isPropertySignature(p) || ts.isTypeParameterDeclaration(p)) return false;
    return true;
  }
  walk(file, []);
  return found;
}

/** Does a function wait at its own level, not only inside functions in it? */
export function isTopLevelAwait(ts: Compiler, body: TS.FunctionDeclaration): boolean {
  let found = false;
  const visit = (node: TS.Node): void => {
    if (found || ts.isFunctionLike(node) || ts.isClassLike(node)) return;
    if (ts.isAwaitExpression(node) || (ts.isForOfStatement(node) && node.awaitModifier)) found = true;
    else ts.forEachChild(node, visit);
  };
  if (body.body) ts.forEachChild(body.body, visit);
  return found;
}
