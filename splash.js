const modes = ['soft-float', 'happy-bump', 'orbit'];
function choose(mode) {
  if (mode !== 'random') return modes.includes(mode) ? mode : modes[0];
  const key = 'splashCycle';
  try {
    const [last, ...queue] = (sessionStorage.getItem(key) || '').split(',');
    let remaining = modes.filter((name) => queue.includes(name));
    if (!remaining.length) remaining = [...modes];
    const choices = remaining.filter((name) => name !== last);
    const pick = choices[Math.floor(Math.random() * choices.length)] || remaining[0];
    sessionStorage.setItem(key, [pick, ...remaining.filter((name) => name !== pick)].join(','));
    return pick;
  } catch {
    return modes[Math.floor(Math.random() * modes.length)];
  }
}

export function startSplash(svg, mode) {
  const selected = choose(mode);
  svg.dataset.animation = selected;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const original = svg.cloneNode(true);
  let visible = false,
    draw,
    frame,
    start;
  function tick(now) {
    start ??= now;
    draw(((now - start) % 6000) / 6000);
    frame = requestAnimationFrame(tick);
  }
  function sync() {
    cancelAnimationFrame(frame);
    if (motion.matches) {
      if (draw) svg.replaceChildren(...original.cloneNode(true).childNodes);
      draw = start = undefined;
    } else if (visible && !document.hidden) {
      draw ??= create(svg, selected);
      frame = requestAnimationFrame(tick);
    }
  }
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(svg);
  document.addEventListener('visibilitychange', sync);
  motion.addEventListener('change', sync);
}
const tau = Math.PI * 2,
  { sin, cos, abs, exp, pow } = Math;
const set = (e, k, v) => e.setAttribute(k, v);
const move = (e, x, y, a, s = 1, h = s, cx = 0, cy = 0) =>
  set(
    e,
    'transform',
    'translate(' +
      x +
      ' ' +
      y +
      ') rotate(' +
      a +
      ') scale(' +
      s +
      ' ' +
      h +
      ') translate(' +
      -cx +
      ' ' +
      -cy +
      ')',
  );
