import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import ts from "typescript";
import { CODE_FILE, VITEST_FILE } from "./unit-files.ts";

/** A path piece known only when the test runs, such as a file name read from a list or a parsed file. */
export const HOLE = "\u0000";

/** The module an import names, resolved only when a path is followed into it. */
type Source = { specifier: string; from: string; file?: string | null };

type Binding =
  | { kind: "const"; init: ts.Expression }
  | { kind: "import"; source: Source; name: string }
  | { kind: "namespace"; source: Source }
  | { kind: "local"; name: string }
  /** A package's name, such as `join` from `node:path`: the only path functions folded. */
  | { kind: "outside" }
  | { kind: "unknown" };

type Module = {
  file: string;
  source: ts.SourceFile;
  /** The names each scope binds, keyed by the node that scopes them. */
  scopes: Map<ts.Node, Map<string, Binding>>;
  exports: Map<string, Binding>;
  stars: Source[];
  /** Names some scope binds to a constant or a project import: only these can name a path. */
  named: Set<string>;
};

type Located = { node: ts.Expression; module: Module };

type Resolve = (specifier: string, from: string) => string | undefined;

// Constants that refer to one another in a cycle, or a long chain of re-exports, stop here.
const MAX_DEPTH = 16;

function unwrap(node: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isTypeAssertionExpression(node)
  )
    node = node.expression;
  return node;
}

function calleeName(node: ts.CallExpression): string {
  const callee = node.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return "";
}

/** The leftmost name of `a.b.c`, or undefined when it starts with anything else. */
function headName(node: ts.Expression): ts.Identifier | undefined {
  while (ts.isPropertyAccessExpression(node)) node = unwrap(node.expression);
  return ts.isIdentifier(node) ? node : undefined;
}

function isImportMeta(node: ts.Expression): boolean {
  return ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword;
}

/**
 * Whether a value could stand here as a path: not a function being called, a
 * class being built, a type or a tag. Imported functions fill most of a test's
 * names, and following each to its module would cost more than the chooser.
 */
function pathPlace(node: ts.Expression): boolean {
  const parent = node.parent;
  if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === node) return false;
  if (ts.isTaggedTemplateExpression(parent) && parent.tag === node) return false;
  // `a.b` is read as a whole where it stands; `a` alone is no path there.
  if (ts.isPropertyAccessExpression(parent) && parent.expression === node) return false;
  return !(
    ts.isTypeReferenceNode(parent) ||
    ts.isTypeQueryNode(parent) ||
    ts.isQualifiedName(parent) ||
    ts.isExpressionWithTypeArguments(parent) ||
    ts.isJsxOpeningLikeElement(parent) ||
    ts.isJsxClosingElement(parent)
  );
}

/**
 * Folds the paths a test computes from constants: a string constant, a constant
 * object's property, a template or `join`/`resolve` over them, and the file's own
 * folder (`__dirname`, `import.meta.dirname`, `fileURLToPath(new URL(".",
 * import.meta.url))`), followed through the test's own constants and the constants
 * project modules export to it. What only the running test knows becomes `HOLE`.
 *
 * It never runs a test or a module, and it never folds a `let`, a parameter, a
 * function's result or an array element.
 */
