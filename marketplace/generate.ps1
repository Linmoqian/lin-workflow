# 生成 pi 插件市场的 skills.json 索引
# Created on 2026-12-15
# @author: https://github.com/Linmoqian

# 用法：pwsh marketplace/generate.ps1
# 扫描 .pi/skills/*/SKILL.md 的 frontmatter（name、description），
# 按 .pi/skill-groups.json 的顺序分组，输出 marketplace/skills.json 供 index.html 渲染。

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path $PSScriptRoot -Parent
$skillsDir = Join-Path $repoRoot ".pi/skills"
$outFile = Join-Path $PSScriptRoot "skills.json"

$groups = Get-Content -LiteralPath (Join-Path $repoRoot ".pi/skill-groups.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$categoryMap = [ordered]@{}
foreach ($group in $groups.PSObject.Properties) {
    foreach ($name in $group.Value) {
        if ($categoryMap.Contains($name)) { throw "$name 重复分类，请只保留一个所属分组" }
        $categoryMap[$name] = $group.Name
    }
}
$directories = @(Get-ChildItem $skillsDir -Directory | Select-Object -ExpandProperty Name)
$diff = Compare-Object -ReferenceObject $directories -DifferenceObject @($categoryMap.Keys) -CaseSensitive
if ($diff) { throw "技能分类与目录不一致，请检查 .pi/skill-groups.json 中的 $($diff.InputObject -join ', ')" }

$skills = foreach ($folder in $categoryMap.Keys) {
    $skillFile = Join-Path $skillsDir "$folder/SKILL.md"
    $lines = Get-Content -LiteralPath $skillFile -Encoding UTF8
    if ($lines[0] -ne "---") { throw "$skillFile 缺少 frontmatter" }

    # 解析 frontmatter：name 直接取值；description 为 >- 折行标量，逐行拼接
    $name = ""
    $desc = ""
    $inDesc = $false
    for ($i = 1; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -eq "---") { break }
        if ($lines[$i] -match "^name:\s*(.+)$") {
            $name = $Matches[1].Trim()
            $inDesc = $false
        }
        elseif ($lines[$i] -match "^description:\s*>-\s*$") {
            $inDesc = $true
        }
        elseif ($inDesc -and $lines[$i] -match "^\s+(.+)$") {
            $desc += $Matches[1].Trim() + " "
        }
    }
    $desc = $desc.Trim()

    if ($name -cne $folder -or !$desc) { throw "$skillFile 名称与目录不符或缺少描述" }
    [ordered]@{
        name        = $name
        category    = $categoryMap[$name]
        description = $desc
    }
}

$result = [ordered]@{
    generatedAt = (Get-Date -Format "yyyy-MM-dd")
    source      = "https://github.com/Linmoqian/lin-workflow"
    install     = "pi install git:github.com/Linmoqian/lin-workflow"
    count       = $skills.Count
    skills      = $skills
}

$result | ConvertTo-Json -Depth 4 | Out-File $outFile -Encoding utf8
Write-Host "[成功] 生成 $outFile（$($skills.Count) 个 skill）"
