/**
 * Next's process start hook. Node only: the edge runtime (middleware) has
 * nothing to start. See ./instrumentation-node.ts.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerNode } = await import("./instrumentation-node");
    await registerNode();
  }
}
