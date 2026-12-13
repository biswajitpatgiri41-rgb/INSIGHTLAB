"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  Activity,
  Box,
  Camera,
  Compass,
  Cpu,
  Cuboid,
  Expand,
  Grid3X3,
  Layers,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import {
  ColorPaletteId,
  SERIES_PALETTE,
  computePCA3D,
  formatCompact,
  interpolatePaletteRgb,
  toFiniteNumber,
} from "@/lib/analytics-math";
import type { ChartRecommendation, ColumnProfile } from "@/types/insightlab";

export type StudioMode3D = "scatter" | "pca" | "surface" | "correlation" | "cube" | "ridges";
type CameraPreset = "iso" | "front" | "top" | "side";
type AggMode = "mean" | "median" | "sum" | "max" | "count";

type VisualizationStudio3DProps = {
  rows: Array<Record<string, unknown>>;
  columns: ColumnProfile[];
  recommendations: ChartRecommendation[];
  totalRows: number;
};

type HoverReadout = {
  title: string;
  subtitle?: string;
  metrics: Array<{ role?: string; label: string; value: string; accent?: string }>;
  rowIndex?: number;
};

function paletteColorThree(t: number, palette: ColorPaletteId): THREE.Color {
  const [r, g, b] = interpolatePaletteRgb(t, palette);
  return new THREE.Color(r / 255, g / 255, b / 255);
}

function transformAxisValue(val: number, useLog: boolean): number | null {
  if (!Number.isFinite(val)) return null;
  if (!useLog) return val;
  if (val <= 0) return null;
  return Math.log10(val);
}

