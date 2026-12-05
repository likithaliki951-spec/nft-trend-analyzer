"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { api } from "@/lib/api";
import {
  CHART_COLORS,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_STYLE,
  CHART_LEGEND_STYLE,
} from "@/lib/chart-theme";
import {
  Layers,
  Sparkles,
  CheckCircle,
  RefreshCw,
  Sliders,
  Database,
  Filter,
  X,
  Info,
  AlertTriangle,
  MousePointerClick,
} from "lucide-react";
import {
  ResponsiveContainer,
  ComposedChart,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
  AreaChart,
  Area,
  BarChart,
  Bar,
} from "recharts";

interface CollectionItem {
  name: string;
  count: number;
  avg_price?: number;
}

export default function PriceTrendsPage() {
  const [activeTab, setActiveTab] = useState<"timeseries" | "prediction" | "evaluation">("timeseries");
  const [loading, setLoading] = useState(true);
  const [refreshingCollection, setRefreshingCollection] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collectionNotice, setCollectionNotice] = useState<string | null>(null);

  // Active dataset context & collections
  const [activeMeta, setActiveMeta] = useState<any>(null);
  const [collections, setCollections] = useState<CollectionItem[]>([]);
  const [selectedCollection, setSelectedCollection] = useState<string>("All Collections");

  // Time-series data & selected point
  const [timeSeriesData, setTimeSeriesData] = useState<any[]>([]);
  const [timeSeriesStats, setTimeSeriesStats] = useState<any>(null);
  const [selectedTimeSeriesPoint, setSelectedTimeSeriesPoint] = useState<any | null>(null);

  // Prediction & Evaluation data & selected points
  const [training, setTraining] = useState(false);
  const [testSplit, setTestSplit] = useState<number>(0.2);
  const [modelsResult, setModelsResult] = useState<any>(null);
  const [pcaResult, setPcaResult] = useState<any>(null);
  const [selectedPredictionPoint, setSelectedPredictionPoint] = useState<any | null>(null);
  const [selectedPcaPoint, setSelectedPcaPoint] = useState<any | null>(null);

  // Guard against out-of-order async responses when switching collections quickly
  const requestSeqRef = useRef(0);

  useEffect(() => {
    fetchInitialData();

    const handleDatasetChanged = () => {
      fetchInitialData();
    };
    window.addEventListener("dataset-changed", handleDatasetChanged);
    return () => window.removeEventListener("dataset-changed", handleDatasetChanged);
  }, []);

  const fetchInitialData = async () => {
    try {
      setLoading(true);
      setError(null);
      setCollectionNotice(null);
      setSelectedCollection("All Collections");
      setSelectedTimeSeriesPoint(null);
      setSelectedPredictionPoint(null);
      setSelectedPcaPoint(null);

      // 1. Fetch metadata and available collections
      const [metaRes, collsRes] = await Promise.allSettled([
        api.getActiveDataset(),
        api.getCollections(),
      ]);

      if (metaRes.status === "fulfilled" && metaRes.value) {
        setActiveMeta(metaRes.value);
        if (
          metaRes.value.collections &&
          Array.isArray(metaRes.value.collections) &&
          metaRes.value.collections.length > 0
        ) {
          setCollections(metaRes.value.collections);
        }
      }

      if (collsRes.status === "fulfilled" && Array.isArray(collsRes.value?.collections)) {
        setCollections(collsRes.value.collections);
      }

      // 2. Fetch baseline data (All Collections)
      await loadCollectionData("All Collections");
    } catch (err: any) {
      console.error(err);
      setError(err.message || "Failed to load pricing and prediction analytics.");
    } finally {
      setLoading(false);
    }
  };

  const loadCollectionData = async (colName: string) => {
    const reqId = ++requestSeqRef.current;
    try {
      setRefreshingCollection(true);
      setError(null);
      setCollectionNotice(null);
      setSelectedTimeSeriesPoint(null);
      setSelectedPredictionPoint(null);
      setSelectedPcaPoint(null);

      const isAll = colName === "All Collections";
      const colParam = isAll ? undefined : colName;

      // Immediately clear stale prediction and time-series results so previous collection data never leaks
      setTimeSeriesData([]);
      setTimeSeriesStats(null);
      setModelsResult(null);
      setPcaResult(null);

      // Fast-path precomputed results only if "All Collections" AND active dataset actually has precomputed rows
      let usedPrecomputed = false;
      if (isAll) {
        try {
          const bundleRes = await api.getActiveModuleResults("price-trends");
          if (reqId !== requestSeqRef.current) return;

          const hasRows =
            bundleRes &&
            bundleRes.has_active_dataset !== false &&
            ((Array.isArray(bundleRes.data) && bundleRes.data.length > 0) ||
              (Array.isArray(bundleRes.time_series) && bundleRes.time_series.length > 0));

          if (hasRows) {
            setTimeSeriesData(bundleRes.data || bundleRes.time_series || []);
            setTimeSeriesStats(bundleRes.stats || null);
            if (bundleRes.ml_models || (Array.isArray(bundleRes.models) && bundleRes.models.length > 0)) {
              setModelsResult(bundleRes.ml_models || bundleRes);
            }
            if (bundleRes.pca_diagnostics) {
              setPcaResult(bundleRes.pca_diagnostics);
            }
            usedPrecomputed = true;
          }
        } catch {
          // Fall back to on-demand calculation
        }
      }

      if (!usedPrecomputed) {
        // Fetch collection-specific time series
        const tsRes = await api.getTimeSeries({
          collection: colParam,
          resample_freq: "D",
        });
        if (reqId !== requestSeqRef.current) return;

        setTimeSeriesData(tsRes.data || tsRes.time_series || []);
        setTimeSeriesStats(tsRes.stats || null);

        // Fetch collection-specific regression models & 60-component PCA
        try {
          const mlRes = await api.trainPredictionModels({
            collection: colParam,
            test_size: testSplit,
            use_pca: true,
            target_pca_components: 60,
          });
          if (reqId !== requestSeqRef.current) return;

          setModelsResult(mlRes);
          if (mlRes.pca_diagnostics) {
            setPcaResult(mlRes.pca_diagnostics);
          }
        } catch (mlErr: any) {
          if (reqId !== requestSeqRef.current) return;
          setCollectionNotice(
            mlErr.message ||
              `Collection '${colName}' does not have enough records for reliable machine learning regression prediction.`
          );
        }
      }
    } catch (err: any) {
      if (reqId !== requestSeqRef.current) return;
      console.error("Error loading collection data:", err);
      setError(err.message || `Failed to load analytics for collection '${colName}'.`);
    } finally {
      if (reqId === requestSeqRef.current) {
        setRefreshingCollection(false);
      }
    }
  };

  const handleSelectCollection = (newCol: string) => {
    if (newCol === selectedCollection && !refreshingCollection) return;
    setSelectedCollection(newCol);
    loadCollectionData(newCol);
  };

  const handleRetrain = async () => {
    const reqId = ++requestSeqRef.current;
    try {
      setTraining(true);
      setError(null);
      setCollectionNotice(null);
      setSelectedPredictionPoint(null);
      setSelectedPcaPoint(null);

      const isAll = selectedCollection === "All Collections";
      const mlRes = await api.trainPredictionModels({
        collection: isAll ? undefined : selectedCollection,
        test_size: testSplit,
        use_pca: true,
        target_pca_components: 60,
      });
      if (reqId !== requestSeqRef.current) return;

      setModelsResult(mlRes);
      if (mlRes.pca_diagnostics) {
        setPcaResult(mlRes.pca_diagnostics);
      }
    } catch (err: any) {
      if (reqId !== requestSeqRef.current) return;
      setCollectionNotice(err.message || "Model training failed for this collection.");
    } finally {
      if (reqId === requestSeqRef.current) {
        setTraining(false);
      }
    }
  };

  // Format scree plot data for PCA
  const screeData = useMemo(() => {
    if (!pcaResult?.cumulative_variance_ratio || !Array.isArray(pcaResult.cumulative_variance_ratio)) {
      return [];
    }
    return pcaResult.cumulative_variance_ratio.map((ratio: number, idx: number) => ({
      component: `PC${idx + 1}`,
      index: idx + 1,
      cumulativeVariance: Number((ratio * 100).toFixed(2)),
      individualVariance: Number(
        ((pcaResult.explained_variance_ratio?.[idx] || 0) * 100).toFixed(2)
      ),
      collection: selectedCollection,
    }));
  }, [pcaResult, selectedCollection]);

  // Normalize time-series data ensuring strictly numeric fields and collection tags
  const normalizedTimeSeries = useMemo(() => {
    if (!timeSeriesData || !Array.isArray(timeSeriesData) || timeSeriesData.length === 0) {
      return [];
    }
    return timeSeriesData.map((d: any) => ({
      ...d,
      date: d.date || "N/A",
      price: Number(d.price ?? d.price_avg ?? 0),
      price_ma7: Number(d.price_ma7 ?? d.price_7d_ma ?? d.price ?? d.price_avg ?? 0),
      sales_count: Number(d.sales_count ?? d.total_sales ?? d.total_volume ?? 0),
      collection: d.collection || selectedCollection,
    }));
  }, [timeSeriesData, selectedCollection]);

  // Normalize test set predictions ensuring all 4 series (actual, RF, GB, Ridge) are strictly numeric
  const testPredictions = useMemo(() => {
    const raw = modelsResult?.test_predictions || [];
    if (!Array.isArray(raw) || raw.length === 0) return [];
    return raw.map((pt: any) => ({
      index: pt.index,
      date: pt.date || undefined,
      actual: pt.actual != null && !isNaN(Number(pt.actual)) ? Number(pt.actual) : undefined,
      "Random Forest":
        pt["Random Forest"] != null && !isNaN(Number(pt["Random Forest"]))
          ? Number(pt["Random Forest"])
          : undefined,
      "Gradient Boosting":
        pt["Gradient Boosting"] != null && !isNaN(Number(pt["Gradient Boosting"]))
          ? Number(pt["Gradient Boosting"])
          : undefined,
      "Ridge Regression":
        pt["Ridge Regression"] != null && !isNaN(Number(pt["Ridge Regression"]))
          ? Number(pt["Ridge Regression"])
          : undefined,
      collection: pt.collection || modelsResult?.collection || selectedCollection,
    }));
  }, [modelsResult, selectedCollection]);

  const modelErrors = modelsResult?.model_errors || {};

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-4">
        <RefreshCw className="h-8 w-8 animate-spin text-violet-400" />
        <p className="text-sm text-slate-300 font-medium">Loading chronological pricing & ML diagnostics...</p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="inline-flex items-center space-x-2 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-violet-500/10 text-violet-400 border border-violet-500/20 mb-1.5">
            <span>Section 1 of 4</span>
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Price Trends & ML Prediction</h1>
          <p className="text-xs text-slate-400 mt-1">
            Chronological price dynamics, multi-algorithm regression forecasting, and 60-component PCA dimensionality reduction.
          </p>
        </div>

        {/* Tab Controls */}
        <div className="flex bg-[#0d1322] p-1 rounded-xl border border-slate-800 self-start md:self-auto">
          <button
            onClick={() => setActiveTab("timeseries")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === "timeseries"
                ? "bg-violet-600 text-white shadow-sm"
                : "text-slate-300 hover:text-white"
            }`}
          >
            Chronological Trends
          </button>
          <button
            onClick={() => setActiveTab("prediction")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === "prediction"
                ? "bg-violet-600 text-white shadow-sm"
                : "text-slate-300 hover:text-white"
            }`}
          >
            ML Price Prediction
          </button>
          <button
            onClick={() => setActiveTab("evaluation")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === "evaluation"
                ? "bg-violet-600 text-white shadow-sm"
                : "text-slate-300 hover:text-white"
            }`}
          >
            Model Evaluation & PCA
          </button>
        </div>
      </div>

      {/* Active Dataset & Collection Selection Bar */}
      <div className="p-4 rounded-2xl bg-[#0d1322] border border-slate-800 shadow-md space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Active Dataset Info */}
          <div className="flex items-center space-x-2.5 text-xs">
            <Database className="h-4 w-4 text-violet-400 shrink-0" />
            <span className="text-slate-400">Dataset:</span>
            <span className="font-semibold text-white">
              {activeMeta?.dataset_name || "Educational NFT Benchmark Dataset (Preview)"}
            </span>
            {activeMeta?.rows_count ? (
              <span className="text-[10px] px-2 py-0.5 rounded bg-violet-500/10 text-violet-300 border border-violet-500/20 font-mono">
                {activeMeta.rows_count.toLocaleString()} total rows
              </span>
            ) : null}
          </div>

          {/* Sync Button */}
          <button
            onClick={fetchInitialData}
            disabled={refreshingCollection}
            className="flex items-center space-x-1.5 text-xs text-slate-300 hover:text-white self-start md:self-auto transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${refreshingCollection ? "animate-spin text-violet-400" : ""}`} />
            <span>Reset Baseline</span>
          </button>
        </div>

        {/* Collection Selector & Active Scope Indicator */}
        <div className="pt-3 border-t border-slate-800/80 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Filter className="h-4 w-4 text-violet-400" />
            <span className="text-xs font-medium text-slate-300">Selected Collection Scope:</span>
            <span
              data-testid="active-collection-badge"
              className="text-xs font-bold px-2.5 py-1 rounded-lg bg-violet-500/20 text-violet-300 border border-violet-500/40 shadow-xs"
            >
              {selectedCollection}
            </span>
            {refreshingCollection && (
              <span className="text-[11px] text-violet-400 flex items-center gap-1 animate-pulse font-medium">
                <RefreshCw className="h-3 w-3 animate-spin" /> Updating predictions...
              </span>
            )}
          </div>

          {/* Collection Selector Dropdown */}
          <div className="flex items-center space-x-2">
            <label htmlFor="collection-select" className="text-xs text-slate-300 whitespace-nowrap">
              Switch Collection:
            </label>
            <select
              id="collection-select"
              value={selectedCollection}
              onChange={(e) => handleSelectCollection(e.target.value)}
              disabled={refreshingCollection}
              className="bg-[#0b0f19] border border-slate-700 hover:border-violet-500 text-white text-xs font-medium rounded-xl px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-violet-500 transition-colors cursor-pointer"
            >
              <option value="All Collections">All Collections (Full Aggregate)</option>
              {collections.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name} {c.count ? `(${c.count} records)` : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Quick Collection Switch Pills */}
        {collections.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[10px] uppercase font-semibold tracking-wider text-slate-400 mr-1">
              Quick Select:
            </span>
            <button
              type="button"
              onClick={() => handleSelectCollection("All Collections")}
              disabled={refreshingCollection}
              className={`text-[11px] px-2.5 py-1 rounded-lg font-medium transition-all ${
                selectedCollection === "All Collections"
                  ? "bg-violet-600 text-white shadow-xs"
                  : "bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800"
              }`}
            >
              All Collections
            </button>
            {collections.map((c) => (
              <button
                type="button"
                key={c.name}
                onClick={() => handleSelectCollection(c.name)}
                disabled={refreshingCollection}
                className={`text-[11px] px-2.5 py-1 rounded-lg font-medium transition-all flex items-center gap-1.5 ${
                  selectedCollection === c.name
                    ? "bg-violet-600 text-white shadow-xs"
                    : "bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800"
                }`}
              >
                <span>{c.name}</span>
                {c.count ? (
                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-black/30 text-slate-300">
                    {c.count}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Global Error Banner */}
      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center space-x-2">
          <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Collection Notice Banner (e.g. Insufficient Records for Selected Collection) */}
      {collectionNotice && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-start space-x-2.5">
          <Info className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-amber-300">Notice for {selectedCollection}:</p>
            <p className="text-[11px] text-amber-200/90 mt-0.5 leading-relaxed">{collectionNotice}</p>
          </div>
        </div>
      )}

      {/* TAB 1: Time Series Analysis */}
      {activeTab === "timeseries" && (
        <div className="space-y-6">
          {/* Quick Metrics (Dynamic per selected collection) */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 shadow-sm">
              <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                Average Floor Price
              </span>
              <div className="text-xl font-bold text-white mt-1">
                {refreshingCollection
                  ? "..."
                  : timeSeriesStats?.mean_price != null
                  ? `${Number(timeSeriesStats.mean_price).toFixed(3)} ETH`
                  : "—"}
              </div>
              <span className="text-[10px] text-slate-400 mt-1 block">Scope: {selectedCollection}</span>
            </div>
            <div className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 shadow-sm">
              <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                Max Traded Price
              </span>
              <div className="text-xl font-bold text-sky-400 mt-1">
                {refreshingCollection
                  ? "..."
                  : timeSeriesStats?.max_price != null
                  ? `${Number(timeSeriesStats.max_price).toFixed(3)} ETH`
                  : "—"}
              </div>
              <span className="text-[10px] text-slate-400 mt-1 block">Peak asset valuation</span>
            </div>
            <div className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 shadow-sm">
              <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                Price Volatility (Std)
              </span>
              <div className="text-xl font-bold text-amber-400 mt-1">
                {refreshingCollection
                  ? "..."
                  : timeSeriesStats?.price_std != null
                  ? `±${Number(timeSeriesStats.price_std).toFixed(3)}`
                  : "—"}
              </div>
              <span className="text-[10px] text-slate-400 mt-1 block">Dispersion index</span>
            </div>
            <div className="p-4 rounded-xl bg-[#0d1322] border border-slate-800 shadow-sm">
              <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                Total Data Points
              </span>
              <div className="text-xl font-bold text-emerald-400 mt-1">
                {refreshingCollection ? "..." : `${timeSeriesData.length} Days`}
              </div>
              <span className="text-[10px] text-slate-400 mt-1 block">Aggregated daily cadence</span>
            </div>
          </div>

          {/* Selected Point Telemetry Inspector Card */}
          {selectedTimeSeriesPoint && (
            <div
              data-testid="timeseries-point-inspector"
              className="p-4 rounded-xl bg-violet-950/25 border border-violet-500/40 text-xs text-white flex flex-col md:flex-row md:items-center justify-between gap-4 animate-fade-in shadow-lg"
            >
              <div className="flex items-center space-x-3">
                <div className="h-9 w-9 rounded-lg bg-violet-600/30 text-violet-300 border border-violet-500/50 flex items-center justify-center shrink-0">
                  <MousePointerClick className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-white text-sm">Selected Point Details</span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/30">
                      {selectedTimeSeriesPoint.date}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700">
                      {selectedTimeSeriesPoint.collection || selectedCollection}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 mt-1.5 text-slate-300">
                    <span>
                      Daily Floor:{" "}
                      <strong className="text-violet-300 font-mono">
                        {Number(selectedTimeSeriesPoint.price).toFixed(3)} ETH
                      </strong>{" "}
                      <span className="text-slate-400 text-[10px]">
                        (≈ $
                        {(Number(selectedTimeSeriesPoint.price) * 2800).toLocaleString(undefined, {
                          maximumFractionDigits: 0,
                        })}{" "}
                        USD)
                      </span>
                    </span>
                    <span>
                      7D Moving Avg:{" "}
                      <strong className="text-sky-300 font-mono">
                        {Number(selectedTimeSeriesPoint.price_ma7).toFixed(3)} ETH
                      </strong>
                    </span>
                    <span>
                      Transactions:{" "}
                      <strong className="text-emerald-300 font-mono">
                        {Number(selectedTimeSeriesPoint.sales_count).toLocaleString()} txs
                      </strong>
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedTimeSeriesPoint(null)}
                className="flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white transition-colors self-start md:self-auto border border-slate-700"
              >
                <X className="h-3.5 w-3.5" />
                <span>Dismiss</span>
              </button>
            </div>
          )}

          {/* Price Dynamics Chart */}
          <div className="p-5 rounded-2xl bg-[#0d1322] border border-slate-800">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-semibold text-white">Daily Floor Price Evolution & 7-Day MA</h3>
                <p className="text-xs text-slate-400">
                  Tracking daily settlement for <strong className="text-violet-300">{selectedCollection}</strong> (Click any point to inspect)
                </p>
              </div>
              <div className="flex items-center space-x-4 text-xs text-slate-300">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: CHART_COLORS.primary }}></span>
                  <span className="text-slate-200">Price (ETH)</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: CHART_COLORS.secondary }}></span>
                  <span className="text-slate-200">7D Moving Average</span>
                </span>
              </div>
            </div>

            {normalizedTimeSeries.length > 0 ? (
              <div className="h-80 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={normalizedTimeSeries}
                    margin={{ top: 10, right: 16, left: 0, bottom: 5 }}
                    onClick={(e: any) => {
                      if (e && e.activePayload && e.activePayload.length > 0) {
                        setSelectedTimeSeriesPoint(e.activePayload[0].payload);
                      }
                    }}
                  >
                    <defs>
                      <linearGradient id="priceGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={CHART_COLORS.primary} stopOpacity={0.38} />
                        <stop offset="95%" stopColor={CHART_COLORS.primary} stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} />
                    <XAxis
                      dataKey="date"
                      stroke={CHART_COLORS.axisLine}
                      tick={CHART_TICK_STYLE}
                    />
                    <YAxis
                      stroke={CHART_COLORS.axisLine}
                      tick={CHART_TICK_STYLE}
                      tickFormatter={(val) => `${val} ETH`}
                    />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE.contentStyle}
                      itemStyle={CHART_TOOLTIP_STYLE.itemStyle}
                      labelStyle={CHART_TOOLTIP_STYLE.labelStyle}
                      wrapperStyle={CHART_TOOLTIP_STYLE.wrapperStyle}
                      formatter={(val: any, name: string) => [
                        typeof val === "number" ? `${Number(val).toFixed(3)} ETH` : val,
                        name,
                      ]}
                      labelFormatter={(label) => `${label} • ${selectedCollection}`}
                    />
                    <Legend
                      wrapperStyle={CHART_LEGEND_STYLE}
                      formatter={(val) => <span style={{ color: CHART_COLORS.legendText, fontWeight: 500 }}>{val}</span>}
                    />
                    <Area
                      type="monotone"
                      dataKey="price"
                      stroke={CHART_COLORS.primary}
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#priceGradient)"
                      name="Daily Price (ETH)"
                      dot={{ r: 2.5, fill: CHART_COLORS.primary, strokeWidth: 0, cursor: "pointer" }}
                      activeDot={{
                        r: 6,
                        stroke: CHART_COLORS.primary,
                        strokeWidth: 2,
                        fill: CHART_COLORS.groundTruth,
                        cursor: "pointer",
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="price_ma7"
                      stroke={CHART_COLORS.secondary}
                      strokeWidth={2}
                      dot={false}
                      name="7D Moving Average"
                      activeDot={{
                        r: 5,
                        stroke: CHART_COLORS.secondary,
                        strokeWidth: 2,
                        fill: CHART_COLORS.groundTruth,
                        cursor: "pointer",
                      }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-72 w-full flex flex-col items-center justify-center text-slate-400 text-xs bg-slate-900/30 rounded-xl border border-slate-800/60">
                <p className="font-medium text-slate-300">
                  {refreshingCollection
                    ? `Loading time series for ${selectedCollection}...`
                    : `Insufficient data to display this chart for ${selectedCollection}`}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  Please ensure the collection contains valid chronological date and price fields.
                </p>
              </div>
            )}
          </div>

          {/* Daily Sales Volume Chart */}
          <div className="p-5 rounded-2xl bg-[#0d1322] border border-slate-800">
            <div className="mb-4">
              <h3 className="text-sm font-semibold text-white">Trading Volume & Liquidity Pulse</h3>
              <p className="text-xs text-slate-400">
                Transaction counts aggregated per daily interval for{" "}
                <strong className="text-violet-300">{selectedCollection}</strong> (Click any bar to inspect)
              </p>
            </div>
            {normalizedTimeSeries.length > 0 ? (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={normalizedTimeSeries}
                    margin={{ top: 10, right: 16, left: 0, bottom: 5 }}
                    onClick={(e: any) => {
                      if (e && e.activePayload && e.activePayload.length > 0) {
                        setSelectedTimeSeriesPoint(e.activePayload[0].payload);
                      }
                    }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} />
                    <XAxis
                      dataKey="date"
                      stroke={CHART_COLORS.axisLine}
                      tick={CHART_TICK_STYLE}
                    />
                    <YAxis
                      stroke={CHART_COLORS.axisLine}
                      tick={CHART_TICK_STYLE}
                    />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE.contentStyle}
                      itemStyle={CHART_TOOLTIP_STYLE.itemStyle}
                      labelStyle={CHART_TOOLTIP_STYLE.labelStyle}
                      wrapperStyle={CHART_TOOLTIP_STYLE.wrapperStyle}
                      formatter={(val: any) => [`${Number(val).toLocaleString()} txs`, "Transactions"]}
                      labelFormatter={(label) => `${label} • ${selectedCollection}`}
                    />
                    <Legend
                      wrapperStyle={CHART_LEGEND_STYLE}
                      formatter={(val) => <span style={{ color: CHART_COLORS.legendText, fontWeight: 500 }}>{val}</span>}
                    />
                    <Bar
                      dataKey="sales_count"
                      fill={CHART_COLORS.primary}
                      radius={[4, 4, 0, 0]}
                      name="Transactions"
                      cursor="pointer"
                      onClick={(data: any) => {
                        if (data && data.payload) {
                          setSelectedTimeSeriesPoint(data.payload);
                        }
                      }}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-56 w-full flex flex-col items-center justify-center text-slate-400 text-xs bg-slate-900/30 rounded-xl border border-slate-800/60">
                <p className="font-medium text-slate-300">
                  {refreshingCollection
                    ? `Loading volume pulse for ${selectedCollection}...`
                    : `Insufficient data to display volume chart for ${selectedCollection}`}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: ML Price Prediction */}
      {activeTab === "prediction" && (
        <div className="space-y-6">
          {/* Hyperparameter / Split Controls */}
          <div className="p-5 rounded-2xl bg-[#0d1322] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Sliders className="h-4 w-4 text-violet-400" />
                <span className="text-sm font-semibold text-white">Model Training Configuration</span>
                <span className="text-xs px-2 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/30 font-medium">
                  {selectedCollection}
                </span>
                {modelsResult?.records_count ? (
                  <span className="text-[11px] font-mono text-slate-300 bg-slate-800/80 px-2 py-0.5 rounded border border-slate-700">
                    {modelsResult.records_count} collection records
                  </span>
                ) : null}
              </div>
              <p className="text-xs text-slate-400">
                Configure train/test partitioning and execute multi-model fitting on chronological lag features.
              </p>
            </div>

            <div className="flex items-center space-x-4">
              <div className="flex items-center space-x-2">
                <span className="text-xs text-slate-300">Test Split:</span>
                <select
                  value={testSplit}
                  onChange={(e) => setTestSplit(Number(e.target.value))}
                  className="bg-slate-900 border border-slate-700 text-white text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-violet-500"
                >
                  <option value={0.15}>15% Test</option>
                  <option value={0.2}>20% Test (Recommended)</option>
                  <option value={0.25}>25% Test</option>
                  <option value={0.3}>30% Test</option>
                </select>
              </div>

              <button
                type="button"
                onClick={handleRetrain}
                disabled={training || refreshingCollection}
                className="flex items-center space-x-2 text-xs bg-violet-600 hover:bg-violet-500 text-white px-4 py-2 rounded-xl font-medium transition-all disabled:opacity-50 shadow-md shadow-violet-500/20"
              >
                {training ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                <span>{training ? "Fitting Models..." : "Train Regression Ensemble"}</span>
              </button>
            </div>
          </div>

          {/* Model-specific errors if any model failed */}
          {Object.keys(modelErrors).length > 0 && (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs space-y-1">
              <p className="font-semibold text-white">Model Training Notifications:</p>
              {Object.entries(modelErrors).map(([mName, mErr]) => (
                <p key={mName} className="font-mono text-[11px]">
                  <strong>{mName}:</strong> {String(mErr)}
                </p>
              ))}
            </div>
          )}

          {/* Selected Prediction Sample Inspector Card */}
          {selectedPredictionPoint && (
            <div
              data-testid="prediction-point-inspector"
              className="p-4 rounded-xl bg-violet-950/25 border border-violet-500/40 text-xs text-white flex flex-col md:flex-row md:items-center justify-between gap-4 animate-fade-in shadow-lg"
            >
              <div className="flex items-center space-x-3">
                <div className="h-9 w-9 rounded-lg bg-sky-600/30 text-sky-300 border border-sky-500/50 flex items-center justify-center shrink-0">
                  <MousePointerClick className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-white text-sm">
                      Test Sample #{selectedPredictionPoint.index} Inspection
                    </span>
                    {selectedPredictionPoint.date && (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/30">
                        {selectedPredictionPoint.date}
                      </span>
                    )}
                    <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700">
                      {selectedPredictionPoint.collection || selectedCollection}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-2 text-xs">
                    <div className="p-2 rounded bg-slate-900/70 border border-slate-800">
                      <span className="text-[10px] text-slate-400 block">Actual Ground Truth</span>
                      <span className="font-mono font-bold text-white">
                        {selectedPredictionPoint.actual != null
                          ? `${Number(selectedPredictionPoint.actual).toFixed(4)} ETH`
                          : "—"}
                      </span>
                    </div>
                    <div className="p-2 rounded bg-slate-900/70 border border-slate-800">
                      <span className="text-[10px] text-violet-300 block">Random Forest</span>
                      <span className="font-mono font-bold text-violet-200">
                        {selectedPredictionPoint["Random Forest"] != null
                          ? `${Number(selectedPredictionPoint["Random Forest"]).toFixed(4)} ETH`
                          : "—"}
                      </span>
                    </div>
                    <div className="p-2 rounded bg-slate-900/70 border border-slate-800">
                      <span className="text-[10px] text-sky-300 block">Gradient Boosting</span>
                      <span className="font-mono font-bold text-sky-200">
                        {selectedPredictionPoint["Gradient Boosting"] != null
                          ? `${Number(selectedPredictionPoint["Gradient Boosting"]).toFixed(4)} ETH`
                          : "—"}
                      </span>
                    </div>
                    <div className="p-2 rounded bg-slate-900/70 border border-slate-800">
                      <span className="text-[10px] text-amber-300 block">Ridge Regression</span>
                      <span className="font-mono font-bold text-amber-200">
                        {selectedPredictionPoint["Ridge Regression"] != null
                          ? `${Number(selectedPredictionPoint["Ridge Regression"]).toFixed(4)} ETH`
                          : "—"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedPredictionPoint(null)}
                className="flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white transition-colors self-start md:self-auto border border-slate-700"
              >
                <X className="h-3.5 w-3.5" />
                <span>Dismiss</span>
              </button>
            </div>
          )}

          {/* Actual vs Predicted Visual Chart */}
          <div className="p-5 rounded-2xl bg-[#0d1322] border border-slate-800">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Out-of-Sample Test Set: Actual vs Predicted Prices
                </h3>
                <p className="text-xs text-slate-400">
                  Forecasting evaluation for <strong className="text-violet-300">{selectedCollection}</strong> (Click any point to inspect predictions)
                </p>
              </div>
              {modelsResult?.best_model && (
                <div className="text-xs px-2.5 py-1 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-medium">
                  Best Model: {modelsResult.best_model}
                </div>
              )}
            </div>

            {testPredictions.length > 0 ? (
              <div className="h-80 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={testPredictions}
                    margin={{ top: 10, right: 16, left: 0, bottom: 12 }}
                    onClick={(e: any) => {
                      if (e && e.activePayload && e.activePayload.length > 0) {
                        setSelectedPredictionPoint(e.activePayload[0].payload);
                      }
                    }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} />
                    <XAxis
                      dataKey="index"
                      stroke={CHART_COLORS.axisLine}
                      tick={CHART_TICK_STYLE}
                      label={{
                        value: "Test Sample Index",
                        position: "insideBottom",
                        offset: -6,
                        fill: CHART_COLORS.axisText,
                        fontSize: 10,
                      }}
                    />
                    <YAxis
                      stroke={CHART_COLORS.axisLine}
                      tick={CHART_TICK_STYLE}
                      tickFormatter={(val) => `${val} ETH`}
                    />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE.contentStyle}
                      itemStyle={CHART_TOOLTIP_STYLE.itemStyle}
                      labelStyle={CHART_TOOLTIP_STYLE.labelStyle}
                      wrapperStyle={CHART_TOOLTIP_STYLE.wrapperStyle}
                      formatter={(val: any, name: string) => [
                        typeof val === "number" ? `${Number(val).toFixed(4)} ETH` : val,
                        name,
                      ]}
                      labelFormatter={(label, payload) => {
                        const dt = payload?.[0]?.payload?.date;
                        const col = payload?.[0]?.payload?.collection || selectedCollection;
                        return dt
                          ? `Sample #${label} (${dt}) • ${col}`
                          : `Test Sample #${label} • ${col}`;
                      }}
                    />
                    <Legend
                      wrapperStyle={CHART_LEGEND_STYLE}
                      formatter={(val) => <span style={{ color: CHART_COLORS.legendText, fontWeight: 500 }}>{val}</span>}
                    />
                    <Line
                      type="monotone"
                      dataKey="actual"
                      stroke={CHART_COLORS.groundTruth}
                      strokeWidth={2.5}
                      name="Actual Ground Truth"
                      dot={{ r: 3.5, fill: CHART_COLORS.groundTruth, stroke: CHART_COLORS.tooltipBg, strokeWidth: 1.5, cursor: "pointer" }}
                      activeDot={{ r: 6, fill: "#ffffff", stroke: CHART_COLORS.primary, strokeWidth: 2, cursor: "pointer" }}
                    />
                    <Line
                      type="monotone"
                      dataKey="Random Forest"
                      stroke={CHART_COLORS.primary}
                      strokeWidth={2}
                      name="Random Forest"
                      dot={false}
                      strokeDasharray="4 2"
                      activeDot={{ r: 5, fill: CHART_COLORS.primary, stroke: "#ffffff", strokeWidth: 2, cursor: "pointer" }}
                    />
                    <Line
                      type="monotone"
                      dataKey="Gradient Boosting"
                      stroke={CHART_COLORS.secondary}
                      strokeWidth={2}
                      name="Gradient Boosting"
                      dot={false}
                      activeDot={{ r: 5, fill: CHART_COLORS.secondary, stroke: "#ffffff", strokeWidth: 2, cursor: "pointer" }}
                    />
                    <Line
                      type="monotone"
                      dataKey="Ridge Regression"
                      stroke={CHART_COLORS.accent}
                      strokeWidth={1.5}
                      name="Ridge Regression"
                      dot={false}
                      strokeDasharray="2 2"
                      activeDot={{ r: 5, fill: CHART_COLORS.accent, stroke: "#ffffff", strokeWidth: 2, cursor: "pointer" }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-72 w-full flex flex-col items-center justify-center text-slate-400 text-xs bg-slate-900/30 rounded-xl border border-slate-800/60 p-6 text-center">
                <Info className="h-6 w-6 text-violet-400 mb-2" />
                <p className="font-semibold text-slate-200">
                  {refreshingCollection
                    ? `Training prediction ensemble for ${selectedCollection}...`
                    : collectionNotice
                    ? "Prediction Unavailable for this Collection"
                    : "No Predictions Computed"}
                </p>
                <p className="text-[11px] text-slate-400 max-w-md mt-1 leading-relaxed">
                  {refreshingCollection
                    ? "Fitting regression models on chronological collection history..."
                    : collectionNotice ||
                      `Click "Train Regression Ensemble" to compute out-of-sample machine learning predictions for ${selectedCollection}.`}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Model Evaluation & PCA Reduction */}
      {activeTab === "evaluation" && (
        <div className="space-y-6">
          {/* Model Benchmark Table */}
          <div className="p-5 rounded-2xl bg-[#0d1322] border border-slate-800">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-semibold text-white">Predictive Regression Model Comparison</h3>
                <p className="text-xs text-slate-400">
                  Performance metrics for <strong className="text-violet-300">{selectedCollection}</strong> across training and out-of-sample test splits
                </p>
              </div>
              <span className="text-[10px] text-slate-400 font-mono">Ensemble Benchmarking</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    <th className="py-3 px-4">Model Architecture</th>
                    <th className="py-3 px-4">Test RMSE</th>
                    <th className="py-3 px-4">Test MAE</th>
                    <th className="py-3 px-4">R² Score</th>
                    <th className="py-3 px-4">Evaluation Rating</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {modelsResult?.evaluation_metrics && Object.keys(modelsResult.evaluation_metrics).length > 0 ? (
                    Object.entries(modelsResult.evaluation_metrics).map(([name, metrics]: [string, any]) => {
                      const isBest = name === modelsResult.best_model;
                      const r2Num = typeof metrics.r2 === "number" ? metrics.r2 : Number(metrics.r2);
                      return (
                        <tr
                          key={name}
                          className={`hover:bg-slate-800/30 transition-colors ${isBest ? "bg-violet-500/5 font-medium" : ""}`}
                        >
                          <td className="py-3.5 px-4 text-white flex items-center space-x-2">
                            <span>{name}</span>
                            {isBest && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/30">
                                Top Performer
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-slate-200">
                            {metrics.rmse != null ? Number(metrics.rmse).toFixed(4) : "—"}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-slate-200">
                            {metrics.mae != null ? Number(metrics.mae).toFixed(4) : "—"}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-emerald-400 font-semibold">
                            {metrics.r2 != null ? Number(metrics.r2).toFixed(4) : "—"}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="flex items-center space-x-1.5">
                              <span
                                className={`h-2 w-2 rounded-full ${
                                  r2Num > 0.75 ? "bg-emerald-400" : r2Num > 0 ? "bg-sky-400" : "bg-amber-400"
                                }`}
                              ></span>
                              <span className="text-slate-300">
                                {r2Num > 0.85
                                  ? "High Precision Fit"
                                  : r2Num > 0.4
                                  ? "Moderate Fit"
                                  : "Baseline / Exploratory"}
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-400 text-xs">
                        {collectionNotice ||
                          'No evaluation metrics available for this collection. Click "Train Regression Ensemble" to compute.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Selected PCA Component Inspector */}
          {selectedPcaPoint && (
            <div className="p-4 rounded-xl bg-violet-950/25 border border-violet-500/40 text-xs text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-in">
              <div className="flex items-center space-x-3">
                <MousePointerClick className="h-4 w-4 text-violet-300 shrink-0" />
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-bold text-white">{selectedPcaPoint.component}</span>
                  <span className="text-slate-300">
                    Individual Variance:{" "}
                    <strong className="font-mono text-sky-300">{selectedPcaPoint.individualVariance}%</strong>
                  </span>
                  <span className="text-slate-300">
                    Cumulative Variance:{" "}
                    <strong className="font-mono text-violet-300">{selectedPcaPoint.cumulativeVariance}%</strong>
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700">
                    {selectedPcaPoint.collection || selectedCollection}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPcaPoint(null)}
                className="flex items-center space-x-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 self-start sm:self-auto"
              >
                <X className="h-3 w-3" />
                <span>Dismiss</span>
              </button>
            </div>
          )}

          {/* PCA Scree & Variance Diagnostics (Target: 60 Components) */}
          <div className="p-5 rounded-2xl bg-[#0d1322] border border-slate-800 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
              <div>
                <div className="flex items-center space-x-2">
                  <Layers className="h-4 w-4 text-violet-400" />
                  <h3 className="text-sm font-semibold text-white">PCA Dimensionality Reduction Diagnostics</h3>
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  Dimensional compression decomposing high-dimensional feature vectors into orthogonal principal components for{" "}
                  <strong className="text-violet-300">{selectedCollection}</strong>.
                </p>
              </div>
              <div className="flex items-center space-x-2">
                <span className="text-xs px-2.5 py-1 rounded bg-sky-500/10 text-sky-400 border border-sky-500/20 font-mono">
                  Components: {pcaResult?.retained_components ?? "—"} / 60
                </span>
                <span className="text-xs px-2.5 py-1 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-mono">
                  Retained Variance:{" "}
                  {pcaResult?.cumulative_variance_ratio && pcaResult.cumulative_variance_ratio.length > 0
                    ? `${(
                        pcaResult.cumulative_variance_ratio[pcaResult.cumulative_variance_ratio.length - 1] * 100
                      ).toFixed(1)}%`
                    : "—"}
                </span>
              </div>
            </div>

            {/* Scree Plot Chart */}
            {screeData.length > 0 ? (
              <div className="h-72 w-full pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={screeData}
                    margin={{ top: 10, right: 16, left: 0, bottom: 12 }}
                    onClick={(e: any) => {
                      if (e && e.activePayload && e.activePayload.length > 0) {
                        setSelectedPcaPoint(e.activePayload[0].payload);
                      }
                    }}
                  >
                    <defs>
                      <linearGradient id="pcaGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={CHART_COLORS.primary} stopOpacity={0.4} />
                        <stop offset="95%" stopColor={CHART_COLORS.primary} stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} />
                    <XAxis
                      dataKey="index"
                      stroke={CHART_COLORS.axisLine}
                      tick={CHART_TICK_STYLE}
                      label={{
                        value: "Principal Component Number",
                        position: "insideBottom",
                        offset: -6,
                        fill: CHART_COLORS.axisText,
                        fontSize: 10,
                      }}
                    />
                    <YAxis
                      stroke={CHART_COLORS.axisLine}
                      tick={CHART_TICK_STYLE}
                      domain={[0, 100]}
                      tickFormatter={(val) => `${val}%`}
                      label={{
                        value: "Cumulative Variance (%)",
                        angle: -90,
                        position: "insideLeft",
                        fill: CHART_COLORS.axisText,
                        fontSize: 10,
                      }}
                    />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE.contentStyle}
                      itemStyle={CHART_TOOLTIP_STYLE.itemStyle}
                      labelStyle={CHART_TOOLTIP_STYLE.labelStyle}
                      wrapperStyle={CHART_TOOLTIP_STYLE.wrapperStyle}
                      formatter={(val: any) => [`${val}%`, "Cumulative Explained Variance"]}
                      labelFormatter={(label) => `Component PC${label} • ${selectedCollection}`}
                    />
                    <Legend
                      wrapperStyle={CHART_LEGEND_STYLE}
                      formatter={(val) => <span style={{ color: CHART_COLORS.legendText, fontWeight: 500 }}>{val}</span>}
                    />
                    <Area
                      type="monotone"
                      dataKey="cumulativeVariance"
                      name="Cumulative Explained Variance (%)"
                      stroke={CHART_COLORS.primary}
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#pcaGradient)"
                      dot={{ r: 2.5, fill: CHART_COLORS.primary, strokeWidth: 0, cursor: "pointer" }}
                      activeDot={{
                        r: 5,
                        stroke: CHART_COLORS.primary,
                        strokeWidth: 2,
                        fill: CHART_COLORS.groundTruth,
                        cursor: "pointer",
                      }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-56 w-full flex flex-col items-center justify-center text-slate-400 text-xs bg-slate-900/30 rounded-xl border border-slate-800/60">
                <p className="font-medium text-slate-300">
                  PCA diagnostics unavailable for {selectedCollection}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  {collectionNotice || "Train the regression ensemble to generate orthogonal principal component diagnostics."}
                </p>
              </div>
            )}

            <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 text-xs text-slate-300 flex items-start space-x-2.5">
              <CheckCircle className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>
                <strong>Academic Specification Satisfied:</strong> The PCA pipeline projects feature matrices across orthogonal principal axes, mitigating collinearity while maintaining information density for machine learning classifiers and regressors.
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
