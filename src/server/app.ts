import { type Context, Hono } from 'hono'
import { type Appearance, appearanceForRequest, DEFAULT_SETTINGS } from '../contract/settings.js'
import type { AppContext } from './context.js'
import type { AppEnv } from './env.js'
import { AppError, logRequestError, toAppError } from './errors.js'
import { errorPage } from './html.js'
import { apiRoutes } from './routes/api.js'
import { appearanceFor, appearanceQuery, pageRoutes, projectLink, type Served } from './routes/pages.js'
import { staticRoutes } from './routes/static.js'
import { applyResponseHeaders, createNonce, responseHeaders, securityMiddleware } from './security.js'

/** Errors under /api and /vendor answer with the JSON envelope; pages render the error page. */
function wantsJson(pathname: string): boolean {
  return pathname.startsWith('/api/') || pathname.startsWith('/vendor/') || pathname.startsWith('/static/')
}

/** One project's pages and API, answering at its root; the shared server mounts it under its base path. */
export function createApp(ctx: AppContext, served: Served = { shellEnv: true }): Hono<AppEnv> {
  const app = new Hono<AppEnv>()
  const project = projectLink(ctx, served)

  app.use('*', responseHeaders)
  app.use('*', securityMiddleware)

  /**
   * An error skips the code after `await next()` in the middleware above, so the answers built
   * here carry the same headers. A rejected Host never reached the nonce either, hence the
   * fallback.
   */
  // The error may be the settings file itself, which then paints the page with the defaults.
  const errorAppearance = (c: Context<AppEnv>): Promise<Appearance> =>
    appearanceFor(ctx, appearanceQuery(c)).catch(() =>
      appearanceForRequest(DEFAULT_SETTINGS, appearanceQuery(c))
    )
  const errorResponse = async (c: Context<AppEnv>, err: AppError): Promise<Response> => {
    const envelope = err.toEnvelope()
    const nonce = c.get('cspNonce') ?? createNonce()
    const res = wantsJson(c.req.path)
      ? c.json(envelope, err.status)
      : await c.html(errorPage(envelope.error, nonce, await errorAppearance(c), project), err.status)
    applyResponseHeaders(res, c.req.path, nonce)
    return res
  }

  app.onError((err, c) => {
    logRequestError(ctx.log, c.req, err)
    return errorResponse(c, toAppError(err))
  })

  app.notFound(c =>
    errorResponse(c, new AppError('NOT_FOUND', `no route for ${c.req.method} ${c.req.path}`, 404))
  )

  app.route('/api', apiRoutes(ctx))
  app.route('/', staticRoutes(ctx))
  app.route('/', pageRoutes(ctx, project))

  return app
}
