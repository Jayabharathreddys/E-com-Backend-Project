const js = require('@eslint/js');
const prettier = require('eslint-config-prettier');

module.exports = [
    // Apply ESLint recommended rules to all JS files
    {
        files: ['**/*.js'],
        ...js.configs.recommended,
    },
    // Project-specific rules
    {
        files: ['**/*.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'commonjs',
            globals: {
                // Node.js globals
                require: 'readonly',
                module: 'readonly',
                exports: 'readonly',
                __dirname: 'readonly',
                __filename: 'readonly',
                process: 'readonly',
                console: 'readonly',
                Buffer: 'readonly',
                setTimeout: 'readonly',
                clearTimeout: 'readonly',
                setInterval: 'readonly',
                clearInterval: 'readonly',
                URL: 'readonly',
            },
        },
        rules: {
            'no-console': ['warn', { allow: ['error', 'warn', 'log'] }],
            'no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
            eqeqeq: ['error', 'always'],
        },
    },
    // Jest test files — add test globals
    {
        files: ['__tests__/**/*.js', '**/*.test.js'],
        languageOptions: {
            globals: {
                describe: 'readonly',
                it: 'readonly',
                test: 'readonly',
                expect: 'readonly',
                beforeEach: 'readonly',
                afterEach: 'readonly',
                beforeAll: 'readonly',
                afterAll: 'readonly',
                jest: 'readonly',
            },
        },
    },
    // Ignore generated/dependency directories
    {
        ignores: ['node_modules/**', 'coverage/**'],
    },
    // Prettier must be last — disables formatting rules that conflict with Prettier
    prettier,
];
