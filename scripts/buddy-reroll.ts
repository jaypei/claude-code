#!/usr/bin/env bun
/**
 * buddy-reroll.ts — 彻底删除并重抽 Claude Code /buddy companion
 *
 * 用法:
 *   bun scripts/buddy-reroll.ts          # 交互模式: 预览 → 确认 → 写入
 *   bun scripts/buddy-reroll.ts --purge  # 仅清除 companion，不换 userID
 *   bun scripts/buddy-reroll.ts --auto   # 自动写入，不交互
 */

import { readFileSync, writeFileSync, copyFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { randomBytes } from 'crypto'

// ─── 复刻官方 roll 逻辑 (companion.ts) ───────────────────────────────

const SALT = 'friend-2026-401'

const SPECIES = [
  'duck','goose','blob','cat','dragon','octopus','owl','penguin',
  'turtle','snail','ghost','axolotl','capybara','cactus','robot',
  'rabbit','mushroom','chonk',
] as const
const EYES = ['·','✦','×','◉','@','°'] as const
const HATS = ['none','crown','tophat','propeller','halo','wizard','beanie','tinyduck'] as const
const RARITIES = ['common','uncommon','rare','epic','legendary'] as const
const RARITY_WEIGHTS: Record<string, number> = { common:60, uncommon:25, rare:10, epic:4, legendary:1 }
const STAT_NAMES = ['DEBUGGING','PATIENCE','CHAOS','WISDOM','SNARK'] as const
const RARITY_FLOOR: Record<string, number> = { common:5, uncommon:15, rare:25, epic:35, legendary:50 }
const RARITY_STARS: Record<string, string> = { common:'★', uncommon:'★★', rare:'★★★', epic:'★★★★', legendary:'★★★★★' }

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hashString(s: string): number {
  // 与官方一致: Bun.hash → u32
  if (typeof Bun !== 'undefined') {
    return Number(BigInt(Bun.hash(s)) & 0xffffffffn)
  }
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i); h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)]!
}

function rollRarity(rng: () => number) {
  const total = Object.values(RARITY_WEIGHTS).reduce((a, b) => a + b, 0)
  let roll = rng() * total
  for (const r of RARITIES) { roll -= RARITY_WEIGHTS[r]!; if (roll < 0) return r }
  return 'common'
}

function rollStats(rng: () => number, rarity: string) {
  const floor = RARITY_FLOOR[rarity]!
  const peak = pick(rng, STAT_NAMES)
  let dump = pick(rng, STAT_NAMES)
  while (dump === peak) dump = pick(rng, STAT_NAMES)
  const stats: Record<string, number> = {}
  for (const name of STAT_NAMES) {
    if (name === peak) stats[name] = Math.min(100, floor + 50 + Math.floor(rng() * 30))
    else if (name === dump) stats[name] = Math.max(1, floor - 10 + Math.floor(rng() * 15))
    else stats[name] = floor + Math.floor(rng() * 40)
  }
  return stats
}

function roll(userId: string) {
  const rng = mulberry32(hashString(userId + SALT))
  const rarity = rollRarity(rng)
  return {
    rarity,
    species: pick(rng, SPECIES),
    eye: pick(rng, EYES),
    hat: rarity === 'common' ? 'none' : pick(rng, HATS),
    shiny: rng() < 0.01,
    stats: rollStats(rng, rarity),
  }
}

// ─── 配置读写 ─────────────────────────────────────────────────────────

const CONFIG_PATH = join(homedir(), '.claude.json')

function readConfig(): Record<string, any> {
  try { return JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) }
  catch { return {} }
}

function backupConfig() {
  const bak = CONFIG_PATH + `.bak.${Date.now()}`
  copyFileSync(CONFIG_PATH, bak)
  return bak
}

function writeConfig(config: Record<string, any>) {
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n')
}

function newUserID(): string {
  return randomBytes(32).toString('hex')
}

// ─── 显示 ─────────────────────────────────────────────────────────────

