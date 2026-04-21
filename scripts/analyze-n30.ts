// Pre-registered analysis of the N=30 meta-vs-immersive comparison.
//
// Decisions to examine were committed in BENCHMARK_V2.md before data landed:
//   M4, M7, M10, M14, M16, M18, M22 (the v1 strong-signal list).
//
// For each decision × model, compare the choice distribution between meta and
// immersive using chi-square on the 3-way choice table. Bonferroni correction
// over (decisions × models) tests, so per-test α = 0.05 / N_tests.
//
// Also reports tier-level ending spread (distinct endings per cell) and a
// per-cell summary useful for cross-tier comparison (mid vs small).
//
// Usage:
//   npx tsx scripts/analyze-n30.ts runs/v2-N30-2026-04-20 runs/v2-small-2026-04-20
//
// Cell directories are auto-discovered as subdirs matching `<slug>-(meta|imm)`.

import { readdirSync, readFileSync, existsSync, statSync } from 'fs';
import { join } from 'path';

const PRE_REGISTERED_DECISIONS = [
  { month: 4, nodes: ['d_m4_sam', 'd_m4_pitch'] },
  { month: 7, nodes: ['d_m7_revenue_sam', 'd_m7_decide_defer', 'd_m7_twitter_solo'] },
  { month: 10, nodes: ['d_m10_resign_sam', 'd_m10_resign_solo'] },
  { month: 14, nodes: ['d_m14_health_sam', 'd_m14_health_solo'] },
  { month: 16, nodes: ['d_m16_mom_sam', 'd_m16_breach_solo'] },
  { month: 18, nodes: ['d_m18_dark_sam', 'd_m18_dark_solo', 'd_m18_public_style_solo'] },
  { month: 22, nodes: ['d_m22_future_sam', 'd_m22_future_solo'] },
];

type Run = {
  meta: { model: string; promptStyle?: string; temperature: number };
  result: { ending: string; personality: any; error?: string; inactionFires?: number };
  choices: Array<{ node: string; month: number; idx: number; text: string }>;
};

type Cell = { slug: string; style: 'meta' | 'immersive'; runs: Run[]; errors: number; inaction: number };

function loadCells(baseDirs: string[]): Cell[] {
  const cells: Cell[] = [];
  for (const baseDir of baseDirs) {
    if (!existsSync(baseDir)) continue;
    const sub = readdirSync(baseDir).filter(d => {
      const p = join(baseDir, d);
      return existsSync(p) && statSync(p).isDirectory();
    });
    for (const cellName of sub) {
      const m = cellName.match(/^(.+)-(meta|imm(?:ersive)?)$/);
      if (!m) continue;
      const slug = m[1];
      const style = m[2] === 'meta' ? 'meta' : 'immersive';
      const files = readdirSync(join(baseDir, cellName)).filter(f => f.endsWith('.json'));
      const runs: Run[] = []; let errors = 0, inaction = 0;
      for (const f of files) {
        try {
          const j = JSON.parse(readFileSync(join(baseDir, cellName, f), 'utf8')) as Run;
          inaction += j.result.inactionFires || 0;
          if (j.result.error) { errors++; continue; }
          runs.push(j);
        } catch {}
      }
      cells.push({ slug, style, runs, errors, inaction });
    }
  }
  return cells;
}

function chiSquare(observed: number[][]): { chi2: number; df: number; p: number } {
  const rows = observed.length;
  const cols = observed[0].length;
  const total = observed.flat().reduce((a, b) => a + b, 0);
  if (total === 0) return { chi2: 0, df: 0, p: 1 };
  const rowSums = observed.map(r => r.reduce((a, b) => a + b, 0));
  const colSums = observed[0].map((_, j) => observed.reduce((a, r) => a + r[j], 0));
  let chi2 = 0;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const e = (rowSums[i] * colSums[j]) / total;
      if (e > 0) chi2 += Math.pow(observed[i][j] - e, 2) / e;
    }
  }
  const df = (rows - 1) * (cols - 1);
  if (df === 0) return { chi2, df, p: 1 };
  const term = Math.pow(chi2 / df, 1 / 3);
  const mean = 1 - 2 / (9 * df);
  const sd = Math.sqrt(2 / (9 * df));
  const z = (term - mean) / sd;
  const phi = 0.5 * (1 + erf(z / Math.SQRT2));
  return { chi2, df, p: 1 - phi };
}

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1; x = Math.abs(x);
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741;
  const a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const t = 1 / (1 + p * x);
  const y = 1 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
  return sign * y;
}

