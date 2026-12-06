import { useEffect, useRef, useState, useCallback } from "react";
import { useCanvas } from "../context/useCanvas";
import { useTheme } from "../context/useTheme";
import { TOOLS, ZOOM_CONFIG } from "../utils/constants";
import { getCanvasCoordinates } from "../utils/coordinates";
import { createId } from "../utils/id";
import { getPinchSnapshot, getPinchViewport } from "../utils/viewport";
import { navigateHistory } from "../utils/history";
import {
  renderElement,
  renderSelectionBox,
  renderMemberOutline,
  getElementBounds,
  getResizeHandles,
} from "../utils/drawing";
import {
  getElementsInRect,
  getGroupElement,
  moveElements,
  resizeBox,
  rotateElements,
  scaleElements,
  toggleId,
} from "../utils/selection";
import { Check, X } from "lucide-react";
const ERASER_CURSOR = `url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="7" fill="none" stroke="%2364748b" stroke-width="1.5"/></svg>') 10 10, crosshair`;
function getToolCursor(tool, actionState) {
  if (actionState === "panning") return "grabbing";
  if (actionState === "moving") return "move";
  if (actionState === "rotating") return "grabbing";
  if (actionState === "resizing") return "";
  switch (tool) {
    case TOOLS.PAN:
      return "grab";
    case TOOLS.ERASER:
      return ERASER_CURSOR;
    case TOOLS.SELECT:
      return "default";
    case TOOLS.PENCIL:
    case TOOLS.RECTANGLE:
    case TOOLS.CIRCLE:
    case TOOLS.LINE:
    case TOOLS.ARROW:
    case TOOLS.TEXT:
    case TOOLS.STICKY:
      return "crosshair";
    default:
      return "default";
  }
}
function WhiteBoard() {
  const {
    activeTool,
    setActiveTool,
    strokeColor,
    strokeWidth,
    zoom,
    setZoom,
    panOffset,
    setPanOffset,
    elements,
    setElements,
    history,
    historyStep,
    setHistoryStep,
    commitElements: commitToHistory,
    selectedId,
    setSelectedId,
    selectedIds,
    setSelectedIds,
    canvasRef,
  } = useCanvas();
  const { theme } = useTheme();
  const [marquee, setMarquee] = useState(null);
  const marqueeBaseRef = useRef([]);
  const groupDragRef = useRef(null);
  // The single selected element, or a stand-in box around a multi-selection
  const activeSelection =
    selectedIds.length === 1
      ? (elements.find((el) => el.id === selectedIds[0]) ?? null)
      : selectedIds.length > 1
        ? getGroupElement(elements, selectedIds)
        : null;
  const isGroup = selectedIds.length > 1;
  const [actionState, setActionState] = useState("none"); // "drawing" | "moving" | "rotating" | "resizing" | "panning"
  const [resizeHandle, setResizeHandle] = useState(null);
  const [currentElement, setCurrentElement] = useState(null);
  const [editingElement, setEditingElement] = useState(null);
  const [cursorState, setCursorState] = useState(() => ({
    activeTool,
    actionState,
    cursor: getToolCursor(activeTool, actionState),
  }));
  if (
    cursorState.activeTool !== activeTool ||
    cursorState.actionState !== actionState
  ) {
    setCursorState({
      activeTool,
      actionState,
      cursor: getToolCursor(activeTool, actionState),
    });
  }
  const canvasCursor = cursorState.cursor;
  const setCanvasCursor = (cursor) =>
    setCursorState({ activeTool, actionState, cursor });
  const dragStartRef = useRef({ x: 0, y: 0 });
  const initialElementRef = useRef(null);
  const panStartRef = useRef({ x: 0, y: 0 });
  const textareaRef = useRef(null);
  const openTimeRef = useRef(0);
  const pointersRef = useRef(new Map());
  const pinchRef = useRef(null);
  // Focus textarea when editing starts
  useEffect(() => {
    if (editingElement && textareaRef.current) {
      openTimeRef.current = Date.now();
      const timer = setTimeout(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
        }
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [editingElement]);
  // Main canvas redraw loop
  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(
      dpr * zoom,
      0,
      0,
      dpr * zoom,
      panOffset.x * dpr,
      panOffset.y * dpr,
    );
    // 1. Draw committed elements
    elements.forEach((element) => {
      if (editingElement && editingElement.id === element.id) {
        if (element.type === TOOLS.STICKY) {
          renderElement(ctx, { ...element, text: "" }, theme);
        }
        return;
      }
      renderElement(ctx, element, theme);
    });
    // 2. Draw active shape preview
    if (currentElement) {
      renderElement(ctx, currentElement, theme);
    }
    // 3. Draw selection box & resize/rotation handles
    if (
      selectedIds.length > 0 &&
      activeTool === TOOLS.SELECT &&
      !editingElement
    ) {
      if (selectedIds.length === 1) {
        const selected = elements.find((el) => el.id === selectedIds[0]);
        if (selected) renderSelectionBox(ctx, selected);
      } else {
        const members = new Set(selectedIds);
        elements.forEach((el) => {
          if (members.has(el.id)) renderMemberOutline(ctx, el);
        });
        const group = getGroupElement(elements, selectedIds);
        if (group) renderSelectionBox(ctx, group);
      }
    }
    // 4. Draw marquee
    if (marquee) {
      ctx.save();
      ctx.fillStyle = "rgba(99, 102, 241, 0.12)";
      ctx.strokeStyle = "#6366f1";
      ctx.lineWidth = 1 / zoom;
      ctx.setLineDash([4 / zoom, 4 / zoom]);
      const mx = Math.min(marquee.x1, marquee.x2);
      const my = Math.min(marquee.y1, marquee.y2);
      const mw = Math.abs(marquee.x2 - marquee.x1);
      const mh = Math.abs(marquee.y2 - marquee.y1);
      ctx.fillRect(mx, my, mw, mh);
      ctx.strokeRect(mx, my, mw, mh);
      ctx.restore();
    }
  }, [
    canvasRef,
    elements,
    currentElement,
    selectedIds,
    marquee,
    activeTool,
    zoom,
    panOffset,
    editingElement,
    theme,
  ]);
  // Canvas resize and retina DPI sync
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handleResize = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = window.innerWidth;
      const height = window.innerHeight;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      redrawCanvas();
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [canvasRef, redrawCanvas]);
  useEffect(() => {
    redrawCanvas();
  }, [redrawCanvas]);
  // Global Keyboard Shortcuts (Tool switching, undo/redo, delete)
  useEffect(() => {
    const handleKeyDown = (e) => {
      const tag = e.target.tagName.toLowerCase();
      if (tag === "input" || tag === "textarea" || editingElement) {
        return;
      }
      if (e.target.closest?.('[role="dialog"]')) return;
      if (e.key === "Escape") {
        setSelectedId(null);
        return;
      }
      const key = e.key.toLowerCase();
      const isCtrlOrCmd = e.ctrlKey || e.metaKey;
      if (isCtrlOrCmd && (key === "z" || key === "y")) {
        e.preventDefault();
        const direction = key === "y" || e.shiftKey ? "redo" : "undo";
        const next = navigateHistory(history, historyStep, direction);
        if (next) {
          setHistoryStep(next.historyStep);
          setElements(next.elements);
          setSelectedId(null);
        }
        return;
      }
      if (isCtrlOrCmd && key === "a") {
        e.preventDefault();
        setActiveTool(TOOLS.SELECT);
        setSelectedIds(elements.map((el) => el.id));
        return;
      }
      if (isCtrlOrCmd) return;
      if ((e.key === "Delete" || e.key === "Backspace") && selectedIds.length) {
        e.preventDefault();
        const doomed = new Set(selectedIds);
        commitToHistory(elements.filter((el) => !doomed.has(el.id)));
        setSelectedId(null);
        return;
      }
      switch (key) {
        case "v":
        case "1":
          setActiveTool(TOOLS.SELECT);
          break;
        case "h":
          setActiveTool(TOOLS.PAN);
          break;
        case "r":
        case "2":
          setActiveTool(TOOLS.RECTANGLE);
          setSelectedId(null);
          break;
        case "c":
        case "3":
          setActiveTool(TOOLS.CIRCLE);
          setSelectedId(null);
          break;
        case "a":
        case "4":
          setActiveTool(TOOLS.ARROW);
          setSelectedId(null);
          break;
        case "l":
        case "5":
          setActiveTool(TOOLS.LINE);
          setSelectedId(null);
          break;
        case "p":
        case "6":
          setActiveTool(TOOLS.PENCIL);
          setSelectedId(null);
          break;
        case "t":
        case "7":
          setActiveTool(TOOLS.TEXT);
          setSelectedId(null);
          break;
        case "s":
        case "8":
          setActiveTool(TOOLS.STICKY);
          setSelectedId(null);
          break;
        case "e":
        case "9":
          setActiveTool(TOOLS.ERASER);
          setSelectedId(null);
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    editingElement,
    selectedIds,
    setSelectedIds,
    elements,
    history,
    historyStep,
    commitToHistory,
    setActiveTool,
    setElements,
    setHistoryStep,
    setSelectedId,
  ]);
  // Mouse Wheel and Pinch-to-Zoom towards cursor
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handleWheel = (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      if (!e.ctrlKey && (Math.abs(e.deltaX) > 0 || e.shiftKey)) {
        setPanOffset((prev) => ({
          x: prev.x - e.deltaX,
          y: prev.y - e.deltaY,
        }));
        return;
      }
      const zoomFactor = e.deltaY < 0 ? 1.08 : 0.92;
      const newZoom = Math.min(
        Math.max(Number((zoom * zoomFactor).toFixed(3)), ZOOM_CONFIG.MIN),
        ZOOM_CONFIG.MAX,
      );
      if (newZoom === zoom) return;
      const newPanX = mouseX - (mouseX - panOffset.x) * (newZoom / zoom);
      const newPanY = mouseY - (mouseY - panOffset.y) * (newZoom / zoom);
      setZoom(newZoom);
      setPanOffset({ x: newPanX, y: newPanY });
    };
    canvas.addEventListener("wheel", handleWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", handleWheel);
  }, [canvasRef, zoom, panOffset, setZoom, setPanOffset]);
  // Coordinate and hit testing helpers
  const toLocalCoords = (point, element) => {
    const bounds = getElementBounds(element);
    const angle = element.angle || 0;
    if (angle === 0) return point;
    const rad = -angle;
    const dx = point.x - bounds.cx;
    const dy = point.y - bounds.cy;
    return {
      x: bounds.cx + (dx * Math.cos(rad) - dy * Math.sin(rad)),
      y: bounds.cy + (dx * Math.sin(rad) + dy * Math.cos(rad)),
    };
  };
  const isPointInsideElement = (point, element) => {
    const local = toLocalCoords(point, element);
    const bounds = getElementBounds(element);
    if (element.type === TOOLS.PENCIL) {
      const tolerance = 8 / zoom;
      return element.points.some(
        (p) => Math.hypot(p.x - local.x, p.y - local.y) < tolerance,
      );
    }
    return (
      local.x >= bounds.x &&
      local.x <= bounds.x + bounds.width &&
      local.y >= bounds.y &&
      local.y <= bounds.y + bounds.height
    );
  };
  const isOverRotationHandle = (point, element) => {
    const local = toLocalCoords(point, element);
    const bounds = getElementBounds(element);
    const handleY = bounds.y - 6 - 22;
    const handleX = bounds.cx;
    return Math.hypot(handleX - local.x, handleY - local.y) < 12 / zoom;
  };
  const getClickedResizeHandle = (point, element) => {
    const local = toLocalCoords(point, element);
    const handles = getResizeHandles(element, 6);
    const radius = 9 / zoom;
    for (const [handleKey, hPos] of Object.entries(handles)) {
      if (Math.hypot(hPos.x - local.x, hPos.y - local.y) <= radius) {
        return handleKey;
      }
    }
    return null;
  };
  // Text & Sticky Saving
  const saveTextAndClose = () => {
    if (!editingElement) return;
    const textToSave = editingElement.text.trim();
    if (editingElement.isNew) {
      if (textToSave) {
        const newEl = {
          id: editingElement.id,
          type: editingElement.type,
          x1: editingElement.x,
          y1: editingElement.y,
          x2: editingElement.x + editingElement.width,
          y2: editingElement.y + editingElement.height,
          text: editingElement.text,
          strokeColor:
            editingElement.type === TOOLS.STICKY ? "#facc15" : strokeColor,
          strokeWidth: 1,
          bgColor: editingElement.type === TOOLS.STICKY ? "#fef08a" : undefined,
          angle: 0,
        };
        commitToHistory([...elements, newEl]);
        setSelectedId(newEl.id);
      }
    } else {
      const isShape =
        editingElement.type === TOOLS.RECTANGLE ||
        editingElement.type === TOOLS.CIRCLE;
      if (isShape) {
        const updated = elements.map((el) =>
          el.id === editingElement.id
            ? { ...el, text: editingElement.text }
            : el,
        );
        commitToHistory(updated);
      } else {
        if (textToSave) {
          const updated = elements.map((el) =>
            el.id === editingElement.id
              ? { ...el, text: editingElement.text }
              : el,
          );
          commitToHistory(updated);
        } else {
          const remaining = elements.filter(
            (el) => el.id !== editingElement.id,
          );
          commitToHistory(remaining);
          setSelectedId(null);
        }
      }
    }
    setEditingElement(null);
  };
  const cancelEditing = () => {
    setEditingElement(null);
  };
  // Pointer Down
  const handlePointerDown = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (e.pointerType === "touch") {
      pointersRef.current.set(e.pointerId, e);
      if (pointersRef.current.size >= 2) {
        // A second finger turns the gesture into pinch/pan and cancels any drawing or drag.
        const [a, b] = [...pointersRef.current.values()];
        if (
          actionState === "moving" ||
          actionState === "rotating" ||
          actionState === "resizing"
        ) {
          setElements(history[historyStep]);
        }
        setMarquee(null);
        setCurrentElement(null);
        setActionState("none");
        pinchRef.current = getPinchSnapshot(a, b, zoom, panOffset);
        return;
      }
    }
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Capture is best-effort; synthetic events have no active pointer.
    }
    if (editingElement) {
      saveTextAndClose();
      return;
    }
    if (activeTool === TOOLS.PAN || e.button === 1) {
      setActionState("panning");
      panStartRef.current = {
        x: e.clientX - panOffset.x,
        y: e.clientY - panOffset.y,
      };
      return;
    }
    if (e.button !== 0) return;
    const coords = getCanvasCoordinates(e, canvas, zoom, panOffset);
    // 1. SELECT TOOL
    if (activeTool === TOOLS.SELECT) {
      const selected = activeSelection;
      // Check Resize Handles
      if (selected) {
        const handle = getClickedResizeHandle(coords, selected);
        if (handle) {
          setActionState("resizing");
          setResizeHandle(handle);
          dragStartRef.current = coords;
          initialElementRef.current = JSON.parse(JSON.stringify(selected));
          groupDragRef.current = isGroup ? { elements } : null;
          return;
        }
      }
      // Check Rotation Handle
      if (selected && isOverRotationHandle(coords, selected)) {
        setActionState("rotating");
        if (isGroup) {
          const b = getElementBounds(selected);
          groupDragRef.current = {
            elements,
            center: { x: b.cx, y: b.cy },
            startAngle: Math.atan2(coords.y - b.cy, coords.x - b.cx),
          };
        }
        return;
      }
      // Hit-test element
      const hit = [...elements]
        .reverse()
        .find((el) => isPointInsideElement(coords, el));
      if (hit && e.shiftKey) {
        setSelectedIds(toggleId(selectedIds, hit.id));
        setActionState("none");
      } else if (hit) {
        if (!selectedIds.includes(hit.id)) setSelectedId(hit.id);
        setActionState("moving");
        dragStartRef.current = coords;
      } else {
        // Empty space: start a marquee (Shift keeps the current selection)
        marqueeBaseRef.current = e.shiftKey ? selectedIds : [];
        if (!e.shiftKey) setSelectedId(null);
        setMarquee({ x1: coords.x, y1: coords.y, x2: coords.x, y2: coords.y });
        setActionState("marquee");
      }
      return;
    }
    // 2. ERASER
    if (activeTool === TOOLS.ERASER) {
      const hit = [...elements]
        .reverse()
        .find((el) => isPointInsideElement(coords, el));
      if (hit) {
        const remaining = elements.filter((el) => el.id !== hit.id);
        commitToHistory(remaining);
      }
      return;
    }
    // 3. STICKY NOTE
    if (activeTool === TOOLS.STICKY) {
      setEditingElement({
        id: createId(),
        x: coords.x,
        y: coords.y,
        width: 180,
        height: 150,
        text: "",
        type: TOOLS.STICKY,
        isNew: true,
      });
      return;
    }
    // 4. TEXT
    if (activeTool === TOOLS.TEXT) {
      setEditingElement({
        id: createId(),
        x: coords.x,
        y: coords.y,
        width: 220,
        height: 48,
        text: "",
        type: TOOLS.TEXT,
        isNew: true,
      });
      return;
    }
    // 5. DRAWING TOOLS (Can draw anywhere, including nested within other shapes)
    setActionState("drawing");
    if (activeTool === TOOLS.PENCIL) {
      setCurrentElement({
        id: createId(),
        type: TOOLS.PENCIL,
        points: [coords],
        strokeColor,
        strokeWidth,
        angle: 0,
      });
    } else {
      setCurrentElement({
        id: createId(),
        type: activeTool,
        x1: coords.x,
        y1: coords.y,
        x2: coords.x,
        y2: coords.y,
        strokeColor,
        strokeWidth,
        angle: 0,
      });
    }
  };
  // Pointer Move
  const handlePointerMove = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (e.pointerType === "touch" && pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, e);
      if (pointersRef.current.size >= 2) {
        if (pinchRef.current) {
          const [a, b] = [...pointersRef.current.values()];
          const result = getPinchViewport({
            previous: pinchRef.current,
            touchA: a,
            touchB: b,
            rect: canvas.getBoundingClientRect(),
            minZoom: ZOOM_CONFIG.MIN,
            maxZoom: ZOOM_CONFIG.MAX,
          });
          if (result) {
            pinchRef.current = result.snapshot;
            setZoom(result.zoom);
            setPanOffset(result.panOffset);
          }
        }
        return;
      }
    }
    const coords = getCanvasCoordinates(e, canvas, zoom, panOffset);
    // Hover cursor feedback in SELECT mode (Works for ALL elements including PENCIL)
    if (
      actionState === "none" &&
      activeTool === TOOLS.SELECT &&
      activeSelection
    ) {
      const selected = activeSelection;
      const handle = getClickedResizeHandle(coords, selected);
      if (handle) {
        const handles = getResizeHandles(selected);
        setCanvasCursor(handles[handle]?.cursor || "default");
        return;
      }
      if (isOverRotationHandle(coords, selected)) {
        setCanvasCursor("grab");
        return;
      }
      setCanvasCursor(getToolCursor(activeTool, actionState));
    }
    // Panning
    if (actionState === "panning") {
      setPanOffset({
        x: e.clientX - panStartRef.current.x,
        y: e.clientY - panStartRef.current.y,
      });
      return;
    }
    // Marquee selection
    if (actionState === "marquee" && marquee) {
      const nextMarquee = { ...marquee, x2: coords.x, y2: coords.y };
      setMarquee(nextMarquee);
      const inside = getElementsInRect(elements, nextMarquee);
      setSelectedIds([...new Set([...marqueeBaseRef.current, ...inside])]);
      return;
    }
    // Group resize / rotate (computed from the snapshot taken on pointer down)
    if (isGroup && groupDragRef.current && actionState === "resizing") {
      const orig = initialElementRef.current;
      const from = { x1: orig.x1, y1: orig.y1, x2: orig.x2, y2: orig.y2 };
      const to = resizeBox(
        from,
        resizeHandle,
        coords.x - dragStartRef.current.x,
        coords.y - dragStartRef.current.y,
      );
      setElements(
        scaleElements(groupDragRef.current.elements, selectedIds, from, to),
      );
      return;
    }
    if (isGroup && groupDragRef.current && actionState === "rotating") {
      const { elements: snapshot, center, startAngle } = groupDragRef.current;
      const delta =
        Math.atan2(coords.y - center.y, coords.x - center.x) - startAngle;
      setElements(rotateElements(snapshot, selectedIds, center, delta));
      return;
    }
    // Resizing (Supports both geometric shapes and freehand pencil points)
    if (actionState === "resizing" && selectedId && initialElementRef.current) {
      const orig = initialElementRef.current;
      const angle = orig.angle || 0;
      // Project delta in unrotated local space
      const rad = -angle;
      const rawDx = coords.x - dragStartRef.current.x;
      const rawDy = coords.y - dragStartRef.current.y;
      const dx = rawDx * Math.cos(rad) - rawDy * Math.sin(rad);
      const dy = rawDx * Math.sin(rad) + rawDy * Math.cos(rad);
      const origBounds = getElementBounds(orig);
      let minX = origBounds.x;
      let maxX = origBounds.x + origBounds.width;
      let minY = origBounds.y;
      let maxY = origBounds.y + origBounds.height;
      if (resizeHandle.includes("e")) maxX += dx;
      if (resizeHandle.includes("s")) maxY += dy;
      if (resizeHandle.includes("w")) minX += dx;
      if (resizeHandle.includes("n")) minY += dy;
      const newWidth = maxX - minX;
      const newHeight = maxY - minY;
      if (newWidth >= 20 && newHeight >= 20) {
        if (orig.type === TOOLS.PENCIL) {
          // Proportionally scale every point in the freehand path
          const scaleX = newWidth / Math.max(origBounds.width, 1);
          const scaleY = newHeight / Math.max(origBounds.height, 1);
          const scaledPoints = orig.points.map((pt) => ({
            x: minX + (pt.x - origBounds.x) * scaleX,
            y: minY + (pt.y - origBounds.y) * scaleY,
          }));
          setElements((prev) =>
            prev.map((el) =>
              el.id === selectedId
                ? {
                    ...el,
                    points: scaledPoints,
                  }
                : el,
            ),
          );
        } else {
          // Standard geometric shapes, text, and sticky notes
          setElements((prev) =>
            prev.map((el) =>
              el.id === selectedId
                ? {
                    ...el,
                    x1: minX,
                    y1: minY,
                    x2: maxX,
                    y2: maxY,
                  }
                : el,
            ),
          );
        }
      }
      return;
    }
    // Rotating
    if (actionState === "rotating" && selectedId) {
      const selected = elements.find((el) => el.id === selectedId);
      if (!selected) return;
      const bounds = getElementBounds(selected);
      const rad =
        Math.atan2(coords.y - bounds.cy, coords.x - bounds.cx) + Math.PI / 2;
      setElements((prev) =>
        prev.map((el) => (el.id === selectedId ? { ...el, angle: rad } : el)),
      );
      return;
    }
    // Moving (one or many selected elements)
    if (actionState === "moving" && selectedIds.length > 0) {
      const dx = coords.x - dragStartRef.current.x;
      const dy = coords.y - dragStartRef.current.y;
      dragStartRef.current = coords;
      setElements((prev) => moveElements(prev, selectedIds, dx, dy));
      return;
    }
    // Drawing
    if (actionState === "drawing" && currentElement) {
      if (activeTool === TOOLS.PENCIL) {
        setCurrentElement((prev) => ({
          ...prev,
          points: [...prev.points, coords],
        }));
      } else {
        setCurrentElement((prev) => ({
          ...prev,
          x2: coords.x,
          y2: coords.y,
        }));
      }
    }
  };
  // Pointer Up
  const handlePointerUp = (e) => {
    const canvas = canvasRef.current;
    if (e?.pointerType === "touch") {
      pointersRef.current.delete(e.pointerId);
      if (pinchRef.current) {
        if (pointersRef.current.size < 2) pinchRef.current = null;
        return;
      }
    }
    try {
      canvas?.releasePointerCapture(e.pointerId);
    } catch {
      // Already released.
    }
    if (actionState === "drawing" && currentElement) {
      let isValidShape = true;
      if (currentElement.type === TOOLS.PENCIL) {
        isValidShape =
          currentElement.points && currentElement.points.length > 1;
      } else if (
        [TOOLS.RECTANGLE, TOOLS.CIRCLE, TOOLS.LINE, TOOLS.ARROW].includes(
          currentElement.type,
        )
      ) {
        const dist = Math.hypot(
          currentElement.x2 - currentElement.x1,
          currentElement.y2 - currentElement.y1,
        );
        if (dist < 6) {
          isValidShape = false;
        }
      }
      if (isValidShape) {
        commitToHistory([...elements, currentElement]);
        setSelectedId(currentElement.id);
      }
      setCurrentElement(null);
    } else if (actionState === "marquee") {
      setMarquee(null);
    } else if (
      actionState === "moving" ||
      actionState === "rotating" ||
      actionState === "resizing"
    ) {
      commitToHistory(elements);
    }
    setActionState("none");
    setResizeHandle(null);
    initialElementRef.current = null;
    groupDragRef.current = null;
  };
  // Double click to edit text or shapes
  const handleDoubleClick = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const coords = getCanvasCoordinates(e, canvas, zoom, panOffset);
    const hit = [...elements]
      .reverse()
      .find((el) => isPointInsideElement(coords, el));
    if (hit && hit.type !== TOOLS.PENCIL) {
      const bounds = getElementBounds(hit);
      const isShape = hit.type === TOOLS.RECTANGLE || hit.type === TOOLS.CIRCLE;
      const editorWidth = isShape
        ? Math.max(bounds.width * 0.85, 120)
        : bounds.width;
      const editorHeight = isShape
        ? Math.max(bounds.height * 0.6, 50)
        : bounds.height;
      const editorX = isShape ? bounds.cx - editorWidth / 2 : bounds.x;
      const editorY = isShape ? bounds.cy - editorHeight / 2 : bounds.y;
      setEditingElement({
        id: hit.id,
        x: editorX,
        y: editorY,
        width: editorWidth,
        height: editorHeight,
        text: hit.text || "",
        type: hit.type,
        isNew: false,
        isEmbedded: isShape,
      });
      setSelectedId(hit.id);
    }
  };
  return (
    <div
      role="region"
      aria-label="Canvas Workspace"
      style={{ cursor: canvasCursor }}
      className="absolute inset-0 h-full w-full touch-none overflow-hidden bg-[#fdfdfd] bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] bg-size-[24px_24px] dark:bg-[#121212] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)]"
    >
      <canvas
        id="whiteboard"
        ref={canvasRef}
        style={{ cursor: canvasCursor }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        className="block h-full w-full touch-none"
      />
      {/* Inline Editor Overlay */}
      {editingElement && (
        <div
          className="pointer-events-auto absolute z-40 flex flex-col"
          style={{
            left: `${editingElement.x * zoom + panOffset.x}px`,
            top: `${editingElement.y * zoom + panOffset.y}px`,
            width: `${editingElement.width * zoom}px`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <textarea
            ref={textareaRef}
            rows={editingElement.type === TOOLS.STICKY ? 5 : 2}
            value={editingElement.text}
            placeholder={
              editingElement.isEmbedded
                ? "Type inside shape..."
                : editingElement.type === TOOLS.STICKY
                  ? "Write a note..."
                  : "Type text here..."
            }
            onChange={(e) => {
              const val = e.target.value;
              setEditingElement((prev) => ({ ...prev, text: val }));
            }}
            onBlur={() => {
              if (Date.now() - openTimeRef.current < 400) return;
              saveTextAndClose();
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                cancelEditing();
              }
            }}
            style={{
              fontSize: `${(editingElement.type === TOOLS.STICKY ? 14 : 16) * zoom}px`,
              lineHeight: 1.3,
            }}
            className={`w-full resize-none p-2.5 outline-none shadow-lg ${
              editingElement.isEmbedded
                ? "rounded-t-md border-2 border-b-0 border-dashed border-indigo-400 bg-white/90 text-center font-sans text-slate-900 placeholder-slate-400 dark:bg-slate-900/90 dark:text-slate-100 dark:placeholder-slate-500"
                : editingElement.type === TOOLS.STICKY
                  ? "rounded-t-lg border-t border-x border-amber-300 bg-[#fef08a] font-sans text-slate-900 placeholder-amber-700/50 focus:ring-1 focus:ring-amber-400"
                  : "rounded-t-md border-2 border-b-0 border-dashed border-indigo-500 bg-white/95 font-sans text-slate-900 placeholder-slate-400 dark:bg-slate-900 dark:text-slate-100 dark:placeholder-slate-500"
            }`}
          />
          <div
            className={`flex items-center justify-end gap-1.5 px-2 py-1 shadow-md ${
              editingElement.type === TOOLS.STICKY
                ? "rounded-b-lg border-b border-x border-amber-300 bg-amber-200/90"
                : "rounded-b-md border-2 border-t-0 border-dashed border-indigo-500 bg-slate-100 dark:bg-slate-800"
            }`}
          >
            <button
              type="button"
              onClick={cancelEditing}
              title="Cancel (Esc)"
              className="flex h-6 w-6 items-center justify-center rounded text-slate-600 hover:bg-black/10 dark:text-slate-400"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={saveTextAndClose}
              title="Save"
              className="flex h-6 items-center gap-1 rounded bg-indigo-600 px-2 text-[11px] font-semibold text-white hover:bg-indigo-700"
            >
              <Check className="h-3 w-3" />
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
export default WhiteBoard;