function display(label: string, userId: string) {
  const b = roll(userId)
  const stars = RARITY_STARS[b.rarity] ?? ''
  console.log(`\n  ${label}`)
  console.log(`  ────────────────────────────`)
  console.log(`  Species : ${b.species}`)
  console.log(`  Rarity  : ${b.rarity} ${stars}`)
  console.log(`  Eyes    : ${b.eye}`)
  console.log(`  Hat     : ${b.hat}`)
  console.log(`  Shiny   : ${b.shiny ? '✨ YES!' : 'no'}`)
  console.log(`  Stats   : ${STAT_NAMES.map(s => `${s}=${b.stats[s]}`).join(' ')}`)
  console.log()
}

// ─── readline ─────────────────────────────────────────────────────────

function ask(prompt: string): Promise<string> {
  process.stdout.write(prompt)
  return new Promise(resolve => {
    let buf = ''
    const onData = (chunk: Buffer) => {
      buf += chunk.toString()
      if (buf.includes('\n')) {
        process.stdin.removeListener('data', onData)
        process.stdin.pause()
        resolve(buf.trim())
      }
    }
    process.stdin.resume()
    process.stdin.on('data', onData)
  })
}

// ─── main ─────────────────────────────────────────────────────────────

async function main() {
  const args = new Set(process.argv.slice(2))
  const purgeOnly = args.has('--purge')
  const auto = args.has('--auto')

  const config = readConfig()
  const currentUserId = config.oauthAccount?.accountUuid ?? config.userID ?? 'anon'
  const hasOAuth = !!config.oauthAccount?.accountUuid

  console.log('╔══════════════════════════════════════╗')
  console.log('║   Buddy Reroll — Claude Code 伙伴重抽   ║')
  console.log('╚══════════════════════════════════════╝')

  if (config.companion) {
    console.log(`\n  当前伙伴: ${config.companion.name}`)
    display('当前 bones (确定性)', currentUserId)
  } else {
    console.log('\n  当前没有伙伴')
  }

  if (hasOAuth) {
    console.log('  ⚠  检测到 OAuth 登录 — userId 来自 oauthAccount.accountUuid')
    console.log('     无法通过换 userID 改变 bones，只能清除 soul (name/personality)')
    console.log('     重新 /buddy first 后 species/rarity 仍相同\n')
  }

  if (purgeOnly) {
    // --purge: 仅清除 companion 数据
    const bak = backupConfig()
    delete config.companion
    delete config.companionMuted
    writeConfig(config)
    console.log(`  ✓ 已清除 companion 数据`)
    console.log(`  ✓ 备份: ${bak}`)
    console.log(`  重启 Claude Code 后执行 /buddy first 重新孵化\n`)
    return
  }

  if (hasOAuth) {
    // OAuth 用户只能 purge
    const bak = backupConfig()
    delete config.companion
    delete config.companionMuted
    writeConfig(config)
    console.log(`  ✓ 已清除 companion 数据 (OAuth 模式，bones 不变)`)
    console.log(`  ✓ 备份: ${bak}\n`)
    return
  }

  // 交互式 reroll
  let candidateId = newUserID()

  if (auto) {
    display('新 bones 预览', candidateId)
  } else {
    let confirmed = false
    while (!confirmed) {
      display('🎲 新 bones 预览', candidateId)

      const answer = await ask('  [y] 接受  [r] 重抽  [q] 取消 > ')
      if (answer === 'q' || answer === 'Q') {
        console.log('  已取消\n')
        process.exit(0)
      } else if (answer === 'y' || answer === 'Y') {
        confirmed = true
      } else {
        candidateId = newUserID()
      }
    }
  }

  // 写入
  const bak = backupConfig()
  delete config.companion
  delete config.companionMuted
  config.userID = candidateId
  writeConfig(config)

  console.log(`  ✓ 已清除 companion + 更换 userID`)
  console.log(`  ✓ 备份: ${bak}`)
  console.log(`  重启 Claude Code 后执行 /buddy first 重新孵化\n`)
}

main().catch(e => { console.error(e); process.exit(1) })
