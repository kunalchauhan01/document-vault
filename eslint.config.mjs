import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    // Generated code and migrations are not hand-maintained, so linting them is noise.
    ignores: ["node_modules/**", "dist/**", "src/generated/**", "prisma/migrations/**"],
  },
  js.configs.recommended,
  // Type-aware linting: the rules that actually catch bugs (floating promises,
  // unsafe `any` flowing out of untyped libraries) all need type information.
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["eslint.config.mjs"] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // The assignment asks for strict TypeScript with no `any`; make it a lint error
      // as well as a type error so it cannot creep in via casts.
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "@typescript-eslint/no-floating-promises": "error",
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-console": ["warn", { allow: ["warn", "error", "info"] }],
    },
  },
);
