const DATA_URL = "./data/east_asia.json";

const svg = document.getElementById("timeline-svg");
const svgWrap = document.querySelector(".svg-wrap");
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
  wikiRequestId: 0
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
    renderGrid();
    if (state.currentSelection) {
      positionPopup(state.currentSelection);
    }
  });
  popupClose.addEventListener("click", clearSelection);

  document.addEventListener("keydown", (event) => {
    if (event.key.toLowerCase() === "r") {
      resetView();
    }
    if (event.key === "Escape") {
      clearSelection();
    }
  });
}

function onDoubleClickReset(event) {
  if (state.currentSelection) {
    return;
  }
  event.preventDefault();
  resetView();
}

function resetView() {
  if (state.currentSelection) {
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
  if (state.currentSelection) {
    return;
  }
  event.preventDefault();

  const point = clientToSvgPoint(event.clientX, event.clientY);
  const zoomScale = event.deltaY > 0 ? 1.08 : 0.92;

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
  const frag = document.createDocumentFragment();
  const { yearMin, yearMax } = state.timeline;
  const axisY = state.worldBounds.y + 68;
  const y1 = axisY;
  const y2 = state.worldBounds.y + state.worldBounds.height - 24;

  const pxPerYear = state.viewBox.width / Math.max(1, (yearMax - yearMin));
  const targetPx = 120;
  const rawStep = targetPx / pxPerYear;
  const majorStep = chooseNiceStep(rawStep);
  const minorStep = majorStep / 2;

  const minorStart = Math.ceil(yearMin / minorStep) * minorStep;
  for (let year = minorStart; year <= yearMax; year += minorStep) {
    if (Math.abs(year % majorStep) < 0.0001) {
      continue;
    }
    const x = yearToX(year);
    const line = makeLine(x, y1, x, y2, "year-line minor");
    frag.appendChild(line);
  }

  const majorStart = Math.ceil(yearMin / majorStep) * majorStep;
  for (let year = majorStart; year <= yearMax; year += majorStep) {
    const x = yearToX(year);
    const line = makeLine(x, y1, x, y2, "year-line major");
    frag.appendChild(line);

    const label = document.createElementNS(SVGN, "text");
    label.setAttribute("x", String(x + 8));
    label.setAttribute("y", String(axisY - 14));
    label.setAttribute("class", "year-label");
    label.textContent = formatYear(year);
    frag.appendChild(label);
  }

  const axisLine = makeLine(
    state.worldBounds.x,
    axisY,
    state.worldBounds.x + state.worldBounds.width,
    axisY,
    "axis-line"
  );
  frag.appendChild(axisLine);

  gridLayer.replaceChildren(frag);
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
