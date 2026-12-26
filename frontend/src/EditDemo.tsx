import { useEffect, useRef, useState, type CSSProperties } from "react";
import demo from "./demo.json"; // where the edited text sits; regenerate with backend/scripts/demo.py
import { Logo } from "./Logo";
import { IconButton } from "./ui";

const { bullet, skill, tops } = demo;
const T = 24.5; // seconds per loop
const ZOOM = 4.6; // the page is laid out at this size and scaled down, so it stays sharp close up
const MOVE = "cubic-bezier(.77, 0, .175, 1)"; // things already on screen: ease in and out
const ENTER = "cubic-bezier(.23, 1, .32, 1)";

const end = (stops: number[]) => stops[stops.length - 1];
const bulletWidth = end(bullet.stops) - bullet.x + 0.5;
const skillWidth = end(skill.stops) - skill.x + 0.5;
/** A rectangle of the page, in page percentages. */
const box = (x: number, y: number, width: number, height: number): CSSProperties =>
  ({ left: `${x}%`, top: `${y}%`, width: `${width}%`, height: `${height}%` });

const band = (from: number, to: number): CSSProperties => ({ clipPath: `inset(${from}% 0 ${100 - to}% 0)` });

/** Typing windows in seconds. Field and page change on the same keystroke. */
const TYPE = { bullet: [4.4, 7.4], skill: [9.3, 10.3] };

type Frame = [at: number, style: Keyframe, easing?: string];

/** Camera that puts the page point (x, y) in the middle, `s` times the full-page size. */
const look = (x: number, y: number, s: number) =>
  `translate(-50%, -50%) translate(${((50 - x) * s) / ZOOM}%, ${((50 - y) * s) / ZOOM}%) scale(${s / ZOOM})`;
const WIDE = look(50, 50, 1);

/**
 * Full page, then close on each edit. Each close-up runs from the page's left margin to the end of
 * the line being edited, as large as the view allows. `view` is the view's width in full pages.
 */
const camera = (view: number): Frame[] => {
  const close = (y: number, lineEnd: number) => {
    const left = 5, right = lineEnd + 3;
    return look((left + right) / 2, y + 1, Math.min(ZOOM, (100 * view) / (right - left)));
  };
  const atBullet = close(bullet.y, end(bullet.stops)), atSkill = close(skill.y, end(skill.stops));
  return [
    [0, { transform: WIDE }], [2.6, { transform: WIDE }, MOVE], [3.8, { transform: atBullet }],
    [8, { transform: atBullet }, MOVE], [9, { transform: atSkill }],
    [10.8, { transform: atSkill }, MOVE], [11.8, { transform: WIDE }], [T, { transform: WIDE }],
  ];
};

/** One step per character: the white cover's left edge jumps to the next real glyph edge. */
function reveal(stops: number[], x: number, width: number, [from, to]: number[]): Frame[] {
  const inset = (edge: number) => ({ clipPath: `inset(0 0 0 ${Math.min(100, (100 * (edge - x)) / width)}%)` });
  return [
    [0, inset(x), "steps(1, end)"],
    ...stops.map((stop, i): Frame => [from + ((to - from) * (i + 1)) / stops.length, inset(stop), "steps(1, end)"]),
    [T, inset(x + width)],
  ];
}

/** Visible between `from` and `to`, with a short fade each side. */
const during = (from: number, to: number, lift = 0): Frame[] => {
  const off = { opacity: 0, transform: `translateY(${lift}px)` };
  const on = { opacity: 1, transform: "none" };
  return [[0, off], [from, off, ENTER], [from + 0.3, on], [to, on], [to + 0.2, off], [T, off]];
};

