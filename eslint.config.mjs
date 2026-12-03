import js from "@eslint/js";
import globals from "globals";

// Correctness rules only: no formatting or style opinions. The extension is
// plain scripts with no build step, so a typo'd name or a syntax slip ships
// as-is; these are the checks that would have caught it.

const POLICY = "See PRIVACY.md. If this is intended, update PRIVACY.md and this rule in the same pull request.";

// Hosts the code may name in a string: YouTube itself, and the W3C namespace
// URIs that createElementNS needs (never fetched).
const OTHER_HOST = String.raw`https?:\/\/(?!www\.youtube\.com(?:[\/?#]|$)|www\.w3\.org\/)`;

export default [
  { ignores: ["dist/", "build/", "tmp/", "personal_artifacts/", ".claude/"] },

  js.configs.recommended,

  {
    rules: {
      // `catch (_) {}` is this codebase's "fail quiet" idiom.
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }],
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },

  // The extension's own scripts: classic scripts running in Chrome.
  {
    files: ["*.js"],
    languageOptions: {
      // manifest.json's minimum_chrome_version is 111, which parses ES2022.
      // Newer syntax (a regex `v` flag, `using`, ...) is a SyntaxError there,
      // and a SyntaxError means the whole script never runs.
      ecmaVersion: 2022,
      sourceType: "script",
      globals: { ...globals.browser, chrome: "readonly" },
    },
    rules: {
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
      "no-restricted-globals": [
        "error",
        ...["XMLHttpRequest", "WebSocket", "EventSource", "importScripts"].map((name) => ({
          name,
          message: `LearnTube makes no network requests beyond the one playlist fetch. ${POLICY}`,
        })),
      ],
      "no-restricted-properties": [
        "error",
        { property: "sendBeacon", message: `LearnTube reports nothing to anyone. ${POLICY}` },
        { object: "document", property: "write", message: "Build DOM with createElement and textContent." },
        { object: "chrome", property: "scripting", message: `Running injected code needs a new permission. ${POLICY}` },
      ],
      "no-restricted-syntax": [
        "error",
        {
          // PRIVACY.md documents exactly one request: the same-origin fetch of
          // a tracked playlist's own page.
          selector: "CallExpression[callee.name='fetch']:not([arguments.0.callee.name='playlistUrl'])",
          message: `The only network request LearnTube makes is fetch(playlistUrl(id)). ${POLICY}`,
        },
        {
          selector: "CallExpression[callee.property.name='fetch']",
          message: `The only network request LearnTube makes is fetch(playlistUrl(id)). ${POLICY}`,
        },
        {
          selector: `Literal[value=/${OTHER_HOST}/]`,
          message: `LearnTube contacts no host but www.youtube.com. ${POLICY}`,
        },
        {
          selector: `TemplateElement[value.raw=/${OTHER_HOST}/]`,
          message: `LearnTube contacts no host but www.youtube.com. ${POLICY}`,
        },
        {
          // Titles, channel names and topic names come from the page or the
          // user; as HTML they would run. The code base says "never innerHTML"
          // at every such spot, so hold it to that.
          selector: "AssignmentExpression[left.property.name=/^(innerHTML|outerHTML)$/]",
          message: "Never innerHTML: page and user text goes in with textContent, structure with createElement.",
        },
        {
          selector: "CallExpression[callee.property.name=/^(insertAdjacentHTML|setHTMLUnsafe|createContextualFragment)$/]",
          message: "Never parse strings as HTML: page and user text goes in with textContent, structure with createElement.",
        },
      ],
    },
  },

  // Development scripts and config: Node, ES modules.
  {
    files: ["**/*.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: globals.node,
    },
  },
  {
    // The smoke test passes functions into the browser to run there.
    files: ["scripts/smoke.mjs"],
    languageOptions: { globals: { ...globals.node, document: "readonly", chrome: "readonly" } },
  },
];
