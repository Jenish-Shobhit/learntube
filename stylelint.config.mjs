// Correctness rules only: no formatting or ordering opinions. Most of
// LearnTube is CSS, and CSS fails silently: a misspelled property, an invalid
// value or a stray brace just stops a rule from applying. These catch that.
export default {
  rules: {
    "annotation-no-unknown": true,
    "at-rule-no-unknown": true,
    "block-no-empty": true,
    "color-no-invalid-hex": true,
    "comment-no-empty": true,
    "custom-property-no-missing-var-function": true,
    "declaration-block-no-duplicate-custom-properties": true,
    // A repeated property with a different value is a deliberate fallback.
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
    // YouTube's elements (ytd-*, yt-*) are custom elements.
    "selector-type-no-unknown": [true, { ignore: ["custom-elements"] }],
    "string-no-newline": true,
    "unit-no-unknown": true,

    // PRIVACY.md: no remote code, no host but YouTube. A stylesheet can break
    // that with @import or url(https://...), so only data: URLs are allowed.
    "at-rule-disallowed-list": ["import"],
    "function-url-no-scheme-relative": true,
    "function-url-scheme-allowed-list": ["data"],
  },
};
