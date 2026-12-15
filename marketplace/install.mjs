// 根据目标平台生成安装计划，检查全部冲突后仅创建缺失文件
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const source = fileURLToPath(new URL('../.pi/', import.meta.url))
const split = value => value.split(',').map(s => s.trim())
const skillNames = readdirSync(join(source, 'skills'), { withFileTypes: true })
  .filter(d => d.isDirectory()).map(d => d.name).sort()
const roles = readdirSync(join(source, 'agents')).filter(f => f.endsWith('.md')).sort()
const claudeTools = { read: 'Read', grep: 'Grep', find: 'Glob', bash: 'Bash', edit: 'Edit', write: 'Write',
  web_search: 'WebSearch', fetch_content: 'WebFetch' }

function convertRole(filename, platform) {
  const raw = readFileSync(join(source, 'agents', filename))
  if (platform === 'pi') return raw
  const parts = /^---\n([\s\S]*?)\n---\n([\s\S]+)$/.exec(raw.toString().replaceAll('\r\n', '\n'))
  if (!parts) throw new Error(filename + ' 缺少完整角色定义')
  const meta = Object.fromEntries(parts[1].split('\n').map(line => line.split(/:\s+(.+)/)))
  const { name, description, tools, aliases, thinking } = meta
  if (name + '.md' !== filename || !description || !tools) throw new Error(filename + ' 的角色字段不完整')
  const body = parts[2].trim().replaceAll('通过 `contact_supervisor` 报告', '在最终回复中报告')
  const quote = JSON.stringify
  if (platform === 'codex') {
    const lines = ['name = ' + quote(name), 'description = ' + quote(description)]
    if (aliases) lines.push('nickname_candidates = ' + quote(split(aliases)))
    if (thinking) lines.push('model_reasoning_effort = ' + quote(thinking === 'max' ? 'xhigh' : thinking))
    if (!split(tools).some(t => ['write', 'edit', 'bash'].includes(t))) lines.push('sandbox_mode = "read-only"')
    lines.push('developer_instructions = ' + quote(body))
    return Buffer.from(lines.join('\n') + '\n')
  }
  const mapped = split(tools).map(t => claudeTools[t]).filter(Boolean)
  if (!mapped.length) throw new Error(filename + ' 没有可映射的 Claude 工具')
  return Buffer.from(['---', 'name: ' + name, 'description: ' + quote(description),
    'tools: ' + mapped.join(', '), '---', '', body, ''].join('\n'))
}

function planInstall(targets, selected, withRoles) {
  const plan = new Map()
  function resources(dir, destination) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      const dest = join(destination, entry.name)
      if (entry.isDirectory()) resources(path, dest)
      else if (entry.isFile() && entry.name.endsWith('.md')) plan.set(dest, readFileSync(path))
      else throw new Error('技能包含未声明的资源，请先核对 ' + path)
    }
  }
  for (const target of targets) {
    const project = target === 'project'
    const root = project ? process.cwd() : homedir()
    const skillDirs = { agents: ['.agents'], pi: ['.pi/agent'], codex: ['.codex'],
      claude: ['.claude'], dsh: ['.dsh'], project: ['.agents', '.claude', '.dsh'] }
    if (!Object.hasOwn(skillDirs, target)) throw new Error('未知目标 ' + target)
    for (const folder of skillDirs[target]) {
      for (const name of selected) resources(join(source, 'skills', name), join(root, folder, 'skills', name))
    }
    if (!withRoles || target === 'dsh') continue
    for (const platform of project ? ['pi', 'codex', 'claude'] : [target === 'agents' ? 'pi' : target]) {
      const folder = platform === 'pi' && !project ? '.pi/agent' : '.' + platform
      for (const file of roles) {
        const dest = platform === 'codex' ? file.replace(/\.md$/, '.toml') : file
        plan.set(join(root, folder, 'agents', dest), convertRole(file, platform))
      }
    }
  }
  return plan
}

function apply(plan) {
  const conflicts = []
  const missing = []
  for (const [file, content] of plan) {
    for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
      const current = lstatSync(dir, { throwIfNoEntry: false })
      if (current && !current.isDirectory()) throw new Error('目标路径含链接或非目录 ' + dir)
    }
    const current = lstatSync(file, { throwIfNoEntry: false })
    if (!current) missing.push([file, content])
    else if (!current.isFile() || !readFileSync(file).equals(content)) conflicts.push(file)
  }
  if (conflicts.length) throw new Error('已有不同内容，未写入任何文件。请先人工合并\n' + conflicts.join('\n'))
  for (const [file, content] of missing) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content, { flag: 'wx' })
  }
  console.log('[成功] 新增 %d 个文件，保留 %d 个相同文件', missing.length, plan.size - missing.length)
}

try {
  const { values } = parseArgs({ options: {
    target: { type: 'string', default: 'agents' }, skills: { type: 'string' },
    agents: { type: 'boolean' }, list: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }
  } })
  if (values.help) console.log('install.sh [--target agents,pi,codex,claude,dsh,project] [--skills 名称,...] [--agents] [--list]')
  else if (values.list) console.log('技能\n' + skillNames.join('\n') + '\n子代理\n' + roles.join('\n'))
  else {
    const selected = values.skills === undefined ? skillNames : split(values.skills)
    for (const name of selected) {
      if (!skillNames.includes(name)) throw new Error('未知技能 ' + name)
    }
    apply(planInstall(split(values.target.toLowerCase()), selected, values.agents))
  }
} catch (error) {
  console.error('[错误]', error.message)
  process.exitCode = 1
}
