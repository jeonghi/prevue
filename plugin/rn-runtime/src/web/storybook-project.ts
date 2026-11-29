import { readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';
import { WebError } from './bridge.ts';

const configName = /^(?:main|preview|config)\.(?:[mc]?[jt]s|[mc]?tsx|jsx)$/;
export const storybookPreview = /\/\.(?:rn)?storybook\/preview\.(?:[jt]sx?|mjs|mts)$/;

function unsupported(message: string): never {
  throw new WebError('UNSUPPORTED_STORY', message);
}

// A main file can install addon-provided decorators. Inspect the config without
// executing its Node entry or loading a Storybook builder into the RN project.
function checkMain(file: string) {
  const program = ts.createProgram([file], {
    target: ts.ScriptTarget.Latest, jsx: ts.JsxEmit.Preserve, allowJs: true, noResolve: true, noLib: true, types: [],
  });
  const source = program.getSourceFile(file);
  if (!source) unsupported('Could not read Storybook configuration in ' + file);
  const [error] = program.getSyntacticDiagnostics(source);
  if (error) throw new WebError('INVALID_STORY', file + ' — ' + ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  const vars = new Map<string, ts.Expression>();
  let exported: ts.Expression | undefined;
  for (const node of source.statements) {
    if (ts.isVariableStatement(node) && (node.declarationList.flags & ts.NodeFlags.Const)) {
      for (const declaration of node.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer) vars.set(declaration.name.text, declaration.initializer);
      }
    }
    if (ts.isExportAssignment(node)) exported = node.expression;
    if (ts.isExpressionStatement(node) && !ts.isStringLiteral(node.expression)) {
      if (!ts.isBinaryExpression(node.expression) || node.expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
          node.expression.left.getText(source) !== 'module.exports') unsupported('Dynamic Storybook configuration in ' + file);
      exported = node.expression.right;
    }
    if (ts.isIfStatement(node) || ts.isIterationStatement(node, false) || ts.isSwitchStatement(node) || ts.isTryStatement(node)) {
      unsupported('Dynamic Storybook configuration in ' + file);
    }
  }
  function literal(node: ts.Expression | undefined, seen = new Set<string>()): ts.Expression | undefined {
    if (!node) return;
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) return literal(node.expression, seen);
    if (ts.isIdentifier(node) && vars.has(node.text) && !seen.has(node.text)) {
      seen.add(node.text);
      return literal(vars.get(node.text), seen);
    }
    return node;
  }
  const config = literal(exported);
  if (!config || !ts.isObjectLiteralExpression(config)) unsupported('Cannot inspect the Storybook configuration in ' + file);
  for (const property of config.properties) {
    if (!property.name || !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) {
      unsupported('Cannot inspect a spread or computed Storybook configuration in ' + file);
    }
    const name = property.name.text;
    if (['previewAnnotations', 'previewHead', 'previewBody', 'viteFinal', 'webpackFinal', 'babel'].includes(name)) {
      unsupported('Unsupported Storybook configuration ' + name + ' in ' + file);
    }
    if (name !== 'addons' && name !== 'presets') continue;
    let initializer;
    if (ts.isPropertyAssignment(property)) initializer = property.initializer;
    if (ts.isShorthandPropertyAssignment(property)) initializer = vars.get(name);
    const values = literal(initializer);
    if (!values || !ts.isArrayLiteralExpression(values) || values.elements.length) {
      unsupported('Unsupported Storybook ' + name + ' in ' + file);
    }
  }
}

export async function storybookProjectPreview(root: string): Promise<string | undefined> {
  const files: string[] = [];
  for (const dir of ['.storybook', '.rnstorybook']) {
    const names = await readdir(path.join(root, dir)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    files.push(...names.filter(name => configName.test(name)).map(name => path.join(dir, name)));
  }
  const main = files.filter(file => path.basename(file).startsWith('main.'));
  const previews = files.filter(file => path.basename(file).startsWith('preview.'));
  if (new Set(files.map(file => path.dirname(file))).size > 1 || main.length > 1 || previews.length > 1) {
    unsupported('Ambiguous Storybook configuration (' + files.sort().join(', ') + ')');
  }
  for (const relative of files) {
    const target = await realpath(path.join(root, relative));
    if (!target.startsWith(root + path.sep)) unsupported(relative + ' must resolve inside the selected project.');
    if (path.basename(relative).startsWith('config.')) unsupported('Legacy Storybook configuration in ' + relative);
  }
  if (main.length) checkMain(path.join(root, main[0]));
  if (!previews.length) return;
  if (!storybookPreview.test('/' + previews[0].split(path.sep).join('/'))) {
    unsupported(previews[0] + ' requires an ESM .js, .jsx, .ts, .tsx, .mjs or .mts preview module.');
  }
  return realpath(path.join(root, previews[0]));
}
