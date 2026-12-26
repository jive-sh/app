import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { Formatter, Option, pipe } from "effect";
import ts from "typescript";
import resultShapes from "./resultShapes.json";

/**
 * A copy saved by one version is read by the next only if that query still answers in the same shape. The app has only
 * the types of what its queries answer, so this reads each one from the compiler. `UPDATE_SHAPES=1 bun test src/convex`
 * writes the file after a query is added or its answer changes.
 */

const ROOT = new URL("../../../", import.meta.url).pathname;
const SHAPES = new URL("./resultShapes.json", import.meta.url).pathname;

function openProgram() {
  const { config } = ts.readConfigFile(ROOT + "tsconfig.json", ts.sys.readFile);
  const { fileNames, options } = ts.parseJsonConfigFileContent(config, ts.sys, ROOT);
  // A field that may be missing is described as one that may be undefined, whatever the app itself is checked with, so the
  // app's own settings never delete anyone's saved copies.
  return ts.createProgram({ rootNames: fileNames.filter((file) => !file.includes("/e2e/")), options: { ...options, exactOptionalPropertyTypes: false } });
}

/** A tuple's or an array's type refers to the types of its items. */
const isReference = (checker: ts.TypeChecker, type: ts.Type): type is ts.TypeReference => checker.isTupleType(type) || checker.isArrayType(type);

/** A type written out in full, without the names it goes by, so only a change of shape changes it. */
function describe(checker: ts.TypeChecker, type: ts.Type, open: ReadonlyArray<ts.Type> = []): string {
  const depth = open.indexOf(type);
  if (depth >= 0) return `^${open.length - depth}`;
  const inside = [...open, type];
  if (type.isUnion())
    return type.types
      .map((member) => describe(checker, member, inside))
      .sort()
      .join(" | ");
  // By its parts: a document id is a string and a tag, and a string's own methods come from whichever libraries are loaded.
  if (type.isIntersection())
    return type.types
      .map((part) => describe(checker, part, inside))
      .sort()
      .join(" & ");
  if ((type.flags & ts.TypeFlags.Object) === 0) return checker.typeToString(type);
  if (isReference(checker, type)) {
    const items = checker
      .getTypeArguments(type)
      .map((item) => describe(checker, item, inside))
      .join(", ");
    return checker.isTupleType(type) ? `[${items}]` : `Array<${items}>`;
  }
  const fields = checker.getPropertiesOfType(type).map((property) => {
    const optional = (property.flags & ts.SymbolFlags.Optional) !== 0 ? "?" : "";
    return `${property.name}${optional}: ${describe(checker, checker.getTypeOfSymbol(property), inside)}`;
  });
  const entries = checker.getIndexInfosOfType(type).map((info) => `[${describe(checker, info.keyType, inside)}]: ${describe(checker, info.type, inside)}`);
  return `{ ${[...fields.sort(), ...entries].join("; ")} }`;
}

/** Every query the app's source refers to, by its name on its server, with what it answers. */
function readShapes(): Record<string, string> {
  const program = openProgram();
  const checker = program.getTypeChecker();
  const shapes = new Map<string, string>();
  const add = (name: string, reference: ts.Type) => {
    const typeOf = (key: string) => Option.map(Option.fromUndefinedOr(checker.getPropertyOfType(reference, key)), (field) => checker.getTypeOfSymbol(field));
    if (!Option.exists(typeOf("_type"), (kind) => checker.typeToString(kind) === `"query"`)) return;
    Option.map(typeOf("_returnType"), (result) => shapes.set(name, createHash("sha256").update(describe(checker, result)).digest("hex").slice(0, 16)));
  };
  const visit = (node: ts.Node): void => {
    // `api.accounts.me`, from @jive-sh/server-client
    if (ts.isPropertyAccessExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.expression.getText() === "api") {
      add(`${node.expression.name.text}:${node.name.text}`, checker.getTypeAtLocation(node));
    }
    // `makeFunctionReference<"query", …>("workflowView:list")`
    if (ts.isCallExpression(node) && node.expression.getText() === "makeFunctionReference" && Option.isSome(Option.fromUndefinedOr(node.typeArguments))) {
      pipe(
        Option.fromUndefinedOr(node.arguments[0]),
        Option.map((name) => checker.getTypeAtLocation(name)),
        Option.map((name) => {
          if (name.isStringLiteral()) add(name.value, checker.getTypeAtLocation(node));
        }),
      );
    }
    ts.forEachChild(node, visit);
  };
  for (const file of program.getSourceFiles()) if (file.fileName.startsWith(ROOT + "src/") && !/\.test\.tsx?$/.test(file.fileName)) visit(file);
  return Object.fromEntries([...shapes].sort(([left], [right]) => left.localeCompare(right)));
}

test("every query's saved copy is tied to the shape this version reads", async () => {
  const shapes = readShapes();
  if (Option.contains(Option.fromUndefinedOr(process.env["UPDATE_SHAPES"]), "1")) {
    await Bun.write(SHAPES, Formatter.formatJson(shapes, { space: 2 }) + "\n");
    return;
  }
  expect(Object.keys(shapes)).toContain("workflowView:workflow");
  expect<Record<string, string>>(resultShapes).toEqual(shapes);
}, 120_000);
