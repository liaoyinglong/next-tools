import { defineConfig } from '@dune2/cli';

export default defineConfig({
  api: [
    {
      swaggerJSONPath: './swagger.json',
      output: './generated',
      codeFormatterCmd: 'oxfmt --no-ignore',
    },
  ],
});
