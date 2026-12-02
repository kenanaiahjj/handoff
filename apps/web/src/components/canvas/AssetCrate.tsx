"use client";

import { useEffect, useId, useRef, type Ref } from "react";

/*
 * The asset box drawn as a glass carton in three-quarter view. It is two stacked drawings with a
 * slot between them: the back (inside walls and the two back flaps), then whatever is dropping in,
 * then the front (two outer faces and the two front flaps). So a screen that drops through the
 * open top really goes behind the front.
 */

const SIZE = 64;
const EDGE = 26;
const HEIGHT = 21;
const CX = 32;
const CY = 37;
const COS30 = Math.sqrt(3) / 2;

type Vec = [number, number];
/** A point of the box (x right-forward, y left-forward, z up) on the drawing. */
const at = (x: number, y: number, z: number): Vec => [CX + (x - y) * COS30, CY + (x + y) / 2 - z];
const AX: Vec = [COS30, 0.5];
const AY: Vec = [-COS30, 0.5];
const UP: Vec = [0, -1];
const scale = (v: Vec, k: number): Vec => [v[0] * k, v[1] * k];
const plus = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]];
const path = (...points: Vec[]) => `M${points.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L")}Z`;

const T00 = at(0, 0, HEIGHT);
const TA0 = at(EDGE, 0, HEIGHT);
const TAA = at(EDGE, EDGE, HEIGHT);
const T0A = at(0, EDGE, HEIGHT);
const B00 = at(0, 0, 0);
const BA0 = at(EDGE, 0, 0);
const BAA = at(EDGE, EDGE, 0);
const B0A = at(0, EDGE, 0);

/** Where things drop in (the middle of the open top) and where the glass front starts, as fractions. */
export const CRATE_RIM = at(EDGE / 2, EDGE / 2, HEIGHT)[1] / SIZE;
export const CRATE_FRONT_TOP = TAA[1] / SIZE;

/** Each flap is hinged on a top edge and folds inward (closed) or swings out and up (open). */
const FLAPS = {
  backLeft: { origin: T00, edge: scale(AY, EDGE), inward: AX },
  backRight: { origin: T00, edge: scale(AX, EDGE), inward: AY },
  frontRight: { origin: TA0, edge: scale(AY, EDGE), inward: scale(AX, -1) },
  frontLeft: { origin: T0A, edge: scale(AX, EDGE), inward: scale(AY, -1) },
} as const;
type FlapName = keyof typeof FLAPS;
const FLAP_LENGTH = EDGE / 2;
/** Folded first, under the other two: hidden while the box is shut. */
const UNDER = new Set<FlapName>(["backLeft", "frontRight"]);

/** The flap as a transform of a unit square: along its hinge, then out at the given angle. */
function flapMatrix(name: FlapName, degrees: number) {
  const { origin, edge, inward } = FLAPS[name];
  const radians = (degrees * Math.PI) / 180;
  const out = scale(plus(scale(inward, Math.cos(radians)), scale(UP, Math.sin(radians))), FLAP_LENGTH);
  return `matrix(${[edge[0], edge[1], out[0], out[1], origin[0], origin[1]].map((n) => n.toFixed(3)).join(" ")})`;
}

const OPEN = 152;
const PEEK = 14;
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Swings past its mark and settles back, like a flap on a hinge. */
const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

