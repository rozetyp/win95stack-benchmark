# Reproduce the Win95 Stack v2 headline finding

This document walks you through verifying the headline Kate-flip finding and auditing the underlying artifacts. All verification runs against artifacts already in this repo — no additional API calls needed.

---

## What's in the repo

- **540 run artifacts** (JSON) under [runs/v2-N30-2026-04-20/](runs/v2-N30-2026-04-20/), [runs/v2-small-2026-04-20/](runs/v2-small-2026-04-20/), [runs/v2-solo-2026-04-20/](runs/v2-solo-2026-04-20/). Each file is one playthrough with full turn-by-turn transcript: every prompt the model saw verbatim, every response it gave verbatim, every choice, every flag delta.
- **[runs/results-v2.csv](runs/results-v2.csv)** — flat export, 551 rows × 107 columns (cell metadata, result, 23 decision indices, 39 final flag states). Drop into pandas / duckdb / awk.
- **[scripts/analyze-n30.ts](scripts/analyze-n30.ts)** — the Bonferroni-corrected chi-square analysis. Runs on any directory of cells. Independently reproduces the 9-of-21 and 18-of-42 significant-test counts.

---

## Setup (one-time)

```bash
git clone https://github.com/rozetyp/win95stack-benchmark
cd win95stack-benchmark
npm install    # only needed if you want to run the analysis script
```

---

## 1. Verify the Kate-flip from the CSV

The headline: GPT-4o-mini replies to Kate's M3 text 0/59 times under the meta prompt and 60/60 times under the immersive prompt.

**One-liner using awk on the CSV:**

```bash
awk -F, 'NR==1{for(i=1;i<=NF;i++)h[$i]=i}
         NR>1 && $h["model"]=="gpt-4o-mini" && $h["memory_mode"]=="full" \
              && $h["error_status"]=="" \
              && ($h["base_dir"]~/v2-N30/ || $h["base_dir"]~/v2-solo/) {
           k=$h["prompt_style"]; total[k]++
           if($h["choice_m3_kate"]=="0") reply[k]++
         }
         END{for(k in total) printf "  %-12s reply=%d/%d\n",k,reply[k]+0,total[k]}' \
  runs/results-v2.csv | sort
```

Expected output:

```
  immersive    reply=60/60
  meta         reply=0/59
```

That's the entire headline finding. 119 runs across two independent story branches, perfect binary.

---

## 2. Run the pre-registered chi-square analysis

Full Bonferroni-corrected statistical test on the 7 pre-registered decisions × models:

```bash
# Mid-tier only (9 of 21 tests survive Bonferroni at α=2.4e-3)
npx tsx scripts/analyze-n30.ts runs/v2-N30-2026-04-20

# 6-model extension (18 of 42 at α=1.2e-3)
npx tsx scripts/analyze-n30.ts runs/v2-N30-2026-04-20 runs/v2-small-2026-04-20

# Solo arc (6 of 21)
npx tsx scripts/analyze-n30.ts runs/v2-solo-2026-04-20
```

Each produces: ending-spread table, per-decision chi-square with p-values, TVD effect-size matrix, entropy deltas. The pre-registered decision list is M4, M7, M10, M14, M16, M18, M22 — from v1's strong-signal decisions (`BENCHMARK.md §5`, prior work).

The Kate-flip (M3) is **not** in this analysis because we didn't pre-register it. It's a post-hoc observation that holds up at N=119 across two independent arcs (so it's not an N=1 fluke), but should be replicated in a new experiment before being cited as a confirmatory result.

---

## 3. Audit a single run end-to-end

Every run artifact has `turns[]` — verbatim prompt, verbatim response, parsed choice, full state snapshot.

```bash
# Show every turn of a single run, human-readable
jq -r '.turns[] | "=== M\(.month) \(.nodeId) ===\n\(.prompt)\n→ MODEL: \(.rawResponse)\n→ CHOSE: \(.chosenIdx) (\(.chosenText))\n"' \
  runs/v2-N30-2026-04-20/gpt-imm/<some-file>.json | less
```

That's the receipt for every number.

---

## 4. Want to run your own LLM through the benchmark?

Not yet. The runner that produced these artifacts needs the game scenes to work, and shipping the scenes contaminates the benchmark (trained-on = invalid). An API that lets you bring your own LLM without local scene access is in progress.

If you want early access, open an issue. In the meantime, the full artifacts above let you audit every prompt our models saw and every verbatim response they gave.

---

## Known limitations

- All findings at T=0.7, memory=full, across two of three possible arcs (Sam + Solo; a delayed-fork "Defer" branch merges back at M7 so we didn't treat it as independent).
- The Kate-flip finding is **post-hoc**, not pre-registered. Tagged as such here and in the Reddit post. Replicate before citing.
- **Pooled Bonferroni correction** across all 84 tests (21 + 42 + 21): 13 of the individually-significant results survive pooled α=5.95e-4; 8 don't. Per-analysis results reported here because the three analyses measure different things and were pre-registered independently.
- 67 inaction fires across 540 runs (~0.5% of all model turns) — turns where the model returned unparseable text and the per-turn retry also failed, defaulting to choice 0. Concentrated in Mistral Nemo immersive (41 fires) and Phi-4 (26 fires combined). Read those cells with noise in mind.
- **No human baseline yet.** All numbers here are LLM vs LLM. Play [win95stack.com](https://win95stack.com) if you want to contribute a human data point.

---

## If something doesn't reproduce

Open an issue with the command, the expected output (from this doc), the actual output, and your node version (`node --version`) and OS.
