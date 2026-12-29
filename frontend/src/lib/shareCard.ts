import type { ActionKey, SceneDetail } from "../types/studio";
import {
  COURT_END,
  COURT_L,
  COURT_W,
  LINE_COLOR,
  LOGO_MARK,
  LOGO_ORANGE,
  ballSlot,
  courtDepth,
  futurePath,
  moveLine,
  polyline,
  portrait,
} from "./court";
import type { TranslateFn } from "./i18n";
import { aftermath, didText, quarterShort, saidText } from "./playCopy";
import {
  TOTAL_TIMELINE_STEPS,
  actionLabel,
  argmax,
  callLabel,
  formatGameClock,
  resolveLastKnownPositions,
} from "./spacing";
import { ACTION_ORDER } from "../types/studio";

const W = 1080;
const H = 1350;
const PAD = 60;
const COURT_TOP = 330;
const COURT_H = 700;

type Ctx = CanvasRenderingContext2D;

/** Reads the page's theme, so the card matches what is on screen. */
function palette() {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
    read,
    /** "var(--color-ball)" -> "#f58233" */
    resolve: (color: string) => color.replace(/var\((--[\w-]+)\)/, (_, name: string) => read(name)),
  };
}

const CJK = "\\u3000-\\u30ff\\u3400-\\u9fff\\uff00-\\uffef";
/** Words, or single Chinese and Japanese characters with the punctuation that must follow them. */
const PIECES = new RegExp(`[^\\s${CJK}]+\\s*|[${CJK}][。、！？」）：，ーっょゃゅッョャュ]*\\s*|\\s+`, "g");

function wrapText(ctx: Ctx, text: string, width: number): string[] {
  const lines = [""];
  for (const piece of text.match(PIECES) ?? []) {
    const line = lines[lines.length - 1];
    if (line && ctx.measureText((line + piece).trimEnd()).width > width) lines.push(piece);
    else lines[lines.length - 1] = line + piece;
  }
  return lines.map((line) => line.trimEnd());
}

interface TextStyle {
  size: number;
  weight: number;
  color: string;
  family: string;
  align?: CanvasTextAlign;
}

