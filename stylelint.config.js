// One rule, on purpose: the design system's headline constraint is "never a
// hardcoded color — always a token" (AGENTS.md), and this is its CI teeth.
// Formatting is prettier's job and everything else is convention, so no
// standard-config preset is pulled in. tokens.css and the Lanternfall decade theme
// stylesheets are the two places raw colors are *defined*, so both are exempt.
export default {
  // The only thing keeping the token-defining stylesheets out. `lint:css` now
  // globs `packages/*-plugin/src/**/*.css`, because every feature folder in
  // a plugin package ships its own CSS Modules — the glob can no longer be aimed
  // around the decade stylesheets the way it was when all plugin CSS sat in one
  // `ui/` directory. lint-staged hands stylelint whatever .css file was
  // committed regardless, so this list would be needed either way.
  ignoreFiles: [
    "**/node_modules/**",
    "**/dist/**",
    "packages/ui/src/tokens/tokens.css",
    "packages/*-plugin/src/presentation/themes/assets/**",
  ],
  rules: {
    // The type scale's teeth. Every font-size is a --fs-* token, with four
    // kinds of exception, each of which is a real constraint rather than a
    // preference:
    //   - `16px`, the iOS no-zoom floor on field components. It must be an
    //     absolute px (see fieldFontSize.test.ts and tokens.css) — a rem
    //     would shrink with a reduced root and bring the zoom back.
    //   - `inherit`, which is a relationship, not a size.
    //   - `em`, which sizes against the parent on purpose (badge padding
    //     text, a tier chip inside a row that sets its own size).
    //   - `calc()`/`clamp()`, sizes derived from another dimension (an
    //     avatar's initials) or fluid across the viewport (the hero).
    // Anything else is a size somebody eyeballed; two survive in TrayClock
    // with the reason written beside them.
    "declaration-property-value-allowed-list": [
      {
        "font-size": [
          "/^var\\(--fs-/",
          "inherit",
          "16px",
          // Anchored on a bare number: "/em$/" also matched "rem", so any
          // raw rem literal slipped past the whole rule.
          "/^-?[\\d.]+em$/",
          "/^calc\\(/",
          "/^clamp\\(/",
        ],
        // The shorthand carries a size too, and the rule above never saw it:
        // `font: 600 11px/1 var(--mono)` passed for as long as only
        // `font-size` was checked. Same scale, same reasons; `1rem` is the
        // body's own base size in index.css.
        font: ["inherit", "/var\\(--fs-/", "/(^|\\s)1rem\\s*\\//"],
      },
      {
        message:
          "font-size must use a --fs-* token from the type scale (see AGENTS.md).",
      },
    ],
    "declaration-property-value-disallowed-list": [
      {
        "/color|background|border|fill|stroke|box-shadow|outline/": [
          "/#[0-9a-fA-F]{3,8}/",
          "/\\brgba?\\(/",
          "/\\bhsla?\\(/",
        ],
      },
      {
        message:
          "Raw colors are banned outside tokens.css — use a var(--token) (see AGENTS.md).",
      },
    ],
  },
};
