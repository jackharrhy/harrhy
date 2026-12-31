import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    printWidth: 80,
    sortPackageJson: false,
    ignorePatterns: [
      ".agents/**",
      "groma/**",
      "legacy/**",
      "package-lock.json",
      "apps/hub/src/client/mug/pico-cad-viewer.js",
      "**/.cloudflare/**",
      // sops-encrypted secrets: written by sops, never by the formatter.
      "**/*.enc.yaml",
      // 4orm's service worker, manifest and stylesheet, served as-is.
      "apps/hub/public/fourm/static/**",
    ],
  },
  lint: {
    plugins: ["typescript", "unicorn", "oxc"],
    categories: { correctness: "error", suspicious: "error" },
    options: { denyWarnings: true, typeAware: true },
    rules: {
      "eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "typescript/consistent-return": "off",
      "typescript/no-base-to-string": "off",
      "typescript/no-floating-promises": "off",
      "typescript/no-unnecessary-type-parameters": "off",
      "typescript/no-unnecessary-type-assertion": "off",
      "typescript/no-unsafe-type-assertion": "off",
      "typescript/unbound-method": "off",
      "eslint/no-underscore-dangle": [
        "error",
        {
          allow: [
            "_meta",
            "enum_",
            "null_",
            "_initialize",
            "__DISPLAY_CART__",
            "__fbStitchDebug",
            "__fbFailNextPrepare",
            "_cmEditors",
          ],
        },
      ],
    },
    overrides: [
      // Pulumi resource constructors register resources in the current stack.
      {
        files: ["infra/aws/{foundation,mail}/index.ts"],
        rules: { "eslint/no-new": "off" },
      },
      // Worker and MessagePort postMessage have no Window targetOrigin argument.
      {
        files: [
          "computer/hosts/web/src/{audio-worker,audio-worklet,fields,media,host,earshot}.ts",
          "computer/hosts/web/scripts/browser.ts",
          "computer/tools/verify/rack/{limits,edit}.mjs",
        ],
        rules: { "unicorn/require-post-message-target-origin": "off" },
      },
      // These use replaceable, single-owner port handlers cleared on lease loss.
      {
        files: ["computer/hosts/web/src/{host,earshot,media}.ts"],
        rules: { "unicorn/prefer-add-event-listener": "off" },
      },
    ],
    ignorePatterns: [
      "node_modules/**",
      "legacy/**",
      "apps/hub/src/client/mug/pico-cad-viewer.js",
      "apps/hub/dist/**",
      "apps/hub/public/fourm/static/**",
      "**/test-results/**",
      "**/playwright-report/**",
    ],
  },
});
