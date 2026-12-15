// 生成当前本地 Pi 包的按项目配置，只输出 JSON，不修改用户设置
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const source = fileURLToPath(new URL('../', import.meta.url))
const profiles = {
  core: ['git-workflow', 'verification', 'code-review', 'subagents'],
  embedded: ['embedded-dev', 'cpp-dev', 'cmake', 'system-safety'],
  robotics: ['robotics', 'system-safety', 'simulation-hil', 'units-coordinate-time'],
  embodied: ['robotics', 'system-safety', 'simulation-hil', 'units-coordinate-time', 'ml-dev', 'data-experiment', 'python-dev'],
  ml: ['ml-dev', 'data-experiment', 'python-dev'],
  bioinfo: ['research-workflow', 'data-experiment', 'python-dev', 'external-tools'],
  fullstack: ['typescript-dev', 'frontend-dev', 'api-documentation', 'dependency-management'],
  agent: ['agent-dev', 'typescript-dev', 'logging-terminal'],
  game: ['game-dev']
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  skill: { type: 'string', multiple: true, default: [] },
  extension: { type: 'string', multiple: true, default: [] }
} })
const skills = new Set(profiles.core)
for (const name of positionals) {
  if (!Object.hasOwn(profiles, name)) throw new Error('可选项目类型 ' + Object.keys(profiles).join(', '))
  for (const skill of profiles[name]) skills.add(skill)
}
for (const name of values.skill) skills.add(name)
function resource(kind, name, file) {
  const dir = '.pi/' + kind + '/' + name
  if (!/^[a-z][a-z0-9-]*$/.test(name) || !existsSync(join(source, dir, file))) {
    throw new Error('资源不存在 ' + dir)
  }
  return dir
}
const settings = {
  packages: [{ source, skills: [...skills].map(name => resource('skills', name, 'SKILL.md') + '/**') }]
}
if (values.extension.length) {
  settings.extensions = [...new Set(values.extension)].map(name =>
    join(source, resource('extensions', name, 'index.ts'), 'index.ts'))
}
console.log(JSON.stringify(settings, null, 2))
