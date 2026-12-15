// 检查源文件规模、显式 any、静态模块边界和循环
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { readFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import ts from 'typescript'

const maxLines = 500

function moduleName(node: ts.Node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) return node.argument.literal
  if (ts.isExternalModuleReference(node)) return node.expression
  if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
    || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) return node.arguments[0]
}

function findCycles(graph: Map<string, Set<string>>, errors: string[]) {
  const done = new Set<string>()
  const stack: string[] = []
  function visit(file: string) {
    if (done.has(file)) return
    const index = stack.indexOf(file)
    if (index >= 0) {
      errors.push('循环依赖，请抽出共同契约或注入依赖 ' + [...stack.slice(index), file].join(' -> '))
      return
    }
    stack.push(file)
    for (const target of graph.get(file) ?? []) visit(target)
    stack.pop()
    done.add(file)
  }
  for (const file of graph.keys()) visit(file)
}

export function checkModules(root: string, files: string[]) {
  const errors: string[] = []
  const graph = new Map<string, Set<string>>()
  const options = { moduleResolution: ts.ModuleResolutionKind.Bundler, allowJs: true }
  for (const path of files) {
    const absolute = resolve(root, path)
    const file = relative(root, absolute).split(sep).join('/')
    const owner = /^\.pi\/extensions\/[^/]+\//.exec(file)?.[0]
    const source = readFileSync(absolute, 'utf8')
    const lines = source.replace(/\r?\n$/, '').split('\n').length
    if (lines > maxLines) errors.push(`${file} 共 ${lines} 行，按职责拆分到每个文件不超过 ${maxLines} 行`)
    const tree = ts.createSourceFile(absolute, source, ts.ScriptTarget.Latest, true)
    const edges = new Set<string>()
    graph.set(file, edges)
    function inspect(node: ts.Node) {
      if (node.kind === ts.SyntaxKind.AnyKeyword) {
        const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1
        errors.push(`${file}:${line} 请用具体类型或先缩小 unknown 的范围，移除显式 any`)
      }
      const spec = moduleName(node)
      if (spec && ts.isStringLiteralLike(spec) && ts.isExternalModuleNameRelative(spec.text)) {
        const target = ts.resolveModuleName(spec.text, absolute, options, ts.sys).resolvedModule
        if (!target) errors.push(`${file} 无法解析 ${spec.text}，请检查路径与扩展名`)
        else {
          const name = relative(root, target.resolvedFileName).split(sep).join('/')
          if (owner && !name.startsWith(owner)) errors.push(`${file} 越过扩展边界，请通过宿主传入 ${spec.text} 所需能力`)
          edges.add(name)
        }
      }
      ts.forEachChild(node, inspect)
    }
    inspect(tree)
  }
  findCycles(graph, errors)
  return errors
}
