// 核对文档导航、模块说明与仓库相对链接
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

export function checkDocs(root: string, files: string[]) {
  const errors: string[] = []
  const links = new Map<string, Set<string>>()
  for (const file of files.filter(name => name.endsWith('.md'))) {
    const text = readFileSync(resolve(root, file), 'utf8')
      .replace(/^\s*```[^]*?^\s*```[ \t]*$/gm, '').replace(/`[^`\n]+`/g, '')
    const targets = new Set<string>()
    links.set(file, targets)
    for (const [, href] of text.matchAll(/\]\(([^)\s?#]+)(?:[?#][^)]*)?\)/g)) {
      if (/^(?:[a-z]+:|\/\/)/i.test(href)) continue
      const target = resolve(root, dirname(file), decodeURIComponent(href))
      if (!existsSync(target)) errors.push(`${file} 请修复失效链接 ${href}`)
      targets.add(target)
    }
  }
  function requireLink(index: string, target: string) {
    if (!links.has(target)) errors.push(`请补充 ${target}，说明职责、使用条件和验证方式`)
    if (!links.get(index)?.has(resolve(root, target))) errors.push(`请从 ${index} 链接到 ${target}`)
  }
  requireLink('README.md', 'docs/README.md')
  requireLink('docs/README.md', '.pi/extensions/README.md')
  requireLink('docs/README.md', 'tools/README.md')
  for (const file of files) {
    if (/^\.pi\/extensions\/[^/]+\/index\.ts$/.test(file)) {
      requireLink('.pi/extensions/README.md', dirname(file).replaceAll('\\', '/') + '/README.md')
    }
  }
  return errors
}
