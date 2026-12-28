import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
async function sources(directory) {
  const result = [];
  for (const entry of await readdir(path.join(root, directory), {
    withFileTypes: true,
  })) {
    const relative = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...(await sources(relative)));
    else if (/\.[cm]?[jt]sx?$/.test(entry.name)) result.push(relative);
  }
  return result;
}

async function imports(file) {
  const source = ts.createSourceFile(
    file,
    await readFile(path.join(root, file), 'utf8'),
    ts.ScriptTarget.Latest,
  );
  const dependencies = [];
  function visit(node) {
    let specifier;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
      specifier = node.moduleSpecifier;
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) &&
          node.expression.text === 'require'))
    ) {
      specifier = node.arguments[0];
      assert.ok(
        specifier && ts.isStringLiteral(specifier),
        `${file}: keep dependency paths explicit`,
      );
    }
    if (specifier && ts.isStringLiteral(specifier)) {
      const value = specifier.text;
      dependencies.push(
        value.startsWith('@/')
          ? value.slice(2)
          : value.startsWith('.')
            ? path.posix.normalize(
                path.posix.join(path.posix.dirname(file), value),
              )
            : value,
      );
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return dependencies;
}

test('base city and experience lifecycle never import optional features', async () => {
  for (const file of [
    ...(await sources('lib/city')),
    ...(await sources('lib/experiences')),
    ...(await sources('components/experiences')),
  ]) {
    for (const dependency of await imports(file)) {
      assert.ok(
        !dependency.startsWith('features/'),
        `${file} must not depend on ${dependency}`,
      );
    }
  }
});

test('experience lifecycle has no renderer or application dependency', async () => {
  for (const file of await sources('lib/experiences')) {
    for (const dependency of await imports(file)) {
      assert.ok(
        dependency.startsWith('lib/experiences/'),
        `${file} must not depend on ${dependency}`,
      );
    }
  }
});

test('features depend only on their own module and the public experience contract', async () => {
  for (const file of await sources('features')) {
    if (file === 'features/registry.ts') continue;
    const feature = file.split('/')[1];
    for (const dependency of await imports(file)) {
      assert.ok(
        dependency.startsWith(`features/${feature}/`) ||
          /^lib\/experiences\/types(?:\.ts)?$/.test(dependency),
        `${file} crossed its boundary with ${dependency}`,
      );
    }
  }
});

test('registry has only lazy feature imports', async () => {
  const file = 'features/registry.ts';
  const source = ts.createSourceFile(
    file,
    await readFile(path.join(root, file), 'utf8'),
    ts.ScriptTarget.Latest,
  );
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      assert.equal(
        statement.importClause?.phaseModifier,
        ts.SyntaxKind.TypeKeyword,
        'Registry must not eagerly load a feature',
      );
    }
  }
});
