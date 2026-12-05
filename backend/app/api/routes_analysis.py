"""Exploratory data analysis, time-series, and market activity API endpoints."""

from __future__ import annotations

import datetime
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
import pandas as pd

from app.auth import get_current_user, log_activity
from app.config import settings
from app.schemas import (
    MarketOverviewRequest,
    ReportExportRequest,
    SocialEngagementRequest,
    TimeSeriesAnalysisRequest,
)
from app.services.analysis_service import AnalysisService
from app.services.report_export_service import ReportExportService
from app.services.storage_service import StorageService

router = APIRouter(prefix="/analysis", tags=["Analytics & Ingestion"])

# In-memory session cache per user for fast analytical querying
_USER_ACTIVE_DF: Dict[str, pd.DataFrame] = {}


def get_user_dataframe(user_email: str) -> pd.DataFrame:
    """Retrieve the currently active dataset for this user session or fall back to demo data."""
    if user_email in _USER_ACTIVE_DF and not _USER_ACTIVE_DF[user_email].empty:
        return _USER_ACTIVE_DF[user_email]

    # Check PipelineService for active/restored dataset
    try:
        from app.services.pipeline_service import PipelineService
        session = PipelineService.get_active_session(user_email, allow_demo_fallback=False)
        if session and session.get("dataframe") is not None and not session["dataframe"].empty:
            _USER_ACTIVE_DF[user_email] = session["dataframe"]
            return session["dataframe"]
    except Exception:
        pass

    # Default to synthetic educational dataset for preview queries (do not cache)
    return AnalysisService.get_demo_dataset(n_rows=160)


