// The viewer's /__auth/* routes on Cloudflare Pages. Each request goes on to the auth Worker
// (worker/auth-worker.ts) over the service binding viewer/wrangler.toml names, so the Worker
// answers on the viewer's own origin and has no public address. Pages Functions cannot hold the
// Worker's rate limit, which is why the Worker stays (docs/adr/0006-viewer-session-cookie.md).
interface Env {
  AUTH: { fetch: (request: Request) => Promise<Response> }
}

export const onRequest = ({ request, env }: { request: Request; env: Env }) => env.AUTH.fetch(request)
