import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')

function loadClient(requireStub) {
  let registration
  const sandbox = {
    window: { __ModuleLoader__: { load(entry) { registration = entry } } },
    console,
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.ok(registration, 'client bundle registers a module')
  const module = registration.factory(requireStub || (() => {
    throw new Error('React is not needed by the pure timeline tests')
  }))
  return { registration, module }
}

const { registration, module } = loadClient()
const T = module.__test
const L = T.createLayout(1280, 800, null)

function phaseAt(name, u) {
  const phase = T.PHASES.find(p => p.name === name)
  assert.ok(phase, `phase ${name} exists`)
  // u = 1 belongs to the next phase; stay an instant before the boundary.
  return T.sampleCycle(phase.start + phase.ms * Math.min(u, 0.9999), L, {})
}

test('bundle is a lazy-CJS client module with the expected exports', () => {
  assert.equal(registration.id, 'dsh-pet-theme-mc-slime')
  assert.equal(module.name, 'dsh-pet-theme-mc-slime')
  assert.deepEqual(Array.from(module.inject), ['slots', 'sessions', 'uiSession'])
  assert.equal(typeof module.apply, 'function')
})

test('every phase samples without throwing and keeps the pet on the ground', () => {
  for (const phase of T.PHASES) {
    for (const u of [0, 0.1, 0.3, 0.5, 0.8, 0.99]) {
      const scene = T.sampleCycle(phase.start + phase.ms * u, L, {})
      assert.equal(scene.phase, phase.name)
      assert.ok(Array.isArray(scene.minis))
      assert.ok(Array.isArray(scene.particles))
      if (scene.slime) {
        assert.ok(Number.isFinite(scene.slime.x))
        assert.ok(Number.isFinite(scene.slime.y))
        assert.ok(scene.slime.y <= L.groundY + 0.001, 'slime never sinks below the ground line')
        assert.ok(scene.slime.y >= L.groundY - 90 * L.k - 1, 'slime never flies absurdly high')
        assert.ok(scene.slime.scale > 0 && scene.slime.scale < 2)
      }
    }
  }
})

test('idle is alive and the look phase leans and peers to the right', () => {
  const idle = phaseAt('idle', 0.5)
  assert.ok(idle.slime)
  assert.equal(idle.question, null)
  const look = phaseAt('look', 0.5)
  assert.ok(look.slime.rot > 0.05, 'leans forward (clockwise = to the right)')
  assert.ok(look.slime.lookX > 0.8, 'eyes look ahead to the right')
  assert.ok(look.slime.x > L.restX, 'body shifts toward what it is peering at')
})

test('a question mark pops above the head during look → question → swell', () => {
  assert.ok(phaseAt('look', 0.9).question)
  const q = phaseAt('question', 0.5).question
  assert.ok(q, 'question mark present')
  assert.ok(q.alpha > 0.99)
  assert.ok(q.scale > 0.9)
  assert.ok(q.y < phaseAt('question', 0.5).slime.y - 60 * L.k, 'question mark sits above the body')
  assert.ok(q.x > L.restX, 'question mark is beside/above the head, not behind')
  assert.equal(phaseAt('swell', 0.9).question, null, 'fades away before the split')
  assert.equal(phaseAt('split', 0.5).question, null)
})

test('the split produces three little slimes while the big one fades out', () => {
  const early = phaseAt('split', 0.05)
  assert.equal(early.minis.length, 3)
  assert.ok(early.slime, 'big slime still visible at the first instant')
  const late = phaseAt('split', 0.8)
  assert.equal(late.slime, null, 'big slime is gone after the burst')
  assert.equal(late.minis.length, 3)
  assert.ok(late.particles.length > 0, 'green slime particles fly out of the burst')
})

test('little slimes run away from the split point in both directions', () => {
  const mid = phaseAt('scatter', 0.5)
  assert.equal(mid.minis.length, 3)
  const left = mid.minis.filter(m => m.lookX < 0)
  const right = mid.minis.filter(m => m.lookX > 0)
  assert.equal(left.length, 2)
  assert.equal(right.length, 1)
  for (const m of left) assert.ok(m.x < L.restX, 'left runners head left')
  for (const m of right) assert.ok(m.x > L.restX, 'right runner heads right')

  const end = phaseAt('scatter', 0.999)
  for (const m of end.minis) {
    assert.ok(m.x < 0 || m.x > L.w || m.alpha < 0.05, 'every little slime has left the screen')
  }
})

test('a fresh full slime hops in from the right edge and lands on the resting spot', () => {
  const start = phaseAt('enter', 0)
  assert.ok(start.slime.x > L.w, 'starts off-screen to the right')
  const mid = phaseAt('enter', 0.3)
  assert.ok(mid.slime.x > L.restX, 'is still to the right of the resting spot')
  assert.ok(mid.slime.y < L.groundY, 'is mid-hop')
  assert.ok(mid.slime.lookX < -0.2, 'looks left, toward where it is going')
  const end = phaseAt('enter', 1)
  assert.ok(Math.abs(end.slime.x - L.restX) < 0.01)
  assert.ok(end.slime.y - L.groundY < 1, 'has all but landed on the resting spot')
})

test('the cycle is a closed loop', () => {
  for (const offset of [0, 500, 3000, 7000]) {
    const a = T.sampleCycle(offset, L, {})
    const b = T.sampleCycle(offset + T.CYCLE_TOTAL, L, {})
    assert.equal(a.phase, b.phase)
    assert.deepEqual(a.slime, b.slime)
  }
  assert.ok(T.CYCLE_TOTAL > 8000 && T.CYCLE_TOTAL < 15000)
})

test('layout clamps a dragged position inside the window', () => {
  const inside = T.createLayout(1280, 800, { fx: 0.5, bottomFrac: 0.2 })
  assert.ok(Math.abs(inside.restX - 640) < 0.01)
  assert.ok(Math.abs(inside.groundY - 640) < 0.01)
  const wild = T.createLayout(1280, 800, { fx: 5, bottomFrac: -3 })
  assert.ok(wild.restX <= 1280 && wild.restX >= 90)
  assert.ok(wild.groundY < 800 && wild.groundY > 0)
})

test('apply registers one overlay entry into shell.overlay', () => {
  const calls = []
  const fakeReact = {
    createElement: (...args) => ({ args }),
    useRef: value => ({ current: value }),
    useEffect: () => {},
  }
  const ctx = {
    effect(callback, label) {
      calls.push(['effect', label])
      return callback()
    },
    slots: {
      inject(name, callback) {
        calls.push(['inject', name])
        return callback()
      },
      register(options, component) {
        calls.push(['register', options.name, options.id, typeof component])
        return () => {}
      },
    },
  }
  const { module: m } = loadClient(id => {
    if (id === 'react') return fakeReact
    throw new Error(`unexpected require: ${id}`)
  })
  m.apply(ctx)
  assert.ok(calls.some(c => c[0] === 'inject' && c[1] === 'shell.overlay'))
  assert.ok(calls.some(c => c[0] === 'register' && c[1] === 'shell.overlay' && c[2] === 'mc-slime-pet' && c[3] === 'function'))
})

test('normal animation is a calm patrol: long rests, a slow look, two soft hops', () => {
  const loop = T.PATROL_TOTAL
  assert.ok(loop >= 20000, `slow loop (${loop} ms)`)
  const first = T.sampleIdleLoop(0, L, {})
  assert.ok(Math.abs(first.slime.lookX) < 0.05, 'starts neutral')
  let sawLeftLook = false
  let sawRightLook = false
  let sawRightHop = false
  let sawBack = false
  let airTime = 0
  let maxAir = 0
  for (let t = 0; t < loop; t += 20) {
    const s = T.sampleIdleLoop(t, L, {}).slime
    assert.ok(s, 'the slime is always there in the normal loop')
    if (s.lookX < -0.5) sawLeftLook = true
    if (s.lookX > 0.5) sawRightLook = true
    if (s.x > L.restX + 10 * L.k) sawRightHop = true
    if (t > loop * 0.6 && Math.abs(s.x - L.restX) < 1) sawBack = true
    const air = L.groundY - s.y
    if (air > 2) airTime += 20
    maxAir = Math.max(maxAir, air)
  }
  assert.ok(sawLeftLook, 'looks left')
  assert.ok(sawRightLook, 'looks right')
  assert.ok(sawRightHop, 'hops right to look around')
  assert.ok(sawBack, 'hops back to the resting spot')
  // After the first hop the slime stays at the new spot while it looks right
  // (no teleport back to restX between the two hops).
  const shifted = T.sampleIdleLoop(14000, L, {}).slime
  assert.ok(shifted.x > L.restX + 10 * L.k, 'stays on the right after hopping there')
  assert.ok(maxAir > 35 * L.k, 'the hop is still visible')
  assert.ok(airTime < loop * 0.15, `spends most of the loop on the ground (air ${airTime} ms)`)
  assert.deepEqual(T.sampleIdleLoop(1234, L, {}).slime, T.sampleIdleLoop(1234 + loop, L, {}).slime)
})

test('deep thinking shows a question mark and stays on the ground', () => {
  for (const t of [0, 500, 1500, 3200]) {
    const scene = T.sampleThinking(t, L, {})
    assert.ok(scene.slime)
    assert.ok(Math.abs(scene.slime.y - L.groundY) < 0.01, 'thinking pose does not hop')
    assert.ok(scene.question, 'question mark above the head')
    assert.ok(scene.question.alpha > 0.99)
    assert.ok(scene.question.y < scene.slime.y - 60 * L.k)
  }
})

test('zero health plays the split and brings a new full slime in from the right', () => {
  assert.equal(T.MAX_HP, 16)
  const start = T.sampleSplit(0, L, {})
  assert.ok(start.slime, 'the big slime is still visible when the split begins')
  let sawMinis = false
  let sawEntering = false
  for (let t = 0; t < T.SPLIT_DURATION; t += 50) {
    const scene = T.sampleSplit(t, L, {})
    if (scene.minis.length > 0) sawMinis = true
    if (scene.slime && scene.slime.x > L.restX + 20) sawEntering = true
  }
  assert.ok(sawMinis, 'little slimes appear')
  assert.ok(sawEntering, 'the new slime comes in from the right')
  const end = T.sampleSplit(T.SPLIT_DURATION - 1, L, {})
  assert.ok(Math.abs(end.slime.x - L.restX) < 2, 'lands back on the resting spot')
  assert.ok(T.SPLIT_DURATION > 3000 && T.SPLIT_DURATION < 6000)
})

test('thinking monitor follows live reasoning chunks and the current session', () => {
  const makeObservable = initial => {
    let value = initial
    const listeners = new Set()
    return {
      getSnapshot: () => value,
      subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) },
      set(next) { value = next; for (const listener of [...listeners]) listener() },
    }
  }
  const current = makeObservable({ key: 's1' })
  const eventSource = makeObservable({ entries: [] })
  const bindings = new Map([['s1', { eventSource }], ['s2', { eventSource: makeObservable({ entries: [] }) }]])
  const ctx = {
    uiSession: { adapter: { current } },
    sessions: { binding: id => bindings.get(id) },
  }
  const source = T.createThinkingSource(ctx)
  assert.equal(source.getSnapshot(), false)
  eventSource.set({ entries: [{ type: 'transient', event: { data: { chunk: { type: 'reasoning-delta', index: 0, text: 'hmm' } } } }] })
  assert.equal(source.getSnapshot(), true, 'reasoning delta means deep thinking')
  eventSource.set({ entries: [{ type: 'transient', event: { data: { chunk: { type: 'reasoning-delta', index: 0, text: 'hmm' } } } }, { type: 'transient', event: { data: { chunk: { type: 'text-delta', index: 1, text: 'answer' } } } }] })
  assert.equal(source.getSnapshot(), false, 'answer text ends thinking')
  eventSource.set({ entries: [{ type: 'transient', event: { data: { chunk: { type: 'block-start', index: 0, blockType: 'reasoning' } } } }] })
  assert.equal(source.getSnapshot(), true, 'a reasoning block starts thinking')
  eventSource.set({ entries: [{ type: 'event', event: { type: 'assistant/message' } }] })
  assert.equal(source.getSnapshot(), false, 'a settled assistant message ends thinking')
  current.set({ key: 's2' })
  assert.equal(source.getSnapshot(), false, 'switching session resets the monitor')
  source.dispose()
})