@router.post("/pipeline/upload-and-analyze")
async def pipeline_upload_and_analyze(
    file: UploadFile = File(...),
    project_name: Optional[str] = Form(None),
    user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Execute complete automated 9-step data analysis pipeline on an uploaded dataset."""
    from app.services.pipeline_service import PipelineService

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")

    try:
        result = PipelineService.process_and_analyze_dataset(
            file_bytes=file_bytes,
            filename=file.filename or "uploaded_dataset.csv",
            user_email=user["email"],
            project_name=project_name,
        )
        log_activity(
            action="dataset_uploaded",
            user_id=user.get("id"),
            user_email=user.get("email"),
            details={"filename": file.filename or "uploaded_dataset.csv", "project_name": project_name},
        )
        return result
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except Exception as exc:
        detail_msg = f"Analysis pipeline failed: {exc}" if not settings.IS_PRODUCTION else "Analysis pipeline failed during dataset processing. Please verify dataset schema."
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=detail_msg,
        )


@router.get("/active-dataset")
async def get_active_dataset_metadata(
    user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Retrieve metadata and analytical statuses for the user's currently active dataset."""
    from app.services.pipeline_service import PipelineService

    session = PipelineService.get_active_session(user["email"], allow_demo_fallback=False)
    if not session or session.get("dataframe") is None or session["dataframe"].empty:
        return {
            "success": True,
            "has_active_dataset": False,
            "project_id": None,
            "dataset_name": None,
            "is_demo": False,
            "rows_count": 0,
            "columns_count": 0,
            "columns": [],
            "features_detected": {},
            "module_statuses": {},
            "warnings": [],
            "updated_at": None,
            "message": "No active dataset found. Please upload a dataset or load demo data in Workspace.",
        }

    bundle = session.get("bundle") or {}
    df = session.get("dataframe")
    rows_count = len(df) if df is not None else 0
    cols_count = len(df.columns) if df is not None else 0

    return {
        "success": True,
        "has_active_dataset": True,
        "project_id": session.get("project_id"),
        "dataset_name": session.get("dataset_name", "Active Dataset"),
        "is_demo": session.get("is_demo", False),
        "rows_count": rows_count,
        "columns_count": cols_count,
        "columns": list(df.columns) if df is not None else [],
        "collections": AnalysisService.get_collection_list(df) if df is not None else [],
        "features_detected": bundle.get("features_detected", {}),
        "module_statuses": bundle.get("module_statuses", {}),
        "warnings": bundle.get("warnings", []),
        "updated_at": session.get("updated_at"),
    }


@router.get("/active-results/{module_name}")
async def get_active_module_results(
    module_name: str,
    user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Retrieve precomputed analytical results for a specific dashboard module."""
    from app.services.pipeline_service import PipelineService

    normalized_module = module_name.lower().replace("-", "_")

    valid_modules = (
        "price_trends",
        "price_trends_prediction",
        "market_activity",
        "market_activity_tiers",
        "social_engagement",
        "social_sentiment",
        "marketplace_hub",
        "marketplace",
    )
    if normalized_module not in valid_modules:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Unknown module '{module_name}'. Valid modules: price-trends, market-activity, social-engagement, marketplace-hub.",
        )

    session = PipelineService.get_active_session(user["email"])
    if not session or not session.get("bundle"):
        return {
            "success": True,
            "has_active_dataset": False,
            "available": False,
            "module": normalized_module,
            "dataset_name": None,
            "message": "No active dataset loaded. Please upload a dataset in Workspace.",
            "features_detected": {},
            "data": [],
            "time_series": [],
            "stats": None,
            "ml_models": None,
            "pca_diagnostics": None,
            "kpis": None,
            "valuation_tiers": None,
            "correlations": [],
            "scatter_samples": [],
            "detected_columns": [],
        }

    bundle = session.get("bundle") or {}
    dataset_name = session.get("dataset_name", "Active Dataset")

    if normalized_module in ("price_trends", "price_trends_prediction"):
        mod_data = bundle.get("price_trends") or {}
        df = session.get("dataframe") if session else None
        if df is None:
            df = get_user_dataframe(user["email"])
        colls = AnalysisService.get_collection_list(df) if df is not None and not df.empty else []
        return {
            "success": True,
            "has_active_dataset": True,
            "dataset_name": dataset_name,
            "collections": colls,
            "features_detected": bundle.get("features_detected", {}),
            **mod_data,
        }

    if normalized_module in ("market_activity", "market_activity_tiers"):
        mod_data = bundle.get("market_activity") or {}
        return {
            "success": True,
            "has_active_dataset": True,
            "dataset_name": dataset_name,
            "features_detected": bundle.get("features_detected", {}),
            **mod_data,
        }

    if normalized_module in ("social_engagement", "social_sentiment"):
        mod_data = bundle.get("social_engagement") or {}
        return {
            "success": True,
            "has_active_dataset": True,
            "dataset_name": dataset_name,
            "features_detected": bundle.get("features_detected", {}),
            **mod_data,
        }

    if normalized_module in ("marketplace_hub", "marketplace"):
        mod_data = bundle.get("marketplace_hub") or {}
        return {
            "success": True,
            "has_active_dataset": True,
            "dataset_name": dataset_name,
            **mod_data,
        }

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"Unknown module '{module_name}'. Valid modules: price-trends, market-activity, social-engagement, marketplace-hub.",
    )


@router.get("/dataset/demo")
async def load_demo_dataset(user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
    """Load verified educational demo dataset into user's active session."""
    from app.services.pipeline_service import PipelineService, _USER_ACTIVE_SESSIONS
    clean_email = user["email"].strip().lower()
    df = AnalysisService.get_demo_dataset(n_rows=160)
    _USER_ACTIVE_DF[clean_email] = df
    demo_bundle = PipelineService._orchestrate_analysis_bundle(df, "Educational NFT Benchmark Dataset (Demo)")
    demo_bundle["project_id"] = "demo-active-session"
    _USER_ACTIVE_SESSIONS[clean_email] = {
        "project_id": "demo-active-session",
        "dataset_name": "Educational NFT Benchmark Dataset (Demo)",
        "dataframe": df,
        "bundle": demo_bundle,
        "is_demo": True,
        "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    }
    return {
        "success": True,
        "message": "Demo dataset loaded successfully.",
        "project_id": "demo-active-session",
        "dataset_name": "Educational NFT Benchmark Dataset (Demo)",
        "rows": len(df),
        "columns": list(df.columns),
        "preview": df.head(10).to_dict(orient="records"),
    }


@router.post("/dataset/upload")
async def upload_single_dataset(
    file: UploadFile = File(...),
    user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Upload and clean a single dataset (CSV, Excel, JSON, Parquet)."""
    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")

    try:
        from app.services.pipeline_service import PipelineService, _USER_ACTIVE_SESSIONS
        clean_email = user["email"].strip().lower()
        cleaned_df, meta = AnalysisService.process_file_upload(file_bytes, file.filename or "upload.csv")
        _USER_ACTIVE_DF[clean_email] = cleaned_df

        bundle = PipelineService._orchestrate_analysis_bundle(cleaned_df, file.filename or "upload.csv")
        save_ok, save_res = StorageService.save_project(
            user_email=clean_email,
            project_name=f"Upload - {file.filename or 'upload.csv'}",
            dataset_name=file.filename or "upload.csv",
            analysis_type="Single Dataset Upload",
            summary_json=bundle,
            dataframe=cleaned_df,
        )
        project_id = save_res if save_ok else "session-only"
        bundle["project_id"] = project_id
        _USER_ACTIVE_SESSIONS[clean_email] = {
            "project_id": project_id,
            "dataset_name": file.filename or "upload.csv",
            "dataframe": cleaned_df,
            "bundle": bundle,
            "is_demo": False,
            "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        }

        return {
            "success": True,
            "metadata": meta,
            "project_id": project_id,
            "preview": cleaned_df.head(10).to_dict(orient="records"),
        }
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to process dataset: {exc}",
        )


@router.post("/dataset/join-upload")
async def upload_and_join_datasets(
    market_file: UploadFile = File(...),
    social_file: UploadFile = File(...),
    market_key: str = Form(...),
    social_key: str = Form(...),
    join_type: str = Form("inner"),
    user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Upload separate market and social engagement files, validate join keys, and merge."""
    m_bytes = await market_file.read()
    s_bytes = await social_file.read()

    try:
        from app.services.pipeline_service import PipelineService, _USER_ACTIVE_SESSIONS
        clean_email = user["email"].strip().lower()
        merged_df, diag = AnalysisService.join_datasets(
            m_bytes, market_file.filename or "market.csv",
            s_bytes, social_file.filename or "social.csv",
            market_key=market_key, social_key=social_key, how=join_type,
        )
        _USER_ACTIVE_DF[clean_email] = merged_df

        filename = f"Joined_{market_file.filename or 'market'}_{social_file.filename or 'social'}.csv"
        bundle = PipelineService._orchestrate_analysis_bundle(merged_df, filename)
        save_ok, save_res = StorageService.save_project(
            user_email=clean_email,
            project_name=f"Joined Dataset - {filename}",
            dataset_name=filename,
            analysis_type="Joined Market & Social Pipeline",
            summary_json=bundle,
            dataframe=merged_df,
        )
        project_id = save_res if save_ok else "session-only"
        bundle["project_id"] = project_id
        _USER_ACTIVE_SESSIONS[clean_email] = {
            "project_id": project_id,
            "dataset_name": filename,
            "dataframe": merged_df,
            "bundle": bundle,
            "is_demo": False,
            "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        }

        return {
            "success": True,
            "diagnostics": diag,
            "project_id": project_id,
            "rows": len(merged_df),
            "columns": list(merged_df.columns),
            "preview": merged_df.head(10).to_dict(orient="records"),
        }
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Join failed: {exc}",
        )


@router.post("/market-activity/overview")
async def get_market_overview(
    req: MarketOverviewRequest,
    user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Section 2: High-level market KPIs, volume distributions, and collection metrics."""
    df = get_user_dataframe(user["email"])
    kpis = AnalysisService.get_market_kpis(
        df,
        date_col=req.date_column,
        price_col=req.price_column,
        sales_col=req.sales_column,
        collection_col=req.collection_column,
    )
    return {"success": True, "kpis": kpis}


@router.get("/collections")
async def get_dataset_collections(
    user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Get list of detected collections in active dataset with summary counts."""
    df = get_user_dataframe(user["email"])
    colls = AnalysisService.get_collection_list(df)
    return {
        "success": True,
        "collections": colls,
        "total_collections": len(colls),
    }


@router.post("/price-trends/time-series")
async def get_price_trends(
    req: TimeSeriesAnalysisRequest,
    user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Section 1: Time-series historical price trends, rolling averages, and volume."""
    df = get_user_dataframe(user["email"])
    series = AnalysisService.get_time_series_data(
        df,
        date_col=req.date_column,
        price_col=req.price_column,
        sales_col=req.sales_column,
        collection=req.collection,
        freq=req.resample_freq,
    )
    from app.core.nft_analysis import infer_column, parse_numeric
    target_df = df
    selected_collection_name = "All Collections"
    if req.collection and req.collection.strip() and req.collection.strip().lower() not in ("all", "all collections", "none"):
        clean_target = req.collection.strip().lower()
        c_col = AnalysisService.infer_collection_column(df)
        if c_col and c_col in df.columns:
            matched = df[df[c_col].astype(str).str.strip().str.lower() == clean_target]
            target_df = matched
            selected_collection_name = str(matched[c_col].iloc[0]) if not matched.empty else req.collection.strip()
        else:
            target_df = df.iloc[0:0]
            selected_collection_name = req.collection.strip()

    p_col = req.price_column or infer_column(target_df, "price")
    stats = None
    if not target_df.empty and p_col and p_col in target_df.columns:
        prices = parse_numeric(target_df[p_col]).dropna()
        stats = {
            "mean_price": float(prices.mean()) if not prices.empty else 0.0,
            "max_price": float(prices.max()) if not prices.empty else 0.0,
            "min_price": float(prices.min()) if not prices.empty else 0.0,
            "price_std": float(prices.std()) if len(prices) > 1 else 0.0,
            "data_points": len(series),
            "total_volume": float(prices.sum()) if not prices.empty else 0.0,
            "collection": selected_collection_name,
        }
    return {
        "success": True,
        "collection": selected_collection_name,
        "time_series": series,
        "data": series,
        "stats": stats,
    }


@router.post("/social-engagement")
async def get_social_engagement(
    req: SocialEngagementRequest,
    user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Section 3: Social engagement correlation matrices, top signals, and scatter trends."""
    df = get_user_dataframe(user["email"])
    res = AnalysisService.get_social_engagement_data(
        df,
        price_col=req.price_column,
        social_cols=req.social_columns,
    )
    return {"success": True, "social_analysis": res}


# ==============================================================================
# Multi-Format Report Export Endpoints
# ==============================================================================

@router.post("/export")
async def export_analysis_report(
    req: ReportExportRequest,
    user: Dict[str, Any] = Depends(get_current_user),
) -> Response:
    """Export NFT Trend Analyzer analytical reports in PDF, JSON, DOCX, or XLSX format."""
    try:
        file_bytes, filename, mime_type = ReportExportService.export_report(
            user_email=user["email"],
            export_format=req.format,
            scope=req.scope,
            project_id=req.project_id,
            custom_title=req.custom_title,
            include_charts=req.include_charts,
        )
        log_activity(
            action="report_exported",
            user_id=user.get("id"),
            user_email=user.get("email"),
            details={"format": req.format, "scope": req.scope, "filename": filename},
        )
        return Response(
            content=file_bytes,
            media_type=mime_type,
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Access-Control-Expose-Headers": "Content-Disposition",
            },
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except Exception as exc:
        detail_msg = f"Report export failed: {exc}" if not settings.IS_PRODUCTION else "Report generation failed. Please verify analytical inputs and try again."
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=detail_msg,
        )


@router.get("/export")
async def export_analysis_report_get(
    format: str = Query("pdf", description="Export format: pdf, json, docx, or xlsx"),
    scope: str = Query("complete", description="Module scope: complete, price_trends, market_activity, social_engagement, marketplace_hub, ml_results, dataset_summary"),
    project_id: Optional[str] = Query(None, description="Optional project ID"),
    custom_title: Optional[str] = Query(None, description="Optional custom title"),
    include_charts: bool = Query(True, description="Whether to include visual charts"),
    user: Dict[str, Any] = Depends(get_current_user),
) -> Response:
    """Download analysis report via GET query parameters for direct browser or client downloads."""
    try:
        file_bytes, filename, mime_type = ReportExportService.export_report(
            user_email=user["email"],
            export_format=format,
            scope=scope,
            project_id=project_id,
            custom_title=custom_title,
            include_charts=include_charts,
        )
        return Response(
            content=file_bytes,
            media_type=mime_type,
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Access-Control-Expose-Headers": "Content-Disposition",
            },
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except Exception as exc:
        detail_msg = f"Report export failed: {exc}" if not settings.IS_PRODUCTION else "Report generation failed. Please verify analytical inputs and try again."
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=detail_msg,
        )


@router.post("/export/pdf")
async def export_pdf_report(
    req: Optional[ReportExportRequest] = None,
    user: Dict[str, Any] = Depends(get_current_user),
) -> Response:
    """Dedicated endpoint for PDF report export."""
    request_data = req or ReportExportRequest(format="pdf")
    request_data.format = "pdf"
    return await export_analysis_report(request_data, user=user)


@router.post("/export/json")
async def export_json_report(
    req: Optional[ReportExportRequest] = None,
    user: Dict[str, Any] = Depends(get_current_user),
) -> Response:
    """Dedicated endpoint for JSON report export."""
    request_data = req or ReportExportRequest(format="json")
    request_data.format = "json"
    return await export_analysis_report(request_data, user=user)


@router.post("/export/docx")
async def export_docx_report(
    req: Optional[ReportExportRequest] = None,
    user: Dict[str, Any] = Depends(get_current_user),
) -> Response:
    """Dedicated endpoint for Microsoft Word (.docx) report export."""
    request_data = req or ReportExportRequest(format="docx")
    request_data.format = "docx"
    return await export_analysis_report(request_data, user=user)


@router.post("/export/xlsx")
async def export_xlsx_report(
    req: Optional[ReportExportRequest] = None,
    user: Dict[str, Any] = Depends(get_current_user),
) -> Response:
    """Dedicated endpoint for Microsoft Excel (.xlsx) report export."""
    request_data = req or ReportExportRequest(format="xlsx")
    request_data.format = "xlsx"
    return await export_analysis_report(request_data, user=user)
