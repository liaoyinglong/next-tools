#!/usr/bin/env node
import { version } from '../package.json';
import { cli } from './shared';

//#region api 相关
cli
  .command('generateApi', '生成 api 文件')
  .example('dune generateApi --all')
  .option('--all', 'Generate all enabled API configs without prompting')
  .option('--config <path>', 'Path to a config file')
  .option('--only <output>', 'Select one enabled API config by output path')
  .option('--dry-run', 'Preview changes without modifying output')
  .option('--check', 'Fail if generated output differs')
  .action(async (options) => {
    const { generateApi } = await import('./commands/generateApi');
    const result = await generateApi(options);
    if (result.failed) process.exitCode = 1;
  });
//#endregion

cli
  .command('init', '初始化配置文件')
  .example('dune init')
  .action(async () => {
    const { initConfig } = await import('./commands/initConfig');
    await initConfig();
  });

cli
  .command('interactive', '交互式操作')
  .example('dune interactive')
  .alias('i')
  .action(async (args) => {
    const { interactive } = await import('./commands/interactive');
    await interactive(args);
  });

// make default command run interactive
cli.command('').action(async (args) => {
  const { interactive } = await import('./commands/interactive');
  await interactive(args);
});

cli.version(version);
cli.help();

(async () => {
  try {
    // Parse CLI args without running the command
    cli.parse(process.argv, { run: false });
    // Run the command yourself
    // You only need `await` when your command action returns a Promise
    await cli.runMatchedCommand();
  } catch (error) {
    console.error(
      error instanceof Error ? (error.stack ?? error.message) : error,
    );
    process.exit(1);
  }
})();
