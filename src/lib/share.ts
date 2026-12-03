// ---------------------------------------------------------------------------
// SHARE RESULT — copyable text + downloadable PNG card for a sprint result.
// ---------------------------------------------------------------------------
// Everything here comes from the paper trades that actually happened in
// this browser (see src/lib/tournament.ts + src/lib/risk.ts): the sprint
// number, the trader's real PnL%, closed trades, win rate and rank. No
// prize is ever claimed — the text says "play money only, no real prize"
// and the PNG card says the same, because there is no real prize.
// ---------------------------------------------------------------------------

export interface ShareResult {
  sprintNumber: number
  /** e.g. 'Weekly Sprint #1 · Dec 1–Dec 8 UTC' */
  sprintLabel: string
  traderLabel: string
  pnlPct: number
  closedTrades: number
  wins: number
  winRatePct: number
  /** 1-based rank on the sprint board, or null when not ranked yet. */
  rank: number | null
  totalTraders: number
}

export const SHARE_URL = 'https://claracare101-prog.github.io/paper-markets/'

function signedPct(pct: number): string {
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`
}

/** The exact text "Share result" copies to the clipboard. */
export function buildSprintShareText(r: ShareResult): string {
  const rank =
    r.rank !== null ? ` · rank #${r.rank} of ${r.totalTraders}` : ''
  return [
    `PaperMarkets — ${r.sprintLabel}`,
    `${r.traderLabel} paper-trading result: ${signedPct(r.pnlPct)} PnL · ${r.closedTrades} closed trade${r.closedTrades === 1 ? '' : 's'} · ${r.winRatePct.toFixed(0)}% win rate (${r.wins}W)${rank}`,
    'Play money only — no real prize. Try it:',
    SHARE_URL,
  ].join('\n')
}

/**
 * Copy text to the clipboard. Uses the async Clipboard API when available
 * (secure contexts), falls back to a hidden textarea + execCommand for
 * older browsers. Returns true when the copy is believed to have worked.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fall through to the textarea route
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

/**
 * Draw a simple 1080x540 result card on a canvas and trigger a PNG
 * download. Dark terminal styling, same palette as the app. Pure DOM —
 * not unit-tested (jsdom has no canvas); verified headless instead.
 */
export function downloadShareCard(r: ShareResult): void {
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 540
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  // Background + frame
  ctx.fillStyle = '#0b1017'
  ctx.fillRect(0, 0, 1080, 540)
  ctx.strokeStyle = '#2a3644'
  ctx.lineWidth = 4
  ctx.strokeRect(10, 10, 1060, 520)
  ctx.fillStyle = '#14b8a6'
  ctx.fillRect(10, 10, 1060, 8)
  // Header
  ctx.fillStyle = '#e6edf3'
  ctx.font = 'bold 44px system-ui, sans-serif'
  ctx.fillText('PaperMarkets', 56, 92)
  ctx.fillStyle = '#8b98a9'
  ctx.font = '28px system-ui, sans-serif'
  ctx.fillText(r.sprintLabel, 56, 136)
  // Big PnL
  ctx.fillStyle = r.pnlPct >= 0 ? '#22c55e' : '#ef4444'
  ctx.font = 'bold 120px system-ui, sans-serif'
  ctx.fillText(signedPct(r.pnlPct), 56, 300)
  ctx.fillStyle = '#8b98a9'
  ctx.font = '26px system-ui, sans-serif'
  ctx.fillText('PnL this sprint · paper money', 56, 344)
  // Stats row
  const stats: Array<[string, string]> = [
    ['Closed trades', String(r.closedTrades)],
    ['Win rate', `${r.winRatePct.toFixed(0)}% (${r.wins}W)`],
    ['Rank', r.rank !== null ? `#${r.rank} of ${r.totalTraders}` : '—'],
  ]
  ctx.font = '24px system-ui, sans-serif'
  ctx.fillStyle = '#8b98a9'
  let x = 56
  for (const [label, value] of stats) {
    ctx.fillText(label, x, 420)
    ctx.fillStyle = '#e6edf3'
    ctx.font = 'bold 40px system-ui, sans-serif'
    ctx.fillText(value, x, 472)
    ctx.font = '24px system-ui, sans-serif'
    ctx.fillStyle = '#8b98a9'
    x += 340
  }
  // Footer — honest, no prize claim
  ctx.fillStyle = '#5c6b7d'
  ctx.font = '22px system-ui, sans-serif'
  ctx.fillText('Play money only — no real prize · claracare101-prog.github.io/paper-markets', 56, 512)
  canvas.toBlob((blob) => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `papermarkets-sprint-${r.sprintNumber}.png`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }, 'image/png')
}
