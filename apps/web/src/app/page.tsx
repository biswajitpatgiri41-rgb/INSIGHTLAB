"use client";

import { ChangeEvent, DragEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Cpu,
  Database,
  FileSpreadsheet,
  FolderOpen,
  Info,
  Layers,
  LayoutDashboard,
  Search,
  Sparkles,
  Table2,
  Trash2,
  Upload,
} from "lucide-react";
import ChartPreview from "@/components/chart-preview";
import VisualizationStudio2D from "@/components/visualization-studio-2d";
import VisualizationStudio3D from "@/components/visualization-studio-3d";
import { authFetch, supabase } from "@/lib/supabase";
import type { DatasetResult, DatasetSummary } from "@/types/insightlab";

const API_URL = (
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  (process.env.NODE_ENV === "development" ? "http://localhost:8000" : "")
).replace(/\/+$/, "");
const ACCEPTED_FORMATS = ".csv,.tsv,.xlsx,.xls,.json,.jsonl,.ndjson,.parquet";

function apiEndpoint(path: string): string {
  if (!API_URL) {
    throw new Error("The API URL is not configured. Set NEXT_PUBLIC_API_URL for this deployment.");
  }
  return `${API_URL}${path}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function formatStat(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return "—";
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return "—";
    if (Math.abs(val) >= 100_000) return val.toLocaleString(undefined, { maximumFractionDigits: 0 });
    if (Math.abs(val) >= 100) return val.toFixed(1);
    return val.toFixed(2);
  }
  return String(val);
}

function scoreClass(score: number): string {
  if (score >= 75) return "score-high";
  if (score >= 45) return "score-mid";
  return "score-low";
}

export default function Home() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [openingId, setOpeningId] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<DatasetResult | null>(null);
  const [sampleRows, setSampleRows] = useState<Array<Record<string, unknown>>>([]);
  const [isSampled, setIsSampled] = useState<boolean>(false);
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [apiStatus, setApiStatus] = useState<{ online: boolean; latencyMs: number | null }>({
    online: false,
    latencyMs: null,
  });
  const [activeNav, setActiveNav] = useState<string>("overview");

  // Interactive Column & Table filters
  const [inspectedColName, setInspectedColName] = useState<string>("");
  const [colSearch, setColSearch] = useState<string>("");
  const [colFilter, setColFilter] = useState<string>("all");
  const [tableSearch, setTableSearch] = useState<string>("");
  const [tableLimit, setTableLimit] = useState<number>(20);
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(Boolean(supabase));
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState("");

  const checkHealth = useCallback(async () => {
    const start = performance.now();
    try {
      const response = await fetch(apiEndpoint("/api/v1/health"));
      if (!response.ok) throw new Error("The API health check failed.");
      setApiStatus({ online: true, latencyMs: Math.round(performance.now() - start) });
    } catch {
      setApiStatus({ online: false, latencyMs: null });
      setError(
        API_URL
          ? "The API is unavailable. Check the configured API URL and backend status."
          : "The API URL is not configured. Set NEXT_PUBLIC_API_URL for this deployment.",
      );
    }
  }, []);

  const refreshDatasets = useCallback(async () => {
    try {
      const response = await authFetch(apiEndpoint("/api/v1/datasets"));
      if (!response.ok) throw new Error("Dataset history is unavailable.");
      const payload = (await response.json()) as { items?: DatasetSummary[] };
      setDatasets(payload.items ?? []);
    } catch {
      setError("Dataset history is unavailable. Check the configured API URL and backend status.");
    }
  }, []);

  // Fetch up to 2,500 uniformly sampled rows for full 2D & 3D multivariate rendering
  const loadExtendedSample = useCallback(
    async (datasetId: string, fallbackPreview: Array<Record<string, unknown>>) => {
      setSampleRows(fallbackPreview);
      setIsSampled(false);
      try {
        const res = await authFetch(
          apiEndpoint(`/api/v1/datasets/${datasetId}/preview?limit=2500&offset=0&sample=true`),
        );
        if (!res.ok) return;
        const payload = (await res.json()) as {
          items?: Array<Record<string, unknown>>;
          sampled?: boolean;
        };
        if (Array.isArray(payload.items) && payload.items.length > 0) {
          setSampleRows(payload.items);
          setIsSampled(Boolean(payload.sampled));
        }
      } catch {
        // Fallback preview remains active
      }
    },
    [],
  );

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      void refreshDatasets();
      return;
    }
    let mounted = true;
    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!mounted) return;
      if (sessionError) setAuthMessage("Could not restore your sign-in session. Please sign in again.");
      setSession(data.session);
      setAuthLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => {
      mounted = false;
      data.subscription.unsubscribe();
    };
  }, [refreshDatasets]);

  useEffect(() => {
    if (session) void refreshDatasets();
    if (supabase && !session) {
      setDatasets([]);
      setResult(null);
      setSampleRows([]);
    }
  }, [session, refreshDatasets]);

  useEffect(() => {
    if (!result) {
      setSampleRows([]);
      setIsSampled(false);
      setInspectedColName("");
      return;
    }
    const firstNumeric = result.profile.columns.find((c) => c.kind === "numeric");
    setInspectedColName(firstNumeric?.name ?? result.profile.columns[0]?.name ?? "");
    setColSearch("");
    setColFilter("all");
    setTableSearch("");
    setTableLimit(20);
  }, [result]);

  function chooseFile(nextFile?: File) {
    if (!nextFile) return;
    setFile(nextFile);
    setError("");
  }

  function onInputChange(event: ChangeEvent<HTMLInputElement>) {
    chooseFile(event.target.files?.[0]);
    event.target.value = "";
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    chooseFile(event.dataTransfer.files?.[0]);
  }

  async function loadSampleDataset() {
    try {
      const response = await fetch("/demo-dataset.csv");
      if (!response.ok) throw new Error("The sample dataset could not be loaded.");
      const sample = await response.blob();
      chooseFile(new File([sample], "employee-workforce-demo.csv", { type: "text/csv" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the demo dataset.");
    }
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setAuthBusy(true);
    setAuthMessage("");
    try {
      if (authMode === "signup") {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: authEmail.trim(),
          password: authPassword,
        });
        if (signUpError) throw signUpError;
        setAuthMessage(
          data.session
            ? "Account created. Your workspace is ready."
            : "Account created. Check your email to confirm your address, then sign in.",
        );
        if (!data.session) setAuthMode("signin");
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: authEmail.trim(),
          password: authPassword,
        });
        if (signInError) throw signInError;
        setAuthPassword("");
        setAuthMessage("");
      }
    } catch (authError) {
      setAuthMessage(authError instanceof Error ? authError.message : "Authentication failed.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function signOut() {
    if (!supabase) return;
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) setError("Could not sign out. Please try again.");
  }

  async function analyzeDataset() {
    if (!file) return;
    setLoading(true);
    setError("");
    const body = new FormData();
    body.append("file", file);
    try {
      const response = await authFetch(apiEndpoint("/api/v1/datasets/upload"), { method: "POST", body });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.detail ?? "The dataset could not be analyzed.");
      const typed = payload as DatasetResult;
      setResult(typed);
      setFile(null);
      await Promise.all([
        refreshDatasets(),
        checkHealth(),
        loadExtendedSample(typed.dataset.id, typed.preview),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to connect to the InsightLab API.");
    } finally {
      setLoading(false);
    }
  }

  async function openDataset(id: string) {
    setOpeningId(id);
    setError("");
    try {
      const response = await authFetch(apiEndpoint(`/api/v1/datasets/${id}`));
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.detail ?? "Could not open this dataset.");
      const typed = payload as DatasetResult;
      setResult(typed);
      setFile(null);
      await loadExtendedSample(typed.dataset.id, typed.preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open this dataset.");
    } finally {
      setOpeningId("");
    }
  }

  async function deleteDataset(id: string) {
    const confirmed = window.confirm(
      "Delete this dataset and its stored analysis? This action cannot be undone.",
    );
    if (!confirmed) return;
    try {
      const response = await authFetch(apiEndpoint(`/api/v1/datasets/${id}`), { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.detail ?? "Could not delete this dataset.");
      if (result?.dataset.id === id) {
        setResult(null);
        setSampleRows([]);
      }
      await refreshDatasets();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this dataset.");
    }
  }

  const quality = result?.quality;
  const displayedCharts = result?.chart_recommendations ?? [];
  const activeRows = useMemo(
    () => (sampleRows.length > 0 ? sampleRows : result?.preview ?? []),
    [sampleRows, result],
  );

  const inspectedColumn = useMemo(
    () => result?.profile.columns.find((c) => c.name === inspectedColName) ?? null,
    [result, inspectedColName],
  );

  const filteredIntelligence = useMemo(() => {
    if (!result) return [];
    return result.column_intelligence.filter((col) => {
      const matchesQuery =
        !colSearch.trim() ||
        col.name.toLowerCase().includes(colSearch.toLowerCase()) ||
        col.data_type.toLowerCase().includes(colSearch.toLowerCase());
      const matchesClass = colFilter === "all" || col.classification === colFilter;
      return matchesQuery && matchesClass;
    });
  }, [result, colSearch, colFilter]);

  const filteredPreviewRows = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    const matched = q
      ? activeRows.filter((row) =>
          Object.values(row).some((val) => displayValue(val).toLowerCase().includes(q)),
        )
      : activeRows;
    return matched.slice(0, tableLimit);
  }, [activeRows, tableSearch, tableLimit]);

  const completenessRate = quality ? Math.max(0, Math.min(100, 100 - quality.missing_percent)) : 100;

  if (process.env.NODE_ENV === "production" && !supabase) {
    return (
      <main className="app-shell" style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
        <section style={{ maxWidth: 520, padding: 32, border: "1px solid #263344", borderRadius: 18, background: "#0d1521", color: "#e8eef7" }}>
          <p style={{ color: "#68d5e8", letterSpacing: 2, fontSize: 12 }}>INSIGHTLAB CONFIGURATION</p>
          <h1 style={{ fontSize: 28, margin: "12px 0" }}>Authentication is not configured</h1>
          <p style={{ color: "#a9b7c9", lineHeight: 1.6 }}>Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in the frontend deployment before enabling the production workspace.</p>
        </section>
      </main>
    );
  }

  if (supabase && authLoading) {
    return <main className="app-shell" style={{ minHeight: "100vh", display: "grid", placeItems: "center", color: "#dbe7f5" }}>Restoring your secure workspace…</main>;
  }

  if (supabase && !session) {
    return (
      <main className="app-shell" style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
        <section style={{ width: "100%", maxWidth: 440, padding: 32, border: "1px solid #263344", borderRadius: 18, background: "#0d1521", color: "#e8eef7", boxShadow: "0 24px 80px #0008" }}>
          <p style={{ color: "#68d5e8", letterSpacing: 2, fontSize: 12 }}>INSIGHTLAB · SECURE ACCESS</p>
          <h1 style={{ fontSize: 30, margin: "12px 0 8px" }}>{authMode === "signin" ? "Welcome back" : "Create your workspace"}</h1>
          <p style={{ color: "#a9b7c9", lineHeight: 1.5, marginBottom: 24 }}>Sign in to securely access your private datasets and analysis.</p>
          <form onSubmit={submitAuth} style={{ display: "grid", gap: 14 }}>
            <label style={{ display: "grid", gap: 7, color: "#c6d2e1", fontSize: 13 }}>Email address
              <input required type="email" autoComplete="email" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} style={{ padding: 13, borderRadius: 9, border: "1px solid #334155", background: "#111d2c", color: "white" }} />
            </label>
            <label style={{ display: "grid", gap: 7, color: "#c6d2e1", fontSize: 13 }}>Password
              <input required minLength={8} type="password" autoComplete={authMode === "signin" ? "current-password" : "new-password"} value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} style={{ padding: 13, borderRadius: 9, border: "1px solid #334155", background: "#111d2c", color: "white" }} />
            </label>
            <button disabled={authBusy} type="submit" style={{ padding: 13, borderRadius: 9, border: 0, background: "#5bd0e4", color: "#07111b", fontWeight: 700, cursor: "pointer" }}>{authBusy ? "Please wait…" : authMode === "signin" ? "Sign in" : "Create account"}</button>
          </form>
          {authMessage && <p role="status" style={{ color: "#f5c879", lineHeight: 1.5, marginTop: 16 }}>{authMessage}</p>}
          <button type="button" onClick={() => { setAuthMode(authMode === "signin" ? "signup" : "signin"); setAuthMessage(""); }} style={{ marginTop: 18, background: "transparent", border: 0, color: "#75d9eb", cursor: "pointer" }}>
            {authMode === "signin" ? "New to InsightLab? Create an account" : "Already registered? Sign in"}
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      {/* Left Navigation Rail */}
      <aside className="sidebar">
        <a className="brand" href="#top" aria-label="InsightLab home" onClick={() => setActiveNav("overview")}>
          <span className="brand-mark">
            <Cpu size={16} strokeWidth={2.4} />
          </span>
          <span className="brand-wordmark">
            INSIGHT<span className="brand-light">LAB</span>
          </span>
        </a>

        <div className="workspace-label">TELEMETRY MODULES</div>
        <nav className="navigation" aria-label="Main navigation">
          <a
            className={`nav-item ${activeNav === "overview" ? "active" : ""}`}
            href="#overview"
            onClick={() => setActiveNav("overview")}
          >
            <LayoutDashboard size={15} className="nav-icon" />
            <span>Command Overview</span>
          </a>
          <a
            className={`nav-item ${activeNav === "datasets" ? "active" : ""}`}
            href="#datasets"
            onClick={() => setActiveNav("datasets")}
          >
            <Database size={15} className="nav-icon" />
            <span>Dataset Vault</span>
            {datasets.length > 0 && <span className="nav-badge">{datasets.length}</span>}
          </a>
          <a
            className={`nav-item ${activeNav === "visualizations" ? "active" : ""}`}
            href="#visualizations"
            onClick={() => setActiveNav("visualizations")}
          >
            <Layers size={15} className="nav-icon" />
            <span>3D &amp; 2D Studio</span>
          </a>
          <a
            className={`nav-item ${activeNav === "insights" ? "active" : ""}`}
            href="#insights"
            onClick={() => setActiveNav("insights")}
          >
            <Sparkles size={15} className="nav-icon" />
            <span>Signal Diagnostics</span>
          </a>
          <a
            className={`nav-item ${activeNav === "columns" ? "active" : ""}`}
            href="#columns"
            onClick={() => setActiveNav("columns")}
          >
            <BarChart3 size={15} className="nav-icon" />
            <span>Column Intelligence</span>
          </a>
          <a
            className={`nav-item ${activeNav === "explorer" ? "active" : ""}`}
            href="#explorer"
            onClick={() => setActiveNav("explorer")}
          >
            <Table2 size={15} className="nav-icon" />
            <span>Data Explorer</span>
          </a>
        </nav>

        {datasets.length > 0 && (
          <>
            <div className="workspace-label">QUICK SWITCH</div>
            <div className="sidebar-dataset-list">
              {datasets.slice(0, 4).map((ds) => (
                <button
                  key={ds.id}
                  type="button"
                  className={`sidebar-ds-btn ${result?.dataset.id === ds.id ? "active" : ""}`}
                  onClick={() => openDataset(ds.id)}
                  title={`${ds.name} (${ds.rows.toLocaleString()} × ${ds.columns})`}
                >
                  <FileSpreadsheet size={13} />
                  <span>{ds.name}</span>
                </button>
              ))}
            </div>
          </>
        )}

        <div className="sidebar-bottom">
          <div className="sidebar-engine-row">
            <span className={`engine-indicator ${apiStatus.online ? "online" : "offline"}`} />
            <span className="sidebar-note-title">
              {apiStatus.online ? "Polars Engine Active" : "API Unavailable"}
            </span>
          </div>
          <p>
            Deterministic schema profiling, 3D PCA &amp; hyper-space rendering, and interactive 2D
            statistical modeling.
          </p>
          <div className="version-label">
            INSIGHTLAB · V0.4 {apiStatus.latencyMs !== null ? `· ${apiStatus.latencyMs}MS` : ""}
          </div>
        </div>
      </aside>

      {/* Main Content Stage */}
      <section className="main-panel" id="top">
        <header className="topbar">
          <div className="breadcrumb">
            <span>WORKSTATION</span>
            <span className="crumb-sep">/</span>
            <strong>{result ? result.dataset.name : "Dataset Ingestion & Profiling"}</strong>
            {result && (
              <span className="crumb-meta">
                {result.dataset.rows.toLocaleString()} rows × {result.dataset.columns} cols
              </span>
            )}
          </div>

          <div className="topbar-right">
            <button type="button" className="topbar-action-btn" onClick={loadSampleDataset}>
              Load Demo CSV
            </button>
            <button
              type="button"
              className="topbar-action-btn primary"
              onClick={() => inputRef.current?.click()}
            >
              <Upload size={12} />
              <span>Import Data</span>
            </button>
            <div className="engine-pill" title="FastAPI + Polars backend status">
              <span className={`status-dot ${apiStatus.online ? "online" : "offline"}`} />
              <span>{apiStatus.online ? "API Connected" : "API Offline"}</span>
            </div>
            {session && <button type="button" className="topbar-action-btn" onClick={() => void signOut()}>Sign out</button>}
          </div>
        </header>

        <div className="content" id="overview">
          {/* Hero Command Banner */}
          <section className="welcome-row">
            <div>
              <div className="eyebrow">QUANTITATIVE EXPLORATION ENVIRONMENT</div>
              <h1>
                Complex data <span>decoded in 2D &amp; 3D.</span>
              </h1>
              <p className="subtitle">
                Deterministic schema profiling, 6-mode WebGL 3D projections, and interactive
                multivariate 2D modeling.
              </p>
            </div>
            <div className="date-chip">
              <span className="live-pulse" />
              <span>POLARS + WEBGL 3D ENGINE</span>
            </div>
          </section>

          {/* Top Workspace Telemetry Grid */}
          <section className="metric-grid" aria-label="Workspace summary">
            <article className="metric-card">
              <div className="metric-icon cyan">
                <Database size={17} />
              </div>
              <div>
                <div className="metric-value">{datasets.length}</div>
                <div className="metric-label">Indexed Datasets</div>
              </div>
              <span className="metric-foot">LOCAL VAULT</span>
            </article>

            <article className="metric-card">
              <div className="metric-icon indigo">
                <Layers size={17} />
              </div>
              <div>
                <div className="metric-value">6 Modes</div>
                <div className="metric-label">3D WebGL Studio</div>
              </div>
              <span className="metric-foot">PCA · 6D · TERRAIN</span>
            </article>

            <article className="metric-card">
              <div className="metric-icon emerald">
                <BarChart3 size={17} />
              </div>
              <div>
                <div className="metric-value">6 Modes</div>
                <div className="metric-label">2D Analytics Studio</div>
              </div>
              <span className="metric-foot">FIT · BOX · PARALLEL</span>
            </article>

            <article className="metric-card">
              <div className="metric-icon amber">
                <Cpu size={17} />
              </div>
              <div>
                <div className="metric-value">8 Formats</div>
                <div className="metric-label">Native Polars I/O</div>
              </div>
              <span className="metric-foot">50 MB CAP</span>
            </article>
          </section>

          {/* Ingestion Dropzone */}
          <section className="section-heading" id="upload">
            <div>
              <div className="eyebrow">01 · DATA INGESTION</div>
              <h2>Import dataset into workspace</h2>
              <p>Upload structured tabular files or load the included workforce benchmark dataset.</p>
            </div>
            <span className="step-label">
              <span>PIPELINE</span> SCHEMA → QUALITY → 3D &amp; 2D STUDIO
            </span>
          </section>

          <section
            className={`upload-card ${dragging ? "dragging" : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
          >
            <input
              ref={inputRef}
              className="file-input"
              type="file"
              accept={ACCEPTED_FORMATS}
              onChange={onInputChange}
            />
            <div className="upload-icon">
              <Upload size={20} />
            </div>
            <h3>{file ? file.name : "Drop structured dataset file here"}</h3>
            <p>
              {file
                ? `${formatBytes(file.size)} · Staged and ready for deterministic profiling`
                : "Drag and drop a local file, browse your filesystem, or initialize with the demo dataset"}
            </p>
            <div className="upload-actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => inputRef.current?.click()}
              >
                <FolderOpen size={13} />
                <span>Browse Files</span>
              </button>
              <button type="button" className="button button-secondary" onClick={loadSampleDataset}>
                <Sparkles size={13} />
                <span>Stage Demo Dataset</span>
              </button>
              <button
                type="button"
                className="button button-primary"
                onClick={analyzeDataset}
                disabled={!file || loading}
              >
                {loading ? (
                  <>
                    <span className="spinner" />
                    <span>Computing Profile...</span>
                  </>
                ) : (
                  <>
                    <span>Run Full Analysis</span>
                    <ArrowUpRight size={14} />
                  </>
                )}
              </button>
            </div>
            <div className="format-list">
              <span>SUPPORTED ADAPTERS</span>
              <b>CSV</b>
              <b>TSV</b>
              <b>XLSX</b>
              <b>XLS</b>
              <b>JSON</b>
              <b>JSONL</b>
              <b>PARQUET</b>
              <span className="size-limit">50 MB max · local execution</span>
            </div>
          </section>

          {error && (
            <div className="error-banner" role="alert">
              <strong>Engine Notice:</strong> {error}
              <span> Verify the configured API URL and backend availability.</span>
            </div>
          )}

          {/* Saved Dataset Vault */}
          <section className="history-section" id="datasets">
            <div className="section-heading compact-heading">
              <div>
                <div className="eyebrow">02 · DATASET VAULT</div>
                <h2>Saved local datasets</h2>
                <p>Reopen previously profiled datasets or purge local storage artifacts.</p>
              </div>
              <span className="count-pill">{datasets.length} indexed</span>
            </div>
            {datasets.length ? (
              <div className="dataset-grid">
                {datasets.slice(0, 8).map((dataset) => {
                  const isSelected = result?.dataset.id === dataset.id;
                  return (
                    <article
                      className={`dataset-row ${isSelected ? "selected" : ""}`}
                      key={dataset.id}
                    >
                      <div className="dataset-file-icon">
                        <FileSpreadsheet size={16} />
                      </div>
                      <button
                        type="button"
                        className="dataset-open"
                        onClick={() => openDataset(dataset.id)}
                        disabled={openingId === dataset.id}
                      >
                        <strong>{dataset.name}</strong>
                        <span>
                          {dataset.format.toUpperCase()} · {dataset.rows.toLocaleString()} rows ·{" "}
                          {dataset.columns} cols · {formatBytes(dataset.size_bytes)}
                        </span>
                      </button>
                      {isSelected && <span className="active-tag">ACTIVE</span>}
                      <button
                        type="button"
                        className="icon-button delete-button"
                        onClick={() => deleteDataset(dataset.id)}
                        aria-label={`Delete ${dataset.name}`}
                        title="Delete dataset"
                      >
                        <Trash2 size={14} />
                      </button>
                      {openingId === dataset.id && <span className="opening-label">Loading…</span>}
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="history-empty">
                No indexed datasets found in local storage. Stage the demo dataset or upload a file
                above to initialize your workspace.
              </div>
            )}
          </section>

          {result ? (
            <>
              {/* Active Dataset Telemetry Banner */}
              <section className="section-heading result-heading">
                <div>
                  <div className="eyebrow">ACTIVE TELEMETRY REPORT</div>
                  <h2>{result.dataset.name}</h2>
                  <p>
                    {result.dataset.format.toUpperCase()} · {formatBytes(result.dataset.size_bytes)} ·
                    UUID {result.dataset.id.slice(0, 8)} · {activeRows.length.toLocaleString()} rows
                    {isSampled ? " (uniformly sampled across dataset)" : " loaded in studio"}
                  </p>
                </div>
                <span className="success-pill">
                  <CheckCircle2 size={12} /> PROFILE VERIFIED
                </span>
              </section>

              {/* Primary Dimension & Schema Strip */}
              <section className="result-metrics">
                <article className="result-metric">
                  <span>OBSERVATIONS</span>
                  <strong>{result.dataset.rows.toLocaleString()}</strong>
                  <small>Total parsed records</small>
                </article>
                <article className="result-metric">
                  <span>DIMENSIONS</span>
                  <strong>{result.dataset.columns.toLocaleString()}</strong>
                  <small>
                    {result.profile.numeric_columns} num · {result.profile.categorical_columns} cat ·{" "}
                    {result.profile.datetime_columns} dt
                  </small>
                </article>
                <article className="result-metric">
                  <span>CELL COMPLETENESS</span>
                  <strong>{completenessRate.toFixed(1)}%</strong>
                  <div className="micro-progress">
                    <div
                      className="micro-progress-fill"
                      style={{ width: `${completenessRate}%` }}
                    />
                  </div>
                </article>
                <article className="result-metric">
                  <span>QUALITY ALERTS</span>
                  <strong>
                    {(
                      (quality?.duplicate_rows ?? 0) +
                      (quality?.constant_columns.length ?? 0) +
                      (quality?.outlier_columns.reduce((s, item) => s + item.count, 0) ?? 0)
                    ).toLocaleString()}
                  </strong>
                  <small>
                    {(quality?.duplicate_rows ?? 0).toLocaleString()} dupes ·{" "}
                    {quality?.outlier_columns.length ?? 0} IQR cols
                  </small>
                </article>
              </section>

              {/* Quality Telemetry Strip */}
              <section className="quality-strip" aria-label="Data quality summary">
                <div>
                  <span>Duplicate Rows</span>
                  <strong>{(quality?.duplicate_rows ?? 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>Missing Cells</span>
                  <strong>
                    {(quality?.missing_cells ?? 0).toLocaleString()} ({quality?.missing_percent ?? 0}%)
                  </strong>
                </div>
                <div>
                  <span>Constant Columns</span>
                  <strong>{quality?.constant_columns.length ?? 0}</strong>
                </div>
                <div>
                  <span>IQR Outlier Candidates</span>
                  <strong>
                    {quality?.outlier_columns
                      .reduce((sum, item) => sum + item.count, 0)
                      .toLocaleString() ?? 0}
                  </strong>
                </div>
              </section>

              {/* 03 · 3D & COMPLEX VISUALIZATION STUDIO */}
              <section className="chart-section" id="visualizations">
                <div className="section-heading compact-heading">
                  <div>
                    <div className="eyebrow">03 · 3D &amp; COMPLEX VISUALIZATION STUDIO</div>
                    <h2>Multi-dimensional spatial &amp; statistical workbench</h2>
                    <p>
                      Switch between 6 WebGL 3D engines (Hyper-Space, PCA Biplot, Response Terrain,
                      Correlation Tensor, Cube Matrix, Density Ridges) and 6 interactive 2D
                      multivariate builders.
                    </p>
                  </div>
                  <span className="count-pill">6 3D MODES + 6 2D MODES</span>
                </div>

                {/* Interactive 3D WebGL Viewport */}
                <VisualizationStudio3D
                  rows={activeRows}
                  columns={result.profile.columns}
                  recommendations={displayedCharts}
                  totalRows={result.dataset.rows}
                />

                {/* Custom Interactive 2D Complex Visualization Builder */}
                <VisualizationStudio2D rows={activeRows} columns={result.profile.columns} />

                {/* Feature Distribution & Quartile Inspector Bar */}
                <div className="feature-inspector-card">
                  <div className="feature-inspector-head">
                    <div>
                      <div className="eyebrow">FEATURE TELEMETRY INSPECTOR</div>
                      <h3>Single-column statistical breakdown</h3>
                    </div>
                    <label className="inspector-select">
                      <span>TARGET FIELD</span>
                      <select
                        value={inspectedColName}
                        onChange={(e) => setInspectedColName(e.target.value)}
                      >
                        {result.profile.columns.map((col) => (
                          <option key={col.name} value={col.name}>
                            {col.name} ({col.data_type})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {inspectedColumn && (
                    <div className="feature-inspector-body">
                      <div className="inspector-meta-pills">
                        <span className="type-chip">{inspectedColumn.data_type}</span>
                        <span className="meta-chip">
                          Kind: <strong>{inspectedColumn.kind}</strong>
                        </span>
                        <span className="meta-chip">
                          Unique: <strong>{inspectedColumn.unique.toLocaleString()}</strong>
                        </span>
                        <span className="meta-chip">
                          Missing:{" "}
                          <strong>
                            {inspectedColumn.missing.toLocaleString()} (
                            {inspectedColumn.missing_percent}%)
                          </strong>
                        </span>
                      </div>

                      {inspectedColumn.kind === "numeric" && inspectedColumn.statistics ? (
                        <div className="quartile-grid">
                          <div className="q-stat">
                            <span>MIN</span>
                            <strong>{formatStat(inspectedColumn.statistics.min)}</strong>
                          </div>
                          <div className="q-stat">
                            <span>Q1 (25%)</span>
                            <strong>{formatStat(inspectedColumn.statistics.q1)}</strong>
                          </div>
                          <div className="q-stat highlight">
                            <span>MEDIAN</span>
                            <strong>{formatStat(inspectedColumn.statistics.median)}</strong>
                          </div>
                          <div className="q-stat highlight">
                            <span>MEAN</span>
                            <strong>{formatStat(inspectedColumn.statistics.mean)}</strong>
                          </div>
                          <div className="q-stat">
                            <span>Q3 (75%)</span>
                            <strong>{formatStat(inspectedColumn.statistics.q3)}</strong>
                          </div>
                          <div className="q-stat">
                            <span>MAX</span>
                            <strong>{formatStat(inspectedColumn.statistics.max)}</strong>
                          </div>
                          <div className="q-stat">
                            <span>STD DEV</span>
                            <strong>{formatStat(inspectedColumn.statistics.std)}</strong>
                          </div>
                        </div>
                      ) : inspectedColumn.top_values && inspectedColumn.top_values.length > 0 ? (
                        <div className="top-values-strip">
                          {inspectedColumn.top_values.map((tv, idx) => (
                            <div key={idx} className="top-val-chip">
                              <span>{displayValue(tv.value)}</span>
                              <strong>{tv.count.toLocaleString()}</strong>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="empty-note">
                          Detailed summary statistics are not available for this column type.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Automated Starter 2D Charts Grid */}
                {displayedCharts.length > 0 && (
                  <div className="chart-grid">
                    {displayedCharts.map((chart, index) => (
                      <article className="panel-card chart-card" key={`${chart.title}-${index}`}>
                        <div className="chart-card-heading">
                          <div>
                            <strong>{chart.title}</strong>
                            <span>
                              {chart.chart_type.toUpperCase()} · {chart.columns.join(" / ")}
                            </span>
                          </div>
                          <span className="chart-mark">AUTO 2D</span>
                        </div>
                        <ChartPreview chartType={chart.chart_type} data={chart.data} />
                        <p className="chart-reason">{chart.reason}</p>
                      </article>
                    ))}
                  </div>
                )}
              </section>

              {/* 04 · AUTOMATED FINDINGS & DATA QUALITY */}
              <section className="result-grid" id="insights">
                <article className="panel-card">
                  <div className="panel-title">
                    <div>
                      <div className="eyebrow">04 · SIGNAL DIAGNOSTICS</div>
                      <h3>Automated structural findings</h3>
                    </div>
                    <span className="count-pill">{result.insights.length} findings</span>
                  </div>
                  {result.insights.length ? (
                    result.insights.map((item, index) => (
                      <div className="insight-item" key={`${item.title}-${index}`}>
                        <span className={`insight-symbol ${item.severity}`}>
                          {item.severity === "warning" ? (
                            <AlertTriangle size={13} />
                          ) : item.severity === "success" ? (
                            <CheckCircle2 size={13} />
                          ) : (
                            <Info size={13} />
                          )}
                        </span>
                        <div>
                          <strong>{item.title}</strong>
                          <p>{item.description}</p>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="empty-note">No findings were produced by the initial checks.</p>
                  )}
                </article>

                <article className="panel-card">
                  <div className="panel-title">
                    <div>
                      <div className="eyebrow">ANOMALY &amp; INTEGRITY AUDIT</div>
                      <h3>Review candidates</h3>
                    </div>
                    <span className="count-pill">
                      {(quality?.outlier_columns.length ?? 0) +
                        (quality?.constant_columns.length ?? 0)}{" "}
                      flags
                    </span>
                  </div>
                  <div className="quality-detail">
                    <strong>Constant / Zero-Variance Columns</strong>
                    <p>
                      {quality?.constant_columns.length
                        ? quality.constant_columns.join(", ")
                        : "None detected across schema."}
                    </p>
                  </div>
                  <div className="quality-detail">
                    <strong>IQR Outlier Candidates (1.5× Interquartile Rule)</strong>
                    <p>
                      {quality?.outlier_columns.length
                        ? quality.outlier_columns
                            .map(
                              (item) =>
                                `${item.name}: ${item.count} flagged [${formatStat(item.lower_bound)} to ${formatStat(item.upper_bound)}]`,
                            )
                            .join(" · ")
                        : "No numeric observations fell outside 1.5×IQR fences."}
                    </p>
                  </div>
                  <p className="quality-disclaimer">
                    Outlier flags highlight statistical extremes for analyst review and do not
                    automatically indicate corrupted records.
                  </p>
                </article>
              </section>

              {/* 05 · COLUMN INTELLIGENCE MATRIX */}
              <section className="panel-card columns-card" id="columns">
                <div className="panel-title wrap-title">
                  <div>
                    <div className="eyebrow">05 · COLUMN INTELLIGENCE</div>
                    <h3>Exploratory signal ranking</h3>
                    <p className="panel-subtitle">
                      Composite score derived from non-null completeness (55%) and normalized
                      Shannon value entropy (45%), with identifier cardinality adjustment.
                    </p>
                  </div>

                  <div className="table-controls">
                    <div className="search-input-wrap">
                      <Search size={13} />
                      <input
                        type="text"
                        value={colSearch}
                        onChange={(e) => setColSearch(e.target.value)}
                        placeholder="Filter columns..."
                        aria-label="Filter columns"
                      />
                    </div>
                    <select
                      value={colFilter}
                      onChange={(e) => setColFilter(e.target.value)}
                      aria-label="Filter by classification"
                    >
                      <option value="all">All Classes ({result.column_intelligence.length})</option>
                      <option value="high_information_diversity">High Diversity</option>
                      <option value="moderate_information">Moderate Info</option>
                      <option value="potential_identifier">Potential ID</option>
                      <option value="high_missingness">High Missingness</option>
                      <option value="low_variation">Low Variation</option>
                    </select>
                  </div>
                </div>

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Column</th>
                        <th>Exploration Score</th>
                        <th>Completeness</th>
                        <th>Shannon Entropy</th>
                        <th>Unique Ratio</th>
                        <th>Classification &amp; Diagnostic Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredIntelligence.map((column) => (
                        <tr key={column.name}>
                          <td className="column-name">
                            {column.name}
                            <small className="column-type">{column.data_type}</small>
                          </td>
                          <td>
                            <div className="score-cell">
                              <span className={`score-pill ${scoreClass(column.exploration_score)}`}>
                                {column.exploration_score.toFixed(1)}
                              </span>
                              <div className="mini-bar">
                                <div
                                  className="mini-bar-fill"
                                  style={{ width: `${column.exploration_score}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td>{column.completeness_score.toFixed(1)}%</td>
                          <td>{column.entropy_score.toFixed(1)}%</td>
                          <td>{(column.uniqueness_ratio * 100).toFixed(1)}%</td>
                          <td>
                            <span className="assessment-label">
                              {column.classification.replaceAll("_", " ")}
                            </span>
                            <small className="assessment-note">{column.note}</small>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* 06 · INTERACTIVE DATA EXPLORER */}
              <section className="panel-card preview-card" id="explorer">
                <div className="panel-title wrap-title">
                  <div>
                    <div className="eyebrow">06 · DATA EXPLORER</div>
                    <h3>Tabular record inspector</h3>
                    <p className="panel-subtitle">
                      Showing {filteredPreviewRows.length.toLocaleString()} of{" "}
                      {activeRows.length.toLocaleString()} buffered rows (
                      {result.dataset.rows.toLocaleString()} total in file).
                    </p>
                  </div>

                  <div className="table-controls">
                    <div className="search-input-wrap">
                      <Search size={13} />
                      <input
                        type="text"
                        value={tableSearch}
                        onChange={(e) => setTableSearch(e.target.value)}
                        placeholder="Search records..."
                        aria-label="Search preview records"
                      />
                    </div>
                    <select
                      value={tableLimit}
                      onChange={(e) => setTableLimit(Number(e.target.value))}
                      aria-label="Rows to display"
                    >
                      <option value={20}>20 rows</option>
                      <option value={100}>100 rows</option>
                      <option value={500}>500 rows</option>
                      <option value={2500}>All buffered (up to 2,500)</option>
                    </select>
                  </div>
                </div>

                <div className="table-wrap explorer-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th className="row-num-col">#</th>
                        {result.profile.columns.map((col) => (
                          <th key={col.name}>
                            <div>{col.name}</div>
                            <span className="th-dtype">{col.data_type}</span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPreviewRows.map((row, index) => (
                        <tr key={index}>
                          <td className="row-num-cell">{index + 1}</td>
                          {result.profile.columns.map((col) => {
                            const raw = row[col.name];
                            const isNull = raw === null || raw === undefined || raw === "";
                            return (
                              <td key={col.name} className={isNull ? "null-cell" : undefined}>
                                {displayValue(raw)}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          ) : (
            <section className="empty-workspace">
              <div className="empty-visual">
                <div className="empty-orbit orbit-one" />
                <div className="empty-orbit orbit-two" />
                <div className="empty-center">
                  <Layers size={22} />
                </div>
                <span className="float-dot dot-one" />
                <span className="float-dot dot-two" />
                <span className="float-dot dot-three" />
              </div>
              <div>
                <div className="eyebrow">AWAITING TELEMETRY STREAM</div>
                <h3>Initialize a dataset to launch the 3D &amp; 2D Analytics Studio.</h3>
                <p>
                  Stage the built-in employee workforce benchmark dataset or upload any CSV,
                  Parquet, Excel, or JSON file to generate 3D PCA manifolds, 6D hyper-scatter
                  projections, correlation tensors, box plots, and parallel coordinates.
                </p>
              </div>
            </section>
          )}

          <footer className="footer">
            <span>
              INSIGHTLAB <span className="footer-dot">·</span> DETERMINISTIC DATA &amp; 3D
              INTELLIGENCE WORKSTATION
            </span>
            <span>LOCAL BUILD · V0.4.0</span>
          </footer>
        </div>
      </section>
    </main>
  );
}
