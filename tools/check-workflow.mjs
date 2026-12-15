// 校验工作流声明、技能索引与安装后的资源，写入测试使用独立临时目录
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
const json = file => JSON.parse(read(join(root, file)))
const skills = join(root, '.pi/skills')
const names = readdirSync(skills).sort()
const index = json('marketplace/skills.json')
const manifest = json('package.json')
assert.equal(read(join(root, 'AGENTS.md')), read(join(root, 'CLAUDE.md')), '请同步两个规则入口')
assert.deepEqual(manifest.pi.skills, ['.pi/skills'])
assert.deepEqual(index.skills.map(s => s.name).sort(), names, '请更新市场索引')
assert.equal(index.count, names.length)
const groups = json('.pi/skill-groups.json')
assert.deepEqual(Object.keys(groups), ['工程流程', '编程语言', '专业领域', '专项能力'])
const classified = Object.entries(groups).flatMap(([category, members]) => {
  assert(Array.isArray(members) && members.length, category + ' 需要非空技能列表')
  return members.map(name => ({ name, category }))
})
assert.deepEqual(classified.map(s => s.name).sort(), names, '请确保每个技能恰好归入一类')
assert.deepEqual(index.skills.map(({ name, category }) => ({ name, category })), classified, '分类变化后请重建市场索引')

function metadata(file) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(read(file))
  assert(match, file + ' 缺少完整 frontmatter')
  const fields = {}
  for (const line of match[1].replace(/: >-\n((?: +[^\n]+(?:\n|$))+)/g,
    (_, value) => ': ' + value.trim().replace(/\n +/g, ' ') + '\n').trim().split('\n')) {
    const pair = /^([\w-]+):[ \t]*(.+)$/.exec(line)
    assert(pair && pair[2].trim() && !Object.hasOwn(fields, pair[1]), file + ' 字段无效或重复 ' + line)
    fields[pair[1]] = pair[2].trim()
  }
  assert(fields.description && !['>-', '""', "''"].includes(fields.description), file + ' 缺少描述')
  assert.match(fields.name, /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, file)
  return fields
}

function checkLinks(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, item.name)
    if (item.isDirectory()) checkLinks(file)
    else if (item.name.endsWith('.md')) {
      for (const [, link] of read(file).matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
        if (/^[a-z]+:/i.test(link)) continue
        assert(existsSync(resolve(dirname(file), link)), file + ' 引用不存在 ' + link)
      }
    }
  }
}

for (const skill of index.skills) {
  const file = join(skills, skill.name, 'SKILL.md')
  const fields = metadata(file)
  assert.equal(fields.name, skill.name, file + ' 名称与目录不一致')
  assert.equal(fields.description, skill.description, file + ' 描述有变化，请重建索引')
  assert(read(file).trimEnd().split('\n').length <= 120, file + ' 超过 120 行，请拆分专题参考')
}
checkLinks(skills)
console.log('[成功] %d 个技能的名称、描述、索引和链接一致', names.length)

const agents = join(root, '.pi/agents')
const roles = readdirSync(agents).filter(name => name.endsWith('.md')).sort()
assert.deepEqual(manifest.pi.subagents.agents, ['./.pi/agents'])
const advertised = ['reviewer', 'scout', 'worker']
assert.deepEqual(roles, ['delegate.md', 'oracle.md', 'researcher.md', 'reviewer.md', 'scout.md', 'worker.md'])
for (const file of roles) {
  const role = metadata(join(agents, file))
  assert.equal(file, role.name + '.md')
  assert.equal(role.advertise, String(advertised.includes(role.name)), file)
  assert.equal(role.inheritProjectContext, 'true', file)
  assert.equal(role.inheritSkills, 'false', file)
  const allowed = ['read', 'grep', 'find', 'ls', 'contact_supervisor']
  if (['worker', 'delegate'].includes(role.name)) allowed.push('bash', 'edit', 'write')
  assert.deepEqual(role.tools.split(/,\s*/).sort(), allowed.sort(), file + ' 工具权限偏离职责')
  assert(!role.output && !role.defaultProgress && !role.defaultReads, file + ' 不得默认读写交接文件')
  for (const name of role.skills?.split(/,\s*/) ?? []) assert(names.includes(name), file + ' 未知技能 ' + name)
}
console.log('[成功] 角色声明、可见性、工具权限和交接约束')
const sandbox = mkdtempSync(join(tmpdir(), 'lin-workflow-'))
function install(args, success = true) {
  const result = spawnSync('pwsh', ['-NoProfile', '-File', join(root, 'marketplace/install.ps1'),
    '-Target', 'project', '-Agents', ...args], { cwd: sandbox, encoding: 'utf8',
      env: { ...process.env, HOME: sandbox, USERPROFILE: sandbox } })
  if (result.error) throw result.error
  assert.equal(result.status, success ? 0 : 1, result.stdout + result.stderr)
  return result
}
try {
  const sentinels = ['.pi', '.agents', '.claude', '.codex', '.dsh'].map(d => {
    mkdirSync(join(sandbox, d))
    const file = join(sandbox, d, 'keep.txt')
    writeFileSync(file, 'local')
    return file
  })
  const sample = ['-Skills', 'python-dev,tauri']
  install(sample)
  for (const dir of ['.agents', '.claude', '.dsh']) {
    assert.deepEqual(readdirSync(join(sandbox, dir, 'skills')).sort(), ['python-dev', 'tauri'])
  }
  for (const file of roles) {
    const name = basename(file, '.md')
    assert.equal(read(join(sandbox, '.pi/agents', file)), read(join(agents, file)))
    const toml = read(join(sandbox, '.codex/agents', name + '.toml'))
    const claude = read(join(sandbox, '.claude/agents', file))
    assert(toml.includes('name = "' + name + '"') && toml.includes('developer_instructions = '))
    assert(claude.includes('name: ' + name + '\n') && claude.includes('tools: '))
    assert(!/contact_supervisor|\.pi\/skills\//.test(toml + claude), name + ' 残留 Pi 专用提示')
  }
  const custom = join(sandbox, '.agents/skills/python-dev/custom.txt')
  writeFileSync(custom, 'local')
  install(sample)
  const installed = join(sandbox, '.agents/skills/python-dev/SKILL.md')
  const original = readFileSync(installed)
  writeFileSync(installed, 'local')
  assert.match(install([], false).stderr, /python-dev/)
  assert.equal(read(installed), 'local')
  assert(!existsSync(join(sandbox, '.agents/skills/verification')))
  writeFileSync(installed, original)
  const role = join(sandbox, '.codex/agents/worker.toml')
  writeFileSync(role, 'local')
  assert.match(install([], false).stderr, /worker\.toml/)
  assert(!existsSync(join(sandbox, '.agents/skills/verification')))
  for (const file of [...sentinels, custom, role]) assert.equal(read(file), 'local')
  console.log('[成功] 隔离安装、跨平台角色转换、重复安装与冲突保护')
} finally {
  await rm(sandbox, { recursive: true, maxRetries: 3 })
  assert(!existsSync(sandbox), "临时目录未清理")
}
