import stylelint from "stylelint";
import { COMMENT_MESSAGE, cssComments } from "./scripts/lib/comments.mjs";

const NO_COMMENTS = "learntube/no-comments";
const ENDS_IN_BARE_IS = /(?:^|[\s>+~])\s*:(?:is|where)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*$/;
const ENDS_IN_BARE_IS_MESSAGE =
  "A selector that ends in a bare :is() or :where() is tried on every element of the page. Write its alternatives as a selector list (UPDATE.md, Performance).";

const noComments = stylelint.createPlugin(NO_COMMENTS, (enabled) => (root, result) => {
  if (!stylelint.utils.validateOptions(result, NO_COMMENTS, { actual: enabled, possible: [true] })) return;
  for (const comment of cssComments(root.source.input.css)) {
    stylelint.utils.report({
      ruleName: NO_COMMENTS,
      result,
      node: root,
      index: comment.start,
      endIndex: comment.end,
      message: COMMENT_MESSAGE,
    });
  }
});

export default {
  plugins: [noComments],
  ignoreDisables: true,
  rules: {
    [NO_COMMENTS]: true,
    "annotation-no-unknown": true,
    "at-rule-no-unknown": true,
    "block-no-empty": true,
    "color-no-invalid-hex": true,
    "comment-no-empty": true,
    "custom-property-no-missing-var-function": true,
    "declaration-block-no-duplicate-custom-properties": true,
    "declaration-block-no-duplicate-properties": [
      true,
      { ignore: ["consecutive-duplicates-with-different-values"] },
    ],
    "declaration-block-no-shorthand-property-overrides": true,
    "declaration-property-value-no-unknown": true,
    "font-family-no-duplicate-names": true,
    "function-calc-no-unspaced-operator": true,
    "function-no-unknown": true,
    "keyframe-block-no-duplicate-selectors": true,
    "keyframe-declaration-no-important": true,
    "media-feature-name-no-unknown": true,
    "media-query-no-invalid": true,
    "named-grid-areas-no-invalid": true,
    "no-invalid-double-slash-comments": true,
    "no-irregular-whitespace": true,
    "property-no-unknown": true,
    "selector-anb-no-unmatchable": true,
    "selector-pseudo-class-no-unknown": true,
    "selector-pseudo-element-no-unknown": true,
    "selector-type-no-unknown": [true, { ignore: ["custom-elements"] }],
    "string-no-newline": true,
    "unit-no-unknown": true,

    "at-rule-disallowed-list": ["import"],
    "selector-disallowed-list": [
      [ENDS_IN_BARE_IS],
      { splitList: true, message: ENDS_IN_BARE_IS_MESSAGE },
    ],
    "function-url-no-scheme-relative": true,
    "function-url-scheme-allowed-list": ["data"],
  },
};
