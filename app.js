const DATA_URL = "./data/east_asia.json";

const svg = document.getElementById("timeline-svg");
const svgWrap = document.querySelector(".svg-wrap");
const axesOverlay = document.getElementById("axes-overlay");
const axesLayer = document.getElementById("axes-layer");
const gridLayer = document.getElementById("grid-layer");
const boxesLayer = document.getElementById("boxes-layer");
const selectionOutline = document.getElementById("selection-outline");
const dimOverlay = document.getElementById("dim-overlay");
const spotlightHole = document.getElementById("spotlight-hole");
const spotlightMaskBg = document.getElementById("spotlight-mask-bg");
const canvasBg = document.getElementById("canvas-bg");

const panelTitle = document.getElementById("panel-title");
const panelYears = document.getElementById("panel-years");
const panelSummary = document.getElementById("panel-summary");
const panelError = document.getElementById("panel-error");
const panelFigure = document.getElementById("panel-figure");
const panelImage = document.getElementById("panel-image");
const panelLink = document.getElementById("panel-link");
const infoPopup = document.getElementById("info-popup");
const popupClose = document.getElementById("popup-close");
const settingsButton = document.getElementById("settings-button");
const settingsPopover = document.getElementById("settings-popover");
const settingWheelZoom = document.getElementById("setting-wheel-zoom");
const settingInvertWheel = document.getElementById("setting-invert-wheel");
const settingLockZoomPopup = document.getElementById("setting-lock-zoom-popup");
const settingWheelSpeed = document.getElementById("setting-wheel-speed");
const settingWheelSpeedValue = document.getElementById("setting-wheel-speed-value");

const SETTINGS_STORAGE_KEY = "timelineSettings.v1";
const DEFAULT_SETTINGS = {
  wheelZoomEnabled: true,
  invertWheelDirection: false,
  lockZoomOnPopup: true,
  wheelZoomStep: 8
};
const AXES_TOP_STRIP = 30;
const AXES_LEFT_STRIP = 96;

const state = {
  data: null,
  features: [],
  currentSelection: null,
  isPanning: false,
  pointerId: null,
  lastPointerSvgPoint: null,
  worldBounds: { x: 0, y: 0, width: 5200, height: 650 },
  viewBox: { x: 0, y: 0, width: 5200, height: 650 },
  initialViewBox: { x: 0, y: 0, width: 5200, height: 650 },
  timeline: { yearMin: -3000, yearMax: 2000, xMin: 0, xMax: 5200 },
  wikiRequestId: 0,
  settings: { ...DEFAULT_SETTINGS },
  layerAnchors: []
};

const SVGN = "http://www.w3.org/2000/svg";

init().catch((err) => {
  showPopup();
  panelTitle.textContent = "Timeline failed to load";
  panelYears.textContent = "Data source could not be initialized.";
  panelSummary.textContent = "";
  panelError.hidden = false;
  panelError.textContent = err instanceof Error ? err.message : "Unknown error";
  panelLink.hidden = true;
  infoPopup.style.left = "0.75rem";
  infoPopup.style.top = "0.75rem";
});

