import { parse } from "espree";

export const DUPLICATED_FILES = ["popup.js", "content.js"];

export const SHARED_HELPERS = [
  "SETTINGS_KEY",
  "TOPICS_KEY",
  "STARS_KEY",
  "BLOCKED_KEY",
  "SYNC_KEYS",
  "DEFAULT_SETTINGS",
  "LEGACY_FIELD",
  "DEFAULT_TOGGLES",
  "MIRROR_TAG",
  "MIRROR_FROM",
  "MIRROR_BUDGET",
  "ITEM_CAP",
  "SPEED_STEPS",
  "DEFAULT_SPEED_STEP",
  "DEFAULT_SPEED_KEY_DOWN",
  "DEFAULT_SPEED_KEY_UP",
  "jsonBytes",
  "syncBytes",
  "fingerprint",
  "canonJSON",
  "mirrorTag",
  "mirrorIsForeign",
  "isEmptyKind",
  "isBindableKey",
  "speedKeyModifiersOk",
  "isHeldEnter",
  "readSpeedStep",
  "readSpeedKey",
  "hasOwn",
  "blockTime",
  "blockOther",
];

export const ALLOWED_TO_DIFFER = [
  "syncValue",
  "withMirror",
  "syncFailureText",
  "writeSync",
];

function stringLiteralValues(node, values = new Map()) {
  if (!node || typeof node !== "object") return values;
  if (Array.isArray(node)) {
    node.forEach((child) => stringLiteralValues(child, values));
    return values;
  }
  if (node.type === "Literal" && typeof node.value === "string") values.set(node.range[0], node.value);
  for (const key of Object.keys(node)) {
    if (key !== "loc" && key !== "range") stringLiteralValues(node[key], values);
  }
  return values;
}

function declaredName(node) {
  if (node.type === "FunctionDeclaration") return node.id.name;
  if (node.type === "VariableDeclaration" && node.kind === "const" && node.declarations.length === 1) {
    const [declarator] = node.declarations;
    if (declarator.id.type === "Identifier") return declarator.id.name;
  }
  return null;
}

export function topLevelDeclarations(source) {
  const ast = parse(source, { ecmaVersion: "latest", sourceType: "script", tokens: true, loc: true, range: true });
  const strings = stringLiteralValues(ast.body);
  const declarations = new Map();
  for (const node of ast.body) {
    const name = declaredName(node);
    if (!name || declarations.has(name)) continue;
    const tokens = ast.tokens
      .filter((token) => token.range[0] >= node.range[0] && token.range[1] <= node.range[1])
      .map((token) => ({
        text: token.type === "String" ? JSON.stringify(strings.get(token.range[0])) : token.value,
        line: token.loc.start.line,
      }));
    declarations.set(name, {
      kind: node.type === "FunctionDeclaration" ? "function" : "const",
      line: node.loc.start.line,
      tokens,
    });
  }
  return declarations;
}

export function firstDivergence(a, b) {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    if (a[i].text !== b[i].text) return { a: a[i], b: b[i] };
  }
  if (a.length === b.length) return null;
  return { a: a[length] || null, b: b[length] || null };
}

const describeToken = (file, token) => (token ? `${file}:${token.line} has \`${token.text}\`` : `${file} ends`);

export function duplicatedHelperProblems(sources) {
  const problems = [];
  const [first, second] = DUPLICATED_FILES;
  const listFile = "scripts/lib/duplicated-helpers.mjs";
  const declared = {};
  for (const file of DUPLICATED_FILES) {
    try {
      declared[file] = topLevelDeclarations(sources[file]);
    } catch (e) {
      problems.push({ message: `${file} could not be parsed to compare the duplicated helpers: ${e.message}`, file });
    }
  }
  if (problems.length) return problems;

  const sameness = (name) => {
    const a = declared[first].get(name);
    const b = declared[second].get(name);
    return { a, b, divergence: a && b ? firstDivergence(a.tokens, b.tokens) : null };
  };

  for (const name of SHARED_HELPERS) {
    const { a, b, divergence } = sameness(name);
    for (const [file, found] of [[first, a], [second, b]]) {
      if (!found) {
        problems.push({
          message: `${name} is on the shared list (${listFile}) but ${file} has no top-level function or const named ${name}. Restore it, or remove it from the list if it was deleted on purpose.`,
          file,
        });
      }
    }
    if (a && b && divergence) {
      problems.push({
        message: `${name} must be identical in ${first} and ${second} (UPDATE.md, step 1), but the copies differ: ${first}:${a.line} and ${second}:${b.line}. First difference: ${describeToken(first, divergence.a)}, ${describeToken(second, divergence.b)}.`,
        file: first,
        line: a.line,
      });
    }
  }

  for (const name of ALLOWED_TO_DIFFER) {
    const { a, b } = sameness(name);
    if (!a || !b) {
      problems.push({
        message: `${name} is on the allowed-to-differ list (${listFile}) but is not a top-level function or const in both ${first} and ${second}. Remove the stale entry.`,
        file: listFile,
      });
    } else if (!firstDivergence(a.tokens, b.tokens)) {
      problems.push({
        message: `${name} is on the allowed-to-differ list (${listFile}) but its copies in ${first}:${a.line} and ${second}:${b.line} are identical. Move it to the shared list.`,
        file: listFile,
      });
    }
  }

  const listed = new Set([...SHARED_HELPERS, ...ALLOWED_TO_DIFFER]);
  for (const [name, a] of declared[first]) {
    const b = declared[second].get(name);
    if (!b || listed.has(name)) continue;
    const divergence = firstDivergence(a.tokens, b.tokens);
    if (divergence) {
      problems.push({
        message: `${name} is a ${a.kind} in both ${first}:${a.line} and ${second}:${b.line} and the two differ (${describeToken(first, divergence.a)}, ${describeToken(second, divergence.b)}). If the copies must stay identical, make them so and add ${name} to SHARED_HELPERS in ${listFile}; if they are meant to differ, add it to ALLOWED_TO_DIFFER there.`,
        file: first,
        line: a.line,
      });
    } else {
      problems.push({
        message: `${name} is a ${a.kind} duplicated identically in ${first}:${a.line} and ${second}:${b.line} but is not on the shared list. Add ${name} to SHARED_HELPERS in ${listFile} so the two copies cannot drift apart.`,
        file: first,
        line: a.line,
      });
    }
  }
  return problems;
}
