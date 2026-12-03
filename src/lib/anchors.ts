// Anchored journal records (devnet memo transactions).
// When a journal anchor succeeds, its signature is stored here so the
// Journal view can keep showing the tx hash + explorer link after refresh.
// Nothing here is ever faked: entries are only written after a real
// sendTransaction resolves on devnet.
export interface AnchorRecord {
  sig: string
  hash: string // first 16 hex chars of the journal SHA-256
  trades: number
  at: number
}

const KEY = 'papermarkets-anchors-v1'

export function loadAnchors(): AnchorRecord[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as AnchorRecord[]
    return Array.isArray(parsed) ? parsed.filter((a) => typeof a.sig === 'string') : []
  } catch {
    return []
  }
}

export function recordAnchor(rec: AnchorRecord): AnchorRecord[] {
  const list = [rec, ...loadAnchors()].slice(0, 20)
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    // storage unavailable — the anchor still happened on-chain
  }
  return list
}
