// 使用项目或本机 Pi 和 pi-subagents 在隔离项目中验证包发现、配置过滤与扩展注册
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const npmDirs = process.env.PATH.split(delimiter).flatMap(dir => [join(dir, 'node_modules'), resolve(dir, '../lib/node_modules')])
const localPackage = name => {
  const dir = join(root, "node_modules", name)
  return existsSync(join(dir, "package.json")) ? dir : undefined
}
const pi = process.env.PI_SDK_DIR || localPackage("@earendil-works/pi-coding-agent") || npmDirs.map(dir => join(dir, '@earendil-works/pi-coding-agent'))
  .find(dir => existsSync(join(dir, 'dist/core/resource-loader.js')))
const sub = process.env.PI_SUBAGENTS_DIR || localPackage("pi-subagents") || join(process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi/agent'), 'npm/node_modules/pi-subagents')
assert(pi && existsSync(join(sub, 'src/agents/agents.js')), '请指定已安装的 PI_SDK_DIR 与 PI_SUBAGENTS_DIR，见 tools/README.md')
const load = (dir, file) => import(pathToFileURL(join(dir, file)))
const temp = mkdtempSync(join(tmpdir(), 'lin-pi-'))
try {
  const agentDir = join(temp, 'home/.pi/agent')
  process.env.HOME = process.env.USERPROFILE = join(temp, 'home')
  process.env.PI_CODING_AGENT_DIR = agentDir
  const { DefaultResourceLoader } = await load(pi, 'dist/core/resource-loader.js')
  const { SettingsManager } = await load(pi, 'dist/core/settings-manager.js')
  const { discoverAgents } = await load(sub, 'src/agents/agents.js')
  const { evaluateChildToolDiagnostic } = await load(sub, 'src/runs/shared/child-runtime-config.js')
  const core = ['code-review', 'git-workflow', 'subagents', 'verification']
  const domains = { embodied: 'embodied-ai', bioinfo: 'bioinformatics', fullstack: 'backend-dev' }
  const cases = ['core', 'embedded', 'robotics', 'embodied', 'ml', 'bioinfo', 'fullstack', 'agent', 'game', 'all', 'single', 'tools', 'groups']
  for (const name of cases) {
    const cwd = join(temp, name)
    mkdirSync(join(cwd, '.pi'), { recursive: true })
    if (name === 'core') {
      for (const file of ['AGENTS.md', 'CLAUDE.md']) copyFileSync(join(root, file), join(cwd, file))
    }
    const args = {
      tools: readdirSync(join(root, '.pi/extensions'), { withFileTypes: true })
        .filter(item => item.isDirectory()).flatMap(item => ['--extension', item.name]),
      groups: ['--group', '编程语言', '--group', '工程流程', '--skill', 'rust-dev']
    }[name] ?? [name]
    const settings = ['single', 'all'].includes(name) ? { packages: [{ source: root }] }
      : JSON.parse(execFileSync(process.execPath, [join(root, 'tools/profile.mjs'), ...args], { encoding: 'utf8' }))
    if (name === 'single') settings.packages[0].skills = ['.pi/skills/python-dev/**']
    writeFileSync(join(cwd, '.pi/settings.json'), JSON.stringify(settings))
    const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: true })
    const loader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noPromptTemplates: true, noThemes: true })
    await loader.reload({ projectTrusted: true })
    const entries = loader.getAgentsFiles().agentsFiles.filter(f => resolve(f.path).startsWith(cwd))
    assert.deepEqual(entries.map(f => f.path), name === 'core' ? [join(cwd, 'AGENTS.md')] : [])
    const { skills, diagnostics } = loader.getSkills()
    assert.deepEqual(diagnostics, [], name)
    const actual = skills.map(s => s.name).sort()
    const wanted = settings.packages[0].skills?.map(glob => glob.split('/')[2]) ?? readdirSync(join(root, '.pi/skills'))
    assert.deepEqual(actual, wanted.sort(), name)
    if (name === 'core') assert.deepEqual(actual, core)
    if (domains[name]) assert(actual.includes(domains[name]), name + ' 缺少领域技能')
    if (name === 'groups') {
      for (const skill of [...core, 'dependency-management', 'cpp-dev', 'rust-dev', 'typescript-dev', 'python-dev']) {
        assert(actual.includes(skill), '跨分类组合缺少 ' + skill)
      }
      assert(!actual.includes('frontend-dev') && !actual.includes('tauri'))
    }
    if (name === 'single') assert.deepEqual(actual, ['python-dev'])
    const { extensions, errors } = loader.getExtensions()
    assert.deepEqual(errors, [], name)
    const tools = extensions.flatMap(ext => [...ext.tools.keys()])
    assert.equal(extensions.length, name === 'tools' ? args.length / 2 : 0, name)
    const expectedTools = [
      'pwsh_exec', 'pwsh_read', 'pwsh_grep', 'pwsh_ls', 'test_pilot',
      'context7_search_library', 'context7_get_docs', 'mineru_parse', 'mineru_query',
      'sciverse_search_papers', 'sciverse_semantic_search', 'sciverse_read_content',
      'sciverse_paper_relations', 'sciverse_catalog', 'sciverse_get_resource'
    ]
    assert.deepEqual(tools.sort(), name === 'tools' ? expectedTools.sort() : [], name)
    const found = discoverAgents(cwd, 'both', undefined, { globalNpmRoot: join(temp, 'empty') })
    const roles = found.agents.filter(a => a.source === 'package')
    assert.deepEqual(roles.map(a => a.name).sort(), ['delegate', 'oracle', 'researcher', 'reviewer', 'scout', 'worker'])
    assert.deepEqual(roles.filter(a => a.advertise).map(a => a.name).sort(), ['reviewer', 'scout', 'worker'])
    for (const role of roles) {
      const diagnostic = evaluateChildToolDiagnostic({ agent: role.name, requiredTools: role.tools },
        ['read', 'grep', 'find', 'ls', 'bash', 'edit', 'write', 'contact_supervisor'])
      assert.equal(diagnostic, undefined, JSON.stringify(diagnostic))
    }
    console.log('[成功] %s，技能 %d，包角色 %d', name, actual.length, roles.length)
  }
} finally {
  await rm(temp, { recursive: true, maxRetries: 3 })
  assert(!existsSync(temp), "临时目录未清理")
}
