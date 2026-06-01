module.exports = {
  root: true,
  env: { node: true, es2022: true, jest: true },
  extends: [
    'eslint:recommended',
    'prettier', // disables ESLint rules that conflict with Prettier
  ],
  parserOptions: { ecmaVersion: 'latest', sourceType: 'commonjs' },
  rules: {
    'no-console': ['warn', { allow: ['error', 'warn'] }], // allow console.error/warn, flag console.log
    'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    'no-undef': 'error',
    'eqeqeq': ['error', 'always'],
  },
};
