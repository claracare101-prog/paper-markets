import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ColorType,
  CandlestickSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import { ConnectionProvider, WalletProvider, useConnection, useWallet } from '@solana/wallet-adapter-react'
import { WalletModalProvider, WalletMultiButton } from '@solana/wallet-adapter-react-ui'
import { PhantomWalletAdapter } from '@solana/wallet-adapter-wallets'
import { clusterApiUrl, Connection, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js'
import { MARKETS, STARTING_BALANCE, TAKER_FEE_RATE, fmtPrice, fmtSigned, fmtUsd } from './lib/markets'
import { fetchCandles, fetchLivePrices, loadSnapshot, type Candle, type PriceMap, type PriceSource } from './lib/prices'
import { payoutPerShare, resolveMarket, seedPredMarkets, selectResolutionPrice, type PredMarketState, type PredOutcome } from './lib/resolution'
import { COPY_TRADERS } from './lib/copyTraders'
import { loadBoard, recordBoardEntry, shortWallet, type BoardEntry } from './lib/leaderboard'
import { loadAnchors, recordAnchor, type AnchorRecord } from './lib/anchors'
import { fetchJupiterMarkets, type JupiterMarket } from './lib/jupiter'
import { fetchPythPricesLive, formatPythAge, isPythStale, pythDivergencePct, solscanAccountUrl, type PythQuote } from './lib/pyth'
import { fetchVelocityMarketLive, solscanAccountUrl as velocitySolscanUrl, type VelocityMarket } from './lib/velocity'
import { liqPrice, loadAccount, openFee, resetAccount, saveAccount, uid, unrealizedPnl, type AccountState, type Position, type Side } from './lib/store'
import { accountRisk, formatHolding, positionRisk } from './lib/risk'
import {
  clampThreshold,
  formatAlert,
  loadAlertHistory,
  loadAlertThreshold,
  newMarginCallAlerts,
  positionHealth,
  pruneFiredIds,
  recordAlerts,
  saveAlertHistory,
  saveAlertThreshold,
  type MarginCallAlert,
  type PositionDistance,
} from './lib/alerts'
import { buildSprintShareText, copyTextToClipboard, downloadShareCard, type ShareResult } from './lib/share'
import {
  emptyTournamentState,
  formatCountdown,
  loadTournament,
  rolloverIfNeeded,
  saveTournament,
  sprintLabel,
  sprintWindow,
  upsertTournamentEntry,
  type TournamentState,
} from './lib/tournament'

type View = 'terminal' | 'predictions' | 'copy' | 'journal' | 'tournament'

const NETWORK = clusterApiUrl('devnet')

// ---------------------------------------------------------------------------
// Chart — lightweight-charts candlesticks. Data always comes from somewhere:
// live CoinGecko, the build-time snapshot, or (never) an empty state. The
// "Chart unavailable" message was removed: the snapshot baked into the
// deploy guarantees the chart renders even if every live source is down,
// and the UI labels cached data honestly instead of erroring out.
// ---------------------------------------------------------------------------
function ChartPanel({ symbol, candles, livePrice, loading, staleLabel }: { symbol: string; candles: Candle[]; livePrice: number | null; loading: boolean; staleLabel: string | null }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const lineSeriesRef = useRef<ISeriesApi<'Line'> | null>(null)

  useEffect(() => {
    if (!containerRef.current) return
    const chart = createChart(containerRef.current, {
      width: containerRef.current.clientWidth,
      height: 380,
      layout: { background: { type: ColorType.Solid, color: '#10151c' }, textColor: '#8b98a9' },
      grid: { vertLines: { color: '#1a2230' }, horzLines: { color: '#1a2230' } },
      timeScale: { borderColor: '#2a3644', timeVisible: true },
      rightPriceScale: { borderColor: '#2a3644' },
      crosshair: { vertLine: { color: '#2a3644', labelBackgroundColor: '#2a3644' }, horzLine: { color: '#2a3644', labelBackgroundColor: '#2a3644' } },
    })
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: '#0ecb81', downColor: '#f6465d', borderVisible: false, wickUpColor: '#0ecb81', wickDownColor: '#f6465d',
    })
    const line = chart.addSeries(LineSeries, {
      color: '#f0b90b', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
    })
    chartRef.current = chart
    candleSeriesRef.current = candles
    lineSeriesRef.current = line
    const ro = new ResizeObserver(() => {
      if (containerRef.current && chartRef.current) {
        chartRef.current.applyOptions({ width: containerRef.current.clientWidth })
      }
    })
    ro.observe(containerRef.current)
    return () => { ro.disconnect(); chart.remove(); chartRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!candleSeriesRef.current) return
    candleSeriesRef.current.setData(
      candles.map((c) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close })),
    )
    if (candles.length > 0) chartRef.current?.timeScale().scrollToRealTime()
  }, [candles, symbol])

  // Live price line: one point per minute, updated on every tick.
  useEffect(() => {
    if (!lineSeriesRef.current || livePrice === null || candles.length === 0) return
    const t = (Math.floor(Date.now() / 60000) * 60) as UTCTimestamp
    lineSeriesRef.current.update({ time: t, value: livePrice })
  }, [livePrice, candles.length])

  return (
    <div className="relative rounded border border-line bg-panel">
      <div ref={containerRef} className="w-full" />
      {staleLabel && candles.length > 0 && (
        <div className="absolute left-2 top-2 z-10 rounded bg-gold/15 px-2 py-1 text-[11px] font-semibold text-gold">
          Cached chart · {staleLabel} — live feed retrying
        </div>
      )}
      {loading && candles.length === 0 && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-panel/70 text-sm text-mut">Loading chart…</div>
      )}
      {candles.length === 0 && !loading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-panel/70 text-sm text-mut">
          Chart data is still loading — prices in the ticker keep updating.
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Small shared bits
// ---------------------------------------------------------------------------
function Pill({ children, tone }: { children: React.ReactNode; tone: 'up' | 'down' | 'mut' | 'gold' }) {
  const cls = tone === 'up' ? 'bg-up/15 text-up' : tone === 'down' ? 'bg-down/15 text-down' : tone === 'gold' ? 'bg-gold/15 text-gold' : 'bg-panel2 text-mut'
  return <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-semibold ${cls}`}>{children}</span>
}

function Panel({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded border border-line bg-panel">
      <header className="flex items-center justify-between border-b border-line px-3 py-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-mut">{title}</h2>
        {right}
      </header>
      <div className="p-3">{children}</div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Share result — copies the sprint result text (built only from this
// browser's real paper trades) and downloads a simple PNG result card.
// No prize is claimed anywhere: play money only.
// ---------------------------------------------------------------------------
function ShareButtons({ share }: { share: ShareResult | null }) {
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState(false)
  if (!share) return null
  const onCopy = async () => {
    const ok = await copyTextToClipboard(buildSprintShareText(share))
    if (ok) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } else {
      setCopied(false)
    }
  }
  const onCard = () => {
    downloadShareCard(share)
    setSaved(true)
    window.setTimeout(() => setSaved(false), 2500)
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        onClick={onCopy}
        title="Copy your sprint result as text — sprint, PnL%, closed trades, win rate, rank"
        className="rounded border border-teal/60 bg-teal/10 px-3 py-1.5 text-xs font-bold text-teal hover:bg-teal/20"
      >
        {copied ? 'Copied ✓' : 'Share result'}
      </button>
      <button
        onClick={onCard}
        title="Download a simple PNG card with your sprint result"
        className="rounded border border-line2 px-3 py-1.5 text-xs font-bold text-mut hover:text-txt"
      >
        {saved ? 'Card saved ✓' : 'Download card (.png)'}
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Main app (inside the wallet providers)
// ---------------------------------------------------------------------------
function PaperApp() {
  const [account, setAccount] = useState<AccountState>(loadAccount)
  const [prices, setPrices] = useState<PriceMap | null>(null)
  const [priceError, setPriceError] = useState<string | null>(null)
  const [priceSource, setPriceSource] = useState<PriceSource | null>(null)
  const [snapshotAt, setSnapshotAt] = useState<string | null>(null)
  const [chartSource, setChartSource] = useState<'coingecko' | 'snapshot' | null>(null)
  const [lastTickAt, setLastTickAt] = useState<number>(0)
  const [symbol, setSymbol] = useState('SOL')
  const [view, setView] = useState<View>('terminal')
  const [side, setSide] = useState<Side>('long')
  const [leverage, setLeverage] = useState(5)
  const [margin, setMargin] = useState('100')
  const [timeframe, setTimeframe] = useState<1 | 7>(1)
  const [candles, setCandles] = useState<Candle[]>([])
  const [chartLoading, setChartLoading] = useState(false)
  const [predMarkets, setPredMarkets] = useState<PredMarketState[]>(seedPredMarkets)
  const [predAmounts, setPredAmounts] = useState<Record<string, string>>({})
  const [toast, setToast] = useState<{ msg: string; kind: 'ok' | 'err' } | null>(null)
  const [showHow, setShowHow] = useState(false)
  const [anchorStatus, setAnchorStatus] = useState<string | null>(null)
  const [anchorBusy, setAnchorBusy] = useState(false)
  const [solBalance, setSolBalance] = useState<number | null>(null)
  const [board, setBoard] = useState<BoardEntry[]>(loadBoard)
  const [jup, setJup] = useState<Record<string, JupiterMarket> | null>(null)
  const [jupError, setJupError] = useState(false)
  // Pyth oracle, read on-chain (see src/lib/pyth.ts). Same degrade rule
  // as Jupiter: a failed poll never touches the rest of the app.
  const [pyth, setPyth] = useState<Record<string, PythQuote | null> | null>(null)
  const [pythError, setPythError] = useState(false)
  const [pythEndpoint, setPythEndpoint] = useState<string | null>(null)
  // Velocity SOL-PERP market, read on-chain (see src/lib/velocity.ts).
  // Drift is dead (paused 1 Apr 2026) — Velocity is its live successor.
  // Same degrade rule as Pyth: a failed poll never touches the app.
  const [velocity, setVelocity] = useState<VelocityMarket | null>(null)
  const [velocityError, setVelocityError] = useState(false)
  const [velocityEndpoint, setVelocityEndpoint] = useState<string | null>(null)
  const [anchors, setAnchors] = useState<AnchorRecord[]>(loadAnchors)
  // Margin-call alerts — the app's ONE alert system (src/lib/alerts.ts).
  // Threshold is user-settable (default 10%); history persists in
  // localStorage. firedRef remembers which positions already alerted for
  // the current dip, so a position below threshold never spams an alert
  // on every 5s price tick.
  const [alertThreshold, setAlertThreshold] = useState<number>(loadAlertThreshold)
  const [alertHistory, setAlertHistory] = useState<MarginCallAlert[]>(loadAlertHistory)
  const firedAlertRef = useRef<Set<string>>(new Set())
  // Weekly Sprint tournament (localStorage only — traders of this browser).
  // Loaded once; rolls over to the next sprint automatically when the
  // window ends, archiving the previous sprint's winner.
  const [tournament, setTournament] = useState<TournamentState>(() => {
    const now = Date.now()
    const w = sprintWindow(now)
    const loaded = loadTournament()
    if (!loaded) {
      const s = emptyTournamentState(w.id)
      saveTournament(s)
      return s
    }
    return rolloverIfNeeded(loaded, now).state
  })
  // Ticking clock for the sprint countdown (1s).
  const [nowMs, setNowMs] = useState<number>(() => Date.now())

  const { connection } = useConnection()
  const { publicKey, sendTransaction, connected } = useWallet()
  const candleCache = useRef<Record<string, Candle[]>>({})
  const backoffUntil = useRef(0)

  const showToast = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ msg, kind })
    window.setTimeout(() => setToast(null), 4500)
  }, [])

  const updateAccount = useCallback((fn: (a: AccountState) => AccountState) => {
    setAccount((prev) => {
      const next = fn(prev)
      saveAccount(next)
      return next
    })
  }, [])

  // --- Snapshot first: the chart + ticker render from the data baked into
  // the deploy immediately, before any live call answers (or fails). -------
  useEffect(() => {
    loadSnapshot().then((snap) => {
      if (!snap) return
      setSnapshotAt(snap.fetchedAt)
      setPrices((prev) => prev ?? snap.prices)
      setPriceSource((prev) => prev ?? 'snapshot')
    })
  }, [])

  // --- Live prices: one combined CoinGecko call every 5s, CoinPaprika
  // fallback, snapshot last resort (all inside fetchLivePrices). -----------
  useEffect(() => {
    let alive = true
    let timer: number
    const tick = async () => {
      if (Date.now() < backoffUntil.current) return
      try {
        const { prices: p, source } = await fetchLivePrices()
        if (!alive) return
        setPrices(p)
        setPriceSource(source)
        setLastTickAt(Date.now())
        setPriceError(null)
        if (source === 'snapshot') backoffUntil.current = Date.now() + 30000
      } catch (e) {
        if (!alive) return
        const msg = e instanceof Error ? e.message : 'price error'
        setPriceError(msg === 'rate-limited' ? 'CoinGecko rate limit — retrying with backoff' : 'Price feed error — retrying')
        if (msg === 'rate-limited') backoffUntil.current = Date.now() + 30000
      }
    }
    tick()
    timer = window.setInterval(tick, 5000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [])

  // --- Candles: snapshot first (instant, always in the bundle), then live.
  // The snapshot is awaited BEFORE the live fetch so a slow/failed live
  // call can never leave the chart empty — the old code raced the two and
  // the snapshot could be missed entirely when the live fetch failed fast.
  useEffect(() => {
    let alive = true
    const key = `${symbol}-${timeframe}`
    const cached = candleCache.current[key]
    if (cached) { setCandles(cached); setChartSource('coingecko'); return }
    const def = MARKETS.find((m) => m.symbol === symbol)!
    setChartLoading(true)
    ;(async () => {
      const snap = await loadSnapshot()
      const snapCandles = snap?.candles[symbol]?.[String(timeframe)]
      if (alive && snapCandles && snapCandles.length > 0) {
        setCandles(snapCandles)
        setChartSource('snapshot')
      }
      try {
        const { candles: c, source } = await fetchCandles(def.coingeckoId, timeframe)
        if (!alive) return
        if (source === 'coingecko') candleCache.current[key] = c
        setCandles(c)
        setChartSource(source)
      } catch {
        // Snapshot candles (if any) stay on screen.
      } finally {
        if (alive) setChartLoading(false)
      }
    })()
    return () => { alive = false }
  }, [symbol, timeframe])

  // --- Devnet SOL balance when wallet connected -----------------------------
  useEffect(() => {
    if (!publicKey) { setSolBalance(null); return }
    connection.getBalance(publicKey).then((lamports) => setSolBalance(lamports / LAMPORTS_PER_SOL)).catch(() => setSolBalance(null))
  }, [publicKey, connection])

  // --- Real perps from Jupiter (read-only, no wallet, no signing) -----------
  // Live mainnet numbers from a real on-chain Solana perps venue, polled
  // every 30s. If Jupiter is unreachable the panel degrades to a retry
  // note — the rest of the app never depends on it.
  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const data = await fetchJupiterMarkets()
        if (!alive) return
        if (Object.keys(data).length > 0) {
          setJup((prev) => ({ ...prev, ...data }))
          setJupError(false)
        }
        // Empty data with previous data on screen: keep showing the old
        // numbers, the next poll retries silently.
      } catch {
        if (alive) setJupError(true)
      }
    }
    load()
    const timer = window.setInterval(load, 30000)
    return () => { alive = false; window.clearInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // --- Pyth oracle, read on-chain (read-only, no wallet, no signing) ------
  // Tries the public mainnet RPCs in order (PublicNode first — the
  // official endpoint 403s from some networks) and shows which one
  // answered. Polled every 30s. A feed that is missing or unparseable
  // shows as unavailable for that row only; a stale feed (BONK has no
  // live updater) shows STALE with its last publish time instead of a
  // fresh-looking number.
  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const { quotes, endpoint } = await fetchPythPricesLive()
        if (!alive) return
        setPyth(quotes)
        setPythEndpoint(endpoint)
        setPythError(false)
      } catch {
        if (alive) setPythError(true)
      }
    }
    load()
    const timer = window.setInterval(load, 30000)
    return () => { alive = false; window.clearInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // --- Velocity SOL-PERP market, read on-chain (read-only) --------------
  // The live perp engine behind the paper perps: one getAccountInfo for
  // the market account, plus getSlot for freshness. Polled every 30s.
  // If Velocity is unreachable or the market stops being Active, the
  // panel degrades to a retry note — the rest of the app never depends
  // on it.
  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const { market, endpoint } = await fetchVelocityMarketLive()
        if (!alive) return
        setVelocity(market)
        setVelocityEndpoint(endpoint)
        setVelocityError(false)
      } catch {
        if (alive) setVelocityError(true)
      }
    }
    load()
    const timer = window.setInterval(load, 30000)
    return () => { alive = false; window.clearInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const markPrice = useCallback((sym: string): number | null => {
    const p = prices?.[sym]
    return p ? p.price : null
  }, [prices])

  const totalUnrealized = useMemo(() => {
    return account.positions.reduce((sum, pos) => {
      const mark = markPrice(pos.symbol)
      return sum + (mark === null ? 0 : unrealizedPnl(pos, mark))
    }, 0)
  }, [account.positions, markPrice])

  const realizedPnl = useMemo(
    () => account.trades.reduce((s, t) => s + (t.pnl ?? 0), 0),
    [account.trades],
  )
  const totalPnl = realizedPnl + totalUnrealized
  const equity = account.balance + account.positions.reduce((s, p) => s + p.margin, 0) + totalUnrealized

  // --- Auto-liquidation + auto-resolution on every price tick ---------------
  useEffect(() => {
    if (!prices) return
    // Liquidations
    setAccount((prev) => {
      const liq: Position[] = []
      const kept: Position[] = []
      for (const pos of prev.positions) {
        const mark = prices[pos.symbol]?.price
        if (mark === undefined) { kept.push(pos); continue }
        const liqAt = liqPrice(pos.entry, pos.side, pos.leverage)
        const hit = pos.side === 'long' ? mark <= liqAt : mark >= liqAt
        if (hit) liq.push(pos); else kept.push(pos)
      }
      if (liq.length === 0) return prev
      const trades = liq.map((pos) => ({
        id: uid(), symbol: pos.symbol, side: pos.side, action: 'LIQUIDATED' as const,
        entry: pos.entry, exit: liqPrice(pos.entry, pos.side, pos.leverage),
        leverage: pos.leverage, margin: pos.margin, pnl: -pos.margin, fee: 0, at: Date.now(),
        note: `Liquidated at ${fmtPrice(pos.symbol, liqPrice(pos.entry, pos.side, pos.leverage))}`,
      }))
      const next: AccountState = {
        ...prev,
        positions: kept,
        trades: [...trades, ...prev.trades],
        copiedPositionIds: prev.copiedPositionIds.filter((id) => kept.some((k) => k.id === id)),
      }
      saveAccount(next)
      return next
    })
    // Prediction-market resolution (deterministic — see lib/resolution.ts).
    // Resolution price: fresh on-chain Pyth first, CoinGecko fallback.
    setPredMarkets((prevMarkets) => {
      let changed = false
      const now = Date.now()
      const nextMarkets = prevMarkets.map((m) => {
        if (m.status !== 'open' || now < m.expiryMs) return m
        const pythQuote = pyth?.[m.symbol]
        const selected = selectResolutionPrice(
          pythQuote ? { price: pythQuote.price, ageSec: Math.max(0, Math.floor(now / 1000) - pythQuote.publishTime) } : null,
          prices[m.symbol]?.price ?? null,
        )
        if (!selected) return { ...m, status: 'pending' as const }
        const outcome = resolveMarket(m, selected.price)
        changed = true
        return { ...m, status: 'resolved' as const, outcome, resolvedPrice: selected.price, resolvedSource: selected.source, resolvedAtMs: now }
      })
      if (!changed) return prevMarkets
      // Credit payouts for resolved markets
      setAccount((prev) => {
        let credit = 0
        const bets = prev.predBets.map((b) => {
          if (b.paidOut) return b
          const m = nextMarkets.find((x) => x.id === b.marketId)
          if (!m || m.status !== 'resolved' || !m.outcome) return b
          const payout = b.shares * payoutPerShare(b.side, m.outcome)
          credit += payout
          return { ...b, paidOut: true, payout }
        })
        if (credit === 0 && bets.every((b, i) => b === prev.predBets[i])) return prev
        const next = { ...prev, balance: prev.balance + credit, predBets: bets }
        saveAccount(next)
        return next
      })
      return nextMarkets
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prices, pyth])

  // --- Margin-call alerts: on every price tick, check each open
  // position's liquidation distance against the user's threshold.
  // Fires once per dip per position; recorded in alert history.
  useEffect(() => {
    if (!prices) return
    const distances: PositionDistance[] = []
    for (const pos of account.positions) {
      const mark = prices[pos.symbol]?.price
      if (mark === undefined) continue
      distances.push({
        positionId: pos.id,
        symbol: pos.symbol,
        side: pos.side,
        leverage: pos.leverage,
        liqDistancePct: positionRisk(pos, mark).liqDistancePct,
      })
    }
    firedAlertRef.current = pruneFiredIds(firedAlertRef.current, distances, alertThreshold)
    const fresh = newMarginCallAlerts(distances, alertThreshold, firedAlertRef.current)
    if (fresh.length === 0) return
    for (const a of fresh) firedAlertRef.current.add(a.positionId)
    setAlertHistory((prev) => {
      const next = recordAlerts(prev, fresh)
      saveAlertHistory(next)
      return next
    })
    showToast(`⚠ Margin call: ${fresh.map(formatAlert).join(' · ')}`, 'err')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prices, account.positions, alertThreshold])

  // --- Perp order -----------------------------------------------------------
  const placeOrder = () => {
    const mark = markPrice(symbol)
    if (mark === null) { showToast('No live price yet — wait a second and retry.', 'err'); return }
    const marginNum = parseFloat(margin)
    if (!Number.isFinite(marginNum) || marginNum <= 0) { showToast('Enter a margin amount greater than 0.', 'err'); return }
    if (marginNum < 10) { showToast('Minimum margin is $10 play USDC.', 'err'); return }
    const notional = marginNum * leverage
    const fee = openFee(notional)
    if (marginNum + fee > account.balance) {
      showToast(`Not enough balance — need ${fmtUsd(marginNum + fee)} (margin + fee).`, 'err')
      return
    }
    const pos: Position = {
      id: uid(), symbol, side, entry: mark, leverage, margin: marginNum, notional, openedAt: Date.now(),
    }
    updateAccount((prev) => ({
      ...prev,
      balance: prev.balance - marginNum - fee,
      positions: [...prev.positions, pos],
      trades: [{ id: uid(), symbol, side, action: 'OPEN', entry: mark, leverage, margin: marginNum, fee, at: Date.now() }, ...prev.trades],
    }))
    showToast(`${side === 'long' ? 'Long' : 'Short'} ${symbol} opened at ${fmtPrice(symbol, mark)} · ${leverage}x · ${fmtUsd(notional)} notional.`)
  }

  const closePosition = (pos: Position) => {
    const mark = markPrice(pos.symbol)
    if (mark === null) { showToast('No live price yet — retry in a second.', 'err'); return }
    const pnl = unrealizedPnl(pos, mark)
    const fee = openFee(pos.notional)
    updateAccount((prev) => ({
      ...prev,
      balance: prev.balance + pos.margin + pnl - fee,
      positions: prev.positions.filter((p) => p.id !== pos.id),
      copiedPositionIds: prev.copiedPositionIds.filter((id) => id !== pos.id),
      trades: [{ id: uid(), symbol: pos.symbol, side: pos.side, action: 'CLOSE', entry: pos.entry, exit: mark, leverage: pos.leverage, margin: pos.margin, pnl, fee, at: Date.now() }, ...prev.trades],
    }))
    showToast(`Closed ${pos.symbol} ${pos.side} — realized ${fmtSigned(pnl - fee)} after fees.`)
  }

  // --- Prediction bet ---------------------------------------------------------
  const buyPrediction = (m: PredMarketState, outcomeSide: PredOutcome) => {
    const amount = parseFloat(predAmounts[m.id] ?? '10')
    if (!Number.isFinite(amount) || amount < 1) { showToast('Minimum bet is $1 play USDC.', 'err'); return }
    if (amount > account.balance) { showToast('Not enough balance for that bet.', 'err'); return }
    const price = outcomeSide === 'YES' ? m.yesPrice : m.noPrice
    const shares = amount / price
    updateAccount((prev) => ({
      ...prev,
      balance: prev.balance - amount,
      predBets: [...prev.predBets, { id: uid(), marketId: m.id, side: outcomeSide, shares, price, cost: amount, at: Date.now() }],
    }))
    // Simple price impact: the bought side gets a little more expensive.
    setPredMarkets((prev) =>
      prev.map((x) => {
        if (x.id !== m.id) return x
        const shift = Math.min(0.05, (amount / 100) * 0.005)
        const yes = outcomeSide === 'YES'
          ? Math.min(0.95, x.yesPrice + shift)
          : Math.max(0.05, x.yesPrice - shift)
        return { ...x, yesPrice: Math.round(yes * 100) / 100, noPrice: Math.round((1 - yes) * 100) / 100, volume: x.volume + amount }
      }),
    )
    showToast(`Bought ${shares.toFixed(1)} ${outcomeSide} shares @ $${price.toFixed(2)} — pays $${shares.toFixed(2)} if ${outcomeSide} wins.`)
  }

  // --- Copy trading -----------------------------------------------------------
  const copyTrader = (traderId: string) => {
    const trader = COPY_TRADERS.find((t) => t.id === traderId)
    if (!trader) return
    if (account.copying === traderId) { showToast(`Already copying ${trader.name}.`, 'err'); return }
    const legs = trader.positions
      .map((cp) => {
        const mark = markPrice(cp.symbol)
        if (mark === null) return null
        const marginAmt = Math.max(10, Math.round((account.balance * cp.sizePct) / 100))
        return { cp, mark, marginAmt }
      })
      .filter((x): x is { cp: (typeof trader.positions)[number]; mark: number; marginAmt: number } => x !== null)
    const totalMargin = legs.reduce((s, l) => s + l.marginAmt, 0)
    const totalFees = legs.reduce((s, l) => s + openFee(l.marginAmt * l.cp.leverage), 0)
    if (totalMargin + totalFees > account.balance) { showToast('Not enough balance to mirror all of this trader\u2019s positions.', 'err'); return }
    const now = Date.now()
    const newPositions: Position[] = legs.map(({ cp, mark, marginAmt }) => ({
      id: uid(), symbol: cp.symbol, side: cp.side, entry: mark, leverage: cp.leverage,
      margin: marginAmt, notional: marginAmt * cp.leverage, openedAt: now, copiedFrom: trader.name,
    }))
    const newTrades = legs.map(({ cp, mark, marginAmt }) => ({
      id: uid(), symbol: cp.symbol, side: cp.side, action: 'OPEN' as const, entry: mark,
      leverage: cp.leverage, margin: marginAmt, fee: openFee(marginAmt * cp.leverage), at: now,
      note: `Copied from ${trader.name}`,
    }))
    updateAccount((prev) => ({
      ...prev,
      balance: prev.balance - totalMargin - totalFees,
      positions: [...prev.positions, ...newPositions],
      trades: [...newTrades, ...prev.trades],
      copying: traderId,
      copiedPositionIds: [...prev.copiedPositionIds, ...newPositions.map((p) => p.id)],
    }))
    showToast(`Copying ${trader.name} — mirrored ${newPositions.length} position(s), ${fmtUsd(totalMargin)} margin.`)
  }

  const stopCopying = () => {
    updateAccount((prev) => ({ ...prev, copying: null, copiedPositionIds: [] }))
    showToast('Stopped copying. Your mirrored positions stay open — close them anytime.')
  }

  // --- Journal anchoring on devnet --------------------------------------------
  const anchorJournal = async () => {
    if (!connected || !publicKey) {
      setAnchorStatus('Wallet not connected. Connect Phantom (devnet) above to anchor — the journal itself is safe in your browser either way.')
      return
    }
    if (account.trades.length === 0) {
      setAnchorStatus('No trades in the journal yet — open and close a position first.')
      return
    }
    setAnchorBusy(true)
    setAnchorStatus('Building memo transaction…')
    try {
      const journal = JSON.stringify(account.trades.slice(0, 50))
      const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(journal).buffer as ArrayBuffer)
      const hash = Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, '0')).join('')
      const memo = `PaperMarkets journal ${hash.slice(0, 16)} | ${account.trades.length} trades | ${new Date().toISOString()}`
      const conn = new Connection(NETWORK, 'confirmed')
      const { blockhash } = await conn.getLatestBlockhash()
      const tx = new Transaction({ feePayer: publicKey, recentBlockhash: blockhash })
      tx.add(new TransactionInstruction({
        keys: [],
        programId: new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'),
        data: Buffer.from(memo, 'utf8'),
      }))
      tx.add(SystemProgram.transfer({ fromPubkey: publicKey, toPubkey: publicKey, lamports: 0 }))
      const sig = await sendTransaction(tx, conn)
      setAnchors(recordAnchor({ sig, hash: hash.slice(0, 16), trades: account.trades.length, at: Date.now() }))
      setAnchorStatus(`Anchored on devnet ✓  ${sig} — verify: https://explorer.solana.com/tx/${sig}?cluster=devnet`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'unknown error'
      setAnchorStatus(`Anchor failed (best-effort only, nothing lost): ${msg}. Make sure Phantom is on devnet and has a little devnet SOL from the faucet.`)
    } finally {
      setAnchorBusy(false)
    }
  }

  const selected = MARKETS.find((m) => m.symbol === symbol)!
  const live = prices?.[symbol]
  const notional = (parseFloat(margin) || 0) * leverage
  const fee = openFee(notional)
  const liq = live ? liqPrice(live.price, side, leverage) : null
  const copyingTrader = COPY_TRADERS.find((t) => t.id === account.copying)
  // Real board rank: position among wallet-keyed traders. Guests have no rank.
  const myRealRank = useMemo(() => {
    if (!publicKey) return null
    const wallet = publicKey.toBase58()
    const others = board.filter((e) => e.wallet !== wallet)
    return others.filter((e) => e.pnl > totalPnl).length + 1
  }, [board, publicKey, totalPnl])

  // Keep this wallet's board entry in sync with the paper account.
  useEffect(() => {
    if (!publicKey) return
    setBoard(recordBoardEntry(publicKey.toBase58(), account, totalPnl))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, totalPnl, publicKey])

  // --- Weekly Sprint tournament ---------------------------------------------
  // Every paper trader in this browser joins automatically — guest and
  // wallet alike. The entry is derived from the real paper account only:
  // equity now, closed trades and wins from the trade journal.
  const sprint = sprintWindow(nowMs)
  const traderId = publicKey ? publicKey.toBase58() : 'guest'
  const traderLabel = publicKey ? shortWallet(publicKey.toBase58()) : 'Guest (this browser)'
  const closedStats = useMemo(() => {
    const closed = account.trades.filter((t) => t.action === 'CLOSE' || t.action === 'LIQUIDATED')
    return { closed: closed.length, wins: closed.filter((t) => (t.pnl ?? 0) - t.fee > 0).length }
  }, [account.trades])
  const mySprintRank = useMemo(() => {
    const idx = tournament.entries.findIndex((e) => e.traderId === traderId)
    return idx >= 0 ? idx + 1 : null
  }, [tournament.entries, traderId])
  const mySprintEntry = tournament.entries.find((e) => e.traderId === traderId) ?? null
  const sprintLeader = tournament.entries[0] ?? null

  // Ticking clock for the countdown.
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  // Roll over to the next sprint when the window ends while the app is open.
  useEffect(() => {
    setTournament((prev) => {
      if (sprintWindow(nowMs).id === prev.sprintId) return prev
      return rolloverIfNeeded(prev, nowMs).state
    })
  }, [nowMs])

  // Keep this trader's sprint entry in sync with the paper account.
  useEffect(() => {
    setTournament((prev) => {
      const rolled = rolloverIfNeeded(prev, Date.now()).state
      const nextEntries = upsertTournamentEntry(
        rolled.entries, traderId, traderLabel, equity, closedStats.closed, closedStats.wins,
      )
      const next: TournamentState = { ...rolled, entries: nextEntries }
      saveTournament(next)
      return next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, equity, traderId])

  // Risk dashboard figures — computed from this paper account's real trades.
  const risk = useMemo(() => accountRisk(account, equity), [account, equity])

  // Positions currently below the margin-call threshold (live, for the
  // banner + the red badge on the position row).
  const activeMarginCalls = useMemo(() => {
    const out: { pos: Position; liqDistancePct: number }[] = []
    for (const pos of account.positions) {
      const mark = markPrice(pos.symbol)
      if (mark === null) continue
      const d = positionRisk(pos, mark).liqDistancePct
      if (d < alertThreshold) out.push({ pos, liqDistancePct: d })
    }
    return out
  }, [account.positions, markPrice, alertThreshold])

  const onAlertThresholdChange = (raw: string) => {
    const next = clampThreshold(Number(raw))
    setAlertThreshold(next)
    saveAlertThreshold(next)
  }

  // Shareable sprint result — same real numbers, no prize claim anywhere.
  const shareResult = useMemo<ShareResult | null>(() => {
    if (!mySprintEntry) return null
    return {
      sprintNumber: sprint.number,
      sprintLabel: sprintLabel(sprint),
      traderLabel,
      pnlPct: mySprintEntry.pnlPct,
      closedTrades: mySprintEntry.closedTrades,
      wins: mySprintEntry.wins,
      winRatePct: risk.winRatePct,
      rank: mySprintRank,
      totalTraders: tournament.entries.length,
    }
  }, [sprint, mySprintEntry, traderLabel, risk.winRatePct, mySprintRank, tournament.entries.length])

  const navBtn = (v: View, label: string) => (
    <button
      key={v}
      onClick={() => setView(v)}
      className={`rounded px-3 py-1.5 text-sm font-semibold ${view === v ? 'bg-panel2 text-txt' : 'text-mut hover:text-txt'}`}
    >
      {label}
    </button>
  )

  return (
    <div className="flex min-h-full flex-col bg-ink text-txt">
      {/* Top bar */}
      <header className="border-b border-line bg-panel">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded bg-up text-sm font-extrabold text-ink">P</span>
            <span className="text-base font-extrabold tracking-tight">PaperMarkets</span>
            <span className="hidden rounded bg-panel2 px-1.5 py-0.5 text-[11px] font-semibold text-mut sm:inline">SOLANA DEVNET · PLAY MONEY</span>
          </div>
          <nav className="flex items-center gap-1">
            {navBtn('terminal', 'Terminal')}
            {navBtn('tournament', 'Tournament')}
            {navBtn('predictions', 'Predictions')}
            {navBtn('copy', 'Copy Trading')}
            {navBtn('journal', 'Journal')}
          </nav>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <div className="text-right leading-tight">
              <div className="text-[11px] text-mut">Paper balance</div>
              <div className="font-mono text-sm font-bold">{fmtUsd(account.balance)}</div>
            </div>
            <div className="text-right leading-tight">
              <div className="text-[11px] text-mut">Equity</div>
              <div className="font-mono text-sm font-bold">{fmtUsd(equity)}</div>
            </div>
            <div className="text-right leading-tight">
              <div className="text-[11px] text-mut">Total PnL</div>
              <div className={`font-mono text-sm font-bold ${totalPnl >= 0 ? 'text-up' : 'text-down'}`}>{fmtSigned(totalPnl)}</div>
            </div>
            <button onClick={() => setShowHow(true)} className="rounded border border-line2 px-2 py-1.5 text-xs font-semibold text-mut hover:text-txt">How it works</button>
            <button
              onClick={() => { if (window.confirm('Reset your paper account to $10,000 and clear all positions, trades and bets?')) { setAccount(resetAccount()); showToast('Paper account reset to $10,000.') } }}
              className="rounded border border-line2 px-2 py-1.5 text-xs font-semibold text-mut hover:text-txt"
            >
              Reset $10k
            </button>
            <WalletMultiButton className="!h-9 !rounded !bg-teal !text-sm !font-bold !text-ink" />
          </div>
        </div>
        {/* Live ticker */}
        <div className="flex items-center gap-4 overflow-x-auto border-t border-line px-3 py-1.5 text-xs">
          <span className={`flex items-center gap-1 font-bold ${priceError ? 'text-down' : 'text-up'}`}>
            <span className={`inline-block h-2 w-2 rounded-full ${priceError ? 'bg-down' : 'bg-up'}`} />
            {priceError
              ? priceError
              : priceSource === 'coinpaprika'
                ? 'LIVE · CoinPaprika (CoinGecko busy)'
                : priceSource === 'snapshot'
                  ? `CACHED SNAPSHOT · ${snapshotAt ? new Date(snapshotAt).toLocaleString() : ''}`
                  : 'LIVE · CoinGecko'}
          </span>
          {MARKETS.map((m) => {
            const t = prices?.[m.symbol]
            return (
              <button key={m.symbol} onClick={() => { setSymbol(m.symbol); setView('terminal') }} className="flex shrink-0 items-center gap-1.5 font-mono hover:text-txt">
                <span className="font-sans font-bold">{m.symbol}</span>
                <span>{t ? `$${fmtPrice(m.symbol, t.price)}` : '—'}</span>
                {t && <span className={t.change24h >= 0 ? 'text-up' : 'text-down'}>{t.change24h >= 0 ? '+' : ''}{t.change24h.toFixed(2)}%</span>}
              </button>
            )
          })}
          <span className="ml-auto shrink-0 text-mut">
            {connected && publicKey ? (
              <>{publicKey.toBase58().slice(0, 4)}…{publicKey.toBase58().slice(-4)} · devnet {solBalance === null ? '…' : `${solBalance.toFixed(4)} SOL`}</>
            ) : (
              'Guest mode — no wallet needed'
            )}
          </span>
          {lastTickAt > 0 && <span className="shrink-0 text-dim">updated {new Date(lastTickAt).toLocaleTimeString()}</span>}
        </div>
      </header>

      {toast && (
        <div className={`mx-3 mt-3 rounded border px-3 py-2 text-sm ${toast.kind === 'ok' ? 'border-up/40 bg-up/10 text-up' : 'border-down/40 bg-down/10 text-down'}`}>
          {toast.msg}
        </div>
      )}

      <main className="flex-1 p-3">
        {view === 'terminal' && (
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-[200px_minmax(0,1fr)_320px]">
            {/* Market list */}
            <Panel title="Markets">
              <div className="space-y-1">
                {MARKETS.map((m) => {
                  const t = prices?.[m.symbol]
                  const active = m.symbol === symbol
                  return (
                    <button
                      key={m.symbol}
                      onClick={() => setSymbol(m.symbol)}
                      className={`w-full rounded border px-2 py-2 text-left ${active ? 'border-teal/60 bg-panel2' : 'border-transparent hover:bg-panel2'}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold">{m.symbol}<span className="text-dim">/USD</span></span>
                        <span className={`font-mono text-xs ${t && t.change24h >= 0 ? 'text-up' : 'text-down'}`}>
                          {t ? `${t.change24h >= 0 ? '+' : ''}${t.change24h.toFixed(2)}%` : '—'}
                        </span>
                      </div>
                      <div className="font-mono text-sm text-mut">{t ? `$${fmtPrice(m.symbol, t.price)}` : '—'}</div>
                      <div className="text-[11px] text-dim">{m.name} · up to {m.maxLeverage}x</div>
                    </button>
                  )
                })}
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-dim">
                Prices are live from CoinGecko (CoinPaprika fallback), refreshed every 5s. If the live feed is busy the chart shows the snapshot baked into this deploy, labelled with its time. Paper money only — nothing here is real trading.
              </p>
            </Panel>

            {/* Chart + positions */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded border border-gold/40 bg-gold/10 px-3 py-2 text-sm">
                <span className="font-extrabold text-gold">{sprintLabel(sprint)}</span>
                <span className="font-mono font-bold">ends in {formatCountdown(sprint.endMs - nowMs)}</span>
                <span className="text-mut">
                  {sprintLeader
                    ? <>Leader: <b className="text-txt">{sprintLeader.label}</b> <span className={`font-mono font-bold ${sprintLeader.pnlPct >= 0 ? 'text-up' : 'text-down'}`}>{sprintLeader.pnlPct >= 0 ? '+' : ''}{sprintLeader.pnlPct.toFixed(2)}%</span> · {sprintLeader.closedTrades} closed</>
                    : 'No traders yet — open a position and you lead the board.'}
                </span>
                <span className="ml-auto text-mut">
                  {mySprintEntry
                    ? <>You: <b className="text-gold">#{mySprintRank}</b> <span className={`font-mono font-bold ${mySprintEntry.pnlPct >= 0 ? 'text-up' : 'text-down'}`}>{mySprintEntry.pnlPct >= 0 ? '+' : ''}{mySprintEntry.pnlPct.toFixed(2)}%</span></>
                    : 'You are on the board — trade to set your rank.'}
                  {' '}<button onClick={() => setView('tournament')} className="font-bold text-teal hover:underline">View tournament →</button>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 rounded border border-line bg-panel px-3 py-2">
                <span className="text-lg font-extrabold">{symbol}<span className="text-mut">/USD Perp</span></span>
                <span className="font-mono text-xl font-bold">{live ? `$${fmtPrice(symbol, live.price)}` : '—'}</span>
                {live && <span className={`font-mono text-sm ${live.change24h >= 0 ? 'text-up' : 'text-down'}`}>{live.change24h >= 0 ? '+' : ''}{live.change24h.toFixed(2)}% (24h)</span>}
                <span className="ml-auto flex gap-1">
                  <button onClick={() => setTimeframe(1)} className={`rounded px-2 py-1 text-xs font-bold ${timeframe === 1 ? 'bg-panel2 text-txt' : 'text-mut'}`}>24H</button>
                  <button onClick={() => setTimeframe(7)} className={`rounded px-2 py-1 text-xs font-bold ${timeframe === 7 ? 'bg-panel2 text-txt' : 'text-mut'}`}>7D</button>
                </span>
              </div>
              <ChartPanel
                symbol={symbol}
                candles={candles}
                livePrice={live?.price ?? null}
                loading={chartLoading}
                staleLabel={chartSource === 'snapshot' && snapshotAt ? `snapshot ${new Date(snapshotAt).toLocaleString()}` : null}
              />

              <Panel title="Real perps — Jupiter · Solana mainnet (read-only)" right={<span className="text-[11px] normal-case text-dim">live · perps-api.jup.ag</span>}>
                {jup === null ? (
                  <p className="text-sm text-mut">{jupError ? 'Jupiter feed unavailable — retrying. Your paper prices above are unaffected.' : 'Loading live Jupiter perps data…'}</p>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] text-left text-sm">
                        <thead>
                          <tr className="text-[11px] uppercase tracking-wide text-dim">
                            <th className="py-1 pr-2">Market</th><th className="py-1 pr-2">Jupiter perp price</th><th className="py-1 pr-2">Paper spot</th>
                            <th className="py-1 pr-2">Spread</th><th className="py-1 pr-2">24h range</th><th className="py-1 pr-2">24h volume</th>
                            <th className="py-1 pr-2">Long util.</th><th className="py-1 pr-2">Short util.</th>
                          </tr>
                        </thead>
                        <tbody>
                          {['SOL', 'BTC', 'ETH'].map((sym) => {
                            const row = jup[sym]
                            if (!row) return null
                            const paper = prices?.[sym]?.price
                            const spread = paper === undefined ? null : ((paper - row.price) / row.price) * 100
                            return (
                              <tr key={sym} className="border-t border-line font-mono text-[13px]">
                                <td className="py-2 pr-2 font-sans font-bold">{sym}<span className="text-dim">/USD</span></td>
                                <td className="py-2 pr-2 font-bold">${fmtPrice(sym, row.price)}</td>
                                <td className="py-2 pr-2">{paper === undefined ? '—' : `$${fmtPrice(sym, paper)}`}</td>
                                <td className={`py-2 pr-2 font-bold ${spread === null ? '' : Math.abs(spread) > 2 ? 'text-gold' : 'text-mut'}`}>
                                  {spread === null ? '—' : `${spread >= 0 ? '+' : ''}${spread.toFixed(2)}%`}
                                </td>
                                <td className="py-2 pr-2">${fmtPrice(sym, row.low24h)} – ${fmtPrice(sym, row.high24h)}</td>
                                <td className="py-2 pr-2">{fmtUsd(row.volume24h)}</td>
                                <td className="py-2 pr-2">{row.longUtilization.toFixed(1)}%</td>
                                <td className="py-2 pr-2">{row.shortUtilization.toFixed(1)}%</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed text-dim">
                      Jupiter Perpetuals is a real on-chain perps venue on Solana — these are its live mainnet numbers (read-only, no wallet, no signing).
                      PaperMarkets paper-trades the same markets; the spread shows how far our paper spot sits from the real perp price.
                      Borrow rates now: SOL long {jup.SOL ? `${jup.SOL.longBorrowRate}%` : '—'} / short {jup.SOL ? `${jup.SOL.shortBorrowRate}%` : '—'} per hour.
                      Jupiter&apos;s open fee is {jup.SOL ? `${jup.SOL.openFee}%` : '—'} — the same 0.06% our paper trades charge.
                    </p>
                  </>
                )}
              </Panel>

              <Panel title="Pyth oracle — on-chain prices · Solana mainnet (read-only)" right={<span className="text-[11px] normal-case text-dim">live · {pythEndpoint ? new URL(pythEndpoint).host : 'mainnet RPC'}</span>}>
                {pyth === null ? (
                  <p className="text-sm text-mut">{pythError ? 'Pyth feed unavailable — retrying. Your paper prices above are unaffected.' : 'Reading Pyth price-feed accounts on Solana mainnet…'}</p>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] text-left text-sm">
                        <thead>
                          <tr className="text-[11px] uppercase tracking-wide text-dim">
                            <th className="py-1 pr-2">Market</th><th className="py-1 pr-2">Pyth price (on-chain)</th><th className="py-1 pr-2">± conf.</th>
                            <th className="py-1 pr-2">Paper spot</th><th className="py-1 pr-2">Divergence</th><th className="py-1 pr-2">Published</th><th className="py-1 pr-2">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {['SOL', 'BTC', 'ETH', 'JUP', 'BONK'].map((sym) => {
                            const row = pyth[sym]
                            const paper = prices?.[sym]?.price
                            const div = row && paper !== undefined ? pythDivergencePct(row.price, paper) : null
                            const liveAge = row ? Math.max(0, Math.floor(nowMs / 1000) - row.publishTime) : null
                            const liveStale = row && liveAge !== null ? isPythStale(liveAge) : false
                            return (
                              <tr key={sym} className="border-t border-line font-mono text-[13px]">
                                <td className="py-2 pr-2 font-sans font-bold">{sym}<span className="text-dim">/USD</span>{' '}
                                  {row && (
                                    <a className="text-[11px] font-normal text-dim underline" href={solscanAccountUrl(row.feedAccount)} target="_blank" rel="noreferrer" title={`Pyth feed account ${row.feedAccount}`}>feed ↗</a>
                                  )}
                                </td>
                                <td className="py-2 pr-2 font-bold">{row ? `$${fmtPrice(sym, row.price)}` : '—'}</td>
                                <td className="py-2 pr-2">{row ? `±${((row.conf / row.price) * 100).toFixed(2)}%` : '—'}</td>
                                <td className="py-2 pr-2">{paper === undefined ? '—' : `$${fmtPrice(sym, paper)}`}</td>
                                <td className={`py-2 pr-2 font-bold ${div === null ? '' : Math.abs(div) > 2 ? 'text-gold' : 'text-mut'}`}>
                                  {div === null ? '—' : `${div >= 0 ? '+' : ''}${div.toFixed(2)}%`}
                                </td>
                                <td className="py-2 pr-2">{row && liveAge !== null ? formatPythAge(liveAge) : '—'}</td>
                                <td className={`py-2 pr-2 font-sans font-bold ${!row ? 'text-mut' : liveStale ? 'text-gold' : 'text-up'}`}>
                                  {!row ? 'UNAVAILABLE' : liveStale ? 'STALE' : 'LIVE'}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed text-dim">
                      Pyth Network pull-oracle feeds, read straight from their accounts on Solana mainnet (program <span className="font-mono">rec5EKMG…LtFJ</span>) — via a public mainnet RPC (PublicNode first, the official endpoint as fallback), no API key, no wallet, no signing.
                      Each price carries its confidence interval and publish time; the divergence column compares it with our paper spot.
                      BONK&apos;s feed has no live updater, so it shows STALE with its last publish time instead of a fresh-looking number.
                      Prediction markets resolve on the Pyth price first (see <span className="font-mono">src/lib/resolution.ts</span>) — this panel is the resolver's source, not just a witness. A stale feed never resolves a market: it falls back to CoinGecko.
                    </p>
                  </>
                )}
              </Panel>

              <Panel title="Velocity SOL-PERP — the live perp engine · Solana mainnet (read-only)" right={<span className="text-[11px] normal-case text-dim">live · {velocityEndpoint ? new URL(velocityEndpoint).host : 'mainnet RPC'}</span>}>
                {velocity === null ? (
                  <p className="text-sm text-mut">{velocityError ? 'Velocity market unavailable — retrying. Your paper positions above are unaffected.' : 'Reading the Velocity SOL-PERP market account on Solana mainnet…'}</p>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] text-left text-sm">
                        <thead>
                          <tr className="text-[11px] uppercase tracking-wide text-dim">
                            <th className="py-1 pr-2">Market</th><th className="py-1 pr-2">Mark (AMM)</th><th className="py-1 pr-2">Oracle</th><th className="py-1 pr-2">5-min twap</th>
                            <th className="py-1 pr-2">Funding / hr</th><th className="py-1 pr-2">Open interest</th><th className="py-1 pr-2">24h volume</th><th className="py-1 pr-2">Last trade</th><th className="py-1 pr-2">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr className="border-t border-line font-mono text-[13px]">
                            <td className="py-2 pr-2 font-sans font-bold">SOL<span className="text-dim">-PERP</span>{' '}
                              <a className="text-[11px] font-normal text-dim underline" href={velocitySolscanUrl(velocity.marketAccount)} target="_blank" rel="noreferrer" title={`Velocity market account ${velocity.marketAccount}`}>market ↗</a>
                            </td>
                            <td className="py-2 pr-2 font-bold">${velocity.markPrice.toFixed(2)}</td>
                            <td className="py-2 pr-2">${velocity.oraclePrice.toFixed(2)}</td>
                            <td className="py-2 pr-2">${velocity.markTwap5min.toFixed(2)}</td>
                            <td className={`py-2 pr-2 font-bold ${velocity.fundingPctPerHour < 0 ? 'text-down' : 'text-up'}`}>
                              {velocity.fundingPctPerHour >= 0 ? '+' : ''}{velocity.fundingPctPerHour.toFixed(4)}%
                            </td>
                            <td className="py-2 pr-2">${Math.round(velocity.openInterestUsd).toLocaleString('en-US')}<span className="text-dim"> ({velocity.openInterestSol.toFixed(0)} SOL)</span></td>
                            <td className="py-2 pr-2">${Math.round(velocity.volume24hUsd).toLocaleString('en-US')}</td>
                            <td className="py-2 pr-2">{formatPythAge(Math.max(0, Math.floor(nowMs / 1000) - velocity.lastTradeTs))}</td>
                            <td className={`py-2 pr-2 font-sans font-bold ${velocity.stale ? 'text-gold' : 'text-up'}`}>
                              {velocity.stale ? `STALE (${velocity.slotAge} slots)` : 'LIVE'}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed text-dim">
                      Velocity is the live perpetuals venue on Solana mainnet (program <span className="font-mono">vELoC1aud…BDZ1P</span>) — the successor of Drift, whose program was paused 1 Apr 2026 after an exploit; its frozen SOL-PERP account still sits on-chain at $83.95, which is why we read Velocity instead.
                      The mark is the AMM reserve price read straight from the market account (program <span className="font-mono">FDejXbUr…HbyJorY</span>), the oracle is Velocity&apos;s Pyth Lazer feed, funding settles hourly (negative = shorts pay longs).
                      Longs {velocity.longSol.toFixed(0)} SOL vs shorts {Math.abs(velocity.shortSol).toFixed(0)} SOL.
                      Velocity is a young venue (relaunch Jul 2026, fresh state), so its open interest and volume are small — the real numbers, verifiable on-chain in one click.
                      Your paper perps above are simulated against the Jupiter/CoinGecko spot, not traded here — this panel is the live engine they mirror.
                    </p>
                  </>
                )}
              </Panel>

              {activeMarginCalls.length > 0 && (
                <div className="rounded border border-down/60 bg-down/15 px-3 py-2 text-sm font-bold text-down" role="alert">
                  ⚠ MARGIN CALL — {activeMarginCalls.length} position{activeMarginCalls.length > 1 ? 's are' : ' is'} within {alertThreshold}% of liquidation:{' '}
                  {activeMarginCalls.map(({ pos, liqDistancePct }) => `${pos.symbol} ${pos.side.toUpperCase()} ${pos.leverage}x at ${liqDistancePct.toFixed(1)}%`).join(' · ')}.
                  {' '}Close or reduce the position before it auto-liquidates — see the alert history below.
                </div>
              )}
              <Panel title={`Positions (${account.positions.length})`} right={<span className="text-xs text-mut">Unrealized PnL <span className={`font-mono font-bold ${totalUnrealized >= 0 ? 'text-up' : 'text-down'}`}>{fmtSigned(totalUnrealized)}</span></span>}>
                {account.positions.length === 0 ? (
                  <p className="text-sm text-mut">No open positions. Pick a side on the right and place your first paper trade — it takes ten seconds.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-sm">
                      <thead>
                        <tr className="text-[11px] uppercase tracking-wide text-dim">
                          <th className="py-1 pr-2">Market</th><th className="py-1 pr-2">Side</th><th className="py-1 pr-2">Entry</th><th className="py-1 pr-2">Mark</th>
                          <th className="py-1 pr-2">Lev</th><th className="py-1 pr-2">Margin</th><th className="py-1 pr-2">uPnL</th><th className="py-1 pr-2">ROE</th><th className="py-1 pr-2">Liq. price</th><th className="py-1 pr-2" title="Distance from the mark price to your liquidation price, as % of the mark. Under 5% is the danger zone — the position is close to auto-liquidation.">Liq. dist. ⓘ</th><th className="py-1 pr-2" title="Position health from liquidation distance — same bands as the Liq. dist. colours: HEALTHY at 20% or more, AT RISK at 5–20%, CRITICAL under 5%.">Health ⓘ</th><th />
                        </tr>
                      </thead>
                      <tbody>
                        {account.positions.map((pos) => {
                          const mark = markPrice(pos.symbol)
                          const pnl = mark === null ? 0 : unrealizedPnl(pos, mark)
                          const roe = (pnl / pos.margin) * 100
                          const pr = mark === null ? null : positionRisk(pos, mark)
                          const health = pr === null ? null : positionHealth(pr.liqDistancePct)
                          const isMarginCallNow = pr !== null && pr.liqDistancePct < alertThreshold
                          return (
                            <tr key={pos.id} className={`border-t border-line font-mono text-[13px] ${isMarginCallNow ? 'bg-down/10' : ''}`}>
                              <td className="py-2 pr-2 font-sans font-bold">{pos.symbol}{pos.copiedFrom ? <span className="ml-1 text-[10px] font-semibold text-gold">via {pos.copiedFrom}</span> : ''}{isMarginCallNow && <span className="ml-1 rounded bg-down px-1.5 py-0.5 text-[10px] font-extrabold text-white">⚠ MARGIN CALL</span>}</td>
                              <td className="py-2 pr-2"><Pill tone={pos.side === 'long' ? 'up' : 'down'}>{pos.side.toUpperCase()}</Pill></td>
                              <td className="py-2 pr-2">${fmtPrice(pos.symbol, pos.entry)}</td>
                              <td className="py-2 pr-2">${mark === null ? '—' : fmtPrice(pos.symbol, mark)}</td>
                              <td className="py-2 pr-2">{pos.leverage}x</td>
                              <td className="py-2 pr-2">{fmtUsd(pos.margin)}</td>
                              <td className={`py-2 pr-2 font-bold ${pnl >= 0 ? 'text-up' : 'text-down'}`}>{fmtSigned(pnl)}</td>
                              <td className={`py-2 pr-2 font-bold ${roe >= 0 ? 'text-up' : 'text-down'}`}>{roe >= 0 ? '+' : ''}{roe.toFixed(1)}%</td>
                              <td className="py-2 pr-2 text-down">${fmtPrice(pos.symbol, liqPrice(pos.entry, pos.side, pos.leverage))}</td>
                              <td
                                title="Distance from the mark price to your liquidation price, as % of the mark. Under 5% is the danger zone — the position is close to auto-liquidation."
                                className={`cursor-help py-2 pr-2 font-bold ${pr === null ? 'text-mut' : pr.liqDistancePct < 5 ? 'text-down' : pr.liqDistancePct < 20 ? 'text-gold' : 'text-up'}`}>
                                {pr === null ? '—' : `${pr.liqDistancePct.toFixed(1)}%`}
                              </td>
                              <td
                                title="Position health from liquidation distance — same bands as the Liq. dist. colours: HEALTHY at 20% or more, AT RISK at 5–20%, CRITICAL under 5%."
                                className="cursor-help py-2 pr-2 font-sans">
                                {health === null ? '—' : <Pill tone={health === 'HEALTHY' ? 'up' : health === 'AT RISK' ? 'gold' : 'down'}>{health}</Pill>}
                              </td>
                              <td className="py-2 text-right">
                                <button onClick={() => closePosition(pos)} className="rounded bg-down/15 px-2 py-1 text-xs font-bold text-down hover:bg-down/25">Close</button>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Panel>

              <Panel title="Margin-call alerts" right={<span className="text-[11px] normal-case text-dim">{alertHistory.length} recorded</span>}>
                <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                  <label htmlFor="alert-threshold" className="text-mut" title="An alert fires when a position's liquidation distance falls below this %. Default 10%. Each position alerts once per dip — it only re-fires after recovering above the threshold.">
                    Alert me when liq. distance falls below ⓘ
                  </label>
                  <input
                    id="alert-threshold"
                    type="number"
                    min={1}
                    max={50}
                    step={1}
                    value={alertThreshold}
                    onChange={(e) => onAlertThresholdChange(e.target.value)}
                    className="w-16 rounded border border-line2 bg-panel2 px-2 py-1 font-mono text-sm font-bold"
                  />
                  <span className="font-bold">%</span>
                  <span className="text-xs text-dim">(1–50%, default 10% — one alert per position per dip)</span>
                  {alertHistory.length > 0 && (
                    <button
                      onClick={() => { setAlertHistory([]); saveAlertHistory([]); showToast('Alert history cleared.') }}
                      className="ml-auto rounded border border-line2 px-2 py-1 text-xs font-semibold text-mut hover:text-txt"
                    >
                      Clear history
                    </button>
                  )}
                </div>
                {alertHistory.length === 0 ? (
                  <p className="text-sm text-mut">No margin-call alerts yet. An alert fires automatically when a position&apos;s liquidation distance falls below your threshold — it shows here, as a red banner above Positions, and as a badge on the position row.</p>
                ) : (
                  <div className="max-h-40 space-y-1 overflow-y-auto text-sm">
                    {alertHistory.map((a) => (
                      <div key={a.id} className="flex flex-wrap items-center gap-2 rounded border border-down/30 bg-down/5 px-2 py-1.5">
                        <span className="font-bold text-down">⚠ MARGIN CALL</span>
                        <span className="font-mono">{formatAlert(a)}</span>
                        <span className="ml-auto text-xs text-dim">{new Date(a.at).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>

              <RiskPanel risk={risk} share={shareResult} />

              <Panel title="Trade history">
                {account.trades.length === 0 ? (
                  <p className="text-sm text-mut">No trades yet.</p>
                ) : (
                  <div className="max-h-56 space-y-1 overflow-y-auto text-sm">
                    {account.trades.slice(0, 30).map((t) => (
                      <div key={t.id} className="flex flex-wrap items-center gap-2 border-b border-line/60 py-1.5 font-mono text-[13px]">
                        <span className="text-dim">{new Date(t.at).toLocaleString()}</span>
                        <Pill tone={t.action === 'LIQUIDATED' ? 'down' : 'mut'}>{t.action}</Pill>
                        <span className="font-sans font-bold">{t.symbol}</span>
                        <span className={t.side === 'long' ? 'text-up' : 'text-down'}>{t.side.toUpperCase()} {t.leverage}x</span>
                        <span>@ ${fmtPrice(t.symbol, t.entry)}{t.exit !== undefined ? ` → $${fmtPrice(t.symbol, t.exit)}` : ''}</span>
                        {t.pnl !== undefined && <span className={`font-bold ${t.pnl - t.fee >= 0 ? 'text-up' : 'text-down'}`}>{fmtSigned(t.pnl - t.fee)}</span>}
                        <span className="text-dim">fee {fmtUsd(t.fee)}</span>
                        {t.note && <span className="text-dim">{t.note}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
            </div>

            {/* Order ticket + mini leaderboard */}
            <div className="space-y-3">
              <Panel title={`Order — ${symbol}/USD`}>
                <div className="mb-3 grid grid-cols-2 gap-2">
                  <button onClick={() => setSide('long')} className={`rounded py-2.5 text-sm font-extrabold ${side === 'long' ? 'bg-up text-ink' : 'bg-panel2 text-up'}`}>LONG</button>
                  <button onClick={() => setSide('short')} className={`rounded py-2.5 text-sm font-extrabold ${side === 'short' ? 'bg-down text-white' : 'bg-panel2 text-down'}`}>SHORT</button>
                </div>
                <label className="mb-1 flex justify-between text-xs text-mut"><span>Leverage</span><span className="font-mono font-bold text-txt">{leverage}x (max {selected.maxLeverage}x)</span></label>
                <input type="range" min={1} max={selected.maxLeverage} value={leverage} onChange={(e) => setLeverage(parseInt(e.target.value, 10))} className="mb-3 w-full" />
                <label className="mb-1 block text-xs text-mut">Margin (play USDC)</label>
                <input
                  type="number" min={10} value={margin} onChange={(e) => setMargin(e.target.value)}
                  className="mb-3 w-full rounded border border-line2 bg-ink px-3 py-2 font-mono text-sm outline-none focus:border-teal"
                />
                <div className="mb-1 flex gap-1">
                  {[25, 50, 100, 250].map((a) => (
                    <button key={a} onClick={() => setMargin(String(a))} className="flex-1 rounded border border-line2 py-1 font-mono text-xs text-mut hover:text-txt">${a}</button>
                  ))}
                </div>
                <dl className="mb-3 space-y-1 border-t border-line pt-2 font-mono text-[13px]">
                  <div className="flex justify-between"><dt className="text-mut">Mark price</dt><dd>{live ? `$${fmtPrice(symbol, live.price)}` : '—'}</dd></div>
                  <div className="flex justify-between"><dt className="text-mut">Notional</dt><dd>{fmtUsd(notional)}</dd></div>
                  <div className="flex justify-between"><dt className="text-mut">Est. fee (0.06%)</dt><dd>{fmtUsd(fee)}</dd></div>
                  <div className="flex justify-between"><dt className="text-mut">Liquidation price</dt><dd className="text-down">{liq ? `$${fmtPrice(symbol, liq)}` : '—'}</dd></div>
                  <div className="flex justify-between"><dt className="text-mut">Available</dt><dd>{fmtUsd(account.balance)}</dd></div>
                </dl>
                <button
                  onClick={placeOrder}
                  className={`w-full rounded py-3 text-sm font-extrabold ${side === 'long' ? 'bg-up text-ink' : 'bg-down text-white'}`}
                >
                  {side === 'long' ? 'Open Long' : 'Open Short'} {symbol} · {leverage}x
                </button>
                <p className="mt-2 text-[11px] leading-relaxed text-dim">
                  Isolated margin. If mark price hits your liquidation price the position closes automatically and the margin is lost — same as a real perp, with play money.
                </p>
              </Panel>

              <Panel title={board.length > 0 ? 'Leaderboard — real traders' : 'Leaderboard — simulated traders'} right={<button onClick={() => setView('copy')} className="text-xs font-bold text-teal">View all →</button>}>
                <LeaderboardRows
                  totalPnl={totalPnl}
                  myRealRank={myRealRank}
                  wallet={publicKey?.toBase58() ?? null}
                  board={board}
                  limit={5}
                  compact
                  copying={account.copying}
                  onCopy={copyTrader}
                  onStop={stopCopying}
                />
              </Panel>
            </div>
          </div>
        )}

        {view === 'tournament' && (
          <TournamentView
            tournament={tournament}
            sprint={sprint}
            nowMs={nowMs}
            traderId={traderId}
            share={shareResult}
            onTrade={() => setView('terminal')}
          />
        )}

        {view === 'predictions' && (
          <PredictionsView
            markets={predMarkets}
            prices={prices}
            bets={account.predBets}
            amounts={predAmounts}
            setAmounts={setPredAmounts}
            onBuy={buyPrediction}
            balance={account.balance}
          />
        )}

        {view === 'copy' && (
          <div className="space-y-3">
            {copyingTrader && (
              <div className="flex items-center justify-between rounded border border-gold/40 bg-gold/10 px-3 py-2 text-sm">
                <span>You are copying <b>{copyingTrader.name}</b> ({copyingTrader.handle}) — new positions they open are not auto-mirrored; hit Copy again anytime to mirror their current book.</span>
                <button onClick={stopCopying} className="rounded border border-gold/50 px-2 py-1 text-xs font-bold text-gold">Stop copying</button>
              </div>
            )}
            <Panel title="Copy trading leaderboard">
              <p className="mb-3 text-sm text-mut">
                The real board is keyed by wallet address — connect a wallet and trade, and your paper account takes its rank
                {myRealRank !== null ? (<> (<b className="text-txt">rank #{myRealRank}</b> with {fmtSigned(totalPnl)} total PnL</>) : ' (guest mode: connect a wallet to join the board)'}.
                Below it, the simulated traders are demo personas you can copy — clearly labelled, never presented as real people.
                Copying mirrors a trader&apos;s open positions, scaled to your balance (each leg uses 1–5% of your balance as margin).
              </p>
              <LeaderboardRows totalPnl={totalPnl} myRealRank={myRealRank} wallet={publicKey?.toBase58() ?? null} board={board} copying={account.copying} onCopy={copyTrader} onStop={stopCopying} />
            </Panel>
          </div>
        )}

        {view === 'journal' && (
          <div className="space-y-3">
            <RiskPanel risk={risk} share={shareResult} />
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_360px]">
            <Panel title={`Trade journal — ${account.trades.length} entries`}>
              {account.trades.length === 0 ? (
                <p className="text-sm text-mut">Your trades will appear here. Open a position in the Terminal to start your journal.</p>
              ) : (
                <div className="space-y-1">
                  {account.trades.map((t) => (
                    <div key={t.id} className="flex flex-wrap items-center gap-2 border-b border-line/60 py-2 font-mono text-[13px]">
                      <span className="text-dim">{new Date(t.at).toLocaleString()}</span>
                      <Pill tone={t.action === 'LIQUIDATED' ? 'down' : 'mut'}>{t.action}</Pill>
                      <span className="font-sans font-bold">{t.symbol} {t.side.toUpperCase()} {t.leverage}x</span>
                      <span>@ ${fmtPrice(t.symbol, t.entry)}{t.exit !== undefined ? ` → $${fmtPrice(t.symbol, t.exit)}` : ''}</span>
                      {t.pnl !== undefined && <span className={`font-bold ${t.pnl - t.fee >= 0 ? 'text-up' : 'text-down'}`}>{fmtSigned(t.pnl - t.fee)}</span>}
                      {t.note && <span className="text-dim">{t.note}</span>}
                    </div>
                  ))}
                </div>
              )}
            </Panel>
            <Panel title="Anchor on Solana devnet">
              <p className="mb-3 text-sm leading-relaxed text-mut">
                Your journal lives in your browser (localStorage). Anchoring writes a memo transaction to Solana devnet
                containing the SHA-256 hash of your journal — a tamper-evident timestamp anyone can verify on the explorer.
                It costs no real money: devnet SOL is free from faucet.solana.com (works from a phone browser), and the memo carries only a hash, never your data.
              </p>
              <button
                onClick={anchorJournal}
                disabled={anchorBusy}
                className="w-full rounded bg-teal py-2.5 text-sm font-extrabold text-ink disabled:opacity-50"
              >
                {anchorBusy ? 'Anchoring…' : 'Anchor journal on devnet'}
              </button>
              {!connected && (
                <p className="mt-2 text-xs text-gold">Connect Phantom (devnet) in the top bar first. Guest mode works for everything else.</p>
              )}
              {anchorStatus && (
                <p className="mt-3 break-all rounded border border-line bg-ink p-2 font-mono text-xs leading-relaxed text-mut">{anchorStatus}</p>
              )}
              {anchors.length > 0 && (
                <div className="mt-3 border-t border-line pt-3">
                  <h3 className="mb-1 text-xs font-bold uppercase tracking-wider text-mut">Anchored on devnet — verify on the explorer</h3>
                  <div className="space-y-1">
                    {anchors.map((a) => (
                      <div key={a.sig} className="font-mono text-xs leading-relaxed">
                        <a
                          href={`https://explorer.solana.com/tx/${a.sig}?cluster=devnet`}
                          target="_blank"
                          rel="noreferrer"
                          className="break-all text-teal hover:underline"
                        >
                          {a.sig.slice(0, 24)}…{a.sig.slice(-8)}
                        </a>
                        <span className="text-dim"> · {new Date(a.at).toLocaleString()} · journal {a.hash} · {a.trades} trades</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="mt-3 border-t border-line pt-3 text-sm">
                <div className="flex justify-between py-0.5"><span className="text-mut">Paper balance</span><span className="font-mono font-bold">{fmtUsd(account.balance)}</span></div>
                <div className="flex justify-between py-0.5"><span className="text-mut">Realized PnL</span><span className={`font-mono font-bold ${realizedPnl >= 0 ? 'text-up' : 'text-down'}`}>{fmtSigned(realizedPnl)}</span></div>
                <div className="flex justify-between py-0.5"><span className="text-mut">Prediction bets</span><span className="font-mono font-bold">{account.predBets.length}</span></div>
                <div className="flex justify-between py-0.5"><span className="text-mut">Copying</span><span className="font-mono font-bold">{copyingTrader ? copyingTrader.name : '—'}</span></div>
              </div>
            </Panel>
          </div>
          </div>
        )}
      </main>

      <footer className="border-t border-line px-3 py-2 text-center text-[11px] text-dim">
        PaperMarkets — play money, real CoinGecko prices. Not real trading, not financial advice. Built Dec 2026 for the Solana Perps &amp; Prediction Markets Hackathon.
      </footer>

      {showHow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setShowHow(false)}>
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded border border-line2 bg-panel p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-extrabold">How PaperMarkets works</h2>
              <button onClick={() => setShowHow(false)} className="rounded border border-line2 px-2 py-1 text-xs">Close ✕</button>
            </div>
            <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-mut">
              <li><b className="text-txt">You start with $10,000 play USDC.</b> It is not real money and never leaves your browser — everything is stored in localStorage.</li>
              <li><b className="text-txt">Perps:</b> go long or short SOL, BTC, ETH, JUP or BONK with 1–20x leverage. Prices and candles are live from CoinGecko. PnL, ROE and liquidation prices update on every tick; hit liquidation and the position closes automatically.</li>
              <li><b className="text-txt">Predictions:</b> buy YES or NO shares on price targets. A share costs its probability (e.g. $0.42) and pays $1 if you are right. At expiry the market resolves itself against the live on-chain Pyth price — YES wins if the price is above target (CoinGecko fallback only if the Pyth feed is stale or missing). No committee: the rule is one pure function in <span className="font-mono text-xs">src/lib/resolution.ts</span>. The Pyth panel below shows the same prices read on-chain — it is the resolver's source, not just a check.</li>
              <li><b className="text-txt">Copy trading:</b> mirror a simulated trader&apos;s open positions, scaled to your balance (they are labelled demo personas — the real board is keyed by wallet address). Your own account is ranked on the real board when a wallet is connected.</li>
              <li><b className="text-txt">Real perps, read live:</b> the panel under the chart shows Jupiter Perpetuals&apos; live mainnet prices, volume and long/short utilization — a real on-chain Solana perps venue, read-only. The spread column benchmarks our paper spot against the real perp price.</li>
              <li><b className="text-txt">Pyth oracle, read on-chain:</b> the panel under the Jupiter panel reads Pyth&apos;s live price-feed accounts straight from Solana mainnet (no API, no key) — price, confidence interval and publish time per market, with the divergence from our paper spot. BONK&apos;s feed has no live updater, so it shows STALE honestly instead of a fresh-looking number.</li>
              <li><b className="text-txt">Velocity SOL-PERP, read on-chain:</b> the panel under the Pyth panel reads the live perp market account of Velocity — the venue that succeeded Drift (paused 1 Apr 2026) — straight from Solana mainnet: AMM mark price, Pyth Lazer oracle price, hourly funding, open interest and 24h volume, with a Solscan link to the account so you can verify every number. Its volume is still small (young venue, fresh state since Jul 2026), and the panel says so instead of hiding it.</li>
              <li><b className="text-txt">On-chain footprint (optional):</b> connect Phantom on devnet and anchor your trade journal — a memo transaction carrying only the SHA-256 hash of your journal. No real funds, ever. It needs a little devnet SOL in the wallet (free from faucet.solana.com — it works from a phone browser).</li>
              <li><b className="text-txt">Weekly Sprint tournament:</b> a 7-day paper-trading sprint (Mon–Mon UTC). Every trader in this browser joins automatically, guest or wallet, ranked by PnL% since the sprint started; the winner (best PnL% with at least one closed trade) is announced when the sprint ends. Play money only — there is no real prize.</li>
              <li><b className="text-txt">Risk dashboard:</b> each open position shows its distance to liquidation; the dashboard shows your win rate, max drawdown, average holding time, profit factor and fees paid — all computed from the paper trades you actually made, never from seeded numbers.</li>
              <li><b className="text-txt">Margin-call alerts:</b> each position also shows a health status — HEALTHY at 20% or more from liquidation, AT RISK at 5–20%, CRITICAL under 5%. When a position&apos;s liquidation distance falls below your alert threshold (default 10%, changeable in the alerts panel), a red banner and a badge on the position row warn you and the alert is recorded in the alert history — one alert per position per dip, so it never spams.</li>
            </ol>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Risk dashboard — every number comes from this paper account's real
// trades (see src/lib/risk.ts). Max drawdown is measured on the equity
// curve at closed-trade points, so it is a lower bound on the true
// drawdown — intra-trade swings between closes are not in the curve.
// ---------------------------------------------------------------------------
function RiskPanel({ risk, share }: { risk: import('./lib/risk').AccountRisk; share: ShareResult | null }) {
  const stat = (label: string, value: React.ReactNode, sub?: string, tip?: string) => (
    <div className="rounded border border-line bg-panel2 px-3 py-2" title={tip}>
      <div className="cursor-help text-[11px] uppercase tracking-wide text-dim">{label}{tip ? ' ⓘ' : ''}</div>
      <div className="font-mono text-base font-bold">{value}</div>
      {sub && <div className="text-[11px] text-dim">{sub}</div>}
    </div>
  )
  return (
    <Panel title="Risk dashboard — your paper account" right={<span className="text-[11px] normal-case text-dim">from your real paper trades only</span>}>
      {risk.closedCount === 0 ? (
        <>
          <p className="text-sm text-mut">
            No closed trades yet — win rate, drawdown, holding time and profit factor appear after your first close.
            Open positions already show their liquidation distance in the table above.
          </p>
          <div className="mt-3"><ShareButtons share={share} /></div>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {stat('Win rate', `${risk.winRatePct.toFixed(0)}%`, `${risk.wins}W / ${risk.losses}L of ${risk.closedCount} closed`, 'Share of your closed trades that ended in profit, after fees. A trade counts as a win only if its net PnL — after the 0.06% close fee — is positive.')}
            {stat('Max drawdown', <span className="text-down">-{risk.maxDrawdownPct.toFixed(2)}%</span>, `${fmtUsd(risk.maxDrawdownUsd)} from peak`, 'Largest peak-to-trough fall of your equity curve, in % of the peak. Measured at closed-trade points only — a lower bound, since swings inside open positions are not in the curve.')}
            {stat('Avg holding', formatHolding(risk.avgHoldingMs), `${risk.pairsCount} paired trades`, 'Average time a position stayed open. Each close is paired with the earliest unmatched open of the same symbol, side and leverage (FIFO); unmatched closes are excluded, not invented.')}
            {stat('Profit factor', risk.profitFactor === null ? '—' : risk.profitFactor.toFixed(2), risk.profitFactor === null ? 'no losing trades yet' : 'gross wins / gross losses', 'Gross wins divided by gross losses. Above 1.00 means your winning trades outweigh your losing ones. Shown as — until you have at least one losing trade.')}
            {stat('Avg win', risk.avgWin === null ? '—' : fmtUsd(risk.avgWin), undefined, 'Average net PnL of your winning closed trades, after fees.')}
            {stat('Avg loss', risk.avgLoss === null ? '—' : fmtUsd(risk.avgLoss), undefined, 'Average net PnL of your losing closed trades, after fees (a negative number).')}
            {stat('Largest win', risk.largestWin === null ? '—' : <span className="text-up">{fmtUsd(risk.largestWin)}</span>, undefined, 'Best single closed trade, net of fees.')}
            {stat('Largest loss', risk.largestLoss === null ? '—' : <span className="text-down">{fmtUsd(risk.largestLoss)}</span>, undefined, 'Worst single closed trade, net of fees.')}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-dim">
            Realized PnL {fmtSigned(risk.realizedPnlNet)} after fees · total fees paid {fmtUsd(risk.totalFeesPaid)} ·
            max drawdown is measured at closed-trade points (a lower bound — swings inside open trades are not in the curve).
          </p>
          <div className="mt-3"><ShareButtons share={share} /></div>
        </>
      )}
    </Panel>
  )
}

// ---------------------------------------------------------------------------
// Tournament view — Weekly Sprint board, countdown, past winners.
// ---------------------------------------------------------------------------
function TournamentView({ tournament, sprint, nowMs, traderId, share, onTrade }: {
  tournament: TournamentState
  sprint: import('./lib/tournament').SprintWindow
  nowMs: number
  traderId: string
  share: ShareResult | null
  onTrade: () => void
}) {
  const entries = tournament.entries
  const myIdx = entries.findIndex((e) => e.traderId === traderId)
  const myEntry = myIdx >= 0 ? entries[myIdx] : null
  const lastWinner = tournament.pastWinners[0] ?? null
  return (
    <div className="space-y-3">
      <Panel title={sprintLabel(sprint)} right={<span className="font-mono text-xs font-bold text-gold">ends in {formatCountdown(sprint.endMs - nowMs)}</span>}>
        <p className="text-sm leading-relaxed text-mut">
          A 7-day paper-trading sprint. Every trader in this browser joins automatically — guest and wallet alike —
          and the board ranks <b className="text-txt">PnL% since the sprint started</b>. The winner is the best PnL%
          among traders with at least one closed trade, announced here when the sprint ends.
          Play money only — <b className="text-txt">there is no real prize</b>, the sprint is a reason to come back and trade better.
          The board lives in this browser&apos;s localStorage; it is not a global leaderboard, and it never pretends to be one.
        </p>
        {lastWinner && (
          <p className="mt-2 rounded border border-gold/40 bg-gold/10 px-3 py-2 text-sm">
            <b className="text-gold">Last sprint winner: {lastWinner.winnerLabel}</b> — {lastWinner.pnlPct >= 0 ? '+' : ''}{lastWinner.pnlPct.toFixed(2)}% over {lastWinner.closedTrades} closed trades ({lastWinner.sprintLabel}).
          </p>
        )}
        {myEntry ? (
          <>
            <p className="mt-2 text-sm">
              You rank <b className="text-gold">#{myIdx + 1}</b> of {entries.length} with{' '}
              <span className={`font-mono font-bold ${myEntry.pnlPct >= 0 ? 'text-up' : 'text-down'}`}>{myEntry.pnlPct >= 0 ? '+' : ''}{myEntry.pnlPct.toFixed(2)}%</span>
              {' '}· {myEntry.closedTrades} closed trades · {myEntry.wins} wins.
            </p>
            <div className="mt-3"><ShareButtons share={share} /></div>
          </>
        ) : (
          <p className="mt-2 text-sm text-mut">You are not on the board yet — open a position in the Terminal and your sprint entry appears automatically.</p>
        )}
      </Panel>
      <Panel title={`Sprint board — ${entries.length} trader${entries.length === 1 ? '' : 's'}`}>
        {entries.length === 0 ? (
          <div className="py-4 text-center">
            <p className="mb-3 text-sm text-mut">No traders in this sprint yet. Be the first on the board.</p>
            <button onClick={onTrade} className="rounded bg-up px-4 py-2 text-sm font-extrabold text-ink">Open your first paper trade →</button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead>
                <tr className="text-[11px] uppercase tracking-wide text-dim">
                  <th className="py-1 pr-2">#</th><th className="py-1 pr-2">Trader</th><th className="py-1 pr-2">PnL% (sprint)</th>
                  <th className="py-1 pr-2">Equity</th><th className="py-1 pr-2">Closed</th><th className="py-1 pr-2">Wins</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e, i) => (
                  <tr key={e.traderId} className={`border-t border-line ${e.traderId === traderId ? 'bg-gold/5' : ''}`}>
                    <td className="py-2 pr-2 font-mono text-mut">{i + 1}</td>
                    <td className="py-2 pr-2">
                      <span className="font-bold">{e.label}</span>
                      {e.traderId === traderId && <span className="ml-1 text-xs font-bold text-gold">(you)</span>}
                      {i === 0 && e.closedTrades >= 1 && <span className="ml-1 text-xs font-bold text-gold">· leading</span>}
                    </td>
                    <td className={`py-2 pr-2 font-mono font-bold ${e.pnlPct >= 0 ? 'text-up' : 'text-down'}`}>
                      {e.pnlPct >= 0 ? '+' : ''}{e.pnlPct.toFixed(2)}%
                    </td>
                    <td className="py-2 pr-2 font-mono">{fmtUsd(e.equity)}</td>
                    <td className="py-2 pr-2 font-mono">{e.closedTrades}</td>
                    <td className="py-2 pr-2 font-mono">{e.wins}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {tournament.pastWinners.length > 0 && (
        <Panel title="Past sprint winners">
          <div className="space-y-1">
            {tournament.pastWinners.map((w) => (
              <div key={w.sprintId} className="flex flex-wrap gap-2 border-b border-line/60 py-1.5 text-sm">
                <span className="font-bold text-gold">{w.winnerLabel}</span>
                <span className="font-mono">{w.pnlPct >= 0 ? '+' : ''}{w.pnlPct.toFixed(2)}%</span>
                <span className="text-mut">{w.closedTrades} closed trades · {w.sprintLabel} · ended {new Date(w.endedAtMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>
              </div>
            ))}
          </div>
        </Panel>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Leaderboard (shared by terminal mini-board and copy view).
// Two sections, never mixed:
//   1. REAL BOARD — wallet-keyed entries (this browser's wallets that have
//      traded), ranked by paper PnL. "You" is your connected wallet address.
//   2. SIMULATED TRADERS — the seeded demo personas, honestly labelled.
//      Copy trading still works on them exactly as before.
// ---------------------------------------------------------------------------
function LeaderboardRows({ totalPnl, myRealRank, wallet, board, limit, copying, onCopy, onStop, compact }: {
  totalPnl: number
  myRealRank: number | null
  wallet: string | null
  board: BoardEntry[]
  limit?: number
  copying: string | null
  onCopy: (id: string) => void
  onStop: () => void
  compact?: boolean
}) {
  const realRows = [...board].sort((a, b) => b.pnl - a.pnl)
  const simRows = [...COPY_TRADERS].sort((a, b) => b.totalPnl - a.totalPnl)
  const shownSim = limit ? simRows.slice(0, limit) : simRows
  const shownReal = limit ? realRows.slice(0, limit) : realRows
  const tableCls = `w-full text-left text-sm ${compact ? 'min-w-[380px]' : 'min-w-[560px]'}`
  return (
    <div className="space-y-4">
      {/* Real board — wallet-keyed */}
      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-txt">Real traders — wallet-keyed</h3>
          {!compact && <span className="text-[11px] text-dim">entries are wallets that traded in this browser</span>}
        </div>
        {realRows.length === 0 ? (
          <p className="rounded border border-line bg-panel2 px-2 py-2 text-[13px] text-mut">
            No wallet traders on the board yet. {wallet ? 'Trade and your wallet takes its rank.' : 'Connect a wallet in the top bar and trade — your wallet address takes its rank here.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableCls}>
              <thead>
                <tr className="text-[11px] uppercase tracking-wide text-dim">
                  <th className="py-1 pr-2">#</th><th className="py-1 pr-2">Wallet</th><th className="py-1 pr-2">Win rate</th>
                  <th className="py-1 pr-2">Total PnL</th>{!compact && <th className="py-1 pr-2">Trades</th>}
                </tr>
              </thead>
              <tbody>
                {shownReal.map((e, i) => (
                  <tr key={e.wallet} className={`border-t border-line ${e.wallet === wallet ? 'bg-gold/5' : ''}`}>
                    <td className="py-2 pr-2 font-mono text-mut">{i + 1}</td>
                    <td className="py-2 pr-2">
                      <div className="font-mono font-bold">{shortWallet(e.wallet)}{e.wallet === wallet ? ' (you)' : ''}</div>
                      <div className="text-xs text-dim">devnet wallet · paper account</div>
                    </td>
                    <td className="py-2 pr-2 font-mono">{e.winRate}%</td>
                    <td className={`py-2 pr-2 font-mono font-bold ${e.pnl >= 0 ? 'text-up' : 'text-down'}`}>{fmtSigned(e.pnl)}</td>
                    {!compact && <td className="py-2 pr-2 font-mono">{e.trades}</td>}
                  </tr>
                ))}
                {wallet === null && (
                  <tr className="border-t border-gold/40 bg-gold/5">
                    <td className="py-2 pr-2 font-mono font-bold text-gold">—</td>
                    <td className="py-2 pr-2"><div className="font-bold">You (guest)</div><div className="text-xs text-dim">connect a wallet to join the board</div></td>
                    <td className="py-2 pr-2 font-mono text-mut">—</td>
                    <td className={`py-2 pr-2 font-mono font-bold ${totalPnl >= 0 ? 'text-up' : 'text-down'}`}>{fmtSigned(totalPnl)}</td>
                    {!compact && <td className="py-2 pr-2 font-mono text-mut">—</td>}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {wallet !== null && myRealRank !== null && realRows.length > 0 && (
          <p className="mt-1 text-xs text-mut">Your wallet ranks <b className="text-gold">#{myRealRank}</b> of {realRows.length} on the real board.</p>
        )}
      </div>

      {/* Simulated traders — honestly labelled demo personas */}
      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-mut">Simulated traders — demo personas, not real people</h3>
        </div>
        <div className="overflow-x-auto">
          <table className={tableCls}>
            <thead>
              <tr className="text-[11px] uppercase tracking-wide text-dim">
                <th className="py-1 pr-2">#</th><th className="py-1 pr-2">Trader</th><th className="py-1 pr-2">Win rate</th>
                <th className="py-1 pr-2">Total PnL</th>{!compact && <th className="py-1 pr-2">Trades</th>}{!compact && <th className="py-1 pr-2">Open now</th>}<th />
              </tr>
            </thead>
            <tbody>
              {shownSim.map((t, i) => (
                <tr key={t.id} className="border-t border-line">
                  <td className="py-2 pr-2 font-mono text-mut">{i + 1}</td>
                  <td className="py-2 pr-2">
                    <div className="font-bold">{t.name}</div>
                    <div className="text-xs text-dim">{t.handle} · {t.followers.toLocaleString()} followers · simulated</div>
                  </td>
                  <td className="py-2 pr-2 font-mono">{t.winRate}%</td>
                  <td className={`py-2 pr-2 font-mono font-bold ${t.totalPnl >= 0 ? 'text-up' : 'text-down'}`}>{fmtSigned(t.totalPnl)}</td>
                  {!compact && <td className="py-2 pr-2 font-mono">{t.trades}</td>}
                  {!compact && (
                    <td className="py-2 pr-2 font-mono text-xs">
                      {t.positions.map((p) => `${p.side === 'long' ? 'L' : 'S'} ${p.symbol} ${p.leverage}x`).join(' · ')}
                    </td>
                  )}
                  <td className="py-2 text-right">
                    {copying === t.id ? (
                      <button onClick={onStop} className="rounded bg-gold/15 px-2 py-1 text-xs font-bold text-gold">Copying ✓ · Stop</button>
                    ) : (
                      <button onClick={() => onCopy(t.id)} className="rounded bg-teal/15 px-2 py-1 text-xs font-bold text-teal hover:bg-teal/25">Copy</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Predictions view
// ---------------------------------------------------------------------------
function PredictionsView({ markets, prices, bets, amounts, setAmounts, onBuy, balance }: {
  markets: PredMarketState[]
  prices: PriceMap | null
  bets: import('./lib/store').PredBet[]
  amounts: Record<string, string>
  setAmounts: (a: Record<string, string>) => void
  onBuy: (m: PredMarketState, side: PredOutcome) => void
  balance: number
}) {
  const fmtExpiry = (ms: number) => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  return (
    <div className="space-y-3">
      <Panel title="Price-target prediction markets">
        <p className="text-sm leading-relaxed text-mut">
          Yes/No markets on where prices land. A share costs its implied probability and pays <b className="text-txt">$1.00</b> if it wins.
          At expiry each market resolves automatically against the live on-chain Pyth price — YES wins if the price is above the target. If the Pyth feed is stale or missing at expiry, it falls back to the live CoinGecko price; if neither is available the market stays pending.
          Resolution is deterministic: one pure function, <span className="font-mono text-xs">resolveMarket()</span> in <span className="font-mono text-xs">src/lib/resolution.ts</span>.
          Your balance: <b className="font-mono text-txt">{fmtUsd(balance)}</b>
        </p>
      </Panel>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-3">
        {markets.map((m) => {
          const live = prices?.[m.symbol]?.price
          const myBets = bets.filter((b) => b.marketId === m.id)
          const yesShares = myBets.filter((b) => b.side === 'YES').reduce((s, b) => s + b.shares, 0)
          const noShares = myBets.filter((b) => b.side === 'NO').reduce((s, b) => s + b.shares, 0)
          const open = m.status === 'open'
          return (
            <div key={m.id} className="rounded border border-line bg-panel p-3">
              <div className="mb-1 flex items-start justify-between gap-2">
                <h3 className="text-sm font-bold leading-snug">{m.question}</h3>
                {m.status === 'resolved' ? (
                  <Pill tone={m.outcome === 'YES' ? 'up' : 'down'}>Resolved {m.outcome}</Pill>
                ) : m.status === 'pending' ? (
                  <Pill tone="gold">Pending price</Pill>
                ) : (
                  <Pill tone="mut">Open</Pill>
                )}
              </div>
              <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-mut">
                <span>{m.symbol} now: <b className="text-txt">{live !== undefined ? `$${fmtPrice(m.symbol, live)}` : '—'}</b></span>
                <span>Target: <b className="text-txt">${fmtPrice(m.symbol, m.target)}</b></span>
                <span>Expires {fmtExpiry(m.expiryMs)} UTC</span>
                <span>Vol {fmtUsd(m.volume)}</span>
              </div>
              {m.status === 'resolved' && (
                <p className="mb-2 rounded bg-panel2 px-2 py-1.5 text-xs text-mut">
                  Resolved {m.outcome} at ${m.resolvedPrice !== undefined ? fmtPrice(m.symbol, m.resolvedPrice) : '—'}
                  {m.resolvedPrice !== undefined && m.target !== undefined && ` (target $${fmtPrice(m.symbol, m.target)})`}
                  {m.resolvedSource === 'pyth' ? ' — via Pyth on-chain' : m.resolvedSource === 'coingecko' ? ' — via CoinGecko (Pyth feed stale or missing)' : ''} — payouts credited to your balance.
                </p>
              )}
              <div className="mb-2 h-2 overflow-hidden rounded bg-panel2">
                <div className="h-full bg-up" style={{ width: `${Math.round(m.yesPrice * 100)}%` }} />
              </div>
              <div className="mb-3 grid grid-cols-2 gap-2">
                <button
                  disabled={!open}
                  onClick={() => onBuy(m, 'YES')}
                  className="rounded bg-up/15 px-2 py-2 text-left hover:bg-up/25 disabled:opacity-40"
                >
                  <div className="text-xs font-bold text-up">Buy YES · ${(m.yesPrice).toFixed(2)}</div>
                  <div className="text-[11px] text-mut">{Math.round(m.yesPrice * 100)}% implied · pays $1.00</div>
                </button>
                <button
                  disabled={!open}
                  onClick={() => onBuy(m, 'NO')}
                  className="rounded bg-down/15 px-2 py-2 text-left hover:bg-down/25 disabled:opacity-40"
                >
                  <div className="text-xs font-bold text-down">Buy NO · ${(m.noPrice).toFixed(2)}</div>
                  <div className="text-[11px] text-mut">{Math.round(m.noPrice * 100)}% implied · pays $1.00</div>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="whitespace-nowrap text-xs text-mut">Amount $</label>
                <input
                  type="number" min={1} value={amounts[m.id] ?? '10'}
                  onChange={(e) => setAmounts({ ...amounts, [m.id]: e.target.value })}
                  className="w-20 rounded border border-line2 bg-ink px-2 py-1 font-mono text-sm outline-none focus:border-teal"
                />
                {(yesShares > 0 || noShares > 0) && (
                  <span className="font-mono text-xs text-mut">
                    You hold: <b className="text-up">{yesShares.toFixed(1)} YES</b> · <b className="text-down">{noShares.toFixed(1)} NO</b>
                    {' '}· max payout <b className="text-txt">${Math.max(yesShares, noShares).toFixed(2)}</b>
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {bets.length > 0 && (
        <Panel title="Your prediction bets">
          <div className="space-y-1">
            {bets.map((b) => {
              const m = markets.find((x) => x.id === b.marketId)
              return (
                <div key={b.id} className="flex flex-wrap gap-2 border-b border-line/60 py-1.5 font-mono text-[13px]">
                  <span className="text-dim">{new Date(b.at).toLocaleString()}</span>
                  <span className="font-sans font-bold">{m?.question ?? b.marketId}</span>
                  <span className={b.side === 'YES' ? 'text-up' : 'text-down'}>{b.shares.toFixed(1)} {b.side} @ ${b.price.toFixed(2)}</span>
                  <span>cost {fmtUsd(b.cost)}</span>
                  {b.paidOut && <span className="font-bold text-up">paid out {fmtUsd(b.payout ?? 0)}</span>}
                  {!b.paidOut && m?.status === 'resolved' && <span className="text-down">lost — $0</span>}
                </div>
              )
            })}
          </div>
        </Panel>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// App shell — wallet providers (devnet, Phantom), guest mode fully supported
// ---------------------------------------------------------------------------
export default function App() {
  const wallets = useMemo(() => [new PhantomWalletAdapter()], [])
  // wallet-adapter 0.15 ships React 19 component types; this app runs React 18,
  // so the three providers are cast to plain React 18 FCs. Behaviour is identical.
  const CP = ConnectionProvider as unknown as React.FC<{ endpoint: string; children: React.ReactNode }>
  const WP = WalletProvider as unknown as React.FC<{ wallets: unknown[]; autoConnect?: boolean; children: React.ReactNode }>
  const WMP = WalletModalProvider as unknown as React.FC<{ children: React.ReactNode }>
  return (
    <CP endpoint={NETWORK}>
      <WP wallets={wallets} autoConnect>
        <WMP>
          <PaperApp />
        </WMP>
      </WP>
    </CP>
  )
}
