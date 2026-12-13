import tseslint from 'typescript-eslint'
export default [{ignores:['**/node_modules/**','**/.next/**', '**/.next-e2e/**','**/dist/**','**/next-env.d.ts']},
{files:['**/*.{ts,tsx,mjs}'],languageOptions:{parser:tseslint.parser},plugins:{'@typescript-eslint':tseslint.plugin},rules:{'no-debugger':'error','no-eval':'error','no-duplicate-imports':'error','no-unreachable':'error','@typescript-eslint/no-floating-promises':'off','@typescript-eslint/no-unused-vars':['error',{argsIgnorePattern:'^_',varsIgnorePattern:'^_'}]}},
{files:['apps/{web,mobile,miniprogram}/**/*'],rules:{'no-restricted-imports':['error',{patterns:['@cundangqi/admin*','@cundangqi/api-client/admin','**/apps/admin/**']}]}}]
