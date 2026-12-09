/**
 * Shared human-readable number formatting for prices and WETH amounts.
 *
 * Bonding-curve prices are usually tiny (1e-9 … 1e-18 WETH per token).
 * Raw scientific notation (5.30e-17) is hard to read, so values below
 * 0.0001 are expanded to plain decimals with trailing zeros trimmed
 * (0.0000000000000000530). Only values smaller than 1e-20 fall back to
 * exponential notation. All other magnitudes use grouped decimals.
 */
import { formatUnits } from 'viem'

/** Format a plain JS number as a readable decimal (no exponent unless tiny). */
export function formatDecimal(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value === 0) return '0'
  const abs = Math.abs(value)
  if (abs >= 1000) return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (abs >= 1) return value.toFixed(4)
  if (abs >= 0.0001) return value.toFixed(6)
  if (abs >= 1e-20) {
    // Plain-decimal expansion, trailing zeros trimmed: 5.3e-17 ->
    // "0.000000000000000053". 20 fixed places covers down to 1e-20.
    return value.toFixed(20).replace(/0+$/, '').replace(/\.$/, '')
  }
  return value.toExponential(3)
}

/** Format a bigint price scaled by 1e18 (WETH per token) for display. */
export function formatPriceScaled(scaled: bigint | null): string {
  if (scaled === null) return '—'
  return formatDecimal(Number(formatUnits(scaled, 18)))
}

/** Format a raw WETH amount (18 decimals) for display. */
export function formatWethAmount(raw: bigint | null): string {
  if (raw === null) return '—'
  return formatDecimal(Number(formatUnits(raw, 18)))
}

/** Grouped integer with thousands separators (e.g. 40,000,000). */
export function formatInt(value: bigint | number): string {
  return Number(value).toLocaleString('en-US')
}

/** Small percent with one decimal, capped display at 100 for progress. */
export function formatPct(value: number): string {
  if (!Number.isFinite(value)) return '—'
  return `${Math.min(value, 100).toFixed(1)}%`
}