function node(g, name, attrs) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const k in attrs) set(e, k, attrs[k]);
  g.append(e);
  return e;
}
function create(svg, mode) {
  const [rings, shine, rays, purple, green, last] = svg.children;
  const stars = [...shine.children, last],
    eyes = [...purple.querySelectorAll('ellipse')],
    smile = purple.lastElementChild,
    happy = green.querySelector('path');
  const wave = [...rings.children];
  if (mode === 'soft-float') wave.push(node(rings, 'circle', { cx: 300, cy: 245 }));
  const details = node(svg, 'g', {});
  const glitter = Array.from({ length: mode === 'happy-bump' ? 14 : 6 }, (_, i) =>
    node(details, 'path', {
      d: 'M0 -9Q1 -1 8 0Q1 1 0 9Q-1 1 -8 0Q-1 -1 0 -9',
      fill: ['#fff', '#c1f584', '#b9a4ff'][i % 3],
    }),
  );
  const trails =
    mode === 'orbit'
      ? [0, 1].map((_, i) =>
          Array.from({ length: 20 }, (_, k) =>
            node(rings, 'circle', {
              fill: i ? '#c1f584' : '#af99ff',
              stroke: 'none',
              r: 5 - k * 0.2,
              opacity: (1 - k / 20) ** 2,
            }),
          ),
        )
      : [];
  function draw(t) {
    const p = t * tau,
      beat = (t * 2) % 1,
      hit = exp(-((beat - 0.44) ** 2) / 0.003),
      hop = sin(Math.PI * Math.min(1, Math.max(0, (beat - 0.13) / 0.31)));
    let x = 215,
      y = 234,
      u = 394,
      w = 255,
      a = -14,
      b = 13,
      s = 1,
      h = 1,
      r = 1,
      k = 1,
      joy = 0;
    if (mode === 'soft-float') {
      x += 6 * sin(p);
      y += 11 * sin(p * 2);
      a += 4 * sin(p);
      u -= 6 * sin(p);
      w += 10 * sin(2 * p - 1.2);
      b -= 5 * sin(p - 0.75);
      joy = 0.5 + 0.5 * sin(2 * p - 1);
    } else if (mode === 'happy-bump') {
      const pull = sin(Math.PI * Math.min(1, beat / 0.44)),
        back = sin(Math.PI * Math.max(0, (beat - 0.44) / 0.56)) * exp(-3 * Math.max(0, beat - 0.44));
      const gap = 35 * pull + 62 * back - 10 * hit;
      x -= gap;
      u += gap;
      const jump = back * 47;
      y -= hop * (t < 0.5 ? 45 : 22) + jump;
      w -= hop * (t < 0.5 ? 22 : 52) + jump;
      a += 14 * hit - 12 * pull + 11 * back;
      b += 12 * pull - 15 * hit - 11 * back;
      s = 1 - 0.09 * hit - 0.05 * hop + 0.05 * back;
      h = 1 / s;
      r = s;
      k = h;
      joy = hit + 0.55 * back;
    } else {
      const q = p - 0.32 * sin(2 * p),
        z = sin(q);
      x = 300 - 105 * cos(q);
      u = 300 + 105 * cos(q);
      y = 235 - 98 * z;
      w = 240 + 98 * z;
      a = -14 + 13 * sin(q * 2);
      b = 13 - 13 * sin(q * 2);
      s = h = 0.91 - 0.14 * z * z - 0.04 * z;
      r = k = 0.94 - 0.12 * z * z + 0.04 * z;
      joy = abs(z);
      if (cos(q) < 0 && purple.nextElementSibling === green) svg.insertBefore(green, purple);
      if (cos(q) >= 0 && green.nextElementSibling === purple) svg.insertBefore(purple, green);
      trails.forEach((line, i) =>
        line.forEach((dot, j) => {
          let ang = p * 2 + i * Math.PI - j * 0.034;
          set(dot, 'cx', 300 + 243 * cos(ang));
          set(dot, 'cy', 231 + 167 * sin(ang));
        }),
      );
    }
    move(purple, x, y, a, s, h, 215, 234);
    move(green, u, w, b, r, k, 394, 255);
    const blink = (c) => exp(-(((t - c) / 0.013) ** 2));
    eyes.forEach((eye, i) => {
      const wink =
        mode === 'happy-bump' ? (i ? blink(0.22) + blink(0.72) : blink(0.22)) : blink(0.185) + blink(0.682);
      set(eye, 'ry', 22 - 19.8 * wink);
      set(eye, 'cx', 202 + i * 62 + 4 * cos(p));
    });
    set(smile, 'd', 'M195 259Q230 ' + (310 + 15 * joy) + ' 275 259');
    set(
      happy,
      'd',
      'M329 235q13 ' +
        (-28 - 7 * joy) +
        ' 27 0M395 235q14 ' +
        (-28 - 7 * joy) +
        ' 28 0M343 273q33 ' +
        (43 + 13 * joy) +
        ' 69 0',
    );
    wave.forEach((c, i) => {
      if (mode === 'soft-float') {
        const f = (i / 4 + t) % 1;
        set(c, 'r', 130 + 265 * f);
        set(c, 'opacity', Math.min(1, 5 * f, 5 * (1 - f)));
        set(c, 'stroke', '#403e50');
      } else if (mode === 'happy-bump') {
        const f = (beat + 0.56 + i / 3) % 1;
        set(c, 'r', 142 + 271 * f);
        set(c, 'opacity', Math.min(1, 6 * f, 4 * (1 - f)));
        set(c, 'stroke', i === 1 ? '#484156' : '#3b394c');
      } else {
        set(c, 'cy', 231);
        set(c, 'r', 198 + 51 * i + 6 * sin(p * 2 + i));
        move(c, 300, 231, 16 * sin(p + i), 1, 0.68 + 0.06 * cos(p + i), 300, 231);
        set(c, 'stroke', '#46435a');
      }
    });
    const swing = mode === 'orbit' ? 0 : x - 215,
      lift = mode === 'orbit' ? 0 : y - 234;
    move(
      rays,
      286 + swing,
      94 + lift,
      mode === 'orbit' ? 7 * sin(2 * p) : a + 14,
      mode === 'orbit'
        ? 0.92 - 0.85 * abs(sin(p))
        : mode === 'happy-bump'
          ? 0.68 + 0.65 * hit
          : 1 + 0.11 * sin(2 * p),
      undefined,
      286,
      94,
    );
    stars.forEach((e, i) => {
      const [cx, cy] = [
          [464, 76],
          [92, 170],
          [523, 326],
        ][i],
        ph = p + i * 2;
      let X = cx + 9 * cos(ph),
        Y = cy + 12 * sin(ph),
        rot = 16 * sin(ph * 2),
        scale = 0.72 + 0.35 * cos(3 * p + i * 2);
      if (mode === 'happy-bump') {
        X += i === 1 ? -26 : 18;
        Y += i === 1 ? -54 : 0;
        rot = beat * 180;
        scale = 0.58 + 0.7 * hit + 0.24 * cos(ph * 2);
      }
      if (mode === 'orbit') {
        X = 300 + 245 * cos(ph);
        Y = 231 + 171 * sin(ph);
        rot = 360 * t;
        scale = 0.7 + 0.25 * cos(3 * ph);
      }
      move(e, X, Y, rot, scale, scale, cx, cy);
    });
    glitter.forEach((e, i) => {
      const ph = i * 2.4 + p;
      if (mode === 'happy-bump') {
        const f = (beat + 0.56) % 1,
          ang = (i * tau) / glitter.length,
          dist = (1 - (1 - f) ** 4) * (128 + 42 * (i % 3));
        move(
          e,
          300 + dist * cos(ang),
          220 + dist * sin(ang) + 55 * f * f,
          360 * f + i * 24,
          1.15 * sin(Math.PI * pow(f, 0.65)) ** 2,
        );
      } else {
        const theta = mode === 'orbit' ? (i * tau) / 6 - p : (i * tau) / 6 + 0.4 + 0.08 * sin(ph);
        move(
          e,
          300 + (mode === 'orbit' ? 225 : 254) * cos(theta),
          225 + 175 * sin(theta),
          t * 180,
          0.8 * ((1 + cos(i * 4 + 3 * p)) / 2) ** 3,
        );
      }
    });
  }
  return draw;
}
