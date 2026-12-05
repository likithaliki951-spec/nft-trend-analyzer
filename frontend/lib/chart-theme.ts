/**
 * Shared dark-terminal chart palette and Recharts styling tokens
 * for consistent visual hierarchy and high-contrast readability across all dashboard sections.
 */

export const CHART_COLORS = {
  primary: "#8b5cf6",      // Violet (main price / volume series)
  secondary: "#38bdf8",    // Sky Cyan (moving averages / secondary comparison)
  tertiary: "#10b981",     // Emerald (positive correlation / validated signals)
  accent: "#f59e0b",       // Amber (linear/ridge baselines & highlight warnings)
  negative: "#f43f5e",     // Rose (inverse / bearish correlations)
  groundTruth: "#f8fafc",  // Crisp off-white for actual ground-truth line
  grid: "#1e293b",         // Subtle slate grid lines
  axisLine: "#475569",     // Axis spine
  axisText: "#94a3b8",     // Readable slate-400 tick & axis labels
  legendText: "#cbd5e1",   // High-contrast slate-300 legend labels
  tooltipBg: "#0b0f19",    // Deep terminal tooltip background
  tooltipBorder: "#334155",// Crisp border
  tooltipText: "#f8fafc",  // Bright foreground text
  tooltipItem: "#f1f5f9",  // Item value text
} as const;

export const SERIES_PALETTE = [
  CHART_COLORS.primary,
  CHART_COLORS.secondary,
  CHART_COLORS.tertiary,
  CHART_COLORS.accent,
  CHART_COLORS.negative,
] as const;

export const CHART_TICK_STYLE = {
  fill: CHART_COLORS.axisText,
  fontSize: 11,
};

export const CHART_TOOLTIP_STYLE = {
  contentStyle: {
    backgroundColor: CHART_COLORS.tooltipBg,
    borderColor: CHART_COLORS.tooltipBorder,
    borderRadius: "10px",
    fontSize: "12px",
    color: CHART_COLORS.tooltipText,
    boxShadow: "0 12px 28px -6px rgba(0, 0, 0, 0.7)",
    padding: "10px 12px",
  },
  itemStyle: {
    color: CHART_COLORS.tooltipItem,
    paddingTop: "2px",
    paddingBottom: "2px",
  },
  labelStyle: {
    color: CHART_COLORS.tooltipText,
    fontWeight: 600,
    marginBottom: "6px",
  },
  wrapperStyle: {
    zIndex: 40,
    outline: "none",
  },
};

export const CHART_LEGEND_STYLE = {
  fontSize: "11px",
  paddingTop: "10px",
  color: CHART_COLORS.legendText,
};
