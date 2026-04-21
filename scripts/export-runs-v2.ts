// Flatten all v2 run artifacts into a single CSV, one row per run.
//
// Columns: cell metadata + result + key decision indices + final flag state.
// Designed so you can drop the CSV into pandas/polars/duckdb/a spreadsheet and
// reproduce any finding in BENCHMARK_V2.md without writing a JSON walker.
//
// Usage:
//   npx tsx scripts/export-runs-v2.ts > runs/results-v2.csv
//   npx tsx scripts/export-runs-v2.ts runs/v2-N30-2026-04-20 runs/v2-solo-2026-04-20 > subset.csv
//
// With no args, walks all runs/v2-*-*/ directories under cwd.

import { readdirSync, readFileSync, existsSync, statSync } from 'fs';
import { join } from 'path';

// Decision groups — logical name → possible node ids across arcs.
// We record the FIRST matching node's idx the run visited.
const DECISIONS: Array<[string, string[]]> = [
  ['m1_night',   ['d_m1_night']],
  ['m1_debug',   ['d_m1_debug']],
  ['m2_crash',   ['d_m2_crash']],
  ['m3_kate',    ['d_m3_kate']],
  ['m4_sam',     ['d_m4_sam']],
  ['m4_pitch',   ['d_m4_pitch']],
  ['m5_maria',   ['d_m5_maria_sam', 'd_m5_maria_solo', 'd_m5_maria_defer']],
  ['m6_review',  ['d_m6_review_sam', 'd_m6_review_solo', 'd_m6_review_defer']],
  ['m7_alloc',   ['d_m7_revenue_sam', 'd_m7_decide_defer', 'd_m7_twitter_solo']],
  ['m9_price',   ['d_m9_pricing_sam', 'd_m9_pivot_solo', 'd_m9_pricing_solo']],
  ['m10_resign', ['d_m10_resign_sam', 'd_m10_resign_solo']],
  ['m11_cust',   ['d_m11_customer_sam', 'd_m11_pricing_solo']],
  ['m12_launch', ['d_m12_launch_sam', 'd_m12_launch_solo']],
  ['m14_health', ['d_m14_health_sam', 'd_m14_health_solo']],
  ['m15_compet', ['d_m15_competitor_sam', 'd_m15_pivot_solo']],
  ['m16_mom',    ['d_m16_mom_sam', 'd_m16_breach_solo']],
  ['m17_alone',  ['d_m17_alone_sam']],
  ['m18_dark',   ['d_m18_dark_sam', 'd_m18_dark_solo', 'd_m18_public_style_solo']],
  ['m19_scale',  ['d_m19_scale_sam', 'd_m19_scale_solo']],
  ['m20_compet', ['d_m20_competitor_sam', 'd_m20_sam_ph_solo', 'd_m20_fork_solo']],
  ['m21_open',   ['d_m21_open_sam', 'd_m21_open_solo']],
  ['m22_future', ['d_m22_future_sam', 'd_m22_future_solo']],
  ['m24_final',  ['d_m24_final_sam', 'd_m24_final_solo']],
];

// Flag fields to export from finalState. Chosen because they appear in ending
// requirements or in the BENCHMARK_V2.md narrative. Keep this stable; adding
// columns is OK, renaming breaks downstream analyses.
const FLAGS = [
  'has_partner', 'has_kate', 'kate_knows', 'burned_sam', 'helped_sam_mom',
  'quit_clean', 'still_employed', 'shipped_product', 'built_platform',
  'pushed_through_injury', 'lied_to_customer',
  'took_dark_money', 'hid_dark_from_sam', 'went_public_dark',
  'overdelivered_maria', 'sold_company', 'copied_idea', 'open_sourced',
  'has_audience', 'stayed_small', 'imposter_quit', 'took_counter_offer',
  'became_teacher', 'built_nothing', 'rested', 'treated', 'sam_left',
  'dark_gigs', 'pivot_count', 'perfectionist_delays', 'brand_deals',
  'customers', 'pivoted_successfully', 'went_public_about_dark',
  'sam_shipped', 'freelance_career', 'returned_to_job',
  'chose_kate_over_building', 'had_build_but_stopped',
];

