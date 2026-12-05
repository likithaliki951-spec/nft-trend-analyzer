"""Comprehensive validation test for the 3 bug fixes:
1. Analytical charts data pipeline & key mappings.
2. Gradient Boosting & Ridge Regression ML prediction lines.
3. OpenSea Collection Intelligence stats per-collection updating.
"""

import os
import sys
import numpy as np
import pytest

# Ensure backend app is on sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.services.analysis_service import AnalysisService
from app.services.ml_service import MLService
from app.services.marketplace_service import MarketplaceService, COLLECTION_BENCHMARKS


def test_issue_1_analytical_charts_data_pipeline():
    """Verify time series aggregation, rolling averages, volume fields, and collection breakdown."""
    demo_df = AnalysisService.get_demo_dataset(150)
    assert not demo_df.empty, "Demo dataset must not be empty"

    ts_data = AnalysisService.get_time_series_data(demo_df)
    assert len(ts_data) > 0, "Time-series data must contain aggregated daily rows"

    for pt in ts_data:
        assert "date" in pt
        assert "price" in pt
        assert "price_avg" in pt
        assert "price_ma7" in pt
        assert "price_7d_ma" in pt
        assert "sales_count" in pt
        assert "total_sales" in pt
        assert "total_volume" in pt
        assert pt["price"] > 0
        assert pt["price_ma7"] > 0
        assert pt["sales_count"] >= 0

    # Verify 7-day moving average calculation:
    # First point MA equals point 1; subsequent points smooth towards mean
    prices = [p["price"] for p in ts_data]
    ma7s = [p["price_ma7"] for p in ts_data]
    assert ma7s[0] == pytest.approx(prices[0], rel=1e-3)
    if len(prices) >= 7:
        expected_7th_ma = float(np.mean(prices[:7]))
        assert ma7s[6] == pytest.approx(expected_7th_ma, rel=1e-3)

    # Verify Market KPIs Collection Breakdown
    kpis = AnalysisService.get_market_kpis(demo_df)
    assert "collection_breakdown" in kpis
    cb = kpis["collection_breakdown"]
    assert len(cb) > 0
    for item in cb:
        assert "collection" in item
        assert "total_volume" in item
        assert isinstance(item["collection"], str)
        assert item["total_volume"] > 0


def test_issue_2_ml_gradient_boosting_and_ridge_regression():
    """Verify that Random Forest, Gradient Boosting, and Ridge Regression all fit, predict, and appear."""
    demo_df = AnalysisService.get_demo_dataset(120)
    ml_res = MLService.train_price_models(demo_df, use_pca=True, target_pca_components=60, test_size=0.2)

    assert "models" in ml_res
    model_names = [m["model_name"] for m in ml_res["models"]]
    assert "Random Forest" in model_names
    assert "Gradient Boosting" in model_names
    assert "Ridge Regression" in model_names

    # Check metrics for each model
    for m in ml_res["models"]:
        assert m["rmse"] >= 0.0
        assert m["mae"] >= 0.0
        assert np.isfinite(m["rmse"])

    # Check out-of-sample test predictions
    test_preds = ml_res["actual_vs_predicted_sample"]
    assert len(test_preds) > 0, "Out-of-sample test predictions must not be empty"

    required_keys = ["index", "actual", "Random Forest", "Gradient Boosting", "Ridge Regression"]
    for i, pt in enumerate(test_preds):
        for k in required_keys:
            assert k in pt, f"Missing key {k} in test sample {i}"
            assert pt[k] is not None, f"Key {k} is None in sample {i}"
            assert np.isfinite(pt[k]), f"Key {k} is non-finite/NaN in sample {i}"

    # Verify that predictions from all models are distinct and not all identical copies
    rf_preds = [pt["Random Forest"] for pt in test_preds]
    gb_preds = [pt["Gradient Boosting"] for pt in test_preds]
    ridge_preds = [pt["Ridge Regression"] for pt in test_preds]
    actuals = [pt["actual"] for pt in test_preds]

    assert len(rf_preds) == len(gb_preds) == len(ridge_preds) == len(actuals)
    # The models use different loss functions/algorithms, so their predictions should not be 100% identical
    assert not np.allclose(rf_preds, ridge_preds), "RF and Ridge predictions must be distinct"
    assert not np.allclose(gb_preds, ridge_preds), "GB and Ridge predictions must be distinct"


