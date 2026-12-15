// 汇总当前工作区的文档与模块检查
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { globSync } from 'node:fs'
import { checkDocs } from './docs.ts'
import { checkModules } from './modules.ts'

const root = process.cwd()
const files = globSync(['*.md', 'docs/**/*.md', '{.pi/extensions,tools,marketplace}/**/*.{ts,mjs,md}'],
  { cwd: root, exclude: ['**/node_modules/**'] }).map(file => file.replaceAll('\\', '/'))
const sources = files.filter(file => !file.endsWith('.md'))
const errors = [...checkDocs(root, files), ...checkModules(root, sources)]
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else {
  console.log('文档导航、相对链接与 %d 个源码文件检查通过', sources.length)
}
