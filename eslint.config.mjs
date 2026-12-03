import js from "@eslint/js";
import globals from "globals";

const POLICY = "See PRIVACY.md. If this is intended, update PRIVACY.md and this rule in the same pull request.";

const OTHER_HOST = String.raw`https?:\/\/(?!www\.youtube\.com(?:[\/?#]|$)|www\.w3\.org\/)`;

export default [
  { ignores: ["dist/", "build/", "tmp/", "personal_artifacts/", ".claude/"] },

  js.configs.recommended,

  {
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }],
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },

  {
    files: ["*.js"],
    languageOptions: {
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

  {
    files: ["**/*.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: globals.node,
    },
  },
  {
    files: ["scripts/smoke.mjs"],
    languageOptions: { globals: { ...globals.node, document: "readonly", chrome: "readonly" } },
  },
];