def test_issue_3_opensea_collection_stats_updating():
    """Verify that selecting different collections produces distinct, collection-specific statistics."""
    collections = [
        "boredapeyachtclub",
        "cryptopunks",
        "mutant-ape-yacht-club",
        "azuki",
        "pudgypenguins",
        "doodles-official",
    ]

    all_stats = {}
    for slug in collections:
        stats = MarketplaceService.get_collection_stats(slug)
        all_stats[slug] = stats

        assert stats["slug"] == slug
        assert stats["name"] is not None and len(stats["name"]) > 0
        assert stats["contract"].startswith("0x")
        assert stats["floor_price_eth"] > 0
        assert stats["total_supply"] > 0
        assert stats["total_volume_eth"] > 0
        assert stats["implied_market_cap_eth"] > 0
        assert stats["implied_market_cap_usd"] > 0
        assert "source" in stats

    # Verify that each collection has distinct floor prices
    floors = {slug: s["floor_price_eth"] for slug, s in all_stats.items()}
    assert floors["boredapeyachtclub"] != floors["cryptopunks"]
    assert floors["cryptopunks"] != floors["mutant-ape-yacht-club"]
    assert floors["azuki"] != floors["pudgypenguins"]
    assert floors["pudgypenguins"] != floors["doodles-official"]

    # Verify supplies
    assert all_stats["pudgypenguins"]["total_supply"] == 8888
    assert all_stats["mutant-ape-yacht-club"]["total_supply"] == 19500
    assert all_stats["boredapeyachtclub"]["total_supply"] == 10000

    # Verify contracts
    contracts = [s["contract"] for s in all_stats.values()]
    assert len(set(contracts)) == len(collections), "Every collection must have a unique contract address"

    # Verify USD math consistency
    eth_rate = MarketplaceService.get_eth_price()["rate_usd"]
    for slug, s in all_stats.items():
        expected_eth_cap = round(s["floor_price_eth"] * s["total_supply"], 2)
        assert s["implied_market_cap_eth"] == pytest.approx(expected_eth_cap, rel=1e-2)
        expected_usd_cap = round(expected_eth_cap * eth_rate, 2)
        assert s["implied_market_cap_usd"] == pytest.approx(expected_usd_cap, rel=1e-2)


def test_regression_active_results_endpoints_no_active_session():
    """Verify that the 3 previously failing endpoints return graceful 200 payloads when no dataset is active.

    Fixes AttributeError: 'NoneType' object has no attribute 'get' that caused HTTP 500 on:
    - GET /api/v1/analysis/active-results/price-trends
    - GET /api/v1/analysis/active-results/market-activity
    - GET /api/v1/analysis/active-results/social-engagement
    """
    import uuid
    from fastapi.testclient import TestClient
    from app.main import app

    client = TestClient(app)
    fresh_email = f"fresh_user_{uuid.uuid4().hex[:6]}@nfttrends.io"
    fresh_pass = "SecurePassVault#2026!"

    # Register & Login fresh user
    reg_res = client.post(
        "/api/v1/auth/register",
        json={"email": fresh_email, "name": "Fresh Analyst", "password": fresh_pass, "password_confirm": fresh_pass},
    )
    assert reg_res.status_code == 200

    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": fresh_email, "password": fresh_pass},
    )
    assert login_res.status_code == 200
    token = login_res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    endpoints = [
        "/api/v1/analysis/active-results/price-trends",
        "/api/v1/analysis/active-results/market-activity",
        "/api/v1/analysis/active-results/social-engagement",
    ]

    for ep in endpoints:
        res = client.get(ep, headers=headers)
        assert res.status_code == 200, f"Endpoint {ep} failed with status {res.status_code}: {res.text}"
        body = res.json()
        assert body.get("success") is True, f"Endpoint {ep} returned success=False"
        assert body.get("has_active_dataset") is False, f"Endpoint {ep} should report has_active_dataset=False"
        assert body.get("available") is False, f"Endpoint {ep} should report available=False"


