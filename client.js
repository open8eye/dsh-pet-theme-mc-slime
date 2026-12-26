/* dsh-pet-theme-mc-slime — vanilla-style Minecraft slime desktop pet for the DSH Web GUI.
 *
 * One self-contained lazy-CJS client bundle (window.__ModuleLoader__.load).
 * The pet is painted with Canvas 2D into the shell's overlay slot. No image
 * or audio assets, no imports beyond the shared React module.
 *
 * Behaviour:
 *   - normal: the slime hops around in place (Minecraft slime hop).
 *   - click:  the whole body flashes red (damage tint), one HP is deducted
 *             from the large slime's 16 HP; the health hearts show up.
 *   - 0 HP:   the slime bursts into little slimes that hop away, then a new
 *             full slime hops in from the right edge.
 *   - model deep-thinking: a pixel question mark bobs above its head.
 *
 * Drag the slime to move it; the position is remembered in localStorage.
 */
;(() => {
  'use strict'

  const ID = 'dsh-pet-theme-mc-slime'
  const OVERLAY_ID = 'mc-slime-pet'
  const STORAGE_KEY = 'dsh-pet-theme-mc-slime:position:v1'

  /* ------------------------------------------------------------------ */
  /* math                                                                */
  /* ------------------------------------------------------------------ */

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)
  const frac = x => x - Math.floor(x)
  const easeOutCubic = t => 1 - Math.pow(1 - t, 3)
  const easeInQuad = t => t * t
  const easeInOutQuad = t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)
  const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
  const easeOutBack = (t, s) => {
    const u = t - 1
    const c = s === undefined ? 1.70158 : s
    return 1 + (c + 1) * u * u * u + c * u * u
  }
  /** 1 at `center`, 0 outside `width` around it (smooth cosine pulse). */
  const pulse = (u, center, width) => {
    const d = Math.abs(u - center) / (width / 2)
    return d >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * d)
  }

  /* ------------------------------------------------------------------ */
  /* timeline (pure, unit-testable)                                      */
  /* ------------------------------------------------------------------ */

  const PHASES = [
    { name: 'idle', ms: 1700 },
    { name: 'hop', ms: 620 },
    { name: 'settle', ms: 260 },
    { name: 'pause', ms: 700 },
    { name: 'look', ms: 1050 },
    { name: 'question', ms: 1150 },
    { name: 'swell', ms: 520 },
    { name: 'split', ms: 360 },
    { name: 'scatter', ms: 1900 },
    { name: 'gap', ms: 380 },
    { name: 'enter', ms: 1500 },
    { name: 'settle2', ms: 300 },
  ]
  let clock = 0
  for (const phase of PHASES) {
    phase.start = clock
    clock += phase.ms
  }
  const CYCLE_TOTAL = clock
  const IDX = {}
  PHASES.forEach((phase, index) => { IDX[phase.name] = index })

  function locate(time) {
    const t = ((time % CYCLE_TOTAL) + CYCLE_TOTAL) % CYCLE_TOTAL
    for (let i = PHASES.length - 1; i >= 0; i--) {
      const phase = PHASES[i]
      if (t >= phase.start) {
        return { name: phase.name, index: i, u: (t - phase.start) / phase.ms, local: t - phase.start, dur: phase.ms }
      }
    }
    return { name: 'idle', index: 0, u: 0, local: 0, dur: PHASES[0].ms }
  }

  /* ------------------------------------------------------------------ */
  /* layout                                                              */
  /* ------------------------------------------------------------------ */

  const BODY_W = 84
  const BODY_H = 80
  const ART_UNIT = 16            // art pixels across the 8x8 front face at 2x
  const SPRITE_W = (BODY_W / ART_UNIT) * 20
  const SPRITE_H = (BODY_W / ART_UNIT) * 20
  const MAX_HP = 16              // Minecraft large slime health
  const HEART_COUNT = 8          // 16 HP = 8 hearts (one click = half a heart)
  const HURT_MS = 320            // red damage-flash duration
  const PATROL_SHIFT = 36        // logical px the slime hops sideways
  const PATROL_HOP_MS = 1000     // a slow, soft hop
  const PATROL_SETTLE_MS = 300
  // Normal animation, one calm loop (≈27 s): mostly resting, a slow look
  // around, and only two gentle hops (one out, one back).
  const PATROL = [
    { kind: 'rest', ms: 4500 },
    { kind: 'look', ms: 1600, lookX: -0.85 },
    { kind: 'rest', ms: 1500 },
    { kind: 'hop', ms: PATROL_HOP_MS + PATROL_SETTLE_MS, dir: 1 },
    { kind: 'rest', ms: 4500 },
    { kind: 'look', ms: 1600, lookX: 0.85 },
    { kind: 'rest', ms: 2000 },
    { kind: 'hop', ms: PATROL_HOP_MS + PATROL_SETTLE_MS, dir: -1 },
    { kind: 'rest', ms: 4500 },
    { kind: 'look', ms: 1600, lookX: -0.85 },
    { kind: 'rest', ms: 3000 },
  ]
  const PATROL_TOTAL = PATROL.reduce((sum, segment) => sum + segment.ms, 0)
  const SPLIT_START = PHASES[IDX.split].start
  const SPLIT_DURATION = CYCLE_TOTAL - SPLIT_START

  /**
   * Resolve the pet's scale, resting X and ground line for a viewport.
   * @param {number} w CSS width of the overlay.
   * @param {number} h CSS height of the overlay.
   * @param {{fx?: number, bottomFrac?: number}|null} pref Saved drag preference.
   */
  function createLayout(w, h, pref) {
    const k = Math.max(0.72, Math.min(1.18, Math.min(w, h) / 880))
    let bottom = pref && Number.isFinite(pref.bottomFrac)
      ? pref.bottomFrac * h
      : Math.max(104 * k, Math.min(170, h * 0.17))
    bottom = clamp(bottom, 84, Math.max(84, h - 130))
    let restX = pref && Number.isFinite(pref.fx) ? pref.fx * w : w - 150 * k
    restX = clamp(restX, 90, Math.max(90, w - 70 * k))
    return { w, h, k, groundY: h - bottom, restX, bodyW: BODY_W * k, bodyH: BODY_H * k }
  }

  /* ------------------------------------------------------------------ */
  /* vanilla slime particles (green squares, deterministic)              */
  /* ------------------------------------------------------------------ */

  function mulberry32(seed) {
    let a = seed >>> 0
    return () => {
      a = (a + 0x6D2B79F5) | 0
      let t = Math.imul(a ^ (a >>> 15), 1 | a)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
  const rnd = mulberry32(0x51A7E5)

  // Vanilla slime.png outer-shell greens.
  const OUTER_HEX = ['#73c262', '#62b64a', '#7bca62', '#5aaa43', '#7bce6a']

  const SPLIT_P = []
  for (let i = 0; i < 22; i++) {
    const angle = -Math.PI / 2 + (rnd() - 0.5) * Math.PI * 1.9
    const speed = 120 + rnd() * 300
    SPLIT_P.push({
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      g: 900,
      r: 2 + rnd() * 3.5,
      life: 520 + rnd() * 300,
      color: OUTER_HEX[i % OUTER_HEX.length],
    })
  }

  const DUST_P = []
  for (let i = 0; i < 6; i++) {
    DUST_P.push({
      dir: i % 2 === 0 ? -1 : 1,
      speed: 26 + rnd() * 64,
      rise: 6 + rnd() * 18,
      size: 2 + rnd() * 3,
    })
  }

  function splitParticles(age, L) {
    const out = []
    if (age < 0) return out
    const k = L.k
    const a = age / 1000
    const sx = L.restX
    const sy = L.groundY - BODY_H * k * 0.5
    for (const p of SPLIT_P) {
      if (age > p.life) continue
      const lifeT = age / p.life
      out.push({
        x: sx + p.vx * k * a,
        y: sy + p.vy * k * a + 0.5 * p.g * k * a * a,
        r: p.r * k,
        alpha: clamp(1 - lifeT * lifeT, 0, 1),
        color: p.color,
      })
    }
    return out
  }

  const enterX = (u, L) => {
    const startX = L.w + 70 * L.k
    return startX + (L.restX - startX) * easeOutCubic(clamp(u, 0, 1))
  }

  function dustAt(t, L) {
    const events = [
      { time: PHASES[IDX.hop].start + PHASES[IDX.hop].ms * 0.86, x: L.restX },
      { time: PHASES[IDX.enter].start + PHASES[IDX.enter].ms / 3, x: enterX(1 / 3, L) },
      { time: PHASES[IDX.enter].start + (PHASES[IDX.enter].ms * 2) / 3, x: enterX(2 / 3, L) },
      { time: PHASES[IDX.enter].start + PHASES[IDX.enter].ms, x: L.restX },
    ]
    const out = []
    for (const event of events) {
      const age = t - event.time
      if (age < 0 || age > 320) continue
      const a = age / 1000
      const fade = 1 - age / 320
      for (let i = 0; i < 5; i++) {
        const p = DUST_P[i]
        out.push({
          x: event.x + p.dir * (12 + p.speed * a) * L.k,
          y: L.groundY - 2 * L.k - p.rise * a * L.k,
          r: (2 + p.size) * L.k * (1 + a * 1.2),
          alpha: 0.55 * fade,
          color: OUTER_HEX[i % OUTER_HEX.length],
        })
      }
    }
    return out
  }

  /* ------------------------------------------------------------------ */
  /* little slimes                                                       */
  /* ------------------------------------------------------------------ */

  const MINI_SPECS = [
    { dir: -1, size: 0.46, offset: -14, hops: 5, arc: 58, look: -0.9 },
    { dir: -1, size: 0.38, offset: 16, hops: 6, arc: 44, look: -0.9 },
    { dir: 1, size: 0.42, offset: 26, hops: 4, arc: 52, look: 0.9 },
  ]

  function sampleMinis(sinceSplit, L) {
    const out = []
    if (sinceSplit < 0) return out
    const splitMs = PHASES[IDX.split].ms
    const scatterMs = PHASES[IDX.scatter].ms
    if (sinceSplit > splitMs + scatterMs + 80) return out
    const k = L.k
    for (const spec of MINI_SPECS) {
      const startX = L.restX + spec.offset * k
      const endX = spec.dir < 0 ? -80 * k : L.w + 80 * k
      const pop = easeOutBack(clamp(sinceSplit / 170, 0, 1))
      let x
      let yOff
      let hp
      let alpha = 1
      if (sinceSplit < splitMs) {
        const q = clamp(sinceSplit / splitMs, 0, 1)
        x = startX + spec.dir * 16 * k * easeOutCubic(q)
        yOff = 30 * k * 4 * q * (1 - q)
        hp = q
      } else {
        const q = clamp((sinceSplit - splitMs) / scatterMs, 0, 1)
        const x0 = startX + spec.dir * 16 * k
        x = x0 + (endX - x0) * easeInOutQuad(q)
        hp = q >= 1 ? 1 : frac(q * spec.hops)
        yOff = spec.arc * k * 4 * hp * (1 - hp)
        alpha = q > 0.86 ? clamp(1 - (q - 0.86) / 0.14, 0, 1) : 1
      }
      const land = Math.max(0, hp - 0.82) / 0.18
      out.push({
        x,
        y: L.groundY - yOff,
        scale: spec.size * pop,
        sx: 1 - 0.05 * Math.sin(Math.PI * hp) + 0.11 * land,
        sy: 1 + 0.06 * Math.sin(Math.PI * hp) - 0.14 * land,
        rot: spec.dir * 0.05 * Math.sin(Math.PI * hp),
        lookX: spec.look,
        lookY: 0,
        eyeOpen: 1,
        mouth: 'smile',
        alpha,
      })
    }
    return out
  }

  /* ------------------------------------------------------------------ */
  /* the question mark                                                   */
  /* ------------------------------------------------------------------ */

  function questionAt(name, u) {
    if (name === 'look') {
      const q = clamp((u - 0.8) / 0.2, 0, 1)
      if (q <= 0) return null
      return { alpha: easeOutCubic(q), scale: 0.4 + 0.6 * easeOutBack(q), bob: 0 }
    }
    if (name === 'question') {
      const bob = Math.sin(u * Math.PI * 2 * 1.6)
      const pop = u < 0.16 ? 1 + 0.12 * Math.sin((Math.PI * u) / 0.16) : 1
      return { alpha: 1, scale: pop, bob }
    }
    if (name === 'swell') {
      const q = clamp(1 - u / 0.4, 0, 1)
      if (q <= 0) return null
      return { alpha: q, scale: 1 + 0.06 * (1 - q), bob: 0 }
    }
    return null
  }

  /* ------------------------------------------------------------------ */
  /* sample the whole scene for one instant                              */
  /* ------------------------------------------------------------------ */

  /**
   * @param {number} time Milliseconds on the looping timeline.
   * @param {ReturnType<typeof createLayout>} L Layout.
   * @param {{pointer?: {x:number,y:number,active:boolean}, poke?: number}} [opts]
   */
  function sampleCycle(time, L, opts) {
    opts = opts || {}
    const pointer = opts.pointer || null
    const t = ((time % CYCLE_TOTAL) + CYCLE_TOTAL) % CYCLE_TOTAL
    const loc = locate(t)
    const name = loc.name
    const u = loc.u
    const k = L.k
    const scene = {
      phase: name, u, slime: null, minis: [], question: null,
      particles: [], dust: [],
    }
    const plx = pointer && pointer.active ? clamp(pointer.x, -1, 1) : 0
    const ply = pointer && pointer.active ? clamp(pointer.y, -1, 1) : 0
    const slime = (x, yOff, sx, sy, rot, lookX, lookY, eyeOpen, mouth, alpha, scale) => ({
      x,
      y: L.groundY - yOff,
      sx, sy, rot, lookX, lookY, eyeOpen, mouth,
      alpha: alpha === undefined ? 1 : alpha,
      scale: scale === undefined ? 1 : scale,
    })

    switch (name) {
      case 'idle': {
        const breathe = Math.sin(u * Math.PI * 2)
        const blink = pulse(u, 0.52, 0.1)
        scene.slime = slime(L.restX, 0, 1 - 0.014 * breathe, 1 + 0.022 * breathe, 0,
          plx * 0.6, ply * 0.5, 1 - 0.92 * blink, 'smile', 1, 1)
        break
      }
      case 'hop': {
        const air = clamp((u - 0.1) / 0.76, 0, 1)
        const yOff = 82 * k * 4 * air * (1 - air)
        let sx = 1
        let sy = 1
        if (u < 0.1) {
          const q = easeOutCubic(u / 0.1)
          sy = 1 - 0.16 * q
          sx = 1 + 0.15 * q
        } else if (u < 0.86) {
          const q = Math.sin((Math.PI * (u - 0.1)) / 0.76)
          sy = 1.07 - 0.03 * q
          sx = 0.95 + 0.03 * q
        } else {
          const q = easeInQuad((u - 0.86) / 0.14)
          sy = 1 - 0.13 * q
          sx = 1 + 0.11 * q
        }
        scene.slime = slime(L.restX - 14 * k * Math.sin(Math.PI * u), yOff, sx, sy,
          0.03 * Math.sin(Math.PI * air), 0.2, -0.05, 1, 'smile', 1, 1)
        break
      }
      case 'settle':
      case 'settle2': {
        const decay = Math.exp(-3.4 * u)
        const osc = Math.cos(5.6 * u)
        const blink = name === 'settle2' ? pulse(u, 0.7, 0.14) : 0
        scene.slime = slime(L.restX, 0, 1 + 0.11 * decay * osc, 1 - 0.13 * decay * osc, 0,
          plx * 0.5, ply * 0.4, 1 - 0.9 * blink, 'smile', 1, 1)
        break
      }
      case 'pause': {
        const breathe = Math.sin(u * Math.PI * 2)
        const blink = pulse(u, 0.62, 0.16)
        scene.slime = slime(L.restX, 0, 1 - 0.012 * breathe, 1 + 0.02 * breathe, 0,
          plx * 0.8, ply * 0.7, 1 - 0.92 * blink, 'smile', 1, 1)
        break
      }
      case 'look': {
        let env
        if (u < 0.22) env = easeOutCubic(u / 0.22)
        else if (u < 0.84) env = 1
        else env = 1 - easeInOutCubic((u - 0.84) / 0.16)
        scene.slime = slime(L.restX + 7 * k * env, 0, 1 + 0.03 * env, 1 - 0.02 * env,
          0.075 * env, 0.85 * env, 0.08 * env, 1 + 0.06 * env, 'neutral', 1, 1)
        break
      }
      case 'question': {
        const q = easeOutCubic(clamp(u / 0.12, 0, 1))
        const hop = u < 0.16 ? 18 * k * Math.sin((Math.PI * u) / 0.16) : 0
        scene.slime = slime(L.restX + 5 * k, hop, 1.02, 0.99,
          -0.055 + 0.012 * Math.sin(u * Math.PI * 4), 0.45 * q, -0.45 * q, 1.16, 'o', 1, 1)
        break
      }
      case 'swell': {
        const puff = easeOutCubic(clamp(u / 0.75, 0, 1))
        const settle = easeOutCubic(clamp(u / 0.3, 0, 1))
        const jig = Math.sin(u * Math.PI * 8) * u
        scene.slime = slime(L.restX, 0, 1 + 0.05 * jig, 1 - 0.04 * jig,
          -0.055 * (1 - settle) + 0.02 * Math.sin(u * Math.PI * 6) * u,
          0.45 * (1 - settle), -0.45 * (1 - settle), 1.2, 'O', 1, 1 + 0.17 * puff)
        break
      }
      case 'split': {
        const q = clamp(u / 0.34, 0, 1)
        if (q < 1) {
          scene.slime = slime(L.restX, 0, 1 + 0.1 * q, 1 + 0.1 * q, 0, 0, 0, 1.25, 'O', 1 - q, 1.17 * (1 + 0.14 * q))
        }
        break
      }
      case 'enter': {
        const startX = L.w + 70 * k
        const x = startX + (L.restX - startX) * easeOutCubic(u)
        const hops = 3
        const hp = u >= 1 ? 1 : frac(u * hops)
        const yOff = 72 * k * 4 * hp * (1 - hp)
        const land = Math.max(0, hp - 0.82) / 0.18
        const settleLook = easeInOutCubic(clamp((u - 0.75) / 0.25, 0, 1))
        scene.slime = slime(x, yOff,
          1 - 0.03 * Math.sin(Math.PI * hp) + 0.1 * land,
          1 + 0.05 * Math.sin(Math.PI * hp) - 0.13 * land,
          -0.05 * (1 - u), -0.8 * (1 - settleLook), -0.04, 1, 'smile', 1, 1)
        break
      }
      default:
        break
    }

    // The question mark lives above the head across look/question/swell.
    const q = questionAt(name, u)
    if (q && scene.slime) {
      const top = scene.slime.y - SPRITE_H * k * scene.slime.sy * scene.slime.scale
      scene.question = {
        x: scene.slime.x + 34 * k,
        y: top - 26 * k + q.bob * 4 * k,
        scale: q.scale,
        alpha: q.alpha,
      }
    }

    const sinceSplit = t - PHASES[IDX.split].start
    if (sinceSplit >= 0 && sinceSplit < 950) scene.particles = splitParticles(sinceSplit, L)
    scene.dust = dustAt(t, L)

    if (name === 'split' || name === 'scatter') scene.minis = sampleMinis(sinceSplit, L)

    // A click while the pet is busy gives it a little jelly boing.
    const poke = clamp(opts.poke || 0, 0, 1)
    if (poke > 0 && scene.slime) {
      const p = Math.sin(Math.PI * poke)
      scene.slime.sy *= 1 - 0.09 * p
      scene.slime.sx *= 1 + 0.08 * p
    }

    return scene
  }

  /** Idle breathing/blink pose for the given 0..1 slice of the idle phase. */
  function sampleIdlePose(u, L, opts, x) {
    const idle = PHASES[IDX.idle]
    const scene = sampleCycle(idle.start + clamp(u, 0, 1) * idle.ms, L, opts)
    if (x !== undefined && scene.slime) scene.slime.x = x
    return scene
  }

  /** Idle pose leaning and glancing toward `lookX` (-1 left, 1 right). */
  function sampleLook(u, L, lookX, opts, x) {
    const scene = sampleIdlePose(u, L, opts, x === undefined ? L.restX : x)
    if (scene.slime) {
      // Ease the glance in and out so the head does not snap.
      const env = u < 0.22
        ? easeOutCubic(u / 0.22)
        : u > 0.78 ? 1 - easeInOutCubic((u - 0.78) / 0.22) : 1
      const s = scene.slime
      s.lookX = lookX * env
      s.lookY = 0.05 * env
      s.rot = 0.045 * lookX * env
      s.x += 4 * L.k * lookX * env
      s.mouth = 'smile'
    }
    return scene
  }

  /**
   * One slow sideways hop from `fromX` to `toX` with a soft arc and squash,
   * then the settle bounce. ~1.3 s end to end.
   */
  function samplePatrolHop(fromX, toX, elapsed, L, lookX, opts) {
    const empty = { phase: 'idle', u: 0, slime: null, minis: [], question: null, particles: [], dust: [], health: null }
    const dir = Math.sign(toX - fromX)
    if (elapsed < PATROL_HOP_MS) {
      const u = clamp(elapsed / PATROL_HOP_MS, 0, 1)
      const air = clamp((u - 0.08) / 0.84, 0, 1)
      const yOff = 70 * L.k * 4 * air * (1 - air)
      let sx = 1
      let sy = 1
      if (u < 0.1) {
        const q = easeOutCubic(u / 0.1)
        sy = 1 - 0.12 * q
        sx = 1 + 0.1 * q
      } else if (u < 0.88) {
        const q = Math.sin((Math.PI * (u - 0.1)) / 0.78)
        sy = 1.04 - 0.02 * q
        sx = 0.97 + 0.02 * q
      } else {
        const q = easeInQuad((u - 0.88) / 0.12)
        sy = 1 - 0.1 * q
        sx = 1 + 0.09 * q
      }
      return {
        ...empty,
        u,
        slime: {
          x: fromX + (toX - fromX) * easeInOutQuad(u),
          y: L.groundY - yOff,
          sx, sy,
          rot: dir * 0.02 * Math.sin(Math.PI * air),
          lookX, lookY: 0, eyeOpen: 1, mouth: 'smile', alpha: 1, scale: 1,
        },
      }
    }
    const u = clamp((elapsed - PATROL_HOP_MS) / PATROL_SETTLE_MS, 0, 1)
    const decay = Math.exp(-3.4 * u)
    const osc = Math.cos(5.6 * u)
    return {
      ...empty,
      u,
      slime: {
        x: toX,
        y: L.groundY,
        sx: 1 + 0.09 * decay * osc,
        sy: 1 - 0.11 * decay * osc,
        rot: 0,
        lookX, lookY: 0, eyeOpen: 1, mouth: 'smile', alpha: 1, scale: 1,
      },
    }
  }

  /**
   * Normal animation: a calm 27.4 s patrol — long rests, a slow look left, one
   * soft hop to the right, a look right, then one soft hop back. Two hops per
   * loop (about one every 13–14 s), not a constant bounce.
   * @param {number} time Milliseconds since the idle loop started.
   */
  function sampleIdleLoop(time, L, opts) {
    let t = ((time % PATROL_TOTAL) + PATROL_TOTAL) % PATROL_TOTAL
    let x = L.restX
    for (const segment of PATROL) {
      if (t < segment.ms) {
        if (segment.kind === 'rest') return sampleIdlePose(t / segment.ms, L, opts, x)
        if (segment.kind === 'look') return sampleLook(t / segment.ms, L, segment.lookX, opts, x)
        const toX = x + segment.dir * PATROL_SHIFT * L.k
        return samplePatrolHop(x, toX, t, L, segment.dir * 0.6, opts)
      }
      t -= segment.ms
      if (segment.kind === 'hop') x += segment.dir * PATROL_SHIFT * L.k
    }
    return sampleIdlePose(0, L, opts, x)
  }

  /**
   * Deep-thinking pose: sits still, looks up, and a pixel "?" bobs overhead.
   * @param {number} time Milliseconds since thinking started.
   */
  function sampleThinking(time, L, opts) {
    const idle = PHASES[IDX.idle]
    const scene = sampleCycle(idle.start + (((time % idle.ms) + idle.ms) % idle.ms), L, opts)
    if (scene.slime) {
      const s = scene.slime
      s.lookX = 0.15
      s.lookY = -0.45
      s.mouth = 'o'
      s.eyeOpen = 1.12
      const top = s.y - SPRITE_H * L.k * s.sy * s.scale
      scene.question = {
        x: s.x + 34 * L.k,
        y: top - 36 * L.k + Math.sin(time * 0.004) * 3 * L.k,
        scale: 1,
        alpha: 1,
      }
    }
    return scene
  }

  /**
   * Death sequence: split → little slimes scatter → gap → new full slime
   * hops in from the right → settle. 4.44 s, one-shot.
   * @param {number} elapsed Milliseconds since the death started.
   */
  function sampleSplit(elapsed, L, opts) {
    const e = ((elapsed % SPLIT_DURATION) + SPLIT_DURATION) % SPLIT_DURATION
    return sampleCycle(SPLIT_START + e, L, opts)
  }

  /* ------------------------------------------------------------------ */
  /* vanilla Minecraft pixel art                                         */
  /* ------------------------------------------------------------------ */

  // Palettes transcribed from vanilla slime.png: the outer shell is
  // translucent (alpha 180), the inner core opaque, the face dark green.
  const OUTER_PAL = [[115, 194, 98], [98, 182, 74], [123, 202, 98], [90, 170, 67], [123, 206, 106]]
  const INNER_PAL = [[81, 160, 62], [126, 191, 110], [117, 185, 100]]
  // 8x8 outer cube face and 6x6 inner cube face, as palette indices.
  const OUTER_TEX = ['04402003', '10320000', '00102300', '01100002', '01020312', '12000130', '23111024', '02010000']
  const INNER_TEX = ['000000', '022110', '021120', '021110', '012110', '000000']
  const FACE_DARK = '#162810'
  const FACE_BLACK = '#0a0a0a'
  // 28x28 art-pixel canvas: 16x16 front face at (4,10), 4 art px of 2.5D
  // depth up-right, ground line at y=26.
  const ART = 28
  const ART_CENTER = 14
  const ART_GROUND = 26
  const FRONT_X = 4
  const FRONT_Y = 10

  function rgb(c, f) {
    const r = clamp(Math.round(c[0] * f), 0, 255)
    const g = clamp(Math.round(c[1] * f), 0, 255)
    const b = clamp(Math.round(c[2] * f), 0, 255)
    return `rgb(${r},${g},${b})`
  }

  // Pixel question mark: a 9x13 fill mask plus a 1-bit dark outline.
  const Q_FILL = ['..#####..', '.###.###.', '###...###', '##....###', '.....###.', '....###..', '...###...', '..###....', '..##.....', '.........', '..###....', '..###....', '..###....']
  const Q_BITS = (() => {
    const fill = []
    const fillSet = new Set()
    for (let y = 0; y < Q_FILL.length; y++) {
      for (let x = 0; x < Q_FILL[y].length; x++) {
        if (Q_FILL[y][x] === '#') {
          fill.push([x, y])
          fillSet.add(x + ',' + y)
        }
      }
    }
    const outline = []
    const seen = new Set()
    for (const [x, y] of fill) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || nx >= 9 || ny < 0 || ny >= Q_FILL.length) continue
          const key = nx + ',' + ny
          if (fillSet.has(key) || seen.has(key)) continue
          seen.add(key)
          outline.push([nx, ny])
        }
      }
    }
    return { fill, outline, w: 9, h: Q_FILL.length }
  })()

  /**
   * Paint one slime state into the 28x28 art-pixel scratch canvas.
   * Draw order: inner core -> translucent outer cube -> dark face, so the
   * core shows through the shell and the face stays opaque, like the game.
   */
  function paintSlimeArt(g2, s) {
    g2.clearRect(0, 0, ART, ART)

    // --- inner core: 6x6 texture pixels at 2 art px each, front face 12x12
    for (let t = 0; t < 3; t++) {
      g2.fillStyle = rgb(INNER_PAL[0], 0.82)
      g2.fillRect(18 + t, 12 - t, 1, 12)
    }
    for (let k = 0; k < 3; k++) {
      g2.fillStyle = rgb(INNER_PAL[0], 1.12)
      g2.fillRect(9 - k, 9 + k, 12, 1)
    }
    for (let ty = 0; ty < 6; ty++) {
      for (let tx = 0; tx < 6; tx++) {
        const d = INNER_TEX[ty].charCodeAt(tx) - 48
        g2.fillStyle = rgb(INNER_PAL[d], 1)
        g2.fillRect(6 + tx * 2, 12 + ty * 2, 2, 2)
      }
    }

    // --- outer shell: translucent green (alpha 180/255), 2.5D top and side
    g2.globalAlpha = 180 / 255
    for (let t = 0; t < 4; t++) {
      for (let ty = 0; ty < 8; ty++) {
        const d = OUTER_TEX[ty].charCodeAt(t * 2) - 48
        g2.fillStyle = rgb(OUTER_PAL[d], 0.8)
        g2.fillRect(20 + t, 10 - t + ty * 2, 1, 2)
      }
    }
    for (let k = 0; k < 4; k++) {
      for (let tx = 0; tx < 8; tx++) {
        const d = OUTER_TEX[k * 2].charCodeAt(tx) - 48
        g2.fillStyle = rgb(OUTER_PAL[d], 1.08)
        g2.fillRect(8 - k + tx * 2, 6 + k, 2, 1)
      }
    }
    for (let ty = 0; ty < 8; ty++) {
      for (let tx = 0; tx < 8; tx++) {
        const d = OUTER_TEX[ty].charCodeAt(tx) - 48
        g2.fillStyle = rgb(OUTER_PAL[d], 1)
        g2.fillRect(FRONT_X + tx * 2, FRONT_Y + ty * 2, 2, 2)
      }
    }
    g2.globalAlpha = 1

    // --- face: two square eyes and a small mouth, vanilla dark colours
    const lookX = s.lookX || 0
    const lookY = s.lookY || 0
    const dx = lookX > 0.3 ? 2 : lookX < -0.3 ? -2 : 0
    const dy = lookY > 0.3 ? 2 : lookY < -0.3 ? -2 : 0
    const eyeOpen = s.eyeOpen === undefined ? 1 : s.eyeOpen
    const closed = eyeOpen < 0.3
    const wide = !closed && eyeOpen > 1.12
    const half = wide ? 3 : 2
    for (const side of [-1, 1]) {
      const cx = clamp((side < 0 ? 8 : 16) + dx, 4 + half, 20 - half)
      const cy = clamp(16 + dy, FRONT_Y + half, ART_GROUND - half)
      if (closed) {
        g2.fillStyle = FACE_DARK
        g2.fillRect(cx - 2, cy, 4, 2)
      } else {
        const size = wide ? 6 : 4
        g2.fillStyle = FACE_DARK
        g2.fillRect(cx - half, cy - half, size, size)
        g2.fillStyle = FACE_BLACK
        g2.fillRect(cx + (wide ? 1 : 0), cy + (wide ? 1 : 0), 2, 2)
      }
    }
    const mouth = s.mouth || 'smile'
    g2.fillStyle = FACE_BLACK
    if (mouth === 'O') g2.fillRect(11, 20, 4, 4)
    else if (mouth === 'o') g2.fillRect(11, 20, 4, 2)
    else g2.fillRect(12, 20, 2, 2)

    // Minecraft damage tint: the whole body flashes red for a moment.
    const hurt = clamp(s.hurt || 0, 0, 1)
    if (hurt > 0) {
      g2.save()
      g2.globalCompositeOperation = 'source-atop'
      g2.globalAlpha = 0.62 * hurt
      g2.fillStyle = '#ff1a1a'
      g2.fillRect(0, 0, ART, ART)
      g2.restore()
    }
  }

  function drawSlime(g, s, L, art) {
    if (!s || s.alpha <= 0.01 || s.scale <= 0.01) return
    paintSlimeArt(art.ctx, s)
    const unit = (BODY_W * L.k) / ART_UNIT
    const sx = s.sx || 1
    const sy = s.sy || 1
    const w = Math.max(1, Math.round(ART * unit * s.scale * sx))
    const h = Math.max(1, Math.round(ART * unit * s.scale * sy))
    const left = Math.round(s.x - ART_CENTER * unit * s.scale * sx)
    const top = Math.round(s.y - ART_GROUND * unit * s.scale * sy)
    g.save()
    g.globalAlpha *= clamp(s.alpha, 0, 1)
    g.imageSmoothingEnabled = false
    g.drawImage(art.canvas, left, top, w, h)
    g.restore()
  }

  function drawShadow(g, s, L) {
    if (!s || s.alpha <= 0.01 || s.scale <= 0.01) return
    const k = L.k
    const bw = SPRITE_W * k * s.scale
    const air = Math.max(0, L.groundY - s.y)
    const t = clamp(1 - air / (150 * k), 0.32, 1)
    g.save()
    g.globalAlpha *= 0.22 * t * clamp(s.alpha, 0, 1)
    g.fillStyle = '#0b1c0d'
    g.beginPath()
    g.ellipse(s.x, L.groundY + 3 * k, bw * 0.48 * t, bw * 0.12 * t, 0, 0, Math.PI * 2)
    g.fill()
    g.restore()
  }

  function drawQuestionMark(g, q, L) {
    if (!q || q.alpha <= 0.01 || q.scale <= 0.02) return
    const px = Math.max(1, Math.round(2.6 * L.k * q.scale))
    const w = Q_BITS.w * px
    const h = Q_BITS.h * px
    const left = Math.round(q.x - w / 2)
    const top = Math.round(q.y - h / 2)
    g.save()
    g.globalAlpha *= clamp(q.alpha, 0, 1)
    g.fillStyle = '#1d5326'
    for (const [x, y] of Q_BITS.outline) g.fillRect(left + x * px, top + y * px, px, px)
    g.fillStyle = '#fff8d6'
    for (const [x, y] of Q_BITS.fill) g.fillRect(left + x * px, top + y * px, px, px)
    g.restore()
  }

  // Pixel heart (7x6); half a heart is red on the left, dark on the right.
  const HEART_ROWS = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...']
  const HEART_OUTLINE = (() => {
    const fill = new Set()
    const cells = []
    for (let y = 0; y < HEART_ROWS.length; y++) {
      for (let x = 0; x < HEART_ROWS[y].length; x++) {
        if (HEART_ROWS[y][x] !== '#') continue
        cells.push([x, y])
        fill.add(x + ',' + y)
      }
    }
    const outline = []
    const seen = new Set()
    for (const [x, y] of cells) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < -1 || nx > 7 || ny < -1 || ny > HEART_ROWS.length) continue
          const key = nx + ',' + ny
          if (fill.has(key) || seen.has(key)) continue
          seen.add(key)
          outline.push([nx, ny])
        }
      }
    }
    return { fill: cells, outline }
  })()

  function drawHealthBar(g, scene, L) {
    const health = scene.health
    const s = scene.slime
    if (!health || health.alpha <= 0.01 || !s) return
    const px = Math.max(1, Math.round(2 * L.k))
    const heartW = 7 * px
    const heartH = 6 * px
    const gap = px
    const total = HEART_COUNT * heartW + (HEART_COUNT - 1) * gap
    const top = s.y - SPRITE_H * L.k * s.sy * s.scale - 20 * L.k
    const left = s.x - total / 2
    g.save()
    g.globalAlpha *= clamp(health.alpha, 0, 1)
    for (let i = 0; i < HEART_COUNT; i++) {
      const remaining = health.hp - i * 2
      const fill = remaining >= 2 ? 2 : remaining === 1 ? 1 : 0
      const hx = Math.round(left + i * (heartW + gap))
      const hy = Math.round(top)
      g.fillStyle = '#1a0d0d'
      for (const [x, y] of HEART_OUTLINE.outline) {
        g.fillRect(hx + x * px, hy + y * px, px, px)
      }
      for (const [x, y] of HEART_OUTLINE.fill) {
        const color = fill === 0 ? '#3a3a3a' : fill === 2 ? '#e53935' : (x < 3 ? '#e53935' : '#3a3a3a')
        g.fillStyle = color
        g.fillRect(hx + x * px, hy + y * px, px, px)
      }
    }
    g.restore()
  }

  function drawScene(g, scene, L, art) {
    g.clearRect(0, 0, L.w, L.h)

    for (const d of scene.dust) {
      if (d.alpha <= 0.01) continue
      const r = Math.max(1, Math.round(d.r))
      g.save()
      g.globalAlpha *= d.alpha
      g.fillStyle = d.color || '#7bca62'
      g.fillRect(Math.round(d.x - r), Math.round(d.y - r), r * 2, r * 2)
      g.restore()
    }

    for (const m of scene.minis) drawShadow(g, m, L)
    if (scene.slime) drawShadow(g, scene.slime, L)
    for (const m of scene.minis) drawSlime(g, m, L, art)
    if (scene.slime) drawSlime(g, scene.slime, L, art)

    for (const p of scene.particles) {
      if (p.alpha <= 0.01) continue
      const r = Math.max(1, Math.round(p.r))
      g.save()
      g.globalAlpha *= p.alpha
      g.fillStyle = p.color
      g.fillRect(Math.round(p.x - r), Math.round(p.y - r), r * 2, r * 2)
      g.restore()
    }

    drawHealthBar(g, scene, L)
    if (scene.question) drawQuestionMark(g, scene.question, L)
  }

  /* ------------------------------------------------------------------ */
  /* DOM mount                                                           */
  /* ------------------------------------------------------------------ */

  function readPref(win) {
    try {
      const raw = win.localStorage.getItem(STORAGE_KEY)
      if (!raw) return null
      const v = JSON.parse(raw)
      if (v && Number.isFinite(v.fx) && Number.isFinite(v.bottomFrac)) {
        return { fx: v.fx, bottomFrac: v.bottomFrac }
      }
    } catch (error) {
      // localStorage may be unavailable (privacy mode) — use the default spot.
    }
    return null
  }

  function savePref(win, pref) {
    try {
      win.localStorage.setItem(STORAGE_KEY, JSON.stringify(pref))
    } catch (error) {
      // Persisting the drag position is best-effort.
    }
  }

  /**
   * Watch the current Session for live reasoning: true while the model is
   * streaming a reasoning block (deep thinking). Returns a tiny observable.
   * @param {object} ctx Client plugin context.
   */
  function createThinkingSource(ctx) {
    const inactive = { getSnapshot: () => false, subscribe: () => () => {}, dispose() {} }
    if (!ctx || !ctx.uiSession || !ctx.sessions) return inactive
    let active = false
    const listeners = new Set()
    let detach = null
    const notify = () => { for (const listener of [...listeners]) listener() }
    const setActive = value => {
      if (value === active) return
      active = value
      notify()
    }
    const bind = sessionId => {
      if (detach !== null) {
        detach()
        detach = null
      }
      setActive(false)
      if (sessionId === undefined) return
      let binding
      try {
        binding = ctx.sessions.binding(sessionId)
      } catch (error) {
        binding = undefined
      }
      if (binding === undefined) return
      const evaluate = () => {
        let thinking = false
        const entries = binding.eventSource.getSnapshot().entries
        for (let i = entries.length - 1; i >= 0; i--) {
          const entry = entries[i]
          if (entry.type === 'transient') {
            const chunk = entry.event.data && entry.event.data.chunk
            if (!chunk) continue
            if (chunk.type === 'reasoning-delta') { thinking = true; break }
            if (chunk.type === 'text-delta' || chunk.type === 'tool-call-delta') { thinking = false; break }
            if (chunk.type === 'block-start') { thinking = chunk.blockType === 'reasoning'; break }
            if (chunk.type === 'block-end') { thinking = false; break }
            continue
          }
          if (entry.type === 'event') {
            const type = entry.event.type
            if (type === 'assistant/message' || type === 'assistant/attempt') { thinking = false; break }
            if (type === 'tool/call' || type === 'tool/result') { thinking = false; break }
            if (type === 'turn/end' || type === 'step/end') { thinking = false; break }
          }
        }
        setActive(thinking)
      }
      detach = binding.eventSource.subscribe(evaluate)
      evaluate()
    }
    const current = ctx.uiSession.adapter.current
    let currentKey = current.getSnapshot().key
    const unsubscribeCurrent = current.subscribe(() => {
      const key = current.getSnapshot().key
      if (key === currentKey) return
      currentKey = key
      bind(key)
    })
    bind(currentKey)
    return {
      getSnapshot: () => active,
      subscribe: listener => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      dispose() {
        unsubscribeCurrent()
        if (detach !== null) detach()
        detach = null
        listeners.clear()
      },
    }
  }

  /**
   * Mount the pet inside `host` and start its loop.
   * @param {HTMLElement} host Positioned, pointer-events:none overlay box.
   * @param {{getSnapshot: () => boolean, subscribe: (listener: () => void) => () => void}} [thinkingSource]
   * @returns {{dispose: () => void}}
   */
  function mountSlime(host, thinkingSource) {
    const doc = host.ownerDocument
    const win = doc.defaultView || window

    const canvas = doc.createElement('canvas')
    canvas.className = 'dsh-mc-slime-pet-canvas'
    canvas.setAttribute('aria-hidden', 'true')
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;'
    const button = doc.createElement('button')
    button.type = 'button'
    button.className = 'dsh-mc-slime-pet-hit'
    button.setAttribute('aria-label', 'Minecraft slime pet. Click to deal one damage point; at zero health it splits into little slimes and a new one hops in. Drag to move it.')
    button.title = 'MC 史莱姆：点一下扣 1 点血（共 16 点），扣完分裂成小史莱姆；拖一拖换个位置'
    button.style.cssText = 'position:absolute;display:none;padding:0;margin:0;border:0;background:transparent;cursor:grab;pointer-events:auto;border-radius:28px;touch-action:none;outline:none;'
    host.appendChild(canvas)
    host.appendChild(button)

    const g = canvas.getContext('2d')
    if (!g) {
      canvas.remove()
      button.remove()
      return { dispose() {} }
    }
    // Tiny scratch surface the slime is painted on before it is scaled up
    // with nearest-neighbour sampling, which keeps the art pixel-crisp.
    const artCanvas = doc.createElement('canvas')
    artCanvas.width = ART
    artCanvas.height = ART
    const art = { canvas: artCanvas, ctx: artCanvas.getContext('2d') }

    const state = {
      w: 0, h: 0, dpr: 1,
      mode: 'alive', hp: MAX_HP,
      idleClock: 0, thinkingClock: 0,
      hurtStart: -1e9, lastHitAt: -1e9, dyingStart: 0,
      hover: false, thinking: false,
      last: win.performance.now(), raf: 0, disposed: false,
      pointer: { x: 0, y: 0, active: false },
      pref: readPref(win),
      reduced: !!(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches),
      dragging: false, dragMoved: false, dragStart: null,
    }
    const ac = new AbortController()
    const signal = ac.signal
    let unsubscribeThinking = null
    if (thinkingSource) {
      const updateThinking = () => { state.thinking = !!thinkingSource.getSnapshot() }
      updateThinking()
      unsubscribeThinking = thinkingSource.subscribe(updateThinking)
    }

    const layout = () => createLayout(state.w, state.h, state.pref)

    function resize() {
      const rect = host.getBoundingClientRect()
      const w = Math.max(1, Math.round(rect.width))
      const h = Math.max(1, Math.round(rect.height))
      const dpr = Math.min(2, Math.max(1, win.devicePixelRatio || 1))
      if (w === state.w && h === state.h && dpr === state.dpr) return
      state.w = w
      state.h = h
      state.dpr = dpr
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    const observer = new win.ResizeObserver(resize)
    observer.observe(host)

    // Eyes follow the pointer while the pet is idle.
    win.addEventListener('pointermove', event => {
      if (state.reduced) {
        state.pointer.active = false
        return
      }
      const rect = host.getBoundingClientRect()
      const L = layout()
      state.pointer.active = true
      state.pointer.x = clamp((event.clientX - rect.left - L.restX) / (260 * L.k), -1, 1)
      state.pointer.y = clamp((event.clientY - rect.top - (L.groundY - BODY_H * L.k * 0.5)) / (200 * L.k), -1, 1)
    }, { passive: true, signal })
    win.addEventListener('pointerleave', () => { state.pointer.active = false }, { signal })

    if (win.matchMedia) {
      const mq = win.matchMedia('(prefers-reduced-motion: reduce)')
      state.reduced = !!mq.matches
      const onChange = () => {
        state.reduced = !!mq.matches
        if (state.reduced) state.pointer.active = false
      }
      if (mq.addEventListener) mq.addEventListener('change', onChange, { signal })
      else if (mq.addListener) mq.addListener(onChange)
    }

    function updateHit(scene, L) {
      const s = scene.slime
      if (!s || s.alpha < 0.25) {
        if (button.style.display !== 'none') button.style.display = 'none'
        return
      }
      const bw = SPRITE_W * L.k * s.scale * (s.sx || 1)
      const bh = SPRITE_H * L.k * s.scale * (s.sy || 1)
      const w = Math.max(56, bw * 1.2)
      const h = Math.max(56, bh * 1.24)
      if (button.style.display !== 'block') button.style.display = 'block'
      button.style.left = `${s.x - w / 2}px`
      button.style.top = `${s.y - bh * 0.55 - h / 2}px`
      button.style.width = `${w}px`
      button.style.height = `${h}px`
      button.style.cursor = state.dragging && state.dragMoved ? 'grabbing' : 'grab'
    }

    function hit() {
      if (state.mode !== 'alive' || state.hp <= 0) return
      const now = win.performance.now()
      state.hp -= 1
      state.hurtStart = now
      state.lastHitAt = now
      if (state.hp <= 0) {
        state.mode = 'dying'
        state.dyingStart = now
      }
    }

    button.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      const L = layout()
      state.dragging = true
      state.dragMoved = false
      state.dragStart = { px: event.clientX, py: event.clientY, restX: L.restX, groundY: L.groundY }
      try { button.setPointerCapture(event.pointerId) } catch (error) { /* ignore */ }
      event.preventDefault()
    }, { signal })

    button.addEventListener('pointermove', event => {
      if (!state.dragging || !state.dragStart) return
      const d = state.dragStart
      const dx = event.clientX - d.px
      const dy = event.clientY - d.py
      if (!state.dragMoved && Math.hypot(dx, dy) > 5) state.dragMoved = true
      if (!state.dragMoved) return
      const w = Math.max(1, state.w)
      const h = Math.max(1, state.h)
      state.pref = {
        fx: clamp((d.restX + dx) / w, 0.06, 0.94),
        bottomFrac: clamp((h - (d.groundY + dy)) / h, 0.06, 0.55),
      }
    }, { signal })

    const endDrag = event => {
      if (!state.dragging) return
      state.dragging = false
      const moved = state.dragMoved
      state.dragMoved = false
      if (moved) savePref(win, state.pref)
      else hit()
      try { button.releasePointerCapture(event.pointerId) } catch (error) { /* ignore */ }
    }
    button.addEventListener('pointerup', endDrag, { signal })
    button.addEventListener('pointercancel', event => {
      state.dragging = false
      state.dragMoved = false
      try { button.releasePointerCapture(event.pointerId) } catch (error) { /* ignore */ }
    }, { signal })
    button.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        hit()
      }
    }, { signal })

    button.addEventListener('pointerenter', () => { state.hover = true }, { signal })
    button.addEventListener('pointerleave', () => { state.hover = false }, { signal })

    function frame(now) {
      if (state.disposed) return
      const dt = clamp(now - state.last, 0, 50)
      state.last = now
      const L = layout()
      let scene
      if (state.mode === 'dying') {
        const elapsed = now - state.dyingStart
        if (elapsed >= SPLIT_DURATION) {
          // The new full slime has landed; back to the normal hop loop.
          state.mode = 'alive'
          state.hp = MAX_HP
          state.idleClock = 0
          state.thinkingClock = 0
        } else {
          scene = sampleSplit(elapsed, L, { pointer: state.pointer })
        }
      }
      if (!scene) {
        if (state.thinking) {
          if (!state.reduced) state.thinkingClock += dt
          scene = sampleThinking(state.thinkingClock, L, { pointer: state.pointer })
        } else {
          if (!state.reduced) state.idleClock += dt
          scene = sampleIdleLoop(state.reduced ? 0 : state.idleClock, L, { pointer: state.pointer })
        }
        // Red damage flash + hurt pose for a moment after every click.
        const hurtAge = now - state.hurtStart
        if (hurtAge >= 0 && hurtAge < HURT_MS && scene.slime) {
          // Full red for the first 75% of the flash, then fade out.
          const h = hurtAge < HURT_MS * 0.75
            ? 1
            : clamp(1 - (hurtAge - HURT_MS * 0.75) / (HURT_MS * 0.25), 0, 1)
          scene.slime.hurt = h
          scene.slime.eyeOpen = 0.2
          scene.slime.mouth = 'O'
          scene.slime.sx *= 1 + 0.1 * h
          scene.slime.sy *= 1 - 0.08 * h
          scene.slime.x += Math.sin(hurtAge * 0.09) * 3 * L.k * h
        }
        // Hearts appear after a hit (or while hovering) and fade out.
        const healthAge = now - state.lastHitAt
        if (state.hover || healthAge < 3000) {
          const alpha = healthAge < 2600 ? 1 : clamp(1 - (healthAge - 2600) / 400, 0, 1)
          if (alpha > 0) scene.health = { hp: state.hp, maxHp: MAX_HP, alpha }
        }
      }
      drawScene(g, scene, L, art)
      updateHit(scene, L)
      state.raf = win.requestAnimationFrame(frame)
    }
    state.raf = win.requestAnimationFrame(frame)

    return {
      dispose() {
        if (state.disposed) return
        state.disposed = true
        win.cancelAnimationFrame(state.raf)
        if (unsubscribeThinking !== null) unsubscribeThinking()
        observer.disconnect()
        ac.abort()
        canvas.remove()
        button.remove()
      },
    }
  }

  /* ------------------------------------------------------------------ */
  /* client module                                                       */
  /* ------------------------------------------------------------------ */

  window.__ModuleLoader__.load({
    id: ID,
    factory: (require) => {
      const module = { exports: {} }
      const exports = module.exports

      function apply(ctx) {
        const React = require('react')
        const h = React.createElement
        const thinkingSource = createThinkingSource(ctx)
        ctx.effect(() => () => thinkingSource.dispose(), 'dsh-pet-theme-mc-slime: thinking monitor')

        function SlimePet() {
          const hostRef = React.useRef(null)
          React.useEffect(() => {
            const host = hostRef.current
            if (host === null) return undefined
            const handle = mountSlime(host, thinkingSource)
            return () => { handle.dispose() }
          }, [])
          return h('div', {
            ref: hostRef,
            'data-mc-slime-pet': '',
            style: { position: 'absolute', inset: '0', pointerEvents: 'none' },
          })
        }

        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: OVERLAY_ID,
          order: 100,
        }, SlimePet)), 'dsh-pet-theme-mc-slime: overlay')
      }

      exports.name = ID
      exports.inject = ['slots', 'sessions', 'uiSession']
      exports.apply = apply
      // Pure pieces exposed for the Node timeline tests (harmless in the page).
      exports.__test = {
        PHASES, IDX, CYCLE_TOTAL, locate, createLayout, sampleCycle,
        sampleIdleLoop, sampleThinking, sampleSplit, drawScene, mountSlime, createThinkingSource,
        BODY_W, BODY_H, MAX_HP, HEART_COUNT, SPLIT_DURATION, HURT_MS, PATROL_TOTAL, PATROL,
      }
      return module.exports
    },
  })
})()
