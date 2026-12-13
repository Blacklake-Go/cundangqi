import tseslint from "typescript-eslint";
export default [
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/.next/**",
      "**/.turbo/**",
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.mjs", "**/*.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    files: ["apps/miniprogram/**/*.{ts,tsx}", "packages/mini-ui/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            "@cundangqi/admin-*",
            "@cundangqi/api-client/admin",
            "**/apps/admin/**",
          ],
        },
      ],
    },
  },
];
