/**
 * Cuts the film in the home page's opening (src/components/HomeFilm.astro) from the site's own
 * clips in src/assets/clips. Run it again after changing the list of shots:
 *
 *     node scripts/film/cut.mjs
 *
 * It needs ffmpeg on this computer. It writes three files into src/assets/film: the film, a
 * smaller copy for narrow screens, and the film's first frame as a still.
 *
 * The film is real footage only. Nothing is written over it, there is no sound, and no shot is
 * a still picture. VIGIL comes first, then other research: MILLY catching a skipped step, and
 * mistake detection. Cuts inside the VIGIL part are plain cuts. Between parts, and where the
 * film loops, the picture dips to the white of the page.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const clips = join(root, 'src', 'assets', 'clips');
const out = join(root, 'src', 'assets', 'film');

/** The frame: 16 by 9, the shape of the clips themselves, so no shot loses its top or bottom. */
const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 24;
/** A dip to white, in frames. */
const DIP = 8;

/** A 16:9 clip is shown whole. */
const whole = `scale=${WIDTH}:${HEIGHT}:flags=lanczos`;

/**
 * The shots, in order. `from` and `for` are seconds of the clip. `fit` makes the clip the size
 * of the frame. `opens` and `closes` mark the first and last shot of a part.
 *
 * The first shot starts one dip into its clip, because the film ends on the frames before it:
 * see below.
 */
const SHOTS = [
  // 1. VIGIL: the room, a spoken question, the body, the probe, the image, the score on the bed.
  { clip: 'vigil-projection', from: 0.3333, for: 4.4667, fit: whole },
  { clip: 'vigil-question', from: 0.4, for: 8.2, fit: whole },
  // Half of this clip is a model of the body with a black band over and under it. The shot is
  // the part between the bands, in the frame's shape.
  {
    clip: 'vigil-sensing',
    from: 1,
    for: 4.6,
    fit: `crop=1148:646:66:32,scale=${WIDTH}:${HEIGHT}:flags=lanczos`,
  },
  { clip: 'vigil-feedback', from: 6.333, for: 3.6, fit: whole },
  // A recording of a screen, 1280 by 660, on black: without the strip of the window over it
  // (its first 20 rows) and the dotted line along its left, right and lower edges. It is set a
  // little smaller on more black, near the top of the frame, so that the page's button, on the
  // film's lower right corner, is on the black and not on the reading in the picture's own
  // corner (on a phone too, where the button takes more of the film).
  {
    clip: 'vigil-view-scoring',
    from: 0.5,
    for: 5.5,
    fit: `crop=1276:636:2:20,scale=1204:600:flags=lanczos,pad=${WIDTH}:${HEIGHT}:38:12:black`,
  },
  { clip: 'vigil-projection', from: 7.625, for: 3.6, fit: whole, closes: true },
  // 2. Other research. MILLY catches a skipped step.
  { clip: 'milly-lapse', from: 1.5, for: 7, fit: whole, opens: true, closes: true },
  // 3. Mistake detection: the four panels of the results video, on their own white ground.
  {
    clip: 'mistake-results-wide',
    from: 0.3,
    for: 8,
    fit: `crop=956:734:112:42,scale=-2:${HEIGHT}:flags=lanczos,pad=${WIDTH}:${HEIGHT}:(ow-iw)/2:0:white`,
    opens: true,
    closes: true,
  },
];

// The film ends on the frames that lead up to its own first frame, rising out of white, so the
// loop has no seam and the first frame is a whole picture that can stand as the still.
const first = SHOTS[0];
const shots = [
  ...SHOTS,
  { clip: first.clip, from: first.from - DIP / FPS, for: DIP / FPS, fit: first.fit, opens: true },
];

const dip = (DIP / FPS).toFixed(4);
const inputs = shots.flatMap((shot) => [
  '-ss',
  String(shot.from),
  '-t',
  String(shot.for),
  '-i',
  join(clips, `${shot.clip}.mp4`),
]);
const chains = shots.map((shot, i) => {
  const steps = [`fps=${FPS}`, shot.fit, 'setsar=1', 'format=yuv420p', 'setpts=PTS-STARTPTS'];
  if (shot.opens) steps.push(`fade=t=in:st=0:d=${dip}:color=white`);
  if (shot.closes)
    steps.push(`fade=t=out:st=${(shot.for - DIP / FPS).toFixed(4)}:d=${dip}:color=white`);
  return `[${i}:v]${steps.join(',')}[v${i}]`;
});
const film = `${chains.join(';')};${shots.map((_, i) => `[v${i}]`).join('')}concat=n=${shots.length}:v=1:a=0[film]`;

const ffmpeg = (args) =>
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' });
const encode = (name, size, crf) =>
  ffmpeg([
    ...inputs,
    '-filter_complex',
    `${film};[film]${size ? `scale=${size}:flags=lanczos` : 'null'}[out]`,
    '-map',
    '[out]',
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'veryslow',
    '-crf',
    String(crf),
    '-profile:v',
    'high',
    '-pix_fmt',
    'yuv420p',
    '-g',
    String(FPS * 2),
    '-movflags',
    '+faststart',
    join(out, name),
  ]);

mkdirSync(out, { recursive: true });
encode('home-film.mp4', null, 24);
encode('home-film-small.mp4', '864:486', 27);
ffmpeg([
  '-i',
  join(out, 'home-film.mp4'),
  '-frames:v',
  '1',
  '-q:v',
  '2',
  join(out, 'home-film.jpg'),
]);

const seconds = shots.reduce((sum, shot) => sum + shot.for, 0);
console.log(`The film is ${seconds.toFixed(1)} seconds long.`);
for (const name of ['home-film.mp4', 'home-film-small.mp4', 'home-film.jpg']) {
  console.log(`${name}: ${(statSync(join(out, name)).size / 1e6).toFixed(2)} MB`);
}
