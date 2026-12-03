import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    printWidth: 80,
    sortPackageJson: false,
    ignorePatterns: [
      ".agents/**",
      "legacy/**",
      "package-lock.json",
      "apps/auth/public/style.css",
      "apps/hub/src/client/mug/pico-cad-viewer.js",
      "**/.cloudflare/**",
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
          allow: ["_meta", "enum_", "null_"],
        },
      ],
    },
    ignorePatterns: [
      "node_modules/**",
      "legacy/**",
      "apps/hub/src/client/mug/pico-cad-viewer.js",
      "apps/hub/dist/**",
      "**/test-results/**",
      "**/playwright-report/**",
    ],
  },
});
