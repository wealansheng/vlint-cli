export default {
  // Invoke Node entry points directly: pnpm's Windows shims are not parsed
  // consistently by lint-staged's process runner.
  '*.{js,mjs,cjs,ts}': [
    'node ./node_modules/eslint/bin/eslint.js --fix --max-warnings=0',
    'node ./node_modules/prettier/bin/prettier.cjs --write',
  ],
  '*.{json,jsonc,md,yaml,yml}':
    'node ./node_modules/prettier/bin/prettier.cjs --write',
};