/** A section sliding to where the other one was. */
const slide = (by: number): Frame[] => [
  [0, { transform: "none" }], [13.2, { transform: "none" }, MOVE], [14.1, { transform: `translateY(${by}%)` }], [T, { transform: `translateY(${by}%)` }],
];
/** The same swap for the two chips that stand for those sections. */
const swap = (by: number): Frame[] => {
  const to = `translateX(calc(${by * 100}% + ${by * 6}px))`;
  return [[0, { transform: "none" }], [13.2, { transform: "none" }, MOVE], [14.1, { transform: to }], [T, { transform: to }]];
};
/** Shown in the given windows, with a quick fade each side. */
const shown = (...windows: [number, number][]): Frame[] => [
  [0, { opacity: windows[0][0] === 0 ? 1 : 0 }],
  ...windows.flatMap(([from, to]): Frame[] => [
    ...(from ? [[from - 0.3, { opacity: 0 }], [from, { opacity: 1 }]] as Frame[] : []),
    [to, { opacity: 1 }], [to + 0.3, { opacity: 0 }],
  ]),
  [T, { opacity: 0 }],
];
const at = (time: number, from: Keyframe, to: Keyframe, length = 0.5): Frame[] =>
  [[0, from], [time, from, ENTER], [time + length, to], [T, to]];

const TIMELINE: Record<string, Frame[]> = {
  stage: [[0, { opacity: 0 }, ENTER], [0.5, { opacity: 1 }], [20.3, { opacity: 1 }], [20.8, { opacity: 0 }], [T, { opacity: 0 }]],
  scan: [
    [0, { opacity: 0, transform: "translateY(-100%)" }], [0.5, { opacity: 1, transform: "translateY(-100%)" }, MOVE],
    [2.2, { opacity: 1, transform: "translateY(0%)" }], [2.5, { opacity: 0, transform: "translateY(0%)" }], [T, { opacity: 0 }],
  ],
  // The still page covers the camera whenever the whole sheet is in view: it stays sharp at that size.
  still: shown([0, 2.6], [11.8, T - 0.4]),
  fullBefore: [[0, { opacity: 1 }, "steps(1, end)"], [5, { opacity: 0 }], [T, { opacity: 0 }]],
  fullMarks: shown([11.8, 12.6]),
  order: [[0, { opacity: 0 }, "steps(1, end)"], [13, { opacity: 1 }], [T, { opacity: 1 }]],
  // Experience dims as Projects is carried across it, so the two never fight for the same lines.
  experienceBand: slide(tops.skills - tops.projects).flatMap(([time, style, easing]): Frame[] =>
    time === 13.2 ? [[time, { ...style, opacity: 1 }, easing], [13.4, { opacity: 0 }]]
      : time === 14.1 ? [[13.9, { opacity: 0 }], [time, { ...style, opacity: 1 }]]
        : [[time, { ...style, opacity: 1 }, easing]]),
  projectsBand: slide(tops.experience - tops.projects),
  experienceChip: swap(1),
  projectsChip: swap(-1),
  weak: [[0, { opacity: 1 }, "steps(1, end)"], [TYPE.bullet[0] - 0.2, { opacity: 0 }], [T, { opacity: 0 }]],
  select: [[0, { opacity: 0 }], [3.5, { opacity: 0 }], [3.8, { opacity: 1 }], [4.1, { opacity: 1 }], [4.2, { opacity: 0 }], [T, { opacity: 0 }]],
  coverBullet: [
    [0, { opacity: 0 }, "steps(1, end)"], [TYPE.bullet[0] - 0.2, { opacity: 1 }], [T, { opacity: 1 }],
  ],
  typeBullet: reveal(bullet.stops, bullet.x, bulletWidth, TYPE.bullet),
  typeSkill: reveal(skill.stops, skill.x, skillWidth, TYPE.skill),
  coverSkill: [[0, { opacity: 1 }], [T, { opacity: 1 }]],
  nowBullet: during(4.2, 11.6),
  nowSkill: during(9, 11.6),
  importCard: during(0.3, 2.6, 8),
  bulletCard: during(3.2, 8, 8),
  skillCard: during(8.4, 11, 8),
  orderCard: during(12.2, 15.2, 8),
  versionCard: during(15.6, 17.9, 8),
  savedCard: during(18.3, 20.2, 8),
  importCaption: during(0.2, 2.6),
  editCaption: during(3, 5.6),
  liveCaption: during(5.9, 11.5),
  orderCaption: during(12, 15.2),
  versionCaption: during(15.5, 17.9),
  saveCaption: during(18.2, 20.2),
  rest: [[0, { opacity: 0 }], [T, { opacity: 0 }]],
  // Finale: the logo arrives, its lower piece splices into place, then the name.
  outro: shown([20.9, T - 0.5]),
  mark: at(20.7, { transform: "scale(.82)" }, { transform: "scale(1)" }, 0.6),
  splice: at(21.2, { transform: "translate(-230px, 60px)" }, { transform: "translate(0px, 0px)" }),
  word: at(21.6, { opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }),
  tag: at(21.9, { opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }),
};