function createTextSprite(
  text: string,
  options: { color?: string; fontSize?: number; bg?: string; border?: string } = {},
): THREE.Sprite {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const fontSize = options.fontSize ?? 24;
  const paddingX = 18;
  const paddingY = 10;

  if (ctx) {
    ctx.font = `600 ${fontSize}px "JetBrains Mono", ui-monospace, monospace`;
    const metrics = ctx.measureText(text);
    canvas.width = Math.max(64, Math.ceil(metrics.width + paddingX * 2));
    canvas.height = Math.ceil(fontSize + paddingY * 2);

    if (options.bg) {
      ctx.fillStyle = options.bg;
      ctx.beginPath();
      ctx.roundRect(2, 2, canvas.width - 4, canvas.height - 4, 8);
      ctx.fill();
      ctx.strokeStyle = options.border ?? "rgba(56, 189, 248, 0.28)";
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    ctx.font = `600 ${fontSize}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.fillStyle = options.color ?? "#94a3b8";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(material);
  const scaleFactor = 0.0155;
  sprite.scale.set(canvas.width * scaleFactor, canvas.height * scaleFactor, 1);
  return sprite;
}

function disposeObject3D(obj: THREE.Object3D) {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Points) {
      child.geometry?.dispose();
      const mat = child.material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => m.dispose());
      } else if (mat) {
        mat.dispose();
      }
    }
    if (child instanceof THREE.Sprite) {
      child.material.map?.dispose();
      child.material.dispose();
    }
  });
}

export default function VisualizationStudio3D({
  rows,
  columns,
  recommendations,
  totalRows,
}: VisualizationStudio3DProps) {
  const numericCols = useMemo(
    () => columns.filter((c) => c.kind === "numeric").map((c) => c.name),
    [columns],
  );
  const categoricalCols = useMemo(
    () =>
      columns
        .filter((c) => c.kind === "categorical" && c.unique > 1 && c.unique <= 24)
        .map((c) => c.name),
    [columns],
  );
  const datetimeCols = useMemo(
    () => columns.filter((c) => c.kind === "datetime").map((c) => c.name),
    [columns],
  );

  const [mode, setMode] = useState<StudioMode3D>("scatter");
  const [palette, setPalette] = useState<ColorPaletteId>("cyber");
  const [xCol, setXCol] = useState<string>("");
  const [yCol, setYCol] = useState<string>("");
  const [zCol, setZCol] = useState<string>("");
  const [colorCol, setColorCol] = useState<string>("__none__");
  const [sizeCol, setSizeCol] = useState<string>("__none__");
  const [trajectoryCol, setTrajectoryCol] = useState<string>("__none__");

  // Log10 toggles for skewed distributions
  const [logX, setLogX] = useState<boolean>(false);
  const [logY, setLogY] = useState<boolean>(false);
  const [logZ, setLogZ] = useState<boolean>(false);

  // Feature toggles
  const [showStems, setShowStems] = useState<boolean>(true);
  const [showCentroids, setShowCentroids] = useState<boolean>(false);
  const [showWireframe, setShowWireframe] = useState<boolean>(true);
  const [showLoadings, setShowLoadings] = useState<boolean>(true);
  const [corrThreshold, setCorrThreshold] = useState<number>(0);

  // Cube Matrix controls
  const [cubeCatX, setCubeCatX] = useState<string>("");
  const [cubeCatZ, setCubeCatZ] = useState<string>("");
  const [cubeMetric, setCubeMetric] = useState<string>("");
  const [cubeAgg, setCubeAgg] = useState<AggMode>("mean");

  // Viewport controls
  const [autoRotate, setAutoRotate] = useState<boolean>(false);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [hiddenCategories, setHiddenCategories] = useState<Record<string, boolean>>({});
  const [hoverReadout, setHoverReadout] = useState<HoverReadout | null>(null);
  const [pinnedRowIndex, setPinnedRowIndex] = useState<number | null>(null);

  // Sync defaults when dataset columns change
  useEffect(() => {
    setXCol(numericCols[0] ?? "");
    setYCol(numericCols[2] ?? numericCols[1] ?? numericCols[0] ?? "");
    setZCol(numericCols[1] ?? numericCols[0] ?? "");
    setColorCol(categoricalCols[0] ?? (numericCols[3] ? numericCols[3] : "__none__"));
    setSizeCol(numericCols[3] && categoricalCols[0] ? numericCols[3] : "__none__");
    setTrajectoryCol("__none__");
    setLogX(false);
    setLogY(false);
    setLogZ(false);
    setCubeCatX(categoricalCols[0] ?? "");
    setCubeCatZ(categoricalCols[1] ?? categoricalCols[0] ?? "");
    setCubeMetric(numericCols[0] ?? "");
    setHiddenCategories({});
    setPinnedRowIndex(null);
    setHoverReadout(null);
  }, [numericCols, categoricalCols]);

  useEffect(() => {
    setHiddenCategories({});
  }, [colorCol]);

  // Escape key exits expanded cinema mode
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  // Precompute 3D PCA Manifold
  const pcaResult = useMemo(() => computePCA3D(rows, numericCols), [rows, numericCols]);

  // Precompute Correlation Matrix
  const correlationData = useMemo(() => {
    const rec = recommendations.find((r) => r.chart_type === "correlation heatmap");
    if (rec?.data?.matrix && rec.data.labels && rec.data.matrix.length > 0) {
      return { labels: rec.data.labels, matrix: rec.data.matrix };
    }
    const selected = numericCols.slice(0, 10);
    if (selected.length < 2 || rows.length < 2) return null;
    const matrix = selected.map((rowName) => ({
      name: rowName,
      values: selected.map((colName) => {
        if (rowName === colName) return 1;
        const pairs: Array<[number, number]> = [];
        for (const r of rows) {
          const a = toFiniteNumber(r[rowName]);
          const b = toFiniteNumber(r[colName]);
          if (a !== null && b !== null) pairs.push([a, b]);
        }
        if (pairs.length < 2) return null;
        const meanA = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
        const meanB = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
        let num = 0;
        let denA = 0;
        let denB = 0;
        for (const [a, b] of pairs) {
          const da = a - meanA;
          const db = b - meanB;
          num += da * db;
          denA += da * da;
          denB += db * db;
        }
        const denom = Math.sqrt(denA * denB);
        return denom > 0 ? Number((num / denom).toFixed(3)) : null;
      }),
    }));
    return { labels: selected, matrix };
  }, [recommendations, numericCols, rows]);

  // Color encoding metadata
  const colorMeta = useMemo(() => {
    if (colorCol === "__none__") {
      return { kind: "none" as const, categories: [] as string[], min: 0, max: 1 };
    }
    const profile = columns.find((c) => c.name === colorCol);
    if (profile?.kind === "numeric") {
      const nums = rows
        .map((r) => toFiniteNumber(r[colorCol]))
        .filter((v): v is number => v !== null);
      const min = nums.length ? Math.min(...nums) : 0;
      const max = nums.length ? Math.max(...nums) : 1;
      return { kind: "numeric" as const, categories: [] as string[], min, max: max === min ? min + 1 : max };
    }
    const distinct = Array.from(
      new Set(
        rows
          .map((r) => r[colorCol])
          .filter((v) => v !== null && v !== undefined && String(v).trim() !== "")
          .map((v) => String(v)),
      ),
    ).slice(0, SERIES_PALETTE.length);
    return { kind: "categorical" as const, categories: distinct, min: 0, max: 1 };
  }, [colorCol, columns, rows]);

  // Domain bounds for active X, Y, Z columns (accounting for Linear vs Log10)
  const axisStats = useMemo(() => {
    const getRange = (colName: string, useLog: boolean) => {
      const rawVals = rows
        .map((r) => toFiniteNumber(r[colName]))
        .filter((v): v is number => v !== null);
      const transVals = rawVals
        .map((v) => transformAxisValue(v, useLog))
        .filter((v): v is number => v !== null);

      if (!transVals.length) {
        return { min: 0, max: 1, span: 1, rawMin: 0, rawMax: 1, count: 0 };
      }
      const min = Math.min(...transVals);
      const max = Math.max(...transVals);
      const rawMin = rawVals.length ? Math.min(...rawVals.filter((v) => !useLog || v > 0)) : 0;
      const rawMax = rawVals.length ? Math.max(...rawVals) : 1;
      return { min, max, span: max - min || 1, rawMin, rawMax, count: transVals.length };
    };
    return {
      x: getRange(xCol, logX),
      y: getRange(yCol, logY),
      z: getRange(zCol, logZ),
      size: sizeCol !== "__none__" ? getRange(sizeCol, false) : null,
    };
  }, [rows, xCol, yCol, zCol, sizeCol, logX, logY, logZ]);

  // Three.js references
  const mountRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const dataGroupRef = useRef<THREE.Group | null>(null);
  const stageGroupRef = useRef<THREE.Group | null>(null);
  const highlightMeshRef = useRef<THREE.Mesh | null>(null);
  const crosshairLinesRef = useRef<THREE.LineSegments | null>(null);
  const interactiveObjectsRef = useRef<THREE.Object3D[]>([]);
  const cameraTweenRef = useRef<{
    active: boolean;
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    progress: number;
  }>({
    active: false,
    startPos: new THREE.Vector3(),
    endPos: new THREE.Vector3(),
    startTarget: new THREE.Vector3(),
    endTarget: new THREE.Vector3(),
    progress: 0,
  });

  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.autoRotate = autoRotate;
    }
  }, [autoRotate]);

  function applyCameraPreset(preset: CameraPreset) {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;

    const target = new THREE.Vector3(0, 0, 0);
    const endPos = new THREE.Vector3(12.2, 9.2, 13.0);
    if (preset === "front") endPos.set(0, 0.2, 18.2);
    if (preset === "top") endPos.set(0, 18.8, 0.05);
    if (preset === "side") endPos.set(18.2, 0.2, 0);

    cameraTweenRef.current = {
      active: true,
      startPos: camera.position.clone(),
      endPos,
      startTarget: controls.target.clone(),
      endTarget: target,
      progress: 0,
    };
  }

  function exportSnapshotPNG() {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const dataUrl = renderer.domElement.toDataURL("image/png");
    const link = document.createElement("a");
    link.download = `insightlab-3d-${mode}-${Date.now()}.png`;
    link.href = dataUrl;
    link.click();
  }

  // Initialize Three.js WebGL context
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 860;
    const height = container.clientHeight || 540;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2("#050811", 0.014);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 140);
    camera.position.set(12.2, 9.2, 13.0);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.minDistance = 5.5;
    controls.maxDistance = 40;
    controls.maxPolarAngle = Math.PI * 0.88;
    controls.autoRotate = false;
    controls.autoRotateSpeed = 0.8;
    controlsRef.current = controls;

    const stopAutoOnInteract = () => {
      cameraTweenRef.current.active = false;
      setAutoRotate(false);
    };
    controls.addEventListener("start", stopAutoOnInteract);

    // Three-point scientific studio lighting
    const ambient = new THREE.HemisphereLight("#bae6fd", "#0f172a", 1.15);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight("#f8fafc", 1.75);
    keyLight.position.set(15, 24, 16);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight("#38bdf8", 0.85);
    rimLight.position.set(-16, 10, -14);
    scene.add(rimLight);

    const stageGroup = new THREE.Group();
    const dataGroup = new THREE.Group();
    scene.add(stageGroup);
    scene.add(dataGroup);
    stageGroupRef.current = stageGroup;
    dataGroupRef.current = dataGroup;

    // Hover highlight wireframe sphere
    const highlightGeo = new THREE.SphereGeometry(0.45, 24, 24);
    const highlightMat = new THREE.MeshBasicMaterial({
      color: "#f8fafc",
      wireframe: true,
      transparent: true,
      opacity: 0.78,
    });
    const highlightMesh = new THREE.Mesh(highlightGeo, highlightMat);
    highlightMesh.visible = false;
    scene.add(highlightMesh);
    highlightMeshRef.current = highlightMesh;

    // Dynamic 3D projection crosshairs (snaps hovered point to X/Y/Z walls)
    const crossGeo = new THREE.BufferGeometry();
    crossGeo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(18), 3));
    const crossMat = new THREE.LineDashedMaterial({
      color: "#7dd3fc",
      dashSize: 0.25,
      gapSize: 0.15,
      transparent: true,
      opacity: 0.72,
    });
    const crossLines = new THREE.LineSegments(crossGeo, crossMat);
    crossLines.visible = false;
    scene.add(crossLines);
    crosshairLinesRef.current = crossLines;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2(-99, -99);
    let pointerMoved = false;
    let downX = 0;
    let downY = 0;

    const updatePointer = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      pointerMoved = true;
    };

    const onPointerDown = (event: PointerEvent) => {
      downX = event.clientX;
      downY = event.clientY;
    };

    const onPointerUp = (event: PointerEvent) => {
      const dist = Math.hypot(event.clientX - downX, event.clientY - downY);
      if (dist > 5) return;
      updatePointer(event);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(interactiveObjectsRef.current, false);
      if (hits.length > 0) {
        const hitData = hits[0].object.userData as { readout?: HoverReadout };
        if (typeof hitData.readout?.rowIndex === "number") {
          const clickedRow = hitData.readout.rowIndex;
          setPinnedRowIndex((prev) => (prev === clickedRow ? null : clickedRow));
        }
      }
    };

    const onPointerLeave = () => {
      pointer.set(-99, -99);
      pointerMoved = false;
      highlightMesh.visible = false;
      crossLines.visible = false;
      setHoverReadout(null);
    };

    renderer.domElement.addEventListener("pointermove", updatePointer);
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointerleave", onPointerLeave);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextW = entry.contentRect.width;
        const nextH = entry.contentRect.height;
        if (nextW > 0 && nextH > 0) {
          camera.aspect = nextW / nextH;
          camera.updateProjectionMatrix();
          renderer.setSize(nextW, nextH);
        }
      }
    });
    resizeObserver.observe(container);

    let frameId = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      frameId = requestAnimationFrame(animate);
      const delta = Math.min(clock.getDelta(), 0.05);

      const tween = cameraTweenRef.current;
      if (tween.active) {
        tween.progress = Math.min(1, tween.progress + delta * 2.5);
        const ease = 1 - Math.pow(1 - tween.progress, 3);
        camera.position.lerpVectors(tween.startPos, tween.endPos, ease);
        controls.target.lerpVectors(tween.startTarget, tween.endTarget, ease);
        if (tween.progress >= 1) tween.active = false;
      }

      controls.update();

      if (highlightMesh.visible) {
        highlightMesh.rotation.y += delta * 1.8;
      }

      if (pointerMoved && interactiveObjectsRef.current.length > 0) {
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(interactiveObjectsRef.current, false);
        if (hits.length > 0) {
          const hit = hits[0];
          const userData = hit.object.userData as {
            readout?: HoverReadout;
            pointPos?: THREE.Vector3;
            pointRadius?: number;
            isSurface?: boolean;
            surfaceGrid?: {
              xLabel: string;
              yLabel: string;
              zLabel: string;
              xStat: { min: number; span: number; rawMin: number; rawMax: number };
              zStat: { min: number; span: number; rawMin: number; rawMax: number };
              yStat: { min: number; span: number; rawMin: number; rawMax: number };
              logX: boolean;
              logY: boolean;
              logZ: boolean;
            };
          };

          if (userData.isSurface && userData.surfaceGrid) {
            const sg = userData.surfaceGrid;
            const normX = Math.max(0, Math.min(1, (hit.point.x + 5) / 10));
            const normZ = Math.max(0, Math.min(1, (hit.point.z + 5) / 10));
            const normY = Math.max(0, Math.min(1, (hit.point.y + 3.7) / 7.4));

            const tx = sg.xStat.min + normX * sg.xStat.span;
            const tz = sg.zStat.min + normZ * sg.zStat.span;
            const ty = sg.yStat.min + normY * sg.yStat.span;

            const estX = sg.logX ? Math.pow(10, tx) : tx;
            const estZ = sg.logZ ? Math.pow(10, tz) : tz;
            const estY = sg.logY ? Math.pow(10, ty) : ty;

            highlightMesh.visible = true;
            highlightMesh.position.copy(hit.point);
            highlightMesh.scale.setScalar(0.5);
            crossLines.visible = false;

            setHoverReadout({
              title: "Interpolated Manifold Probe",
              subtitle: `IDW Surface · ${sg.yLabel}`,
              metrics: [
                { label: sg.xLabel, value: formatCompact(estX), accent: "#38bdf8" },
                { label: sg.zLabel, value: formatCompact(estZ), accent: "#818cf8" },
                { label: `Est. ${sg.yLabel}`, value: formatCompact(estY), accent: "#34d399" },
              ],
            });
          } else if (userData.readout) {
            if (userData.pointPos) {
              const p = userData.pointPos;
              highlightMesh.visible = true;
              highlightMesh.position.copy(p);
              highlightMesh.scale.setScalar((userData.pointRadius ?? 0.2) * 3.4);

              // Update tri-plane projection crosshairs
              const posArr = crossLines.geometry.attributes.position.array as Float32Array;
              // Line 1: point to floor (y = -4)
              posArr[0] = p.x; posArr[1] = p.y; posArr[2] = p.z;
              posArr[3] = p.x; posArr[4] = -4; posArr[5] = p.z;
              // Line 2: point to back XY wall (z = -5)
              posArr[6] = p.x; posArr[7] = p.y; posArr[8] = p.z;
              posArr[9] = p.x; posArr[10] = p.y; posArr[11] = -5;
              // Line 3: point to left YZ wall (x = -5)
              posArr[12] = p.x; posArr[13] = p.y; posArr[14] = p.z;
              posArr[15] = -5; posArr[16] = p.y; posArr[17] = p.z;
              crossLines.geometry.attributes.position.needsUpdate = true;
              crossLines.computeLineDistances();
              crossLines.visible = true;
            } else {
              highlightMesh.visible = false;
              crossLines.visible = false;
            }
            setHoverReadout(userData.readout);
          }
          renderer.domElement.style.cursor = "pointer";
        } else {
          highlightMesh.visible = false;
          crossLines.visible = false;
          setHoverReadout(null);
          renderer.domElement.style.cursor = "grab";
        }
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener("start", stopAutoOnInteract);
      renderer.domElement.removeEventListener("pointermove", updatePointer);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointerleave", onPointerLeave);
      controls.dispose();
      disposeObject3D(scene);
      renderer.dispose();
      rendererRef.current = null;
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Rebuild 3D geometry whenever mode, axes, transforms, or data change
  useEffect(() => {
    const stageGroup = stageGroupRef.current;
    const dataGroup = dataGroupRef.current;
    if (!stageGroup || !dataGroup) return;

    while (stageGroup.children.length > 0) {
      const child = stageGroup.children[0];
      stageGroup.remove(child);
      disposeObject3D(child);
    }
    while (dataGroup.children.length > 0) {
      const child = dataGroup.children[0];
      dataGroup.remove(child);
      disposeObject3D(child);
    }
    interactiveObjectsRef.current = [];
    if (highlightMeshRef.current) highlightMeshRef.current.visible = false;
    if (crosshairLinesRef.current) crosshairLinesRef.current.visible = false;

    // Holographic Coordinate Stage Builder
    const buildCoordinateStage = (
      xTitle: string,
      yTitle: string,
      zTitle: string,
      bounds?: { xMin: string; xMax: string; yMin: string; yMax: string; zMin: string; zMax: string },
    ) => {
      // Translucent obsidian floor plate
      const floorGeo = new THREE.PlaneGeometry(10.6, 10.6);
      const floorMat = new THREE.MeshStandardMaterial({
        color: "#070c16",
        roughness: 0.85,
        metalness: 0.15,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
      });
      const floor = new THREE.Mesh(floorGeo, floorMat);
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = -4.02;
      stageGroup.add(floor);

      // Subtle polar telemetry rings beneath the coordinate cube
      [3.2, 5.2, 6.8].forEach((radius, idx) => {
        const ringGeo = new THREE.RingGeometry(radius - 0.025, radius + 0.025, 72);
        const ringMat = new THREE.MeshBasicMaterial({
          color: idx === 1 ? "#38bdf8" : "#1e293b",
          transparent: true,
          opacity: idx === 1 ? 0.22 : 0.35,
          side: THREE.DoubleSide,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = -4.03;
        stageGroup.add(ring);
      });

      // Floor grid
      const grid = new THREE.GridHelper(10, 10, "#334155", "#151f32");
      grid.position.y = -4;
      stageGroup.add(grid);

      // Back XY and Left YZ subtle architectural grid walls
      const buildWallGrid = (isBackXY: boolean) => {
        const pts: number[] = [];
        for (let i = 0; i <= 5; i++) {
          const y = -4 + (i * 8) / 5;
          if (isBackXY) {
            pts.push(-5, y, -5, 5, y, -5);
          } else {
            pts.push(-5, y, -5, -5, y, 5);
          }
        }
        for (let i = 0; i <= 5; i++) {
          const c = -5 + (i * 10) / 5;
          if (isBackXY) {
            pts.push(c, -4, -5, c, 4, -5);
          } else {
            pts.push(-5, -4, c, -5, 4, c);
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
        const mat = new THREE.LineBasicMaterial({
          color: "#1e293b",
          transparent: true,
          opacity: 0.42,
        });
        stageGroup.add(new THREE.LineSegments(geo, mat));
      };
      buildWallGrid(true);
      buildWallGrid(false);

      // Bounding box edges
      const boxGeo = new THREE.BoxGeometry(10, 8, 10);
      const edgesGeo = new THREE.EdgesGeometry(boxGeo);
      boxGeo.dispose();
      const boxLines = new THREE.LineSegments(
        edgesGeo,
        new THREE.LineBasicMaterial({ color: "#273549", transparent: true, opacity: 0.55 }),
      );
      stageGroup.add(boxLines);

      // Calibrated glowing X / Y / Z corner axes + cone arrowheads
      const makeAxisVector = (
        start: THREE.Vector3,
        end: THREE.Vector3,
        dir: THREE.Vector3,
        color: string,
      ) => {
        const geo = new THREE.BufferGeometry().setFromPoints([start, end]);
        const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 });
        stageGroup.add(new THREE.Line(geo, mat));

        const coneGeo = new THREE.ConeGeometry(0.14, 0.36, 12);
        const coneMat = new THREE.MeshBasicMaterial({ color });
        const cone = new THREE.Mesh(coneGeo, coneMat);
        cone.position.copy(end);
        cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
        stageGroup.add(cone);
      };

      makeAxisVector(
        new THREE.Vector3(-5, -4, 5),
        new THREE.Vector3(5.45, -4, 5),
        new THREE.Vector3(1, 0, 0),
        "#38bdf8",
      );
      makeAxisVector(
        new THREE.Vector3(-5, -4, 5),
        new THREE.Vector3(-5, 4.45, 5),
        new THREE.Vector3(0, 1, 0),
        "#34d399",
      );
      makeAxisVector(
        new THREE.Vector3(-5, -4, 5),
        new THREE.Vector3(-5, -4, -5.45),
        new THREE.Vector3(0, 0, -1),
        "#818cf8",
      );

      // Floating Axis Title Badges
      const xSprite = createTextSprite(`X · ${xTitle}`, {
        color: "#7dd3fc",
        fontSize: 23,
        bg: "rgba(7, 12, 22, 0.88)",
        border: "rgba(56, 189, 248, 0.38)",
      });
      xSprite.position.set(0, -4.68, 5.8);
      stageGroup.add(xSprite);

      const ySprite = createTextSprite(`Y · ${yTitle}`, {
        color: "#6ee7b7",
        fontSize: 23,
        bg: "rgba(7, 12, 22, 0.88)",
        border: "rgba(52, 211, 153, 0.38)",
      });
      ySprite.position.set(-6.3, 0.2, 5.4);
      stageGroup.add(ySprite);

      const zSprite = createTextSprite(`Z · ${zTitle}`, {
        color: "#a5b4fc",
        fontSize: 23,
        bg: "rgba(7, 12, 22, 0.88)",
        border: "rgba(129, 140, 248, 0.38)",
      });
      zSprite.position.set(-5.95, -4.68, 0);
      stageGroup.add(zSprite);

      if (bounds) {
        const xMaxSprite = createTextSprite(bounds.xMax, { color: "#64748b", fontSize: 18 });
        xMaxSprite.position.set(5, -4.45, 5.4);
        stageGroup.add(xMaxSprite);

        const yMaxSprite = createTextSprite(bounds.yMax, { color: "#64748b", fontSize: 18 });
        yMaxSprite.position.set(-5.7, 4, 5.2);
        stageGroup.add(yMaxSprite);

        const zMaxSprite = createTextSprite(bounds.zMax, { color: "#64748b", fontSize: 18 });
        zMaxSprite.position.set(-5.45, -4.45, -5);
        stageGroup.add(zMaxSprite);
      }
    };

    // Helper for resolving node color
    const resolveRowColor = (row: Record<string, unknown>): { hex: string; display: string | null; catKey: string } => {
      let colorHex = "#38bdf8";
      let colorDisplay: string | null = null;
      let catKey = "All";

      if (colorMeta.kind === "categorical") {
        const catVal =
          row[colorCol] === null || row[colorCol] === undefined || String(row[colorCol]).trim() === ""
            ? "Missing"
            : String(row[colorCol]);
        catKey = catVal;
        colorDisplay = catVal;
        const catIdx = colorMeta.categories.indexOf(catVal);
        colorHex = catIdx >= 0 ? SERIES_PALETTE[catIdx % SERIES_PALETTE.length] : "#64748b";
      } else if (colorMeta.kind === "numeric") {
        const cv = toFiniteNumber(row[colorCol]);
        if (cv !== null) {
          colorDisplay = formatCompact(cv);
          const t = (cv - colorMeta.min) / (colorMeta.max - colorMeta.min || 1);
          colorHex = `#${paletteColorThree(t, palette).getHexString()}`;
        }
      }
      return { hex: colorHex, display: colorDisplay, catKey };
    };

    // =========================================================================
    // MODE 1: 3D FEATURE SPACE (6D HYPER-SCATTER + TRAJECTORY + CENTROIDS)
    // =========================================================================
    if (mode === "scatter") {
      if (!xCol || !yCol || !zCol) return;
      buildCoordinateStage(
        `${xCol}${logX ? " [log10]" : ""}`,
        `${yCol}${logY ? " [log10]" : ""}`,
        `${zCol}${logZ ? " [log10]" : ""}`,
        {
          xMin: formatCompact(axisStats.x.rawMin),
          xMax: formatCompact(axisStats.x.rawMax),
          yMin: formatCompact(axisStats.y.rawMin),
          yMax: formatCompact(axisStats.y.rawMax),
          zMin: formatCompact(axisStats.z.rawMin),
          zMax: formatCompact(axisStats.z.rawMax),
        },
      );

      const sphereGeo = new THREE.SphereGeometry(1, 20, 20);
      const stemPoints: number[] = [];
      const stemColors: number[] = [];
      const trajectoryNodes: Array<{ order: number; pos: THREE.Vector3 }> = [];
      const centroidMap = new Map<string, { sum: THREE.Vector3; count: number; color: string }>();

      rows.forEach((row, rowIndex) => {
        const rawX = toFiniteNumber(row[xCol]);
        const rawY = toFiniteNumber(row[yCol]);
        const rawZ = toFiniteNumber(row[zCol]);
        if (rawX === null || rawY === null || rawZ === null) return;

        const tx = transformAxisValue(rawX, logX);
        const ty = transformAxisValue(rawY, logY);
        const tz = transformAxisValue(rawZ, logZ);
        if (tx === null || ty === null || tz === null) return;

        const { hex: colorHex, display: colorDisplay, catKey } = resolveRowColor(row);
        if (colorMeta.kind === "categorical" && hiddenCategories[catKey]) return;

        const nx = ((tx - axisStats.x.min) / axisStats.x.span) * 9.2 - 4.6;
        const ny = ((ty - axisStats.y.min) / axisStats.y.span) * 7.2 - 3.6;
        const nz = ((tz - axisStats.z.min) / axisStats.z.span) * 9.2 - 4.6;
        const pos = new THREE.Vector3(nx, ny, nz);

        // Accumulate group centroid
        const entry = centroidMap.get(catKey) ?? { sum: new THREE.Vector3(), count: 0, color: colorHex };
        entry.sum.add(pos);
        entry.count += 1;
        centroidMap.set(catKey, entry);

        // Record trajectory ordering if enabled
        if (trajectoryCol !== "__none__") {
          let orderVal = rowIndex;
          if (trajectoryCol !== "__index__") {
            const numOrd = toFiniteNumber(row[trajectoryCol]);
            if (numOrd !== null) {
              orderVal = numOrd;
            } else if (row[trajectoryCol]) {
              const parsedDate = Date.parse(String(row[trajectoryCol]));
              if (Number.isFinite(parsedDate)) orderVal = parsedDate;
            }
          }
          trajectoryNodes.push({ order: orderVal, pos });
        }

        let radius = rows.length > 350 ? 0.14 : 0.19;
        let sizeDisplay: string | null = null;
        if (sizeCol !== "__none__" && axisStats.size) {
          const sv = toFiniteNumber(row[sizeCol]);
          if (sv !== null) {
            sizeDisplay = formatCompact(sv);
            const normS = (sv - axisStats.size.min) / axisStats.size.span;
            radius = 0.11 + normS * 0.25;
          }
        }

        const isPinned = pinnedRowIndex === rowIndex;
        const nodeColor = new THREE.Color(colorHex);
        const mat = new THREE.MeshStandardMaterial({
          color: nodeColor,
          emissive: nodeColor,
          emissiveIntensity: isPinned ? 0.72 : 0.28,
          roughness: 0.24,
          metalness: 0.2,
        });

        const mesh = new THREE.Mesh(sphereGeo, mat);
        mesh.position.copy(pos);
        mesh.scale.setScalar(isPinned ? radius * 1.48 : radius);

        const metrics: HoverReadout["metrics"] = [
          { role: "X", label: xCol, value: formatCompact(rawX), accent: "#38bdf8" },
          { role: "Y", label: yCol, value: formatCompact(rawY), accent: "#34d399" },
          { role: "Z", label: zCol, value: formatCompact(rawZ), accent: "#818cf8" },
        ];
        if (colorDisplay !== null && colorCol !== "__none__") {
          metrics.push({ role: "COLOR", label: colorCol, value: colorDisplay, accent: colorHex });
        }
        if (sizeDisplay !== null && sizeCol !== "__none__") {
          metrics.push({ role: "SIZE", label: sizeCol, value: sizeDisplay });
        }

        mesh.userData = {
          pointPos: pos,
          pointRadius: radius,
          readout: {
            title: `Observation #${rowIndex + 1}`,
            subtitle: "Click node to pin record telemetry",
            metrics,
            rowIndex,
          } satisfies HoverReadout,
        };

        dataGroup.add(mesh);
        interactiveObjectsRef.current.push(mesh);

        if (showStems) {
          stemPoints.push(nx, ny, nz, nx, -4, nz);
          stemColors.push(
            nodeColor.r * 0.55,
            nodeColor.g * 0.55,
            nodeColor.b * 0.55,
            0.08,
            0.12,
            0.18,
          );
        }
      });

      if (showStems && stemPoints.length > 0) {
        const stemGeo = new THREE.BufferGeometry();
        stemGeo.setAttribute("position", new THREE.Float32BufferAttribute(stemPoints, 3));
        stemGeo.setAttribute("color", new THREE.Float32BufferAttribute(stemColors, 3));
        const stemMat = new THREE.LineBasicMaterial({
          vertexColors: true,
          transparent: true,
          opacity: 0.4,
        });
        dataGroup.add(new THREE.LineSegments(stemGeo, stemMat));
      }

      // 3D Sequence / Trajectory Ribbon
      if (trajectoryCol !== "__none__" && trajectoryNodes.length > 1) {
        trajectoryNodes.sort((a, b) => a.order - b.order);
        const curvePts = trajectoryNodes.map((n) => n.pos);
        const lineGeo = new THREE.BufferGeometry().setFromPoints(curvePts);
        const lineMat = new THREE.LineBasicMaterial({
          color: "#38bdf8",
          transparent: true,
          opacity: 0.72,
        });
        dataGroup.add(new THREE.Line(lineGeo, lineMat));
      }

      // 3D Cluster Centroid Beacons
      if (showCentroids && centroidMap.size > 0) {
        centroidMap.forEach((info, label) => {
          if (info.count === 0) return;
          const center = info.sum.clone().divideScalar(info.count);
          const cColor = new THREE.Color(info.color);

          const beaconGeo = new THREE.OctahedronGeometry(0.32, 0);
          const beaconMat = new THREE.MeshStandardMaterial({
            color: "#f8fafc",
            emissive: cColor,
            emissiveIntensity: 0.75,
            roughness: 0.2,
          });
          const beacon = new THREE.Mesh(beaconGeo, beaconMat);
          beacon.position.copy(center);
          dataGroup.add(beacon);

          const ringGeo = new THREE.RingGeometry(0.45, 0.54, 32);
          const ringMat = new THREE.MeshBasicMaterial({
            color: cColor,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.85,
          });
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.position.copy(center);
          ring.rotation.x = -Math.PI / 2;
          dataGroup.add(ring);

          const tag = createTextSprite(`μ · ${label} (${info.count})`, {
            color: "#f8fafc",
            fontSize: 18,
            bg: "rgba(8, 13, 23, 0.9)",
            border: info.color,
          });
          tag.position.set(center.x, center.y + 0.65, center.z);
          dataGroup.add(tag);
        });
      }
      return;
    }

    // =========================================================================
    // MODE 2: 3D PCA MANIFOLD (PRINCIPAL COMPONENT BIPLOT)
    // =========================================================================
    if (mode === "pca") {
      if (!pcaResult || pcaResult.points.length === 0) return;
      const [v1, v2, v3] = pcaResult.varianceExplained;
      buildCoordinateStage(
        `PC1 (${v1.toFixed(1)}%)`,
        `PC2 (${v2.toFixed(1)}%)`,
        `PC3 (${v3.toFixed(1)}%)`,
      );

      const pc1Vals = pcaResult.points.map((p) => p.pc1);
      const pc2Vals = pcaResult.points.map((p) => p.pc2);
      const pc3Vals = pcaResult.points.map((p) => p.pc3);
      const maxAbs1 = Math.max(...pc1Vals.map(Math.abs), 1e-4);
      const maxAbs2 = Math.max(...pc2Vals.map(Math.abs), 1e-4);
      const maxAbs3 = Math.max(...pc3Vals.map(Math.abs), 1e-4);

      const sphereGeo = new THREE.SphereGeometry(1, 18, 18);
      const radius = pcaResult.points.length > 350 ? 0.14 : 0.19;

      // Origin axes cross at (0, 0, 0)
      const originAxesPts = [
        new THREE.Vector3(-4.6, 0, 0), new THREE.Vector3(4.6, 0, 0),
        new THREE.Vector3(0, -3.6, 0), new THREE.Vector3(0, 3.6, 0),
        new THREE.Vector3(0, 0, -4.6), new THREE.Vector3(0, 0, 4.6),
      ];
      const originGeo = new THREE.BufferGeometry().setFromPoints(originAxesPts);
      dataGroup.add(
        new THREE.LineSegments(
          originGeo,
          new THREE.LineBasicMaterial({ color: "#334155", transparent: true, opacity: 0.55 }),
        ),
      );

      pcaResult.points.forEach((pt) => {
        const row = rows[pt.rowIndex] ?? {};
        const { hex: colorHex, display: colorDisplay, catKey } = resolveRowColor(row);
        if (colorMeta.kind === "categorical" && hiddenCategories[catKey]) return;

        const nx = (pt.pc1 / maxAbs1) * 4.4;
        const ny = (pt.pc2 / maxAbs2) * 3.4;
        const nz = (pt.pc3 / maxAbs3) * 4.4;
        const pos = new THREE.Vector3(nx, ny, nz);

        const isPinned = pinnedRowIndex === pt.rowIndex;
        const nodeColor = new THREE.Color(colorHex);
        const mat = new THREE.MeshStandardMaterial({
          color: nodeColor,
          emissive: nodeColor,
          emissiveIntensity: isPinned ? 0.72 : 0.28,
          roughness: 0.25,
          metalness: 0.18,
        });
        const mesh = new THREE.Mesh(sphereGeo, mat);
        mesh.position.copy(pos);
        mesh.scale.setScalar(isPinned ? radius * 1.48 : radius);

        const metrics: HoverReadout["metrics"] = [
          { label: "PC1 Score", value: pt.pc1.toFixed(3), accent: "#38bdf8" },
          { label: "PC2 Score", value: pt.pc2.toFixed(3), accent: "#34d399" },
          { label: "PC3 Score", value: pt.pc3.toFixed(3), accent: "#818cf8" },
        ];
        if (colorDisplay !== null && colorCol !== "__none__") {
          metrics.push({ label: colorCol, value: colorDisplay, accent: colorHex });
        }

        mesh.userData = {
          pointPos: pos,
          pointRadius: radius,
          readout: {
            title: `PCA Projection · Row #${pt.rowIndex + 1}`,
            subtitle: `Total Explained Variance: ${(v1 + v2 + v3).toFixed(1)}%`,
            metrics,
            rowIndex: pt.rowIndex,
          } satisfies HoverReadout,
        };

        dataGroup.add(mesh);
        interactiveObjectsRef.current.push(mesh);
      });

      // Render 3D Feature Loading Vectors (Biplot Rays)
      if (showLoadings) {
        const maxLoad = Math.max(
          ...pcaResult.loadings.map((l) => Math.hypot(l.lx, l.ly, l.lz)),
          1e-4,
        );
        pcaResult.loadings.forEach((load) => {
          const end = new THREE.Vector3(
            (load.lx / maxLoad) * 3.8,
            (load.ly / maxLoad) * 3.0,
            (load.lz / maxLoad) * 3.8,
          );
          const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), end]);
          const rayMat = new THREE.LineBasicMaterial({
            color: "#f59e0b",
            transparent: true,
            opacity: 0.85,
          });
          dataGroup.add(new THREE.Line(rayGeo, rayMat));

          const tipGeo = new THREE.SphereGeometry(0.11, 12, 12);
          const tipMat = new THREE.MeshBasicMaterial({ color: "#fbbf24" });
          const tip = new THREE.Mesh(tipGeo, tipMat);
          tip.position.copy(end);
          dataGroup.add(tip);

          const labelSprite = createTextSprite(load.name, {
            color: "#fcd34d",
            fontSize: 18,
            bg: "rgba(9, 14, 24, 0.85)",
            border: "rgba(245, 158, 11, 0.35)",
          });
          labelSprite.position.copy(end.clone().multiplyScalar(1.14));
          dataGroup.add(labelSprite);
        });
      }
      return;
    }

    // =========================================================================
    // MODE 3: 3D RESPONSE SURFACE + TOPOLOGICAL CONTOUR ISOLINES
    // =========================================================================
    if (mode === "surface") {
      if (!xCol || !yCol || !zCol) return;
      buildCoordinateStage(
        `${xCol}${logX ? " [log10]" : ""}`,
        `${yCol}${logY ? " [log10]" : ""} (Surface)`,
        `${zCol}${logZ ? " [log10]" : ""}`,
        {
          xMin: formatCompact(axisStats.x.rawMin),
          xMax: formatCompact(axisStats.x.rawMax),
          yMin: formatCompact(axisStats.y.rawMin),
          yMax: formatCompact(axisStats.y.rawMax),
          zMin: formatCompact(axisStats.z.rawMin),
          zMax: formatCompact(axisStats.z.rawMax),
        },
      );

      const samples: Array<{ nx: number; ny: number; nz: number }> = [];
      for (const row of rows) {
        const rawX = toFiniteNumber(row[xCol]);
        const rawY = toFiniteNumber(row[yCol]);
        const rawZ = toFiniteNumber(row[zCol]);
        if (rawX === null || rawY === null || rawZ === null) continue;
        const tx = transformAxisValue(rawX, logX);
        const ty = transformAxisValue(rawY, logY);
        const tz = transformAxisValue(rawZ, logZ);
        if (tx === null || ty === null || tz === null) continue;

        samples.push({
          nx: (tx - axisStats.x.min) / axisStats.x.span,
          ny: (ty - axisStats.y.min) / axisStats.y.span,
          nz: (tz - axisStats.z.min) / axisStats.z.span,
        });
      }
      if (samples.length < 3) return;

      const segments = 36;
      const geo = new THREE.PlaneGeometry(10, 10, segments, segments);
      geo.rotateX(-Math.PI / 2);

      const posAttr = geo.attributes.position as THREE.BufferAttribute;
      const colors = new Float32Array(posAttr.count * 3);
      const gridHeights = new Float32Array(posAttr.count);

      for (let i = 0; i < posAttr.count; i++) {
        const wx = posAttr.getX(i);
        const wz = posAttr.getZ(i);
        const gx = (wx + 5) / 10;
        const gz = (wz + 5) / 10;

        let weightSum = 0;
        let valueSum = 0;
        for (const s of samples) {
          const d2 = (gx - s.nx) ** 2 + (gz - s.nz) ** 2 + 0.0035;
          const w = 1 / (d2 * d2);
          weightSum += w;
          valueSum += w * s.ny;
        }
        const interpY = weightSum > 0 ? valueSum / weightSum : 0.5;
        gridHeights[i] = interpY;
        const worldY = interpY * 7.4 - 3.7;
        posAttr.setY(i, worldY);

        const c = paletteColorThree(interpY, palette);
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }

      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();

      const surfaceMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.34,
        metalness: 0.16,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.92,
      });
      const surfaceMesh = new THREE.Mesh(geo, surfaceMat);
      surfaceMesh.userData = {
        isSurface: true,
        surfaceGrid: {
          xLabel: xCol,
          yLabel: yCol,
          zLabel: zCol,
          xStat: axisStats.x,
          zStat: axisStats.z,
          yStat: axisStats.y,
          logX,
          logY,
          logZ,
        },
      };
      dataGroup.add(surfaceMesh);
      interactiveObjectsRef.current.push(surfaceMesh);

      if (showWireframe) {
        const wireGeo = new THREE.WireframeGeometry(geo);
        const wireMat = new THREE.LineBasicMaterial({
          color: "#e0f2fe",
          transparent: true,
          opacity: 0.14,
        });
        const wire = new THREE.LineSegments(wireGeo, wireMat);
        wire.position.y = 0.015;
        dataGroup.add(wire);
      }

      // Compute Marching-Squares Topological Contour Isolines on the 3D Terrain
      const stride = segments + 1;
      const contourLevels = [0.15, 0.3, 0.45, 0.6, 0.75, 0.9];
      const contourPts: number[] = [];
      for (const level of contourLevels) {
        const worldLevelY = level * 7.4 - 3.67;
        for (let r = 0; r < segments; r++) {
          for (let c = 0; c < segments; c++) {
            const i0 = r * stride + c;
            const i1 = i0 + 1;
            const i2 = (r + 1) * stride + c + 1;
            const i3 = (r + 1) * stride + c;

            const h = [gridHeights[i0], gridHeights[i1], gridHeights[i2], gridHeights[i3]];
            const px = [posAttr.getX(i0), posAttr.getX(i1), posAttr.getX(i2), posAttr.getX(i3)];
            const pz = [posAttr.getZ(i0), posAttr.getZ(i1), posAttr.getZ(i2), posAttr.getZ(i3)];

            const crossings: Array<[number, number]> = [];
            const edges: Array<[number, number]> = [[0, 1], [1, 2], [2, 3], [3, 0]];
            for (const [a, b] of edges) {
              if ((h[a] - level) * (h[b] - level) < 0) {
                const t = (level - h[a]) / (h[b] - h[a]);
                crossings.push([px[a] + t * (px[b] - px[a]), pz[a] + t * (pz[b] - pz[a])]);
              }
            }
            if (crossings.length >= 2) {
              contourPts.push(
                crossings[0][0], worldLevelY, crossings[0][1],
                crossings[1][0], worldLevelY, crossings[1][1],
              );
            }
          }
        }
      }
      if (contourPts.length > 0) {
        const cGeo = new THREE.BufferGeometry();
        cGeo.setAttribute("position", new THREE.Float32BufferAttribute(contourPts, 3));
        const cMat = new THREE.LineBasicMaterial({
          color: "#f8fafc",
          transparent: true,
          opacity: 0.46,
        });
        dataGroup.add(new THREE.LineSegments(cGeo, cMat));
      }

      // Observed sample anchor nodes
      const dotGeo = new THREE.SphereGeometry(0.085, 10, 10);
      const dotMat = new THREE.MeshBasicMaterial({ color: "#f8fafc" });
      samples.slice(0, 250).forEach((s) => {
        const dot = new THREE.Mesh(dotGeo, dotMat);
        dot.position.set(s.nx * 10 - 5, s.ny * 7.4 - 3.7, s.nz * 10 - 5);
        dataGroup.add(dot);
      });
      return;
    }

    // =========================================================================
    // MODE 4: 3D CORRELATION TENSOR (WITH |r| THRESHOLD FILTER)
    // =========================================================================
    if (mode === "correlation") {
      if (!correlationData || correlationData.labels.length === 0) return;
      const labels = correlationData.labels;
      const n = labels.length;

      const datumGeo = new THREE.PlaneGeometry(10.6, 10.6);
      const datumMat = new THREE.MeshStandardMaterial({
        color: "#0b1322",
        transparent: true,
        opacity: 0.78,
        roughness: 0.85,
        side: THREE.DoubleSide,
      });
      const datum = new THREE.Mesh(datumGeo, datumMat);
      datum.rotation.x = -Math.PI / 2;
      stageGroup.add(datum);

      const grid = new THREE.GridHelper(10.6, n, "#334155", "#1e293b");
      grid.position.y = 0.01;
      stageGroup.add(grid);

      const step = 9.2 / n;
      const barWidth = Math.min(1.05, step * 0.68);
      const unitBox = new THREE.BoxGeometry(1, 1, 1);

      labels.forEach((label, idx) => {
        const coord = -4.6 + step * (idx + 0.5);
        const shortName = label.length > 12 ? `${label.slice(0, 11)}…` : label;

        const rowLabel = createTextSprite(shortName, {
          color: "#94a3b8",
          fontSize: 19,
          bg: "rgba(8, 13, 23, 0.88)",
        });
        rowLabel.position.set(-6.2, 0.15, coord);
        stageGroup.add(rowLabel);

        const colLabel = createTextSprite(shortName, {
          color: "#7dd3fc",
          fontSize: 19,
          bg: "rgba(8, 13, 23, 0.88)",
        });
        colLabel.position.set(coord, 0.15, 6.2);
        stageGroup.add(colLabel);
      });

      correlationData.matrix.forEach((rowObj, rIdx) => {
        const zPos = -4.6 + step * (rIdx + 0.5);
        rowObj.values.forEach((val, cIdx) => {
          if (val === null) return;
          const isDiagonal = rIdx === cIdx;
          if (!isDiagonal && Math.abs(val) < corrThreshold) return;

          const xPos = -4.6 + step * (cIdx + 0.5);
          const mag = Math.max(0.05, Math.abs(val));
          const barHeight = mag * 3.9;
          const isPositive = val >= 0;

          const color = isDiagonal
            ? new THREE.Color("#818cf8")
            : isPositive
              ? new THREE.Color("#0284c7").lerp(new THREE.Color("#22d3ee"), mag)
              : new THREE.Color("#e11d48").lerp(new THREE.Color("#f59e0b"), 1 - mag);

          const mat = new THREE.MeshStandardMaterial({
            color,
            emissive: color,
            emissiveIntensity: isDiagonal ? 0.18 : 0.32,
            roughness: 0.24,
            metalness: 0.24,
          });

          const bar = new THREE.Mesh(unitBox, mat);
          bar.scale.set(barWidth, barHeight, barWidth);
          bar.position.set(xPos, isPositive ? barHeight / 2 : -barHeight / 2, zPos);

          const colName = labels[cIdx] ?? `Col ${cIdx + 1}`;
          bar.userData = {
            readout: {
              title: `${rowObj.name} × ${colName}`,
              subtitle: isDiagonal
                ? "Identity diagonal (r = 1.0)"
                : isPositive
                  ? "Positive linear correlation"
                  : "Negative linear correlation",
              metrics: [
                {
                  label: "Pearson r",
                  value: `${val >= 0 ? "+" : ""}${val.toFixed(3)}`,
                  accent: isPositive ? "#38bdf8" : "#f43f5e",
                },
                {
                  label: "Variance R²",
                  value: `${(val * val * 100).toFixed(1)}%`,
                },
              ],
            } satisfies HoverReadout,
          };

          dataGroup.add(bar);
          interactiveObjectsRef.current.push(bar);
        });
      });
      return;
    }

    // =========================================================================
    // MODE 5: 3D GROUPED CUBE MATRIX (CATEGORY X × CATEGORY Z × METRIC)
    // =========================================================================
    if (mode === "cube") {
      if (!cubeCatX || !cubeCatZ) return;
      const xCats = Array.from(
        new Set(
          rows
            .map((r) => r[cubeCatX])
            .filter((v) => v !== null && v !== undefined && String(v).trim() !== "")
            .map(String),
        ),
      ).slice(0, 10);
      const zCats = Array.from(
        new Set(
          rows
            .map((r) => r[cubeCatZ])
            .filter((v) => v !== null && v !== undefined && String(v).trim() !== "")
            .map(String),
        ),
      ).slice(0, 10);

      if (!xCats.length || !zCats.length) return;

      const aggLabel =
        cubeAgg === "count" ? "Row Count" : `${cubeAgg.toUpperCase()}(${cubeMetric || "value"})`;
      buildCoordinateStage(cubeCatX, aggLabel, cubeCatZ);

      // Bucket observations into (xCat, zCat) cells
      const cellBuckets = new Map<string, number[]>();
      for (const r of rows) {
        const xv = r[cubeCatX] !== null && r[cubeCatX] !== undefined ? String(r[cubeCatX]) : "";
        const zv = r[cubeCatZ] !== null && r[cubeCatZ] !== undefined ? String(r[cubeCatZ]) : "";
        if (!xCats.includes(xv) || !zCats.includes(zv)) continue;
        const key = `${xv}|||${zv}`;
        const list = cellBuckets.get(key) ?? [];
        if (cubeAgg === "count") {
          list.push(1);
        } else if (cubeMetric) {
          const mv = toFiniteNumber(r[cubeMetric]);
          if (mv !== null) list.push(mv);
        }
        cellBuckets.set(key, list);
      }

      const computeAgg = (vals: number[]): number | null => {
        if (!vals.length) return null;
        if (cubeAgg === "count" || cubeAgg === "sum") return vals.reduce((s, v) => s + v, 0);
        if (cubeAgg === "mean") return vals.reduce((s, v) => s + v, 0) / vals.length;
        if (cubeAgg === "max") return Math.max(...vals);
        const sorted = [...vals].sort((a, b) => a - b);
        return sorted[Math.floor(sorted.length / 2)];
      };

      const cellValues: Array<{ xi: number; zi: number; xCat: string; zCat: string; val: number; count: number }> = [];
      xCats.forEach((xc, xi) => {
        zCats.forEach((zc, zi) => {
          const list = cellBuckets.get(`${xc}|||${zc}`) ?? [];
          const val = computeAgg(list);
          if (val !== null) {
            cellValues.push({ xi, zi, xCat: xc, zCat: zc, val, count: list.length });
          }
        });
      });

      if (!cellValues.length) return;
      const minVal = Math.min(...cellValues.map((c) => c.val));
      const maxVal = Math.max(...cellValues.map((c) => c.val));
      const span = maxVal - minVal || 1;

      const xStep = 9.0 / xCats.length;
      const zStep = 9.0 / zCats.length;
      const barW = Math.min(0.95, xStep * 0.64);
      const barD = Math.min(0.95, zStep * 0.64);
      const unitBox = new THREE.BoxGeometry(1, 1, 1);

      xCats.forEach((xc, xi) => {
        const xp = -4.5 + xStep * (xi + 0.5);
        const sp = createTextSprite(xc.length > 10 ? `${xc.slice(0, 9)}…` : xc, {
          color: "#7dd3fc",
          fontSize: 18,
          bg: "rgba(8, 13, 23, 0.85)",
        });
        sp.position.set(xp, -3.85, 5.55);
        stageGroup.add(sp);
      });

      zCats.forEach((zc, zi) => {
        const zp = -4.5 + zStep * (zi + 0.5);
        const sp = createTextSprite(zc.length > 10 ? `${zc.slice(0, 9)}…` : zc, {
          color: "#a5b4fc",
          fontSize: 18,
          bg: "rgba(8, 13, 23, 0.85)",
        });
        sp.position.set(5.65, -3.85, zp);
        stageGroup.add(sp);
      });

      cellValues.forEach((cell) => {
        const norm = (cell.val - minVal) / span;
        const barH = Math.max(0.18, 0.25 + norm * 6.9);
        const xp = -4.5 + xStep * (cell.xi + 0.5);
        const zp = -4.5 + zStep * (cell.zi + 0.5);
        const col = paletteColorThree(norm, palette);

        const mat = new THREE.MeshStandardMaterial({
          color: col,
          emissive: col,
          emissiveIntensity: 0.26,
          roughness: 0.26,
          metalness: 0.2,
        });
        const mesh = new THREE.Mesh(unitBox, mat);
        mesh.scale.set(barW, barH, barD);
        mesh.position.set(xp, -4 + barH / 2, zp);

        mesh.userData = {
          readout: {
            title: `${cell.xCat} × ${cell.zCat}`,
            subtitle: `${cubeCatX} by ${cubeCatZ}`,
            metrics: [
              { label: aggLabel, value: formatCompact(cell.val), accent: `#${col.getHexString()}` },
              { label: "Sample N", value: cell.count.toLocaleString() },
            ],
          } satisfies HoverReadout,
        };

        dataGroup.add(mesh);
        interactiveObjectsRef.current.push(mesh);
      });
      return;
    }

    // =========================================================================
    // MODE 6: 3D DISTRIBUTION RIDGES (MULTI-FEATURE WATERFALL)
    // =========================================================================
    if (mode === "ridges") {
      const targetCols = numericCols.slice(0, 10);
      if (targetCols.length === 0) return;

      buildCoordinateStage("Normalized Feature Quantiles (0 → 100%)", "Relative Density", "Numeric Dimensions");

      const bins = 14;
      const depthSpan = 8.6;
      const zStep = targetCols.length > 1 ? depthSpan / (targetCols.length - 1) : 0;
      const unitBox = new THREE.BoxGeometry(1, 1, 1);

      targetCols.forEach((colName, featureIdx) => {
        const vals = rows
          .map((r) => toFiniteNumber(r[colName]))
          .filter((v): v is number => v !== null);
        if (!vals.length) return;

        const min = Math.min(...vals);
        const max = Math.max(...vals);
        const span = max - min || 1;
        const counts = new Array<number>(bins).fill(0);
        for (const v of vals) {
          const b = Math.min(bins - 1, Math.max(0, Math.floor(((v - min) / span) * bins)));
          counts[b] += 1;
        }
        const maxCount = Math.max(...counts, 1);
        const zPos = targetCols.length > 1 ? -depthSpan / 2 + featureIdx * zStep : 0;
        const ridgeColor = new THREE.Color(SERIES_PALETTE[featureIdx % SERIES_PALETTE.length]);

        const shortName = colName.length > 14 ? `${colName.slice(0, 13)}…` : colName;
        const sprite = createTextSprite(shortName, {
          color: `#${ridgeColor.getHexString()}`,
          fontSize: 19,
          bg: "rgba(8, 13, 23, 0.88)",
        });
        sprite.position.set(6.4, -3.5, zPos);
        stageGroup.add(sprite);

        const binWidth = 9.0 / bins;
        const ridgeLinePts: THREE.Vector3[] = [];

        counts.forEach((count, binIdx) => {
          const normH = count / maxCount;
          const barH = Math.max(0.08, normH * 6.5);
          const xPos = -4.5 + binWidth * (binIdx + 0.5);
          const yPos = -4 + barH / 2;

          const mat = new THREE.MeshStandardMaterial({
            color: ridgeColor,
            emissive: ridgeColor,
            emissiveIntensity: 0.24,
            roughness: 0.28,
            metalness: 0.16,
            transparent: true,
            opacity: 0.88,
          });
          const slab = new THREE.Mesh(unitBox, mat);
          slab.scale.set(binWidth * 0.82, barH, 0.32);
          slab.position.set(xPos, yPos, zPos);

          const rangeStart = min + (binIdx / bins) * span;
          const rangeEnd = min + ((binIdx + 1) / bins) * span;

          slab.userData = {
            readout: {
              title: colName,
              subtitle: `Quantile Bin ${binIdx + 1} / ${bins}`,
              metrics: [
                {
                  label: "Range",
                  value: `${formatCompact(rangeStart)} – ${formatCompact(rangeEnd)}`,
                  accent: `#${ridgeColor.getHexString()}`,
                },
                { label: "Count", value: count.toLocaleString() },
                { label: "Share", value: `${((count / vals.length) * 100).toFixed(1)}%` },
              ],
            } satisfies HoverReadout,
          };

          dataGroup.add(slab);
          interactiveObjectsRef.current.push(slab);
          ridgeLinePts.push(new THREE.Vector3(xPos, -4 + barH + 0.04, zPos));
        });

        if (ridgeLinePts.length > 1) {
          const lineGeo = new THREE.BufferGeometry().setFromPoints(ridgeLinePts);
          const lineMat = new THREE.LineBasicMaterial({ color: "#f8fafc", transparent: true, opacity: 0.68 });
          dataGroup.add(new THREE.Line(lineGeo, lineMat));
        }
      });
    }
  }, [
    mode,
    palette,
    rows,
    xCol,
    yCol,
    zCol,
    colorCol,
    sizeCol,
    trajectoryCol,
    logX,
    logY,
    logZ,
    showStems,
    showCentroids,
    showWireframe,
    showLoadings,
    corrThreshold,
    cubeCatX,
    cubeCatZ,
    cubeMetric,
    cubeAgg,
    hiddenCategories,
    pinnedRowIndex,
    axisStats,
    colorMeta,
    correlationData,
    pcaResult,
    numericCols,
  ]);

  const pinnedRow = pinnedRowIndex !== null ? rows[pinnedRowIndex] : null;
  const has3DFeatureSupport = numericCols.length >= 2;
  const hasPCASupport = numericCols.length >= 3 && (pcaResult?.points.length ?? 0) >= 4;
  const hasCubeSupport = categoricalCols.length >= 1;

  return (
    <div className={`studio-3d-shell ${expanded ? "expanded-cinema" : ""}`}>
      {/* Studio Mode Switcher & Camera Telemetry Toolbar */}
      <div className="studio-3d-toolbar">
        <div className="studio-mode-tabs" role="tablist" aria-label="3D Visualization Modes">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "scatter"}
            className={`studio-mode-tab ${mode === "scatter" ? "active" : ""}`}
            onClick={() => setMode("scatter")}
          >
            <Box size={14} />
            <span>3D Hyper-Space</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "pca"}
            className={`studio-mode-tab ${mode === "pca" ? "active" : ""}`}
            onClick={() => setMode("pca")}
            disabled={!hasPCASupport}
            title={hasPCASupport ? "3D Principal Component Analysis & Biplot" : "Requires 3+ numeric columns"}
          >
            <Cpu size={14} />
            <span>PCA Manifold</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "surface"}
            className={`studio-mode-tab ${mode === "surface" ? "active" : ""}`}
            onClick={() => setMode("surface")}
          >
            <Activity size={14} />
            <span>Response Terrain</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "correlation"}
            className={`studio-mode-tab ${mode === "correlation" ? "active" : ""}`}
            onClick={() => setMode("correlation")}
          >
            <Grid3X3 size={14} />
            <span>Correlation Tensor</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "cube"}
            className={`studio-mode-tab ${mode === "cube" ? "active" : ""}`}
            onClick={() => setMode("cube")}
            disabled={!hasCubeSupport}
            title={hasCubeSupport ? "3D Categorical × Categorical Matrix" : "Requires categorical columns"}
          >
            <Cuboid size={14} />
            <span>Cube Matrix</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "ridges"}
            className={`studio-mode-tab ${mode === "ridges" ? "active" : ""}`}
            onClick={() => setMode("ridges")}
          >
            <Layers size={14} />
            <span>Density Ridges</span>
          </button>
        </div>

        <div className="studio-camera-controls">
          <div className="camera-preset-group" aria-label="Camera angle presets">
            <button type="button" className="cam-btn" onClick={() => applyCameraPreset("iso")} title="Isometric 3D view">
              <Compass size={12} /> ISO
            </button>
            <button type="button" className="cam-btn" onClick={() => applyCameraPreset("front")} title="XY Front plane">
              XY
            </button>
            <button type="button" className="cam-btn" onClick={() => applyCameraPreset("top")} title="XZ Top plane">
              XZ
            </button>
            <button type="button" className="cam-btn" onClick={() => applyCameraPreset("side")} title="YZ Side plane">
              YZ
            </button>
          </div>

          <button
            type="button"
            className={`cam-btn ${autoRotate ? "active" : ""}`}
            onClick={() => setAutoRotate((a) => !a)}
            title={autoRotate ? "Pause orbital rotation" : "Auto-orbit 3D scene"}
          >
            {autoRotate ? <Pause size={12} /> : <Play size={12} />}
            <span>{autoRotate ? "Orbiting" : "Orbit"}</span>
          </button>

          <button
            type="button"
            className="cam-btn"
            onClick={exportSnapshotPNG}
            title="Download high-resolution PNG render"
          >
            <Camera size={12} />
            <span>PNG</span>
          </button>

          <button
            type="button"
            className={`cam-btn ${expanded ? "active" : ""}`}
            onClick={() => setExpanded((e) => !e)}
            title={expanded ? "Exit cinema viewport (Esc)" : "Expand 3D studio"}
          >
            {expanded ? <Minimize2 size={12} /> : <Expand size={12} />}
          </button>

          <button
            type="button"
            className="cam-btn"
            onClick={() => {
              setPinnedRowIndex(null);
              applyCameraPreset("iso");
            }}
            title="Reset camera and selection"
          >
            <RotateCcw size={12} />
          </button>
        </div>
      </div>

      {/* Mode-Specific Dimensional Control Bar */}
      {(mode === "scatter" || mode === "surface") && has3DFeatureSupport && (
        <div className="studio-axis-bar">
          <div className="axis-bar-badge">
            <SlidersHorizontal size={12} />
            <span>AXES &amp; SCALE</span>
          </div>

          <div className="axis-select-group">
            <span className="axis-tag axis-x">X</span>
            <select value={xCol} onChange={(e) => setXCol(e.target.value)} aria-label="X-Axis feature">
              {numericCols.map((col) => (
                <option key={col} value={col}>{col}</option>
              ))}
            </select>
            <button
              type="button"
              className={`log-toggle-btn ${logX ? "active" : ""}`}
              onClick={() => setLogX((v) => !v)}
              title="Toggle Log10 transform on X axis"
            >
              LOG
            </button>
          </div>

          <div className="axis-select-group">
            <span className="axis-tag axis-y">Y</span>
            <select value={yCol} onChange={(e) => setYCol(e.target.value)} aria-label="Y-Axis feature">
              {numericCols.map((col) => (
                <option key={col} value={col}>{col}</option>
              ))}
            </select>
            <button
              type="button"
              className={`log-toggle-btn ${logY ? "active" : ""}`}
              onClick={() => setLogY((v) => !v)}
              title="Toggle Log10 transform on Y axis"
            >
              LOG
            </button>
          </div>

          <div className="axis-select-group">
            <span className="axis-tag axis-z">Z</span>
            <select value={zCol} onChange={(e) => setZCol(e.target.value)} aria-label="Z-Axis feature">
              {numericCols.map((col) => (
                <option key={col} value={col}>{col}</option>
              ))}
            </select>
            <button
              type="button"
              className={`log-toggle-btn ${logZ ? "active" : ""}`}
              onClick={() => setLogZ((v) => !v)}
              title="Toggle Log10 transform on Z axis"
            >
              LOG
            </button>
          </div>

          {mode === "scatter" && (
            <>
              <label className="axis-select-group">
                <span className="axis-tag axis-c">COLOR</span>
                <select value={colorCol} onChange={(e) => setColorCol(e.target.value)} aria-label="Color encoding">
                  <option value="__none__">Uniform Cyan</option>
                  {categoricalCols.length > 0 && (
                    <optgroup label="Categorical Series">
                      {categoricalCols.map((col) => (
                        <option key={col} value={col}>{col}</option>
                      ))}
                    </optgroup>
                  )}
                  {numericCols.length > 0 && (
                    <optgroup label="Numeric Gradient">
                      {numericCols.map((col) => (
                        <option key={col} value={col}>{col}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>

              <label className="axis-select-group">
                <span className="axis-tag axis-s">SIZE</span>
                <select value={sizeCol} onChange={(e) => setSizeCol(e.target.value)} aria-label="Size encoding">
                  <option value="__none__">Uniform</option>
                  {numericCols.map((col) => (
                    <option key={col} value={col}>{col}</option>
                  ))}
                </select>
              </label>

              <label className="axis-select-group">
                <span className="axis-tag axis-t">
                  <TrendingUp size={10} /> PATH
                </span>
                <select value={trajectoryCol} onChange={(e) => setTrajectoryCol(e.target.value)} aria-label="Trajectory order">
                  <option value="__none__">Off</option>
                  <option value="__index__">Row Order</option>
                  {datetimeCols.map((col) => (
                    <option key={col} value={col}>{col}</option>
                  ))}
                  {numericCols.map((col) => (
                    <option key={col} value={col}>{col}</option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                className={`cam-btn ${showStems ? "active" : ""}`}
                onClick={() => setShowStems((s) => !s)}
              >
                Stems
              </button>
              <button
                type="button"
                className={`cam-btn ${showCentroids ? "active" : ""}`}
                onClick={() => setShowCentroids((c) => !c)}
              >
                Centroids
              </button>
            </>
          )}

          {mode === "surface" && (
            <>
              <label className="axis-select-group">
                <span className="axis-tag axis-c">PALETTE</span>
                <select value={palette} onChange={(e) => setPalette(e.target.value as ColorPaletteId)}>
                  <option value="cyber">Cyber Thermal</option>
                  <option value="viridis">Viridis Quant</option>
                  <option value="plasma">Plasma</option>
                  <option value="emerald">Emerald</option>
                </select>
              </label>
              <button
                type="button"
                className={`cam-btn ${showWireframe ? "active" : ""}`}
                onClick={() => setShowWireframe((w) => !w)}
              >
                Mesh Grid
              </button>
            </>
          )}
        </div>
      )}

      {mode === "pca" && hasPCASupport && (
        <div className="studio-axis-bar">
          <div className="axis-bar-badge">
            <Cpu size={12} />
            <span>PCA BIPLOT ({pcaResult?.features.length} FEATURES)</span>
          </div>

          <label className="axis-select-group">
            <span className="axis-tag axis-c">GROUP / COLOR</span>
            <select value={colorCol} onChange={(e) => setColorCol(e.target.value)}>
              <option value="__none__">Uniform Cyan</option>
              {categoricalCols.map((col) => (
                <option key={col} value={col}>{col}</option>
              ))}
              {numericCols.map((col) => (
                <option key={col} value={col}>{col}</option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className={`cam-btn ${showLoadings ? "active" : ""}`}
            onClick={() => setShowLoadings((l) => !l)}
          >
            Feature Vectors
          </button>

          {pcaResult && (
            <span className="pca-variance-pill">
              Cumulative 3D Variance:{" "}
              <strong>
                {(
                  pcaResult.varianceExplained[0] +
                  pcaResult.varianceExplained[1] +
                  pcaResult.varianceExplained[2]
                ).toFixed(1)}
                %
              </strong>
            </span>
          )}
        </div>
      )}

      {mode === "correlation" && (
        <div className="studio-axis-bar">
          <div className="axis-bar-badge">
            <Grid3X3 size={12} />
            <span>TENSOR FILTER</span>
          </div>
          <label className="threshold-slider-group">
            <span>MIN |r| MAGNITUDE:</span>
            <input
              type="range"
              min="0"
              max="0.9"
              step="0.05"
              value={corrThreshold}
              onChange={(e) => setCorrThreshold(Number(e.target.value))}
            />
            <strong>{corrThreshold.toFixed(2)}</strong>
          </label>
        </div>
      )}

      {mode === "cube" && hasCubeSupport && (
        <div className="studio-axis-bar">
          <div className="axis-bar-badge">
            <Cuboid size={12} />
            <span>CROSS-TAB MATRIX</span>
          </div>

          <label className="axis-select-group">
            <span className="axis-tag axis-x">CAT X</span>
            <select value={cubeCatX} onChange={(e) => setCubeCatX(e.target.value)}>
              {categoricalCols.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>

          <label className="axis-select-group">
            <span className="axis-tag axis-z">CAT Z</span>
            <select value={cubeCatZ} onChange={(e) => setCubeCatZ(e.target.value)}>
              {categoricalCols.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>

          <label className="axis-select-group">
            <span className="axis-tag axis-y">AGG</span>
            <select value={cubeAgg} onChange={(e) => setCubeAgg(e.target.value as AggMode)}>
              <option value="mean">Mean</option>
              <option value="median">Median</option>
              <option value="sum">Sum</option>
              <option value="max">Max</option>
              <option value="count">Count</option>
            </select>
          </label>

          {cubeAgg !== "count" && numericCols.length > 0 && (
            <label className="axis-select-group">
              <span className="axis-tag axis-c">METRIC</span>
              <select value={cubeMetric} onChange={(e) => setCubeMetric(e.target.value)}>
                {numericCols.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
          )}

          <label className="axis-select-group">
            <span className="axis-tag axis-s">PALETTE</span>
            <select value={palette} onChange={(e) => setPalette(e.target.value as ColorPaletteId)}>
              <option value="cyber">Cyber Thermal</option>
              <option value="viridis">Viridis Quant</option>
              <option value="plasma">Plasma</option>
              <option value="emerald">Emerald</option>
            </select>
          </label>
        </div>
      )}

      {/* Main WebGL Viewport + Floating HUD Overlays */}
      <div className="studio-viewport-wrap">
        {!has3DFeatureSupport && mode !== "ridges" && mode !== "cube" ? (
          <div className="studio-fallback-state">
            <Sparkles size={20} />
            <strong>At least 2 numeric columns are required for 3D spatial projection.</strong>
            <p>Upload a multi-variable dataset or switch to 3D Cube Matrix / 2D views.</p>
          </div>
        ) : (
          <div ref={mountRef} className="studio-webgl-canvas" aria-label="Interactive 3D WebGL data canvas" />
        )}

        {/* Top-Left Telemetry Status Pill */}
        <div className="hud-top-left">
          <span className="hud-badge">
            <Maximize2 size={11} />
            WEBGL 3D ENGINE · {rows.length.toLocaleString()}
            {totalRows > rows.length ? ` / ${totalRows.toLocaleString()}` : ""} ROWS ACTIVE
          </span>
          <span className="hud-hint">Drag to orbit · Right-drag to pan · Scroll to zoom · Click node to pin</span>
        </div>

        {/* Interactive Legend Panel */}
        {(mode === "scatter" || mode === "pca") &&
          colorMeta.kind === "categorical" &&
          colorMeta.categories.length > 0 && (
            <div className="hud-legend-panel">
              <div className="hud-legend-title">{colorCol} (Click to Filter)</div>
              <div className="hud-legend-items">
                {colorMeta.categories.map((cat, idx) => {
                  const swatch = SERIES_PALETTE[idx % SERIES_PALETTE.length];
                  const muted = Boolean(hiddenCategories[cat]);
                  return (
                    <button
                      key={cat}
                      type="button"
                      className={`hud-legend-chip ${muted ? "muted" : ""}`}
                      onClick={() =>
                        setHiddenCategories((prev) => ({ ...prev, [cat]: !prev[cat] }))
                      }
                    >
                      <span className="hud-swatch" style={{ backgroundColor: swatch }} />
                      <span>{cat}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

        {(mode === "scatter" || mode === "pca") && colorMeta.kind === "numeric" && (
          <div className="hud-legend-panel">
            <div className="hud-legend-title">{colorCol} (Gradient)</div>
            <div className={`hud-gradient-bar palette-${palette}`} />
            <div className="hud-gradient-labels">
              <span>{formatCompact(colorMeta.min)}</span>
              <span>{formatCompact(colorMeta.max)}</span>
            </div>
          </div>
        )}

        {/* Floating Raycast Hover Telemetry Card */}
        {hoverReadout && (
          <div className="hud-hover-card" role="status">
            <div className="hud-hover-head">
              <strong>{hoverReadout.title}</strong>
              {hoverReadout.subtitle && <span>{hoverReadout.subtitle}</span>}
            </div>
            <div className="hud-hover-grid">
              {hoverReadout.metrics.map((m) => (
                <div key={m.label} className="hud-metric-cell">
                  <span>{m.label}</span>
                  <strong style={m.accent ? { color: m.accent } : undefined}>{m.value}</strong>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Pinned Observation Inspector Strip */}
      {pinnedRow && pinnedRowIndex !== null && (
        <div className="pinned-inspector">
          <div className="pinned-inspector-head">
            <div>
              <span className="eyebrow">PINNED 3D OBSERVATION</span>
              <strong>Record #{pinnedRowIndex + 1} Full Schema Values</strong>
            </div>
            <button type="button" className="cam-btn" onClick={() => setPinnedRowIndex(null)}>
              Unpin ×
            </button>
          </div>
          <div className="pinned-fields">
            {Object.entries(pinnedRow).map(([key, val]) => (
              <div key={key} className="pinned-field-chip">
                <span>{key}</span>
                <strong>{val === null || val === undefined || val === "" ? "—" : String(val)}</strong>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
