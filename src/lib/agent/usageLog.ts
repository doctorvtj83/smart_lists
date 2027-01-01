/**
 * One log line per assistant turn (spec §7 "Logging").
 *
 * Numbers and ids only — never message content, tool results or names — so a household's lists do
 * not end up in Vercel's logs. These lines are the measured usage the §6.4 limits get calibrated
 * from (cachedTokens shows whether the prompt cache works).
 */

/** Everything one line carries. Adding a field means checking it carries no content. */
export interface TurnLogEntry {
  projectId: string;
  /** truncated: the final answer hit MAX_OUTPUT_TOKENS — the signal to recalibrate that budget. */
  outcome: "ok" | "round_limit" | "truncated" | "unavailable" | "error";
  rounds: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  durationMs: number;
}

/**
 * Writes the entry as ONE JSON line, which Vercel's log search can filter by `"event":"agent_turn"`.
 * The writer is injectable so tests can capture the line instead of spying on console.
 */
export function logTurnUsage(entry: TurnLogEntry, log: (line: string) => void = console.info): void {
  log(JSON.stringify({ event: "agent_turn", ...entry }));
}