const keyframes = (frames: Frame[]) =>
  frames.map(([at, style, easing]) => ({ ...style, offset: at / T, easing: easing ?? "linear" }));
const loop = { duration: T * 1000, iterations: Infinity };

/** What the form field shows `now` seconds into the loop. */
const typed = (text: string, [from, to]: number[], now: number) =>
  text.slice(0, Math.max(0, Math.floor(((now - from) / (to - from)) * text.length + 1e-6)));

/**
 * The product in one loop, on real typeset pages of Jake's resume: import, edit a field, watch the
 * page follow, reorder sections, keep versions, export. With reduced motion it shows the finished page.
 */
export function EditDemo() {
  const root = useRef<HTMLDivElement>(null);
  const animations = useRef<Animation[]>([]);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const el = root.current!;
    const find = (name: string) => el.querySelectorAll<HTMLElement>(`[data-a~="${name}"]`);
    const [view] = find("stage"), [sheet] = find("camera");
    const framing = () => keyframes(camera((view.clientWidth * ZOOM) / sheet.offsetWidth));
    animations.current = Object.entries(TIMELINE).flatMap(([name, frames]) =>
      [...(name === "splice" ? el.querySelectorAll<SVGElement>(".demo-outro .logo .lower") : find(name))].map((node) =>
        node.animate(keyframes(frames), loop)));
    const zoom = sheet.animate(framing(), loop);
    animations.current.push(zoom);
    // How far to zoom depends on the panel's shape, so reframe when the window changes.
    const resized = new ResizeObserver(() => (zoom.effect as KeyframeEffect).setKeyframes(framing()));
    resized.observe(view);
    // The fields read the same clock as the page, so they can't drift apart, paused or not.
    const clock = animations.current[0];
    let frame = 0, drawn = -1;
    const tick = () => {
      const now = (Number(clock.currentTime ?? 0) / 1000) % T;
      frame = requestAnimationFrame(tick);
      if (now === drawn) return; // paused
      drawn = now;
      find("fieldBullet")[0].textContent = typed(bullet.text, TYPE.bullet, now) || (now < TYPE.bullet[0] - 0.2 ? bullet.weak : "");
      find("fieldSkill")[0].textContent = skill.shown + typed(skill.text, TYPE.skill, now);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      animations.current.forEach((a) => a.cancel());
    };
  }, []);

  function toggle() {
    animations.current.forEach((a) => (paused ? a.play() : a.pause()));
    setPaused(!paused);
  }

  return (
    <div ref={root} className="hero-art demo">
      <div className="demo-captions" aria-hidden="true">
        <p data-a="importCaption">Bring in the PDF you have</p>
        <p data-a="editCaption">Edit in plain fields</p>
        <p data-a="liveCaption">The page retypesets as you type</p>
        <p data-a="orderCaption">Drag sections into a new order</p>
        <p data-a="versionCaption">Keep a version for each job</p>
        <p data-a="saveCaption">Export a one-page PDF</p>
        <p data-a="rest" className="rest">Import, edit, export</p>
      </div>

      <div className="demo-view" aria-hidden="true" data-a="stage">
        <div className="demo-sheet" data-a="camera" style={{ transform: WIDE }}>
          <img src="demo/after.png" alt="" />
          <img data-a="weak" src="demo/before.png" alt="" style={{ clipPath: `inset(${bullet.y}% ${100 - bullet.x - bulletWidth}% ${100 - bullet.y - bullet.h}% ${bullet.x}%)` }} />
          <span className="demo-select" data-a="select" style={box(bullet.x, bullet.y, bullet.weakEnd - bullet.x, bullet.h)} />
          <span className="demo-cover" data-a="coverBullet" style={box(bullet.x, bullet.y, bulletWidth, bullet.h)}><i data-a="typeBullet" /></span>
          <span className="demo-cover" data-a="coverSkill" style={box(skill.x, skill.y, skillWidth, skill.h)}><i data-a="typeSkill" /></span>
          <span className="demo-now" data-a="nowBullet" style={box(bullet.x - 0.6, bullet.y, bulletWidth + 1.2, bullet.h)} />
          <span className="demo-now" data-a="nowSkill" style={box(skill.x, skill.y, skillWidth + 0.4, skill.h)} />
        </div>

        <div className="demo-full" data-a="still">
          <img src="demo/after_full.png" alt="" />
          <img data-a="fullBefore" src="demo/before_full.png" alt="" />
          <span className="demo-order" data-a="order">
            <i style={{ top: `${tops.experience}%`, height: `${tops.skills - tops.experience}%` }} />
            <img data-a="experienceBand" src="demo/after_full.png" alt="" style={band(tops.experience, tops.projects)} />
            <img data-a="projectsBand" src="demo/after_full.png" alt="" style={band(tops.projects, tops.skills)} />
          </span>
          <span className="demo-now" data-a="fullMarks" style={box(bullet.x - 0.6, bullet.y, bulletWidth + 1.2, bullet.h)} />
          <span className="demo-now" data-a="fullMarks" style={box(skill.x, skill.y, skillWidth + 0.4, skill.h)} />
          <span className="demo-scan" data-a="scan" />
        </div>
      </div>

      <div className="demo-cards" aria-hidden="true">
        <div className="demo-card file" data-a="importCard">
          <span className="demo-badge">PDF</span>
          <p><strong>jake.pdf</strong><span>Read on this computer</span></p>
        </div>
        <div className="demo-card" data-a="bulletCard">
          <p className="label">Bullet point</p>
          <p className="field-box"><span data-a="fieldBullet" /></p>
        </div>
        <div className="demo-card" data-a="skillCard">
          <p className="label">Frameworks</p>
          <p className="field-box"><span data-a="fieldSkill" /></p>
        </div>
        <div className="demo-card" data-a="orderCard">
          <p className="label">Sections</p>
          <p className="demo-chips">
            <span>Education</span><span data-a="experienceChip">Experience</span><span className="moving" data-a="projectsChip">Projects</span><span>Skills</span>
          </p>
        </div>
        <div className="demo-card" data-a="versionCard">
          <p className="label">Your versions</p>
          <div className="demo-rows">
            <p className="demo-row"><strong>General</strong><span>Original wording</span></p>
            <p className="demo-row new"><strong>Backend roles</strong><span>Projects first</span></p>
          </div>
        </div>
        <div className="demo-card file saved" data-a="savedCard">
          <span className="demo-badge">PDF</span>
          <p><strong>Backend roles.pdf</strong><span>1 page, saved</span></p>
        </div>
      </div>

      <div className="demo-outro" aria-hidden="true" data-a="outro">
        <div data-a="mark"><Logo /></div>
        <strong data-a="word">Refit</strong>
        <span data-a="tag">One resume, recombined.</span>
      </div>

      <IconButton icon={paused ? "play" : "pause"} label={paused ? "Play the demo" : "Pause the demo"} onClick={toggle} />
    </div>
  );
}