function setText(ctx: Ctx, { size, weight, color, family, align = "left" }: TextStyle) {
  ctx.font = `${weight} ${size}px ${family}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
}

/** Draws text at the largest size that fits and returns the last baseline. */
function fitText(ctx: Ctx, text: string, x: number, y: number, width: number, maxLines: number, style: TextStyle): number {
  let size = style.size;
  let lines: string[];
  do {
    setText(ctx, { ...style, size });
    lines = wrapText(ctx, text, width);
    if (lines.length <= maxLines && lines.every((line) => ctx.measureText(line).width <= width)) break;
    size -= 2;
  } while (size > style.size * 0.5);
  const leading = size * 1.18;
  lines.slice(0, maxLines).forEach((line, i) => ctx.fillText(line, x, y + size * 0.8 + i * leading, width));
  return y + size * 0.8 + (Math.min(lines.length, maxLines) - 1) * leading;
}

function drawFloor(ctx: Ctx, color: (name: string) => string) {
  ctx.fillStyle = color("--color-court");
  ctx.fillRect(0, 0, COURT_L, COURT_W);
  ctx.strokeStyle = color("--color-court-line");
  const { key, lines, board, rim } = COURT_END;
  for (const far of [false, true]) {
    ctx.save();
    if (far) {
      ctx.translate(COURT_L, COURT_W);
      ctx.rotate(Math.PI);
    }
    ctx.lineWidth = 4;
    ctx.fillStyle = color("--color-court-key");
    ctx.fillRect(key.x, key.y, key.width, key.height);
    ctx.strokeRect(key.x, key.y, key.width, key.height);
    ctx.stroke(new Path2D(lines));
    ctx.lineWidth = 8;
    ctx.stroke(new Path2D(board));
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(rim.cx, rim.cy, rim.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  ctx.lineWidth = 4;
  ctx.strokeRect(0, 0, COURT_L, COURT_W);
  ctx.beginPath();
  ctx.moveTo(COURT_L / 2, 0);
  ctx.lineTo(COURT_L / 2, COURT_W);
  ctx.moveTo(COURT_L / 2 + 180, COURT_W / 2);
  ctx.arc(COURT_L / 2, COURT_W / 2, 180, 0, Math.PI * 2);
  ctx.stroke();
}

/** What happened, one second after the call: the same drawing as components/PlayCourt.tsx. */
function drawCourt(ctx: Ctx, scene: SceneDetail, family: string) {
  const { read, resolve } = palette();
  const apron = 50;
  const depth = courtDepth(scene);
  const zoom = Math.min(W / (COURT_W + apron * 2), COURT_H / (depth + apron));
  const marks = 1 + (depth - COURT_L / 2) / COURT_L;
  const end = TOTAL_TIMELINE_STEPS - 1;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, COURT_TOP, W, COURT_H);
  ctx.clip();
  ctx.fillStyle = read("--color-court-run");
  ctx.fillRect(0, COURT_TOP, W, COURT_H);
  ctx.translate((W - COURT_W * zoom) / 2, COURT_TOP + apron * zoom);
  ctx.scale(zoom, zoom);

  ctx.save();
  ctx.beginPath();
  ctx.rect(-apron, -apron, COURT_W + apron * 2, depth + apron);
  ctx.clip();
  ctx.transform(0, 1, -1, 0, COURT_W, 0); // stand the court up, hoop at the top
  drawFloor(ctx, read);
  ctx.restore();

  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const move = moveLine(scene, "actual", portrait);
  const trails = Array.from({ length: 10 }, (_, slot) =>
    move && slot === scene.actual_actor_slot ? "" : polyline(futurePath(scene, "actual", slot), portrait)
  ).join("");
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = read("--color-chalk");
  ctx.lineWidth = 3 * marks;
  ctx.stroke(new Path2D(trails));
  ctx.globalAlpha = 1;
  if (move) {
    ctx.strokeStyle = resolve(LINE_COLOR[move.kind]);
    ctx.lineWidth = 7 * marks;
    ctx.setLineDash(move.kind === "pass" ? [24, 18] : []);
    ctx.stroke(new Path2D(move.d));
    ctx.setLineDash([]);
  }

  const players = resolveLastKnownPositions(scene, "actual", end);
  const ball = ballSlot(scene, "actual", end);
  for (const slot of [5, 6, 7, 8, 9, 0, 1, 2, 3, 4]) {
    const player = players[slot];
    if (!player?.pos) continue;
    const [x, y] = portrait(player.pos);
    ctx.globalAlpha = player.occluded ? 0.45 : 1;
    if (slot < 5) {
      const r = 48 * marks;
      ctx.fillStyle = read(slot === ball ? "--color-ball" : "--color-chalk");
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      setText(ctx, { size: r * 1.04, weight: 650, color: "#10201b", family, align: "center" });
      ctx.textBaseline = "middle";
      ctx.fillText(String(slot + 1), x, y + r * 0.06);
    } else {
      const r = 23 * marks;
      ctx.strokeStyle = read("--color-defense");
      ctx.lineWidth = r * 0.37;
      ctx.stroke(new Path2D(`M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}`));
    }
  }
  ctx.restore();
}

async function renderCard(t: TranslateFn, scene: SceneDetail, guess: ActionKey, source: string): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");

  const { read } = palette();
  const family = getComputedStyle(document.body).fontFamily;
  await document.fonts.load(`650 40px ${family}`).catch(() => {}); // the fallback font still reads well
  const ink = read("--ink");
  const muted = read("--muted");
  const action = scene.action as ActionKey;
  const { meta } = scene;

  ctx.fillStyle = read("--surface");
  ctx.fillRect(0, 0, W, H);

  // Brand, and where we are in the game
  ctx.save();
  ctx.translate(PAD, 52);
  ctx.scale(48 / 484, 48 / 484);
  ctx.translate(-270, -270);
  ctx.fillStyle = read("--color-ball");
  ctx.fill(new Path2D(LOGO_ORANGE));
  ctx.fillStyle = read("--mark");
  ctx.fill(new Path2D(LOGO_MARK));
  ctx.restore();
  setText(ctx, { size: 38, weight: 680, color: ink, family });
  ctx.fillText("CourtLab", PAD + 64, 89);
  const context = [
    t("play.moreMetaClock", { quarter: quarterShort(t, meta.period), clock: formatGameClock(meta.game_clock) }),
    meta.shot_clock ? t("play.shotClock", { sec: Math.round(meta.shot_clock) }) : "",
  ].filter(Boolean);
  setText(ctx, { size: 28, weight: 550, color: muted, family, align: "right" });
  ctx.fillText(context.join("  ·  "), W - PAD, 87, 660);

  // Verdict
  const verdict =
    guess === action
      ? t("play.calledIt", { did: didText(t, action) })
      : t("play.youSaid", { said: saidText(t, guess), did: didText(t, action) });
  const wide = W - PAD * 2;
  const below = fitText(ctx, verdict, PAD, 146, wide, 1, { size: 64, weight: 680, color: ink, family });
  const result = aftermath(t, scene);
  if (result) fitText(ctx, result, PAD, below + 30, wide, 2, { size: 32, weight: 450, color: muted, family });

  drawCourt(ctx, scene, family);

  // Call, result and model side by side
  const top = argmax(scene.scores);
  const columns = [
    { label: t("play.cardMyCall"), value: callLabel(t, guess) },
    { label: t("mode.actual"), value: actionLabel(t, action) },
    ...(top !== null
      ? [
          {
            label: t("play.cardModel"),
            value: `${actionLabel(t, ACTION_ORDER[top])} ${Math.round(scene.scores![top] * 100)}`,
          },
        ]
      : []),
  ];
  const gap = 36;
  const columnW = (wide - gap * (columns.length - 1)) / columns.length;
  columns.forEach(({ label, value }, i) => {
    const x = PAD + i * (columnW + gap);
    if (i > 0) {
      ctx.fillStyle = read("--rule");
      ctx.fillRect(x - gap / 2, 1064, 2, 96);
    }
    fitText(ctx, label, x, 1066, columnW, 1, { size: 26, weight: 550, color: muted, family });
    fitText(ctx, value, x, 1110, columnW, 1, { size: 46, weight: 680, color: ink, family });
  });

  // The score is easy to misread, so its meaning travels with the picture.
  if (top !== null) {
    fitText(ctx, t("play.scoreNote"), PAD, 1186, wide, 2, { size: 23, weight: 450, color: muted, family });
  }

  ctx.fillStyle = read("--rule");
  ctx.fillRect(PAD, 1262, wide, 2);
  setText(ctx, { size: 28, weight: 650, color: ink, family });
  const host = window.location.host;
  ctx.fillText(host, PAD, 1308, 380);
  const hostW = Math.min(380, ctx.measureText(host).width);
  setText(ctx, { size: 22, weight: 450, color: muted, family, align: "right" });
  ctx.fillText(source, W - PAD, 1307, wide - hostW - 32);

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no image"))), "image/png")
  );
}

function download(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000); // Safari reads it after the click
}

/**
 * Opens the share sheet on phones and tablets, and downloads the PNG everywhere else.
 * Resolves to false when the reader closes the share sheet.
 */
export async function saveCard(t: TranslateFn, scene: SceneDetail, guess: ActionKey, source: string): Promise<boolean> {
  const blob = await renderCard(t, scene, guess, source);
  const name = scene.id.replace(/[^\w-]+/g, "-").slice(-60);
  const file = new File([blob], `courtlab-${name}.png`, { type: "image/png" });
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return false;
      // Sharing was refused, so download instead.
    }
  }
  download(file);
  return true;
}
