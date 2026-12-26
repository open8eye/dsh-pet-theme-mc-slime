/**
 * Host half of dsh-pet-theme-mc-slime (no-op).
 *
 * This plugin is browser-surface only: it paints a cartoon Minecraft slime
 * pet into the Web GUI's shell overlay and runs its animation loop there.
 * The Host row exists solely so the bundle has a Loader entry whose `name` is
 * this package, which is what the browser half (package.json `dsh.client`)
 * binds to. No Host services are required.
 */

export const name = 'dsh-pet-theme-mc-slime'

export const inject = []

export function apply() {
  // Browser half only — nothing to do on the Host side.
}
