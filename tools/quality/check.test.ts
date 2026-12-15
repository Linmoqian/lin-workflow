// 用临时项目验证模块违规和文档断链能被拒绝
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { checkDocs } from './docs.ts'
import { checkModules } from './modules.ts'

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'workflow-quality-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const files = new Set<string>()
  function put(path: string, text: string) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
    files.add(path)
  }
  return { put, modules: () => checkModules(root, [...files]), docs: () => checkDocs(root, [...files]) }
}

test('导入边界覆盖 .js 对应的 TS 源码、转导出和动态导入', t => {
  const { put, modules } = fixture(t)
  const entry = '.pi/extensions/a/index.ts'
  put(entry, "export * from './local.js'")
  put('.pi/extensions/a/local.ts', 'export const value = 42')
  put('.pi/extensions/b/internal.ts', 'export const hidden = 1')
  assert.deepEqual(modules(), [])
  put('.pi/extensions/a/local.ts', "import './index.ts'")
  assert.match(modules().join(), /循环依赖/)
  put(entry, "void import('../b/internal.ts')")
  assert.match(modules().join(), /越过扩展边界/)
  put(entry, "import './missing.ts'")
  assert.match(modules().join(), /无法解析/)
})

test('识别类型节点，允许同名方法与字符串', t => {
  const { put, modules } = fixture(t)
  put('file.ts', "const value: unknown = 'any'\nAbortSignal.any([])")
  assert.deepEqual(modules(), [])
  put('file.ts', 'type Result = Promise<any>')
  assert.match(modules().join(), /显式 any/)
  put('file.ts', '// line\n'.repeat(500))
  assert.deepEqual(modules(), [])
  put('file.ts', '// line\n'.repeat(501))
  assert.match(modules().join(), /按职责拆分/)
})

test('读者能沿主入口找到扩展说明，链接指向真实文件', t => {
  const { put, docs } = fixture(t)
  put('README.md', '[文档](docs/README.md)')
  put('docs/README.md', '[工具](../tools/README.md) [扩展](../.pi/extensions/README.md)')
  put('tools/README.md', '# 工具')
  put('.pi/extensions/README.md', '# 扩展')
  put('.pi/extensions/demo/index.ts', 'export {}')
  assert.match(docs().join(), /请补充/)
  put('.pi/extensions/demo/README.md', '# 示例')
  assert.match(docs().join(), /请从/)
  put('.pi/extensions/README.md', '[示例](demo/README.md)')
  assert.deepEqual(docs(), [])
  put('tools/README.md', '[失效](missing.md#api)')
  assert.match(docs().join(), /失效链接/)
})
