import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'android/**/*', 'kotlin-kevin-ia/**/*', 'python-router/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