def test_regression_active_results_endpoints_with_active_session():
    """Verify that when an active dataset session exists, all 3 endpoints return populated data with HTTP 200."""
    import io
    import uuid
    from fastapi.testclient import TestClient
    from app.main import app

    client = TestClient(app)
    user_email = f"active_user_{uuid.uuid4().hex[:6]}@nfttrends.io"
    user_pass = "SuperSecretPass#2026!"

    # Register & Login
    reg_res = client.post(
        "/api/v1/auth/register",
        json={"email": user_email, "name": "Dataset Analyst", "password": user_pass, "password_confirm": user_pass},
    )
    assert reg_res.status_code == 200, f"Registration failed: {reg_res.text}"
    token = reg_res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Upload and analyze demo CSV dataset to establish active session
    demo_df = AnalysisService.get_demo_dataset(100)
    csv_bytes = demo_df.to_csv(index=False).encode("utf-8")
    upload_res = client.post(
        "/api/v1/analysis/pipeline/upload-and-analyze",
        headers=headers,
        files={"file": ("nft_benchmark.csv", io.BytesIO(csv_bytes), "text/csv")},
        data={"project_name": "Test Benchmark Session"},
    )
    assert upload_res.status_code == 200, f"Upload pipeline failed: {upload_res.text}"

    # Now verify all three active-results endpoints return 200 with populated data
    res_pt = client.get("/api/v1/analysis/active-results/price-trends", headers=headers)
    assert res_pt.status_code == 200
    body_pt = res_pt.json()
    assert body_pt.get("has_active_dataset") is True
    assert "data" in body_pt or "time_series" in body_pt

    res_ma = client.get("/api/v1/analysis/active-results/market-activity", headers=headers)
    assert res_ma.status_code == 200
    body_ma = res_ma.json()
    assert body_ma.get("has_active_dataset") is True
    assert "kpis" in body_ma

    res_se = client.get("/api/v1/analysis/active-results/social-engagement", headers=headers)
    assert res_se.status_code == 200
    body_se = res_se.json()
    assert body_se.get("has_active_dataset") is True
    assert "correlations" in body_se


def test_issue_collection_specific_time_series_and_predictions():
    """Verify that selecting different collections produces distinct, collection-specific time-series and predictions."""
    demo_df = AnalysisService.get_demo_dataset(160)
    colls = AnalysisService.get_collection_list(demo_df)
    assert len(colls) >= 2, "Demo dataset must have at least 2 distinct collections"
    col_names = [c["name"] for c in colls]
    assert "Demo Collection A" in col_names
    assert "Demo Collection B" in col_names

    # 1. Collection-specific time-series (no artificial 0.0 prices on sparse days)
    ts_all = AnalysisService.get_time_series_data(demo_df)
    ts_a = AnalysisService.get_time_series_data(demo_df, collection="Demo Collection A")
    ts_b = AnalysisService.get_time_series_data(demo_df, collection="Demo Collection B")

    assert len(ts_a) > 0, "Time-series for Collection A must contain records"
    assert len(ts_b) > 0, "Time-series for Collection B must contain records"
    assert all(pt["collection"] == "Demo Collection A" for pt in ts_a)
    assert all(pt["collection"] == "Demo Collection B" for pt in ts_b)
    assert all(pt["price"] > 0 for pt in ts_a), "Collection A time series must not have 0.0 gap prices"
    assert all(pt["price"] > 0 for pt in ts_b), "Collection B time series must not have 0.0 gap prices"

    # 1b. Ensure collection column takes precedence over token_id when both exist
    df_with_token = demo_df.copy()
    df_with_token["token_id"] = np.arange(1000, 1000 + len(df_with_token))
    assert AnalysisService.infer_collection_column(df_with_token) == "collection"
    colls_with_token = AnalysisService.get_collection_list(df_with_token)
    assert [c["name"] for c in colls_with_token] == col_names

    # 2. Collection-specific ML model training
    ml_a = MLService.train_price_models(demo_df, collection="Demo Collection A", test_size=0.2, use_pca=True)
    ml_b = MLService.train_price_models(demo_df, collection="Demo Collection B", test_size=0.2, use_pca=True)

    assert ml_a["collection"] == "Demo Collection A"
    assert ml_b["collection"] == "Demo Collection B"
    assert ml_a["records_count"] == sum(demo_df["collection"] == "Demo Collection A")
    assert ml_b["records_count"] == sum(demo_df["collection"] == "Demo Collection B")
    assert all(m["rmse"] > 0 and m["mae"] > 0 for m in ml_a["models"]), "RMSE and MAE must be computed (non-zero)"
    assert "date" in ml_a["actual_vs_predicted_sample"][0], "Test prediction points must include date"

    # Verify that prediction outputs are distinct between collections
    preds_a = [p["actual"] for p in ml_a["actual_vs_predicted_sample"]]
    preds_b = [p["actual"] for p in ml_b["actual_vs_predicted_sample"]]
    assert preds_a != preds_b, "Ground truth test sets between Collection A and Collection B must be distinct"

    # 3. Insufficient data handling (< 10 records)
    small_df = demo_df.head(6).copy()
    with pytest.raises(ValueError) as excinfo:
        MLService.train_price_models(small_df, collection="Demo Collection A")
    assert "minimum of 10 chronological transactions is required" in str(excinfo.value).lower()


