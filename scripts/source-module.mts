import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";

type Sources = Map<string, string>;
type Dependency = { specifier: string; target: string; typeOnly: boolean; dynamic: boolean };
type Source = { file: string; typeOnly: boolean; imports: Dependency[]; lines: number };

export function sourceFiles(root: string, directories = ["shared", "src", "server"]) {
  const sources: Sources = new Map();
  const excluded = new Set(["game-core.baseline.js", "game-core.fair0.js"].map(name => join(root, "shared", name)));
  function visit(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(file);
        continue;
      }
      if (!/\.[jt]s$/.test(file) || file.endsWith(".d.ts") || excluded.has(file)) continue;
      const id = file.replace(/\.ts$/, ".js");
      if (sources.has(id)) throw new Error(`同名 JS/TS 实现：${sources.get(id)}、${file}`);
      sources.set(id, file);
    }
  }
  for (const directory of directories) visit(join(root, directory));
  return sources;
}

export function parseSource(file: string) {
  return ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
}

export function isTypeModule(file: string) {
  if (!file.endsWith(".types.ts")) return false;
  const valid = parseSource(file).statements.every(statement =>
    ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)
    || (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly)
    || (ts.isExportDeclaration(statement) && statement.isTypeOnly));
  if (!valid) throw new Error(`纯类型模块不能包含运行时语句：${file}`);
  return true;
}

function resolveImport(sources: Sources, file: string, specifier: string) {
  const target = resolve(dirname(file), specifier);
  const id = target.replace(/\.ts$/, ".js");
  if (sources.get(id) === target || sources.has(target)) return id;
  for (const candidate of [`${target}.js`, join(target, "index.js")]) {
    if (sources.has(candidate)) return candidate;
  }
  return target;
}

function importsOf(source: ts.SourceFile, sources: Sources) {
  const imports: Dependency[] = [];
  function add(literal: ts.Node | undefined, typeOnly: boolean, dynamic = false) {
    if (!literal || !ts.isStringLiteralLike(literal) || !/^\.{1,2}\//.test(literal.text)) return;
    const specifier = literal.text;
    const target = resolveImport(sources, source.fileName, specifier);
    imports.push({ specifier, target, typeOnly, dynamic });
  }
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const clause = ts.isImportDeclaration(node) ? node.importClause : node;
      const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
      const elements = bindings && 'elements' in bindings ? bindings.elements : undefined;
      const typeOnly = clause?.isTypeOnly || (!(ts.isImportDeclaration(node) && node.importClause?.name) && elements && elements.length > 0 && elements.every(item => item.isTypeOnly));
      add(node.moduleSpecifier, Boolean(typeOnly));
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node.arguments[0], false, true);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, true);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return imports;
}

export function sourceGraph(root: string) {
  const sources = sourceFiles(root);
  const graph = new Map<string, Source>();
  for (const [id, file] of sources) {
    const source = parseSource(file);
    graph.set(id, { file, typeOnly: isTypeModule(file), imports: importsOf(source, sources), lines: source.text.trimEnd().split("\n").length });
  }
  return graph;
}
