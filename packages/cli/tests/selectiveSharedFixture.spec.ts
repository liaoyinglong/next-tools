import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { format } from 'oxfmt';
import { describe, expect, it } from 'vitest';
import { generatePaths } from '../src/commands/generateApi';
import { parseSwagger } from '../src/commands/generateApi/parseSwagger';
import { apiConfigNormalizer } from '../src/shared/config/normalizeConfig';

const fixture = path.join(import.meta.dirname, 'fixtures/selective-shared');

async function filesUnder(dir: string, root = dir): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await filesUnder(fullPath, root)));
    else files.push(path.relative(root, fullPath));
  }
  return files.sort();
}

describe('selective shared types full generated fixture', () => {
  it('compares each complete output and compiles the generated API types', async () => {
    const tmp = await fs.mkdtemp(
      path.join(os.tmpdir(), 'dune-selective-shared-'),
    );
    try {
      const output = path.join(tmp, 'output');
      const config = apiConfigNormalizer({
        swaggerJSONPath: path.join(fixture, 'input.json'),
        output,
        extractSharedTypes: true,
      });
      expect(await generatePaths(config, await parseSwagger(config))).toEqual({
        hasPaths: true,
        generatedCount: 9,
        skippedCount: 0,
      });
      const expectedDir = path.join(fixture, 'output');
      const generatedFiles = await filesUnder(output);
      expect(generatedFiles).toEqual(await filesUnder(expectedDir));
      const read = (file: string) =>
        fs.readFile(path.join(output, file), 'utf8');
      // Whole-file comparisons, not isolated strings: check every API and shared.ts.
      for (const file of generatedFiles) {
        const actual = await format(file, await read(file));
        const expected = await format(
          file,
          await fs.readFile(path.join(expectedDir, file), 'utf8'),
        );
        expect(actual.errors).toEqual([]);
        expect(expected.errors).toEqual([]);
        expect(actual.code, file).toEqual(expected.code);
      }

      const shared = await read('shared.ts');
      expect(shared).not.toMatch(
        /interface (ProfileOnly|UserIdentifier|OrderIdentifier|ReqModel|Node|Unused)\b/,
      );
      expect(shared).not.toMatch(
        /\b(UserPagination|OrderPagination)\b(?!Shape)/,
      );
      expect(shared).toContain('export interface OrderPaginationShape');
      expect(shared).not.toMatch(/用户分页|订单分页/);
      expect(await read('users/search/post.ts')).toMatch(
        /\/\*\* 用户分页 \*\/\s+export type Req = __DuneSharedTypes\.OrderPaginationShape;/,
      );
      expect(await read('orders/search/post.ts')).toMatch(
        /\/\*\* 订单分页 \*\/\s+export type Req = __DuneSharedTypes\.OrderPaginationShape;/,
      );

      const profile = await read('profile/post.ts');
      expect(profile.match(/export interface ProfileOnly\b/g)).toHaveLength(1);
      expect(profile).toContain('export type Req = ProfileOnly;');
      expect(profile).toContain('export type Res = ProfileOnly;');
      expect(profile).toContain('user: __DuneSharedTypes.User;');
      expect(await read('users/identifier/post.ts')).toContain('用户 ID');
      expect(await read('orders/identifier/post.ts')).toContain('订单 ID');
      expect(await read('users/search/post.ts')).toContain('用户搜索结果');
      expect(await read('orders/search/post.ts')).toContain('订单搜索结果');
      expect(await read('tree/get.ts')).toContain('child?: Node;');

      // Also test actual behavior at the TypeScript boundary, including the
      // local Req/Res model names, recursive model and required field constraints.
      const stub = path.join(tmp, 'runtime.d.ts');
      await fs.writeFile(
        stub,
        "declare module '@dune2/tools/rq' { export class RequestBuilder<Req, Res> { constructor(options: {url: string; method: string; toRequest?: (input: Req) => unknown}); } }",
      );
      const usage = path.join(tmp, 'usage.ts');
      await fs.writeFile(
        usage,
        `
import type { profilePostApi } from './output/profile/post';
import type { settingsPostApi } from './output/settings/post';
import type { treeGetApi } from './output/tree/get';
import type { usersSearchPostApi } from './output/users/search/post';
import type { ordersSearchPostApi } from './output/orders/search/post';
const profile: profilePostApi.Req = { bio: 'x', user: { name: 'A', address: { city: 'B' } } };
const returned: profilePostApi.Res = profile;
const settings: settingsPostApi.Req = { state: 'on' };
const result: settingsPostApi.Res = { status: 'ok' };
const tree: treeGetApi.Res = { value: 'root', child: { value: 'leaf' } };
const page: usersSearchPostApi.Req = { page: 1, size: 10 };
const sameShape: ordersSearchPostApi.Req = page;
const total: usersSearchPostApi.Res = { total: 3 };
// @ts-expect-error page size is required
const invalid: ordersSearchPostApi.Req = { page: 1 };
// @ts-expect-error local recursive child requires a string
const badTree: treeGetApi.Res = { value: 'root', child: { value: 1 } };
`,
      );
      const tsConfig = path.join(tmp, 'tsconfig.json');
      await fs.writeFile(
        tsConfig,
        JSON.stringify({
          compilerOptions: {
            noEmit: true,
            strict: true,
            skipLibCheck: true,
            target: 'esnext',
            module: 'esnext',
            moduleResolution: 'bundler',
            types: [],
          },
          files: [
            stub,
            usage,
            ...generatedFiles.map((file) => path.join(output, file)),
          ],
        }),
      );
      execFileSync(
        process.execPath,
        [
          path.resolve(
            import.meta.dirname,
            '../../../node_modules/typescript/bin/tsc',
          ),
          '-p',
          tsConfig,
        ],
        { stdio: 'pipe' },
      );

      // Identical schemas reordered by the OpenAPI producer must not change
      // the canonical names or the generated file set.
      const input = JSON.parse(
        await fs.readFile(config.swaggerJSONPath, 'utf8'),
      );
      input.paths = Object.fromEntries(Object.entries(input.paths).reverse());
      input.components.schemas = Object.fromEntries(
        Object.entries(input.components.schemas).reverse(),
      );
      const reordered = path.join(tmp, 'reordered.json');
      await fs.writeFile(reordered, JSON.stringify(input));
      const second = path.join(tmp, 'second');
      const secondConfig = {
        ...config,
        swaggerJSONPath: reordered,
        output: second,
      };
      expect(
        (await generatePaths(secondConfig, await parseSwagger(secondConfig)))
          .skippedCount,
      ).toBe(0);
      expect(await filesUnder(second)).toEqual(generatedFiles);
      for (const file of generatedFiles) {
        expect(
          await fs.readFile(path.join(second, file), 'utf8'),
          file,
        ).toEqual(await read(file));
      }
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});