async function init() {
  initializeSettings();
  const response = await fetch(DATA_URL, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Failed to load ${DATA_URL} (${response.status})`);
  }

  const data = await response.json();
  validateDataShape(data);

  state.data = data;
  state.features = [...data.features].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));

  computeWorldAndTimelineBounds();
  setViewBox(state.worldBounds);
  syncCanvasRects();
  syncAxesOverlaySize();
  renderGrid();
  renderBoxes();
  bindEvents();
}

function validateDataShape(data) {
  if (!data || typeof data !== "object") {
    throw new Error("Timeline JSON must be an object.");
  }
  if (!Array.isArray(data.features)) {
    throw new Error("Timeline JSON must contain a features array.");
  }
}

function computeWorldAndTimelineBounds() {
  const yearMin = Number(state.data.meta?.yearMin ?? -3000);
  const yearMax = Number(state.data.meta?.yearMax ?? 2000);

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const feature of state.features) {
    const g = feature.geometry;
    if (!g) {
      continue;
    }
    minX = Math.min(minX, g.x);
    minY = Math.min(minY, g.y);
    maxX = Math.max(maxX, g.x + g.w);
    maxY = Math.max(maxY, g.y + g.h);
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 5200;
    maxY = 650;
  }

  const padX = 220;
  const padTop = 120;
  const padBottom = 150;

  const bounds = {
    x: minX - padX,
    y: Math.max(0, minY - padTop),
    width: (maxX - minX) + padX * 2,
    height: (maxY - minY) + padTop + padBottom
  };

  state.worldBounds = bounds;
  state.initialViewBox = { ...bounds };
  state.timeline = {
    yearMin,
    yearMax,
    xMin: minX,
    xMax: maxX
  };
  state.layerAnchors = buildLayerAnchors();
}

function buildLayerAnchors() {
  const byLayer = new Map();
  for (const feature of state.features) {
    const layer = String(feature.layer ?? "timeline");
    const centerY = feature.geometry.y + (feature.geometry.h / 2);
    const current = byLayer.get(layer) ?? { total: 0, count: 0 };
    current.total += centerY;
    current.count += 1;
    byLayer.set(layer, current);
  }

  return [...byLayer.entries()]
    .map(([layer, info]) => ({
      layer,
      y: info.total / Math.max(1, info.count)
    }))
    .sort((a, b) => a.y - b.y);
}

function setViewBox(box) {
  const clamped = clampViewBox(box);
  state.viewBox = clamped;
  svg.setAttribute("viewBox", `${clamped.x} ${clamped.y} ${clamped.width} ${clamped.height}`);
}

function clampViewBox(view) {
  const minZoomFactor = 0.15;
  const maxZoomFactor = 2.5;

  const maxWidth = state.initialViewBox.width * maxZoomFactor;
  const minWidth = state.initialViewBox.width * minZoomFactor;

  const aspect = state.initialViewBox.height / state.initialViewBox.width;

  const width = clamp(view.width, minWidth, maxWidth);
  const height = width * aspect;

  const minX = state.worldBounds.x - (state.worldBounds.width * 0.1);
  const maxX = state.worldBounds.x + state.worldBounds.width - width + (state.worldBounds.width * 0.1);
  const minY = state.worldBounds.y - (state.worldBounds.height * 0.16);
  const maxY = state.worldBounds.y + state.worldBounds.height - height + (state.worldBounds.height * 0.16);

  return {
    x: clamp(view.x, minX, Math.max(minX, maxX)),
    y: clamp(view.y, minY, Math.max(minY, maxY)),
    width,
    height
  };
}

function syncCanvasRects() {
  const { x, y, width, height } = state.worldBounds;

  canvasBg.setAttribute("x", String(x));
  canvasBg.setAttribute("y", String(y));
  canvasBg.setAttribute("width", String(width));
  canvasBg.setAttribute("height", String(height));

  spotlightMaskBg.setAttribute("x", String(x));
  spotlightMaskBg.setAttribute("y", String(y));
  spotlightMaskBg.setAttribute("width", String(width));
  spotlightMaskBg.setAttribute("height", String(height));

  dimOverlay.setAttribute("x", String(x));
  dimOverlay.setAttribute("y", String(y));
  dimOverlay.setAttribute("width", String(width));
  dimOverlay.setAttribute("height", String(height));
}

function syncAxesOverlaySize() {
  const rect = svgWrap.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect.width));
  const height = Math.max(1, Math.round(rect.height));
  axesOverlay.setAttribute("viewBox", `0 0 ${width} ${height}`);
}

function renderBoxes() {
  const fragment = document.createDocumentFragment();

  for (const feature of state.features) {
    const { geometry, style, id, label } = feature;
    const rect = document.createElementNS(SVGN, "rect");
    rect.setAttribute("x", String(geometry.x));
    rect.setAttribute("y", String(geometry.y));
    rect.setAttribute("width", String(geometry.w));
    rect.setAttribute("height", String(geometry.h));
    rect.setAttribute("fill", style?.fill ?? "#64748b");
    rect.setAttribute("fill-opacity", String(style?.opacity ?? 1));
    rect.setAttribute("class", "timeline-box");
    rect.setAttribute("rx", "8");
    rect.setAttribute("ry", "8");
    rect.setAttribute("data-feature-id", id);
    rect.setAttribute("role", "button");
    rect.setAttribute("tabindex", "0");
    rect.setAttribute("aria-label", `${label}: ${formatYear(feature.time.start)} to ${formatYear(feature.time.end)}`);

    rect.addEventListener("click", () => selectFeature(feature));
    rect.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectFeature(feature);
      }
    });

    fragment.appendChild(rect);

    const labelText = document.createElementNS(SVGN, "text");
    const firstWord = (String(label ?? "").trim().split(/\s+/)[0] || "").toUpperCase();
    const approxCharWidth = 0.62;
    const widthDrivenSize = firstWord.length > 0
      ? ((geometry.w - 12) / (firstWord.length * approxCharWidth))
      : geometry.h;
    const heightDrivenSize = geometry.h * 0.74;
    const fontSize = clamp(Math.floor(Math.min(widthDrivenSize, heightDrivenSize)), 12, 64);
    labelText.setAttribute("x", String(geometry.x + (geometry.w / 2)));
    labelText.setAttribute("y", String(geometry.y + (geometry.h / 2)));
    labelText.setAttribute("class", "timeline-box-label");
    labelText.setAttribute("text-anchor", "middle");
    labelText.setAttribute("dominant-baseline", "middle");
    labelText.setAttribute("font-size", String(fontSize));
    labelText.textContent = firstWord;
    fragment.appendChild(labelText);
  }

  boxesLayer.replaceChildren(fragment);
}

function bindEvents() {
  svg.addEventListener("wheel", onWheelZoom, { passive: false });
  svg.addEventListener("pointerdown", onPointerDown);
  svg.addEventListener("pointermove", onPointerMove);
  svg.addEventListener("pointerup", onPointerEnd);
  svg.addEventListener("pointercancel", onPointerEnd);
  svg.addEventListener("dblclick", onDoubleClickReset);
  window.addEventListener("resize", () => {
    syncAxesOverlaySize();
    renderGrid();
    if (state.currentSelection) {
      positionPopup(state.currentSelection);
    }
  });
  popupClose.addEventListener("click", clearSelection);
  settingsButton.addEventListener("click", onSettingsToggle);
  document.addEventListener("pointerdown", onDocumentPointerDown);
  settingWheelZoom.addEventListener("change", onSettingsInputChange);
  settingInvertWheel.addEventListener("change", onSettingsInputChange);
  settingLockZoomPopup.addEventListener("change", onSettingsInputChange);
  settingWheelSpeed.addEventListener("input", onSettingsInputChange);
  settingWheelSpeed.addEventListener("change", onSettingsInputChange);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !settingsPopover.classList.contains("is-hidden")) {
      closeSettingsPopover();
      return;
    }
    if (event.key.toLowerCase() === "r") {
      resetView();
    }
    if (event.key === "Escape") {
      clearSelection();
    }
  });
}

function onDoubleClickReset(event) {
  if (isZoomLocked()) {
    return;
  }
  event.preventDefault();
  resetView();
}

function resetView() {
  if (isZoomLocked()) {
    return;
  }
  setViewBox({ ...state.initialViewBox });
  renderGrid();
  if (state.currentSelection) {
    positionPopup(state.currentSelection);
  }
}

function onPointerDown(event) {
  if (event.button !== 0) {
    return;
  }
  if (event.target instanceof Element && event.target.classList.contains("timeline-box")) {
    return;
  }

  state.isPanning = true;
  state.pointerId = event.pointerId;
  state.lastPointerSvgPoint = clientToSvgPoint(event.clientX, event.clientY);
  svg.classList.add("is-panning");
  svg.setPointerCapture(event.pointerId);
}

function onPointerMove(event) {
  if (!state.isPanning || state.pointerId !== event.pointerId || !state.lastPointerSvgPoint) {
    return;
  }

  const current = clientToSvgPoint(event.clientX, event.clientY);
  const dx = current.x - state.lastPointerSvgPoint.x;
  const dy = current.y - state.lastPointerSvgPoint.y;

  setViewBox({
    x: state.viewBox.x - dx,
    y: state.viewBox.y - dy,
    width: state.viewBox.width,
    height: state.viewBox.height
  });

  state.lastPointerSvgPoint = current;
  renderGrid();
  if (state.currentSelection) {
    positionPopup(state.currentSelection);
  }
}

function onPointerEnd(event) {
  if (state.pointerId !== event.pointerId) {
    return;
  }

  state.isPanning = false;
  state.pointerId = null;
  state.lastPointerSvgPoint = null;
  svg.classList.remove("is-panning");

  if (svg.hasPointerCapture(event.pointerId)) {
    svg.releasePointerCapture(event.pointerId);
  }
}

function onWheelZoom(event) {
  event.preventDefault();

  if (!state.settings.wheelZoomEnabled || isZoomLocked()) {
    return;
  }

  const point = clientToSvgPoint(event.clientX, event.clientY);
  const wheelDirection = event.deltaY > 0 ? 1 : -1;
  const direction = state.settings.invertWheelDirection ? -wheelDirection : wheelDirection;
  const zoomStep = clamp(state.settings.wheelZoomStep / 100, 0.04, 0.24);
  const zoomScale = direction > 0 ? (1 + zoomStep) : (1 - zoomStep);

  const nextWidth = state.viewBox.width * zoomScale;
  const nextHeight = state.viewBox.height * zoomScale;

  const relX = (point.x - state.viewBox.x) / state.viewBox.width;
  const relY = (point.y - state.viewBox.y) / state.viewBox.height;

  const nextX = point.x - relX * nextWidth;
  const nextY = point.y - relY * nextHeight;

  setViewBox({ x: nextX, y: nextY, width: nextWidth, height: nextHeight });
  renderGrid();
  if (state.currentSelection) {
    positionPopup(state.currentSelection);
  }
}

function clientToSvgPoint(clientX, clientY) {
  const point = svg.createSVGPoint();
  point.x = clientX;
  point.y = clientY;

  const ctm = svg.getScreenCTM();
  if (!ctm) {
    return { x: clientX, y: clientY };
  }

  const converted = point.matrixTransform(ctm.inverse());
  return { x: converted.x, y: converted.y };
}

function renderGrid() {
  gridLayer.replaceChildren();

  const viewport = axesOverlay.viewBox.baseVal;
  const viewportWidth = viewport.width;
  const viewportHeight = viewport.height;
  if (viewportWidth <= 1 || viewportHeight <= 1) {
    return;
  }

  const frag = document.createDocumentFragment();

  const leftStrip = document.createElementNS(SVGN, "rect");
  leftStrip.setAttribute("x", "0");
  leftStrip.setAttribute("y", "0");
  leftStrip.setAttribute("width", String(AXES_LEFT_STRIP));
  leftStrip.setAttribute("height", String(viewportHeight));
  leftStrip.setAttribute("class", "axes-strip");
  frag.appendChild(leftStrip);

  const topStrip = document.createElementNS(SVGN, "rect");
  topStrip.setAttribute("x", "0");
  topStrip.setAttribute("y", "0");
  topStrip.setAttribute("width", String(viewportWidth));
  topStrip.setAttribute("height", String(AXES_TOP_STRIP));
  topStrip.setAttribute("class", "axes-strip");
  frag.appendChild(topStrip);

  const borderX = makeLine(0, AXES_TOP_STRIP, viewportWidth, AXES_TOP_STRIP, "axes-border");
  const borderY = makeLine(AXES_LEFT_STRIP, 0, AXES_LEFT_STRIP, viewportHeight, "axes-border");
  frag.appendChild(borderX);
  frag.appendChild(borderY);

  const startYear = xToYear(state.viewBox.x);
  const endYear = xToYear(state.viewBox.x + state.viewBox.width);
  const visibleYearSpan = Math.max(1, Math.abs(endYear - startYear));
  const pxPerYear = (viewportWidth - AXES_LEFT_STRIP) / visibleYearSpan;
  const majorStep = chooseNiceStep(130 / Math.max(pxPerYear, 0.01));
  const minorStep = majorStep / 2;

  const yearFrom = Math.min(startYear, endYear);
  const yearTo = Math.max(startYear, endYear);

  const minorStart = Math.ceil(yearFrom / minorStep) * minorStep;
  for (let year = minorStart; year <= yearTo; year += minorStep) {
    if (Math.abs(year % majorStep) < 0.0001) {
      continue;
    }
    const sx = worldToScreenX(yearToX(year), viewportWidth);
    if (sx < AXES_LEFT_STRIP || sx > viewportWidth) {
      continue;
    }
    frag.appendChild(makeLine(sx, AXES_TOP_STRIP, sx, viewportHeight, "axes-rule minor"));
  }

  const majorStart = Math.ceil(yearFrom / majorStep) * majorStep;
  for (let year = majorStart; year <= yearTo; year += majorStep) {
    const sx = worldToScreenX(yearToX(year), viewportWidth);
    if (sx < AXES_LEFT_STRIP || sx > viewportWidth) {
      continue;
    }
    frag.appendChild(makeLine(sx, AXES_TOP_STRIP, sx, viewportHeight, "axes-rule major"));

    const label = document.createElementNS(SVGN, "text");
    label.setAttribute("x", String(sx + 3));
    label.setAttribute("y", "19");
    label.setAttribute("class", "axes-label");
    label.textContent = formatYear(year);
    frag.appendChild(label);
  }

  const rowStepWorld = chooseNiceStep(state.viewBox.height / 8);
  const rowStart = Math.ceil(state.viewBox.y / rowStepWorld) * rowStepWorld;
  for (let y = rowStart; y <= state.viewBox.y + state.viewBox.height; y += rowStepWorld) {
    const sy = worldToScreenY(y, viewportHeight);
    if (sy < AXES_TOP_STRIP || sy > viewportHeight) {
      continue;
    }
    frag.appendChild(makeLine(AXES_LEFT_STRIP, sy, viewportWidth, sy, "axes-rule minor"));
  }

  for (const anchor of state.layerAnchors) {
    const sy = worldToScreenY(anchor.y, viewportHeight);
    if (sy < AXES_TOP_STRIP + 8 || sy > viewportHeight - 4) {
      continue;
    }
    const layerLabel = document.createElementNS(SVGN, "text");
    layerLabel.setAttribute("x", "8");
    layerLabel.setAttribute("y", String(sy + 3));
    layerLabel.setAttribute("class", "axes-label layer");
    layerLabel.textContent = anchor.layer.replaceAll("_", " ").toUpperCase();
    frag.appendChild(layerLabel);
  }

  axesLayer.replaceChildren(frag);
}

function makeLine(x1, y1, x2, y2, className) {
  const line = document.createElementNS(SVGN, "line");
  line.setAttribute("x1", String(x1));
  line.setAttribute("y1", String(y1));
  line.setAttribute("x2", String(x2));
  line.setAttribute("y2", String(y2));
  line.setAttribute("class", className);
  return line;
}

function chooseNiceStep(rawStep) {
  const pow10 = 10 ** Math.floor(Math.log10(Math.max(rawStep, 1)));
  const unit = rawStep / pow10;

  let nice;
  if (unit <= 1) {
    nice = 1;
  } else if (unit <= 2) {
    nice = 2;
  } else if (unit <= 5) {
    nice = 5;
  } else {
    nice = 10;
  }

  return nice * pow10;
}

function yearToX(year) {
  const { yearMin, yearMax, xMin, xMax } = state.timeline;
  const ratio = (year - yearMin) / Math.max(1, yearMax - yearMin);
  return xMin + ratio * (xMax - xMin);
}

function xToYear(x) {
  const { yearMin, yearMax, xMin, xMax } = state.timeline;
  const ratio = (x - xMin) / Math.max(1, (xMax - xMin));
  return yearMin + ratio * (yearMax - yearMin);
}

function worldToScreenX(worldX, viewportWidth) {
  return ((worldX - state.viewBox.x) / state.viewBox.width) * viewportWidth;
}

function worldToScreenY(worldY, viewportHeight) {
  return ((worldY - state.viewBox.y) / state.viewBox.height) * viewportHeight;
}

function selectFeature(feature) {
  state.currentSelection = feature;

  const { x, y, w, h } = feature.geometry;
  selectionOutline.setAttribute("x", String(x - 3));
  selectionOutline.setAttribute("y", String(y - 3));
  selectionOutline.setAttribute("width", String(w + 6));
  selectionOutline.setAttribute("height", String(h + 6));
  selectionOutline.setAttribute("rx", "10");

  spotlightHole.setAttribute("x", String(x - 2));
  spotlightHole.setAttribute("y", String(y - 2));
  spotlightHole.setAttribute("width", String(w + 4));
  spotlightHole.setAttribute("height", String(h + 4));
  spotlightHole.setAttribute("rx", "10");
  dimOverlay.classList.add("is-active");
  showPopup();
  positionPopup(feature);

  updatePanelForFeature(feature);
}

function clearSelection() {
  state.wikiRequestId += 1;
  state.currentSelection = null;
  selectionOutline.setAttribute("width", "0");
  selectionOutline.setAttribute("height", "0");
  spotlightHole.setAttribute("width", "0");
  spotlightHole.setAttribute("height", "0");
  dimOverlay.classList.remove("is-active");
  hidePopup();

  panelTitle.textContent = "Select a period";
  panelYears.textContent = "Click a timeline box to inspect details.";
  panelSummary.textContent = "The popup will show metadata from JSON plus a Wikipedia summary and thumbnail.";
  panelError.hidden = true;
  panelError.textContent = "";
  panelFigure.classList.add("is-hidden");
  panelImage.src = "";
  panelImage.alt = "";
  panelLink.href = "#";
  panelLink.hidden = true;
}

function showPopup() {
  infoPopup.classList.remove("is-hidden");
}

function hidePopup() {
  infoPopup.classList.add("is-hidden");
}

function initializeSettings() {
  state.settings = loadSettings();
  applySettingsToUI();
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_SETTINGS };
    }
    const parsed = JSON.parse(raw);
    return {
      wheelZoomEnabled: Boolean(parsed.wheelZoomEnabled ?? DEFAULT_SETTINGS.wheelZoomEnabled),
      invertWheelDirection: Boolean(parsed.invertWheelDirection ?? DEFAULT_SETTINGS.invertWheelDirection),
      lockZoomOnPopup: Boolean(parsed.lockZoomOnPopup ?? DEFAULT_SETTINGS.lockZoomOnPopup),
      wheelZoomStep: clamp(
        Number(parsed.wheelZoomStep ?? DEFAULT_SETTINGS.wheelZoomStep),
        4,
        24
      )
    };
  } catch (_error) {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(state.settings));
  } catch (_error) {
    // Ignore storage errors silently (e.g. private browsing quotas).
  }
}

function applySettingsToUI() {
  settingWheelZoom.checked = state.settings.wheelZoomEnabled;
  settingInvertWheel.checked = state.settings.invertWheelDirection;
  settingLockZoomPopup.checked = state.settings.lockZoomOnPopup;
  settingWheelSpeed.value = String(state.settings.wheelZoomStep);
  settingWheelSpeedValue.textContent = `${state.settings.wheelZoomStep}%`;
  const wheelControlsDisabled = !state.settings.wheelZoomEnabled;
  settingInvertWheel.disabled = wheelControlsDisabled;
  settingWheelSpeed.disabled = wheelControlsDisabled;
  settingWheelSpeedValue.style.opacity = wheelControlsDisabled ? "0.55" : "1";
}

function onSettingsInputChange() {
  state.settings.wheelZoomEnabled = settingWheelZoom.checked;
  state.settings.invertWheelDirection = settingInvertWheel.checked;
  state.settings.lockZoomOnPopup = settingLockZoomPopup.checked;
  state.settings.wheelZoomStep = clamp(Number(settingWheelSpeed.value), 4, 24);
  applySettingsToUI();
  saveSettings();
}

function onSettingsToggle() {
  const isOpen = !settingsPopover.classList.contains("is-hidden");
  if (isOpen) {
    closeSettingsPopover();
  } else {
    openSettingsPopover();
  }
}

function openSettingsPopover() {
  settingsPopover.classList.remove("is-hidden");
  settingsButton.setAttribute("aria-expanded", "true");
}

function closeSettingsPopover() {
  settingsPopover.classList.add("is-hidden");
  settingsButton.setAttribute("aria-expanded", "false");
}

function onDocumentPointerDown(event) {
  const target = event.target;
  if (!(target instanceof Node)) {
    return;
  }
  if (!settingsPopover.classList.contains("is-hidden")) {
    if (!settingsPopover.contains(target) && !settingsButton.contains(target)) {
      closeSettingsPopover();
    }
  }
}

function isZoomLocked() {
  return state.settings.lockZoomOnPopup && Boolean(state.currentSelection);
}

function positionPopup(feature) {
  if (infoPopup.classList.contains("is-hidden")) {
    return;
  }

  const wrapRect = svgWrap.getBoundingClientRect();
  const scaleX = wrapRect.width / state.viewBox.width;
  const scaleY = wrapRect.height / state.viewBox.height;
  const boxTopY = feature.geometry.y;

  const anchorRightPx = (feature.geometry.x + feature.geometry.w - state.viewBox.x) * scaleX;
  const anchorLeftPx = (feature.geometry.x - state.viewBox.x) * scaleX;
  const anchorTopPx = (boxTopY - state.viewBox.y) * scaleY;
  const anchorCenterYPx = (boxTopY + feature.geometry.h / 2 - state.viewBox.y) * scaleY;

  const popupWidth = infoPopup.offsetWidth || 320;
  const popupHeight = infoPopup.offsetHeight || 220;
  const gap = 14;
  const pad = 10;

  const fitsRight = anchorRightPx + gap + popupWidth <= wrapRect.width - pad;
  const left = fitsRight
    ? anchorRightPx + gap
    : anchorLeftPx - popupWidth - gap;

  let top = anchorTopPx;
  if (top + popupHeight > wrapRect.height - pad) {
    top = anchorCenterYPx - popupHeight / 2;
  }

  const clampedLeft = clamp(left, pad, wrapRect.width - popupWidth - pad);
  const clampedTop = clamp(top, pad, wrapRect.height - popupHeight - pad);

  infoPopup.style.left = `${clampedLeft}px`;
  infoPopup.style.top = `${clampedTop}px`;
}

async function updatePanelForFeature(feature) {
  const requestId = ++state.wikiRequestId;
  panelTitle.textContent = feature.label;
  panelYears.textContent = `${formatYear(feature.time.start)} to ${formatYear(feature.time.end)}`;
  panelSummary.textContent = "Loading Wikipedia summary...";
  panelError.hidden = true;
  panelError.textContent = "";
  panelFigure.classList.add("is-hidden");
  panelLink.hidden = true;

  const wiki = feature.wiki;
  if (!wiki?.title || !wiki?.lang) {
    panelSummary.textContent = "Wikipedia metadata is unavailable for this period.";
    panelImage.src = "";
    panelImage.alt = "";
    return;
  }

  const url = `https://${wiki.lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wiki.title)}`;

  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json"
      }
    });

    if (!response.ok) {
      throw new Error(`Wikipedia request failed (${response.status})`);
    }

    const summary = await response.json();
    if (requestId !== state.wikiRequestId) {
      return;
    }

    panelSummary.textContent = summary.extract || "No summary text available.";

    if (summary.thumbnail?.source) {
      panelImage.src = summary.thumbnail.source;
      panelImage.alt = summary.title ? `Thumbnail for ${summary.title}` : `Thumbnail for ${feature.label}`;
      panelFigure.classList.remove("is-hidden");
    } else {
      panelFigure.classList.add("is-hidden");
      panelImage.src = "";
      panelImage.alt = "";
    }

    const pageUrl = summary.content_urls?.desktop?.page;
    if (pageUrl) {
      panelLink.href = pageUrl;
      panelLink.hidden = false;
    }
  } catch (error) {
    if (requestId !== state.wikiRequestId) {
      return;
    }
    panelSummary.textContent = "Unable to load Wikipedia summary.";
    panelError.hidden = false;
    panelError.textContent = error instanceof Error ? error.message : "Unexpected error";
  }
}

function formatYear(year) {
  if (year < 0) {
    return `${Math.abs(year)} BCE`;
  }
  if (year === 0) {
    return "0";
  }
  return `${year} CE`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