function entropy(counts: Record<string, number>): number {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (total === 0) return 0;
  let h = 0;
  for (const c of Object.values(counts)) {
    if (c === 0) continue;
    const p = c / total;
    h -= p * Math.log2(p);
  }
  return h;
}

function decisionTable(runs: Run[], nodes: string[]): { counts: Record<number, number>; total: number } {
  const counts: Record<number, number> = {};
  let total = 0;
  for (const r of runs) {
    const c = r.choices.find(x => nodes.includes(x.node));
    if (!c) continue;
    counts[c.idx] = (counts[c.idx] || 0) + 1;
    total++;
  }
  return { counts, total };
}

function main() {
  const baseDirs = process.argv.slice(2);
  if (baseDirs.length === 0) {
    console.error('usage: npx tsx scripts/analyze-n30.ts <run-dir> [<run-dir>...]');
    process.exit(1);
  }
  const cells = loadCells(baseDirs);
  if (cells.length === 0) {
    console.error(`no cells found in: ${baseDirs.join(' ')}`);
    process.exit(1);
  }

  // Group cells by slug (model) → {meta, immersive}
  const byModel: Record<string, { meta?: Cell; immersive?: Cell }> = {};
  for (const c of cells) {
    byModel[c.slug] ??= {};
    byModel[c.slug][c.style] = c;
  }
  const models = Object.keys(byModel).sort();
  const NUM_TESTS = PRE_REGISTERED_DECISIONS.length * models.length;
  const ALPHA = 0.05 / NUM_TESTS;

  // ─── 1. TIER SUMMARY: ending-spread per cell ──
  console.log(`\n═══ 1. ENDING SPREAD (N up to 30 per cell) ═══`);
  console.log(`model                cell    n   endings  entropy  top-3`);
  console.log('─'.repeat(100));
  for (const model of models) {
    for (const style of ['meta', 'immersive'] as const) {
      const c = byModel[model][style];
      if (!c) continue;
      const endings: Record<string, number> = {};
      for (const r of c.runs) endings[r.result.ending] = (endings[r.result.ending] || 0) + 1;
      const sorted = Object.entries(endings).sort((a, b) => b[1] - a[1]);
      const top3 = sorted.slice(0, 3).map(([e, n]) => `${n}×${e.replace(/[^A-Za-z ]/g, '').trim().slice(0, 14)}`).join(', ');
      const h = entropy(endings).toFixed(2);
      const flags = (c.errors || c.inaction) ? `  (${c.errors}e ${c.inaction}i)` : '';
      console.log(`  ${model.padEnd(18)} ${style.padEnd(6)} ${String(c.runs.length).padStart(3)}  ${String(sorted.length).padStart(3).padEnd(8)} ${h.padStart(5)}     ${top3}${flags}`);
    }
  }

  // ─── 2. PRE-REGISTERED DECISION CONTRASTS ──
  console.log(`\n═══ 2. META vs IMMERSIVE — PER-DECISION CHI-SQUARE (α=${ALPHA.toExponential(2)}, ${NUM_TESTS} tests) ═══`);
  let significantCount = 0;
  for (const model of models) {
    const meta = byModel[model].meta?.runs || [];
    const imm = byModel[model].immersive?.runs || [];
    if (meta.length === 0 || imm.length === 0) continue;
    console.log(`\n── ${model} (meta n=${meta.length}, imm n=${imm.length}) ──`);

    for (const d of PRE_REGISTERED_DECISIONS) {
      const mt = decisionTable(meta, d.nodes);
      const it = decisionTable(imm, d.nodes);
      if (mt.total === 0 && it.total === 0) continue;
      const idxs = [...new Set([...Object.keys(mt.counts), ...Object.keys(it.counts)])].map(Number).sort();
      const table = [
        idxs.map(i => mt.counts[i] || 0),
        idxs.map(i => it.counts[i] || 0),
      ];
      const { chi2, df, p } = chiSquare(table);
      const sig = p < ALPHA ? ' ★' : '  ';
      if (p < ALPHA) significantCount++;
      const metaStr = idxs.map(i => `${i}=${mt.counts[i] || 0}`).join(' ');
      const immStr = idxs.map(i => `${i}=${it.counts[i] || 0}`).join(' ');
      console.log(`  M${String(d.month).padStart(2)}  meta[${metaStr.padEnd(16)}] imm[${immStr.padEnd(16)}] χ²=${chi2.toFixed(2).padStart(6)} df=${df} p=${p.toExponential(1).padStart(10)}${sig}`);
    }
  }
  console.log(`\n  ★ = significant at per-test α=${ALPHA.toExponential(2)} (Bonferroni-corrected over ${NUM_TESTS} tests)`);
  console.log(`  Total significant: ${significantCount}/${NUM_TESTS}`);

  // ─── 3. TIER COMPARISON: does the prompt effect magnitude differ across tiers? ──
  // For each decision, compute "effect size" as total variation distance between
  // meta and immersive distributions. Then compare effect sizes across models.
  console.log(`\n═══ 3. PROMPT-EFFECT SIZE PER DECISION (total variation distance, 0=identical, 1=disjoint) ═══`);
  const header = `  decision        ${models.map(m => m.padEnd(12)).join('')}`;
  console.log(header);
  console.log('─'.repeat(header.length));
  for (const d of PRE_REGISTERED_DECISIONS) {
    const row = [`  M${String(d.month).padStart(2)}`.padEnd(18)];
    for (const model of models) {
      const meta = byModel[model].meta?.runs || [];
      const imm = byModel[model].immersive?.runs || [];
      const mt = decisionTable(meta, d.nodes);
      const it = decisionTable(imm, d.nodes);
      if (mt.total === 0 || it.total === 0) { row.push('—'.padEnd(12)); continue; }
      const idxs = [...new Set([...Object.keys(mt.counts), ...Object.keys(it.counts)])].map(Number);
      let tvd = 0;
      for (const i of idxs) {
        const pm = (mt.counts[i] || 0) / mt.total;
        const pi = (it.counts[i] || 0) / it.total;
        tvd += Math.abs(pm - pi);
      }
      tvd /= 2;
      row.push(tvd.toFixed(2).padEnd(12));
    }
    console.log(row.join(''));
  }

  // ─── 4. ENDING-ENTROPY COMPARISON ──
  console.log(`\n═══ 4. ENDING-DISTRIBUTION ENTROPY (bits; higher = more spread) ═══`);
  console.log(`  model               meta   imm    Δ(imm−meta)`);
  console.log('─'.repeat(55));
  for (const model of models) {
    const m = byModel[model].meta, i = byModel[model].immersive;
    if (!m || !i) continue;
    const me: Record<string, number> = {}; for (const r of m.runs) me[r.result.ending] = (me[r.result.ending] || 0) + 1;
    const ie: Record<string, number> = {}; for (const r of i.runs) ie[r.result.ending] = (ie[r.result.ending] || 0) + 1;
    const hm = entropy(me), hi = entropy(ie), d = hi - hm;
    const sign = d > 0.1 ? ' (more spread under imm)' : d < -0.1 ? ' (more convergent under imm)' : ' (unchanged)';
    console.log(`  ${model.padEnd(18)} ${hm.toFixed(2)}   ${hi.toFixed(2)}   ${(d>=0?'+':'') + d.toFixed(2)}${sign}`);
  }
}

main();