def test_issue_collection_api_endpoints_and_insufficient_data():
    """Verify HTTP API endpoints for collection listing, collection-filtered time-series, and ML training."""
    import uuid
    from fastapi.testclient import TestClient
    from app.main import app

    client = TestClient(app)
    user_email = f"collection_user_{uuid.uuid4().hex[:6]}@nfttrends.io"
    user_pass = "TestSecureVault#2026!"

    reg_res = client.post(
        "/api/v1/auth/register",
        json={"email": user_email, "name": "Collection Tester", "password": user_pass, "password_confirm": user_pass},
    )
    assert reg_res.status_code == 200
    token = reg_res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Test GET /analysis/collections
    colls_res = client.get("/api/v1/analysis/collections", headers=headers)
    assert colls_res.status_code == 200
    colls_data = colls_res.json()
    assert colls_data["success"] is True
    assert "collections" in colls_data
    assert len(colls_data["collections"]) >= 2

    # 2. Test POST /analysis/price-trends/time-series with collection
    ts_res_a = client.post(
        "/api/v1/analysis/price-trends/time-series",
        headers=headers,
        json={"collection": "Demo Collection A"},
    )
    assert ts_res_a.status_code == 200
    body_a = ts_res_a.json()
    assert body_a["collection"] == "Demo Collection A"
    assert len(body_a["data"]) > 0

    ts_res_b = client.post(
        "/api/v1/analysis/price-trends/time-series",
        headers=headers,
        json={"collection": "Demo Collection B"},
    )
    assert ts_res_b.status_code == 200
    body_b = ts_res_b.json()
    assert body_b["collection"] == "Demo Collection B"

    # 3. Test POST /ml/predict-train with collection
    ml_res_a = client.post(
        "/api/v1/ml/predict-train",
        headers=headers,
        json={"collection": "Demo Collection A", "test_size": 0.2},
    )
    assert ml_res_a.status_code == 200
    ml_body_a = ml_res_a.json()
    assert ml_body_a["collection"] == "Demo Collection A"
    assert len(ml_body_a["test_predictions"]) > 0

    ml_res_b = client.post(
        "/api/v1/ml/predict-train",
        headers=headers,
        json={"collection": "Demo Collection B", "test_size": 0.2},
    )
    assert ml_res_b.status_code == 200
    ml_body_b = ml_res_b.json()
    assert ml_body_b["collection"] == "Demo Collection B"

    # 4. Test non-existent collection raises 400 with clear message
    ml_res_invalid = client.post(
        "/api/v1/ml/predict-train",
        headers=headers,
        json={"collection": "NonExistentCollection999", "test_size": 0.2},
    )
    assert ml_res_invalid.status_code == 400
    assert "not found" in ml_res_invalid.json()["detail"].lower()
