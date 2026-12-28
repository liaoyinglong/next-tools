import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const skillDir = path.join(root, 'skills', 'dune2-tools');
const scratch = path.join(root, 'packages', 'tools', '.local');
await fs.mkdir(scratch, { recursive: true });
const temp = await fs.mkdtemp(path.join(scratch, 'skill-check-'));
try {
  const references = await fs.readdir(path.join(skillDir, 'references'));
  const docs = [
    'SKILL.md',
    ...references
      .filter((name) => name.endsWith('.md'))
      .map((name) => 'references/' + name),
  ];
  const files = [];
  let count = 0;
  for (const file of docs) {
    const source = await fs.readFile(path.join(skillDir, file), 'utf8');
    // Only actual imports in code fences, not abbreviated subpath names in prose.
    for (const block of source.matchAll(
      /```(?:ts|tsx|typescript)\s*\n([\s\S]*?)```/g,
    )) {
      const imports = [
        ...block[1].matchAll(
          /^\s*import\s+(?:type\s+)?\{[^}]+\}\s+from\s+['"]@dune2\/tools(?:\/[^'"]+)?['"];?/gm,
        ),
      ].map((match) => match[0].trim());
      if (!imports.length) continue;
      const output = path.join(temp, `imports-${count++}.ts`);
      await fs.writeFile(output, imports.join('\n') + '\n');
      files.push(output);
    }
    for (const link of source.matchAll(/\]\((references\/[^)#]+\.md)\)/g)) {
      await fs.access(
        path.join(path.dirname(path.join(skillDir, file)), link[1]),
      );
    }
  }
  if (!files.length) throw new Error('No skill API imports found');
  // Resolve actual built subpath exports and named declarations with TypeScript.
  const result = spawnSync(
    process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    [
      'exec',
      'tsc',
      '--ignoreConfig',
      '--noEmit',
      '--skipLibCheck',
      '--module',
      'esnext',
      '--moduleResolution',
      'bundler',
      '--target',
      'esnext',
      '--lib',
      'dom,esnext',
      ...files,
    ],
    { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status ?? 1;
  else
    console.log(
      `Checked ${count} skill import blocks against built package declarations.`,
    );
} finally {
  await fs.rm(temp, { recursive: true, force: true });
}