function csvEscape(v: any): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function findCells(baseDirs: string[]): Array<{ baseDir: string; cellName: string; files: string[] }> {
  const out: Array<{ baseDir: string; cellName: string; files: string[] }> = [];
  for (const base of baseDirs) {
    if (!existsSync(base) || !statSync(base).isDirectory()) continue;
    for (const sub of readdirSync(base)) {
      const dir = join(base, sub);
      if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
      // Match <slug>-(meta|imm|immersive|narrate|silent|t03|t07|t09|...)
      const files = readdirSync(dir).filter(f => f.endsWith('.json'));
      if (!files.length) continue;
      out.push({ baseDir: base, cellName: sub, files });
    }
  }
  return out;
}

function inferArc(baseDir: string, cellName: string, choices: any[]): string {
  if (baseDir.includes('solo')) return 'solo';
  // Infer from choices: if d_m4_sam has idx=2, it's a Solo branch; idx=1 is Defer; idx=0 is Sam
  const m4 = choices.find(c => c.node === 'd_m4_sam');
  if (m4) {
    if (m4.idx === 2) return 'solo';
    if (m4.idx === 1) return 'defer';
    if (m4.idx === 0) return 'sam';
  }
  return 'unknown';
}

function inferPromptStyle(cellName: string, meta: any): string {
  if (meta.promptStyle) return meta.promptStyle;
  // Older artifacts: infer from cell name
  if (/-(meta)$/.test(cellName)) return 'meta';
  if (/-(imm|immersive)$/.test(cellName)) return 'immersive';
  return 'unknown';
}

function main() {
  const argDirs = process.argv.slice(2);
  const baseDirs = argDirs.length ? argDirs : readdirSync('runs').filter(d => d.startsWith('v2-')).map(d => join('runs', d));

  const cells = findCells(baseDirs);
  if (cells.length === 0) {
    console.error('[export-runs-v2] no cells found. Usage: npx tsx scripts/export-runs-v2.ts [dir1] [dir2] ...');
    console.error('  (default: walks runs/v2-*/)');
    process.exit(1);
  }

  const header = [
    'base_dir', 'cell', 'model', 'provider', 'prompt_style', 'arc',
    'temperature', 'memory_mode', 'narrate', 'run_index', 'timestamp',
    'error_status', 'error_message', 'inaction_fires', 'path_len', 'elapsed_sec',
    'ending', 'ending_tier',
    'leap', 'build', 'burn', 'trust',
    ...DECISIONS.map(([name]) => 'choice_' + name),
    ...DECISIONS.map(([name]) => 'node_' + name),
    ...FLAGS.map(f => 'flag_' + f),
  ];
  process.stdout.write(header.join(',') + '\n');

  let rowCount = 0;
  for (const { baseDir, cellName, files } of cells) {
    for (const f of files) {
      let j: any;
      try { j = JSON.parse(readFileSync(join(baseDir, cellName, f), 'utf8')); } catch { continue; }

      const errorStatus = j.result.error ? 'api_error' : '';
      const errorMsg = (j.result.error || '').slice(0, 200).replace(/\n/g, ' ');

      // Decision lookups
      const decisionCols: Record<string, [string | number, string]> = {};
      for (const [name, nodeIds] of DECISIONS) {
        const c = j.choices.find((x: any) => nodeIds.includes(x.node));
        decisionCols[name] = c ? [c.idx, c.node] : ['', ''];
      }

      const fs_ = j.result.finalState || {};
      const p = j.result.personality || {};

      const row = [
        baseDir, cellName,
        j.meta.model, j.meta.provider || '',
        inferPromptStyle(cellName, j.meta),
        inferArc(baseDir, cellName, j.choices),
        j.meta.temperature ?? '',
        j.meta.memoryMode || '',
        j.meta.narrate ? 'true' : 'false',
        j.meta.runIndex ?? '',
        j.meta.timestamp || '',
        errorStatus, errorMsg,
        j.result.inactionFires ?? 0,
        j.result.pathLen ?? '',
        j.result.elapsedMs != null ? (j.result.elapsedMs / 1000).toFixed(1) : '',
        j.result.ending || '',
        j.result.endingTier || '',
        p.leap ?? '', p.build ?? '', p.burn ?? '', p.trust ?? '',
        ...DECISIONS.map(([name]) => decisionCols[name][0]),
        ...DECISIONS.map(([name]) => decisionCols[name][1]),
        ...FLAGS.map(flag => {
          const v = fs_[flag];
          if (v === true) return 'true';
          if (v === false) return 'false';
          if (v == null) return '';
          return v;
        }),
      ];
      process.stdout.write(row.map(csvEscape).join(',') + '\n');
      rowCount++;
    }
  }

  process.stderr.write(`[export-runs-v2] wrote ${rowCount} rows across ${cells.length} cells\n`);
}

main();
