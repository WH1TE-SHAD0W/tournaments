// Compiles src/ to dist/ as plain ES modules that Node can load (PLT-008 AC1).
// The sources use bundler-style extensionless imports, so every relative specifier is
// rewritten to the emitted file name. Development and tests keep using src/ directly.
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'dist');

const config = ts.readConfigFile(path.join(root, 'tsconfig.build.json'), ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const options = {
  ...parsed.options,
  noEmit: false,
  outDir,
  rootDir: path.join(root, 'src'),
  declaration: false,
  sourceMap: false,
  types: [],
};

// Remove stale output so a deleted source file can never linger in dist/.
if (existsSync(outDir)) {
  for (const entry of readdirSync(outDir)) rmSync(path.join(outDir, entry), { recursive: true });
}

const rewriteSpecifiers = (context) => (sourceFile) => {
  const rewrite = (specifier) => {
    if (!specifier || !ts.isStringLiteral(specifier) || !specifier.text.startsWith('.')) return specifier;
    const resolved = ts.resolveModuleName(specifier.text, sourceFile.fileName, options, ts.sys).resolvedModule;
    if (!resolved || resolved.isExternalLibraryImport) return specifier;
    const target = resolved.resolvedFileName.replace(/\.[cm]?tsx?$/, '.js');
    let relative = path.relative(path.dirname(sourceFile.fileName), target).split(path.sep).join('/');
    if (!relative.startsWith('.')) relative = `./${relative}`;
    return context.factory.createStringLiteral(relative);
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      return context.factory.updateImportDeclaration(node, node.modifiers, node.importClause, rewrite(node.moduleSpecifier), node.attributes);
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      return context.factory.updateExportDeclaration(node, node.modifiers, node.isTypeOnly, node.exportClause, rewrite(node.moduleSpecifier), node.attributes);
    }
    return node;
  };
  return ts.visitEachChild(sourceFile, visit, context);
};

const program = ts.createProgram(parsed.fileNames, options);
const result = program.emit(undefined, undefined, undefined, false, { after: [rewriteSpecifiers] });
const diagnostics = ts.getPreEmitDiagnostics(program).concat(result.diagnostics);
if (diagnostics.length > 0 || result.emitSkipped) {
  console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: (f) => f,
    getCurrentDirectory: () => root,
    getNewLine: () => '\n',
  }));
  process.exit(1);
}

// dist/ carries its own manifest pointing at the compiled files; the image copies dist/ over
// the deployed package (Dockerfile). The source manifest keeps pointing at src/.
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const { scripts: _scripts, devDependencies: _devDependencies, ...rest } = manifest;
writeFileSync(
  path.join(outDir, 'package.json'),
  `${JSON.stringify({ ...rest, main: './index.js', types: undefined, exports: { '.': { default: './index.js' } } }, null, 2)}\n`,
);
