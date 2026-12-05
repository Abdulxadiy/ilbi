import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import ts from 'typescript';

// An explicit `any` switches TypeScript checking off for that value. App code may not gain new ones:
// when you remove some, lower BUDGET to the new count. Dev previews (src/dev) and tests are not counted.
const BUDGET = 185;
const root = join(__dirname, '..');

function appFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return relative(root, path) === join('src', 'dev') ? [] : appFiles(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : [];
  });
}

function explicitAny(file: string): number {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  let count = 0;
  const visit = (node: ts.Node) => { if (node.kind === ts.SyntaxKind.AnyKeyword) count++; ts.forEachChild(node, visit); };
  visit(source);
  return count;
}

describe('Explicit any in app code', () => {
  test('does not grow past the budget', () => {
    const counts = appFiles(join(root, 'src')).map(file => [relative(root, file), explicitAny(file)] as const).filter(([, count]) => count > 0);
    const total = counts.reduce((sum, [, count]) => sum + count, 0);
    const worst = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([file, count]) => `${file}: ${count}`).join(', ');
    if (total > BUDGET) throw new Error(`App code has ${total} explicit any, over the budget of ${BUDGET}. Use a real type or unknown. Most: ${worst}`);
    expect(total).toBeLessThanOrEqual(BUDGET);
  });
});
