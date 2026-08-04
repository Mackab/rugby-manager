import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Prime rule (code style guide §3): /engine is pure TypeScript with no
    // React and no dependency on /ui. Enforced here, not just by convention.
    files: ['src/engine/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-dom', 'react/*', 'react-dom/*', '**/ui/**'],
              message:
                'Engine code must not depend on React or /ui - see code style guide §3 (engine and UI are separate worlds).',
            },
          ],
        },
      ],
      // Determinism rule (code style guide §5): all randomness must go
      // through the seeded RNG in /engine/rng so simulations are reproducible.
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message: 'Use the seeded RNG from /engine/rng instead of Math.random in the engine.',
        },
      ],
    },
  },
);