function pathFolder(root: string, target: Resolve, isLocal: (specifier: string) => boolean) {
  const modules = new Map<string, Module | null>();
  const exportsFound = new Map<string, Located | undefined>();

  const fileOf = (source: Source): string | undefined => {
    if (source.file === undefined) {
      const file = target(source.specifier, source.from);
      source.file = file && !file.includes("node_modules/") ? file : null;
    }
    return source.file ?? undefined;
  };

  /**
   * The names a module binds. A test's every scope counts, since a test case keeps
   * its own constants; an imported module's top level is enough, since the
   * constant it exports reads only top-level names.
   */
  const parse = (file: string, source: ts.SourceFile, whole: boolean): Module => {
    const module: Module = {
      file,
      source,
      scopes: new Map(),
      exports: new Map(),
      stars: [],
      named: new Set(),
    };
    const absolute = join(root, file);
    const bind = (scope: ts.Node, name: string, binding: Binding) => {
      let names = module.scopes.get(scope);
      if (!names) module.scopes.set(scope, (names = new Map()));
      names.set(name, binding);
      if (binding.kind !== "unknown" && binding.kind !== "outside") module.named.add(name);
    };
    const bindPattern = (scope: ts.Node, name: ts.BindingName) => {
      if (ts.isIdentifier(name)) bind(scope, name.text, { kind: "unknown" });
      else
        for (const element of name.elements)
          if (!ts.isOmittedExpression(element)) bindPattern(scope, element.name);
    };
    /** A project module an import or export names; undefined for a package. */
    const sourceOf = (specifier: ts.Expression | undefined): Source | undefined =>
      specifier && ts.isStringLiteral(specifier) && isLocal(specifier.text)
        ? { specifier: specifier.text, from: absolute }
        : undefined;
    const exported = (node: ts.Node) =>
      ts.canHaveModifiers(node) &&
      (ts.getModifiers(node) ?? []).some((each) => each.kind === ts.SyntaxKind.ExportKeyword);
    const visit = (node: ts.Node): void => {
      if (ts.isVariableDeclarationList(node)) {
        const scope = ts.isVariableStatement(node.parent) ? node.parent.parent : node.parent;
        const constant = (node.flags & ts.NodeFlags.Const) !== 0;
        for (const declaration of node.declarations) {
          if (ts.isIdentifier(declaration.name) && constant && declaration.initializer) {
            const binding: Binding = { kind: "const", init: declaration.initializer };
            bind(scope, declaration.name.text, binding);
            if (ts.isVariableStatement(node.parent) && exported(node.parent) && ts.isSourceFile(scope))
              module.exports.set(declaration.name.text, binding);
          } else bindPattern(scope, declaration.name);
        }
      } else if (ts.isParameter(node)) {
        bindPattern(node.parent, node.name);
      } else if (
        (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) &&
        node.name
      ) {
        bind(node.parent, node.name.text, { kind: "unknown" });
      } else if (ts.isCatchClause(node) && node.variableDeclaration) {
        bindPattern(node, node.variableDeclaration.name);
      } else if (ts.isImportDeclaration(node) && node.importClause) {
        const from = sourceOf(node.moduleSpecifier);
        const clause = node.importClause;
        const otherwise: Binding = from ? { kind: "unknown" } : { kind: "outside" };
        if (clause.name) bind(source, clause.name.text, otherwise);
        const named = clause.namedBindings;
        if (named && ts.isNamespaceImport(named))
          bind(source, named.name.text, from ? { kind: "namespace", source: from } : otherwise);
        else if (named)
          for (const element of named.elements)
            bind(
              source,
              element.name.text,
              from
                ? { kind: "import", source: from, name: (element.propertyName ?? element.name).text }
                : otherwise,
            );
      } else if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
        const from = sourceOf(node.moduleSpecifier);
        const clause = node.exportClause;
        if (!clause) {
          if (from) module.stars.push(from);
        } else if (ts.isNamespaceExport(clause)) {
          if (from) module.exports.set(clause.name.text, { kind: "namespace", source: from });
        } else
          for (const element of clause.elements) {
            const name = (element.propertyName ?? element.name).text;
            module.exports.set(
              element.name.text,
              node.moduleSpecifier
                ? from
                  ? { kind: "import", source: from, name }
                  : { kind: "unknown" }
                : { kind: "local", name },
            );
          }
      }
      if (whole) ts.forEachChild(node, visit);
    };
    if (whole) visit(source);
    else
      for (const statement of source.statements)
        visit(ts.isVariableStatement(statement) ? statement.declarationList : statement);
    return module;
  };

  const texts = new Map<string, string>();
  const text = (file: string): string => {
    let known = texts.get(file);
    if (known === undefined) {
      const absolute = join(root, file);
      known =
        CODE_FILE.test(file) && !VITEST_FILE.test(file) && existsSync(absolute)
          ? readFileSync(absolute, "utf8")
          : "";
      texts.set(file, known);
    }
    return known;
  };

  const exportable = new Map<string, { names: Set<string>; stars: string[] }>();
  /**
   * Whether a module's text, or a module it passes everything on from, could
   * export `name` as a constant: most names a test imports are functions, and
   * parsing every module a test imports costs more than the rest of the chooser.
   */
  const mayExport = (file: string, name: string, depth = 0): boolean => {
    if (depth > MAX_DEPTH) return false;
    let known = exportable.get(file);
    if (!known) {
      const content = text(file);
      const names = new Set<string>();
      for (const [, declared] of content.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)/g)) names.add(declared!);
      for (const [, list] of content.matchAll(/\bexport\s*\{([^}]*)\}/g))
        for (const [word] of list!.matchAll(/[A-Za-z_$][\w$]*/g)) names.add(word);
      const stars: string[] = [];
      for (const [, alias, specifier] of content.matchAll(
        /\bexport\s*\*\s*(?:as\s+([A-Za-z_$][\w$]*)\s*)?from\s*["']([^"']+)["']/g,
      )) {
        if (alias) names.add(alias);
        else {
          const star = fileOf({ specifier: specifier!, from: join(root, file) });
          if (star) stars.push(star);
        }
      }
      known = { names, stars };
      exportable.set(file, known);
    }
    return known.names.has(name) || known.stars.some((star) => mayExport(star, name, depth + 1));
  };

  const load = (file: string): Module | null => {
    const known = modules.get(file);
    if (known !== undefined) return known;
    const content = text(file);
    const module = content
      ? parse(file, ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true), false)
      : null;
    modules.set(file, module);
    return module;
  };

  const lookup = (module: Module, node: ts.Node, name: string): Binding | undefined => {
    for (let scope: ts.Node | undefined = node.parent; scope; scope = scope.parent) {
      const binding = module.scopes.get(scope)?.get(name);
      if (binding) return binding;
    }
    return undefined;
  };

  const fromBinding = (binding: Binding | undefined, module: Module, depth: number): Located | undefined => {
    if (!binding || depth > MAX_DEPTH) return undefined;
    if (binding.kind === "const") return definition(binding.init, module, depth + 1);
    if (binding.kind === "import") {
      const file = fileOf(binding.source);
      return file ? exportDefinition(file, binding.name, depth + 1) : undefined;
    }
    if (binding.kind === "local") {
      const local = module.scopes.get(module.source)?.get(binding.name);
      return local && local.kind !== "local" ? fromBinding(local, module, depth + 1) : undefined;
    }
    return undefined;
  };

  const exportDefinition = (from: string, name: string, depth: number): Located | undefined => {
    if (depth > MAX_DEPTH) return undefined;
    const key = `${from}\0${name}`;
    if (exportsFound.has(key)) return exportsFound.get(key);
    exportsFound.set(key, undefined);
    const module = mayExport(from, name) ? load(from) : null;
    let found: Located | undefined;
    if (module) {
      const binding = module.exports.get(name);
      if (binding) found = fromBinding(binding, module, depth);
      else
        for (const star of module.stars) {
          const file = fileOf(star);
          found = file ? exportDefinition(file, name, depth + 1) : undefined;
          if (found) break;
        }
    }
    exportsFound.set(key, found);
    return found;
  };

  /** The expression a constant name or a constant object's property stands for, in the module that writes it. */
  const definition = (raw: ts.Expression, module: Module, depth: number): Located | undefined => {
    if (depth > MAX_DEPTH) return undefined;
    const node = unwrap(raw);
    if (ts.isIdentifier(node)) {
      if (node.text === "__dirname") return { node, module };
      return fromBinding(lookup(module, node, node.text), module, depth);
    }
    if (ts.isPropertyAccessExpression(node) && !isImportMeta(node.expression)) {
      const object = unwrap(node.expression);
      const property = node.name.text;
      if (ts.isIdentifier(object)) {
        const binding = lookup(module, object, object.text);
        if (binding?.kind === "namespace") {
          const file = fileOf(binding.source);
          return file ? exportDefinition(file, property, depth + 1) : undefined;
        }
      }
      const owner = definition(object, module, depth + 1);
      if (!owner || !ts.isObjectLiteralExpression(owner.node)) return undefined;
      for (const member of owner.node.properties) {
        if (!member.name || ts.isComputedPropertyName(member.name) || member.name.text !== property)
          continue;
        if (ts.isPropertyAssignment(member))
          return definition(member.initializer, owner.module, depth + 1);
        if (ts.isShorthandPropertyAssignment(member))
          return definition(member.name, owner.module, depth + 1);
      }
      return undefined;
    }
    return { node, module };
  };

  /**
   * The path function a call runs: a name imported from a package (`node:path`,
   * `node:url`) or a global such as `process.cwd`. A local `resolve`, such as a
   * promise's, computes no path.
   */
  const pathCall = (node: ts.CallExpression, module: Module): string => {
    const name = calleeName(node);
    if (!["join", "resolve", "dirname", "fileURLToPath", "cwd"].includes(name)) return "";
    const head = headName(node.expression);
    if (!head) return "";
    const binding = lookup(module, head, head.text);
    if (binding && binding.kind !== "outside") return "";
    if (name === "cwd") return head.text === "process" && head !== node.expression ? name : "";
    return head === node.expression || binding?.kind === "outside" || head.text === "path" ? name : "";
  };

  const fold = (raw: ts.Expression, module: Module, depth: number): string | undefined => {
    if (depth > MAX_DEPTH) return undefined;
    const node = unwrap(raw);
    const here = join(root, module.file);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isTemplateExpression(node)) {
      let text = node.head.text;
      for (const span of node.templateSpans)
        text += (fold(span.expression, module, depth + 1) ?? HOLE) + span.literal.text;
      return text;
    }
    if (ts.isIdentifier(node) && node.text === "__dirname") return dirname(here);
    if (ts.isPropertyAccessExpression(node) && isImportMeta(node.expression)) {
      if (node.name.text === "dirname") return dirname(here);
      if (node.name.text === "filename") return here;
      return undefined;
    }
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
      const found = definition(node, module, depth + 1);
      return found && found.node !== node ? fold(found.node, found.module, depth + 1) : undefined;
    }
    if (ts.isCallExpression(node)) {
      const name = pathCall(node, module);
      const parts = () =>
        node.arguments.map((arg) =>
          ts.isSpreadElement(arg) ? HOLE : (fold(arg, module, depth + 1) ?? HOLE),
        );
      if (name === "join") return node.arguments.length ? join(...parts()) : undefined;
      // A test runs with the project as its working folder.
      if (name === "resolve") return resolve(root, ...parts());
      if (name === "cwd") return root;
      if (name === "dirname" && node.arguments.length === 1) {
        const folded = fold(node.arguments[0]!, module, depth + 1);
        return folded === undefined ? undefined : dirname(folded);
      }
      if (name === "fileURLToPath" && node.arguments.length === 1) {
        const url = unwrap(node.arguments[0]!);
        if (ts.isPropertyAccessExpression(url) && isImportMeta(url.expression) && url.name.text === "url")
          return here;
        if (
          ts.isNewExpression(url) &&
          ts.isIdentifier(url.expression) &&
          url.expression.text === "URL" &&
          url.arguments?.length === 2
        ) {
          const [relativePart, base] = url.arguments.map(unwrap);
          const folded = fold(relativePart!, module, depth + 1);
          if (
            folded !== undefined &&
            ts.isPropertyAccessExpression(base!) &&
            isImportMeta(base.expression) &&
            base.name.text === "url"
          )
            return resolve(dirname(here), folded);
        }
      }
    }
    return undefined;
  };

  /** Every project-relative path a test file computes from constants, `HOLE` marking what only the running test knows. */
  return (file: string, source: ts.SourceFile): string[] => {
    const module = parse(file, source, true);
    modules.set(file, module);
    const found = new Set<string>();
    const visit = (node: ts.Node): void => {
      let folded: string | undefined;
      if (ts.isIdentifier(node)) {
        const parent = node.parent;
        // Only a name read as a value; a declaration's or property's own name is no path.
        if (
          module.named.has(node.text) &&
          pathPlace(node) &&
          !(
            (ts.isVariableDeclaration(parent) ||
              ts.isImportSpecifier(parent) ||
              ts.isNamespaceImport(parent) ||
              ts.isPropertyAssignment(parent) ||
              ts.isExportSpecifier(parent)) &&
            parent.name === node
          ) &&
          !(ts.isPropertyAccessExpression(parent) && parent.name === node)
        )
          folded = fold(node, module, 0);
      } else if (ts.isPropertyAccessExpression(node)) {
        const head = headName(node);
        if (head && module.named.has(head.text) && pathPlace(node)) folded = fold(node, module, 0);
      } else if (ts.isTemplateExpression(node)) {
        folded = fold(node, module, 0);
      } else if (ts.isCallExpression(node)) {
        if (["join", "resolve"].includes(pathCall(node, module))) folded = fold(node, module, 0);
      }
      if (folded !== undefined && folded !== HOLE) {
        const path = isAbsolute(folded) ? relative(root, folded) : normalize(folded);
        if (!path.startsWith("..") && !isAbsolute(path)) found.add(path);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return [...found];
  };
}

const folded = new Map<string, { fold: ReturnType<typeof pathFolder>; files: Map<string, string[]> }>();

/**
 * Every path the test file `file` computes from constants, folded once per
 * project folder and process: the files do not change while the chooser runs,
 * and the chooser's own check calls it dozens of times. Imports resolve through
 * the first call's `target`; a module a later change deletes exports nothing to
 * fold anyway.
 */
export function foldedPaths(
  root: string,
  file: string,
  source: ts.SourceFile,
  target: Resolve,
  isLocal: (specifier: string) => boolean,
): readonly string[] {
  let entry = folded.get(root);
  if (!entry) folded.set(root, (entry = { fold: pathFolder(root, target, isLocal), files: new Map() }));
  let paths = entry.files.get(file);
  if (!paths) entry.files.set(file, (paths = entry.fold(file, source)));
  return paths;
}

/**
 * INF-14573's replay over 400 changes on main: a hole matched in a folder of any size added 953
 * picks over 302 changes, through folders such as `scripts/` and `docs/` whose few named files
 * a test reads. At any cap from 3 to 30 files no pick came through a hole; at 50,
 * `.github/workflows/` (49 files) added 40. The phone font and icon folders hold 3 and 2 files.
 * A reader of a wider folder needs a literal path or a row in unit-reach-links.ts.
 */
export const HOLE_FOLDER_CAP = 20;

/**
 * Whether a folded path with holes names `subject`: only a hole in the file name, in a known
 * folder below the project's top that holds at most `HOLE_FOLDER_CAP` files, such as a constant
 * folder joined with a file name from a list. A hole in a folder would reach files the test may
 * never open.
 */
export function holeMatcher(root: string) {
  const counts = new Map<string, number>();
  const filesIn = (folder: string): number => {
    let count = counts.get(folder);
    if (count === undefined) {
      const absolute = join(root, folder);
      // A folder the change removed counts as empty, so a reader of its deleted files is still picked.
      count = existsSync(absolute)
        ? readdirSync(absolute, { withFileTypes: true }).filter((entry) => entry.isFile()).length
        : 0;
      counts.set(folder, count);
    }
    return count;
  };
  return (path: string, subject: string): boolean => {
    const folder = dirname(path);
    const name = basename(path);
    if (folder === "." || folder.includes(HOLE) || !name.includes(HOLE)) return false;
    if (dirname(subject) !== folder || filesIn(folder) > HOLE_FOLDER_CAP) return false;
    const pattern = name
      .split(HOLE)
      .map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[^/]*");
    return new RegExp(`^${pattern}$`).test(basename(subject));
  };
}
