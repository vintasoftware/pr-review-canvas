// The viewer's /__auth/* routes on Cloudflare Pages. Each request goes on to the auth Worker
// (worker/auth-worker.ts) over the service binding viewer/wrangler.toml names, so the Worker
// answers on the viewer's own origin and has no public address.
interface Env {
  AUTH: { fetch: (request: Request) => Promise<Response> }
}

export const onRequest = ({ request, env }: { request: Request; env: Env }) => env.AUTH.fetch(request)