export function AssetCrate({ open, peek, crateRef, insideRef }: {
  /** Flaps wide open: something is on its way in, or being dragged over. */
  open: boolean;
  /** Flaps lift a little (hover). */
  peek: boolean;
  crateRef: Ref<HTMLSpanElement>;
  insideRef: Ref<HTMLSpanElement>;
}) {
  const id = useId().replace(/:/g, "");
  const flapRefs = useRef<Partial<Record<FlapName, SVGPathElement | null>>>({});
  const angle = useRef(0);
  const target = open ? OPEN : peek ? PEEK : 0;

  useEffect(() => {
    const apply = (degrees: number) => {
      angle.current = degrees;
      (Object.keys(FLAPS) as FlapName[]).forEach((name) => {
        const node = flapRefs.current[name];
        if (!node) return;
        node.setAttribute("transform", flapMatrix(name, degrees));
        // The under pair is hidden when shut, so the closed top shows one clean seam down the middle.
        if (UNDER.has(name)) node.style.opacity = String(Math.min(1, Math.max(0, degrees / 24)));
      });
    };
    const from = angle.current;
    if (reducedMotion() || from === target) {
      apply(target);
      return;
    }
    const duration = target > from ? 380 : 320;
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - start) / duration);
      apply(from + (target - from) * easeOutBack(t));
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);

  const flap = (name: FlapName, fill: string) => (
    <path
      d="M0 0H1V1H0Z"
      fill={`url(#${id}-${fill})`}
      ref={(node) => { flapRefs.current[name] = node; }}
      style={UNDER.has(name) ? { opacity: 0 } : undefined}
      stroke="rgb(255 255 255 / 0.5)"
      strokeLinejoin="round"
      strokeWidth="0.7"
      transform={flapMatrix(name, 0)}
      vectorEffect="non-scaling-stroke"
    />
  );

  return (
    <span aria-hidden="true" className="asset-crate" data-open={open || undefined} ref={crateRef}>
      <svg className="asset-crate-layer asset-crate-back" overflow="visible" viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <defs>
          <linearGradient id={`${id}-wall`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#55555f" />
            <stop offset="1" stopColor="#141418" />
          </linearGradient>
          <linearGradient id={`${id}-flap-back`} x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor="#7c7c87" />
            <stop offset="1" stopColor="#43434c" />
          </linearGradient>
        </defs>
        <path d={path(B00, BA0, BAA, B0A)} fill="#0e0e11" />
        <path d={path(B00, B0A, T0A, T00)} fill={`url(#${id}-wall)`} />
        <path d={path(B00, BA0, TA0, T00)} fill={`url(#${id}-wall)`} style={{ filter: "brightness(0.78)" }} />
        {flap("backLeft", "flap-back")}
        {flap("backRight", "flap-back")}
      </svg>
      <span className="asset-crate-inside" ref={insideRef} />
      <svg className="asset-crate-layer asset-crate-front" overflow="visible" viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <defs>
          <linearGradient id={`${id}-left`} x1="0" x2="0.6" y1="0" y2="1">
            <stop offset="0" stopColor="#8e8e99" />
            <stop offset="1" stopColor="#3a3a43" />
          </linearGradient>
          <linearGradient id={`${id}-right`} x1="1" x2="0.4" y1="0" y2="1">
            <stop offset="0" stopColor="#5c5c67" />
            <stop offset="1" stopColor="#1b1b21" />
          </linearGradient>
          <linearGradient id={`${id}-flap-front`} x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor="#a6a6b1" />
            <stop offset="1" stopColor="#5f5f6a" />
          </linearGradient>
          <linearGradient id={`${id}-gloss`} x1="0" x2="1" y1="0" y2="0.4">
            <stop offset="0" stopColor="rgb(255 255 255 / 0.5)" />
            <stop offset="0.55" stopColor="rgb(255 255 255 / 0)" />
          </linearGradient>
        </defs>
        <path d={path(B0A, BAA, TAA, T0A)} fill={`url(#${id}-left)`} />
        <path d={path(BAA, BA0, TA0, TAA)} fill={`url(#${id}-right)`} />
        {/* A glossy streak across the lit face. */}
        <path d={path(T0A, plus(T0A, scale(AX, EDGE * 0.42)), plus(B0A, scale(AX, EDGE * 0.12)), plus(T0A, scale(UP, -HEIGHT * 0.78)))} fill={`url(#${id}-gloss)`} />
        <path d={`M${B0A.join(" ")}L${BAA.join(" ")}L${BA0.join(" ")}`} fill="none" stroke="rgb(255 255 255 / 0.22)" strokeLinejoin="round" strokeWidth="0.7" vectorEffect="non-scaling-stroke" />
        <path d={`M${BAA.join(" ")}L${TAA.join(" ")}`} stroke="rgb(255 255 255 / 0.55)" strokeWidth="0.8" vectorEffect="non-scaling-stroke" />
        <path d={`M${B0A.join(" ")}L${T0A.join(" ")}M${BA0.join(" ")}L${TA0.join(" ")}`} stroke="rgb(255 255 255 / 0.3)" strokeWidth="0.7" vectorEffect="non-scaling-stroke" />
        <path d={`M${T0A.join(" ")}L${TAA.join(" ")}L${TA0.join(" ")}`} fill="none" stroke="rgb(255 255 255 / 0.85)" strokeLinejoin="round" strokeWidth="0.9" vectorEffect="non-scaling-stroke" />
        {flap("frontRight", "flap-front")}
        {flap("frontLeft", "flap-front")}
      </svg>
    </span>
  );
}
