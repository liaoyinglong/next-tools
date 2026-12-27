import { existsSync } from 'node:fs';
import path from 'path';
import { createJiti } from 'jiti';
import { normalizeConfig } from './normalizeConfig';
import { Config } from './types';

export * from './types';

export function defineConfig<T extends Config = Config>(c: T) {
  return c;
}

export const configName = 'dune.config.ts';

export async function getConfig(configPath = configName): Promise<Config> {
  const cwd = process.cwd();

  if (!existsSync(path.resolve(cwd, configPath))) {
    throw new Error(
      `Cannot find config file: ${configPath} in ${cwd}. Run dune init to create one.`,
    );
  }

  // 配置文件存在时，加载错误（如语法错误）应当抛出而不是被吞掉
  const jiti = createJiti(cwd);
  const res = await jiti.import<Config>(path.resolve(cwd, configPath), {
    default: true,
  });

  return normalizeConfig(res);
}
