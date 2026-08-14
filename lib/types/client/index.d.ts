/** dsh-opencode-go-usage — browser half types (hand-built bundle, no build step). */

/** Client plugin contract: no service injects, mounts DOM surfaces on apply. */
export declare const inject: string[]
export declare function apply(ctx: {
  effect(fn: () => (() => void) | void, label?: string): (() => void) | void
}): void
