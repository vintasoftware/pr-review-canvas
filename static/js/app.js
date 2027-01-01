// @ts-check
// Boot: read the bootstrap JSON, fetch the bundle and the patches together, render the screen for
// the bundle's status, and keep the page current: the empty screen polls until a canvas is
// published, and the regenerate dialog polls until a newer canvas replaces the one on screen.
/** @typedef {import('./contract-types.js').PrBundle} PrBundle */
import {
  ApiError,
  fetchBundle,
  fetchFile,
  fetchPatches,
  fetchSharedCanvas,
  importCanvas,
  pollBundle,
  pollSettled,
  setApiBase,
} from './api.js'
import { opensBackground } from './background-mode.js'
import { setChatEnabled } from './ask.js'
import { applyPointsDensity, setMentionCanvas } from './points.js'
import { pendingForPoint } from './pending.js'
import { applyPointColors } from './point-colors.js'
import { wireBarDismissal } from './bar-dismissal.js'
import { getInlineHide, setInlineHide } from './inline-hide.js'
import { readChatMinimized, readChatWidth, renderChatShell, wireChat } from './chat.js'
import { reviewPaneHtml, wireReviewPane } from './side-pane.js'
import { runCommand, toast, wireCopyCommands, wireWrapCommands } from './commands.js'
import { initDeepLinks } from './deep-link.js'
import { initDiagrams } from './diagram.js'
import { setChosenDiffLayout } from './diff-layouts.js'
import { esc, qs } from './dom.js'
import { exportCanvasZip } from './download.js'
import {
  carriedOverBarHtml,
  marksCarriedBarHtml,
  renderEmptyState,
  renderStaleState,
  staleBarHtml,
} from './empty-state.js'
import { errorCardHtml } from './errors.js'
import { bareHeaderHtml, renderHeader } from './header.js'
import { wireEnvBadge } from './header-bar.js'
import { wireDropZone } from './import-zone.js'
import { wireReview } from './interactions.js'
import {
  defineLayerElements,
  drawnCanvas,
  getRenderContext,
  pathSet,
  renderLayers,
  setFoldLevel,
  setRenderContext,
  setStartCollapsed,
} from './layers.js'
import { renderOverview } from './overview.js'
import { initPlace } from './place.js'
import { refreshRail, renderRail } from './rail.js'
import { wireQuickQuestions } from './quick-questions.js'
import { createGeneration } from './generate.js'
import { canvasChanged, openRegenerateDialog } from './regenerate.js'
import { createReviewSession } from './review-session.js'
import { initScrollSpy, showRailCurrent } from './scroll-spy.js'
import { setSelfReview } from './self-review.js'
import { setAuthorSignOffReason } from './signoff.js'
import { openSettingsDialog } from './settings.js'
import { wireAppearanceCommands } from './appearance-commands.js'
import { readSkin } from './skin.js'
import { readTheme } from './theme.js'
import { applyToastCorner } from './toast-corner.js'
import { currentHost, hostLabel, isViewer, setHost, setPendingOnHost, setViewer } from './host.js'

/** @typedef {import('./contract-types.js').ReviewKey} ReviewKey */
/** @typedef {import('./contract-types.js').ReviewBootstrap} Bootstrap */

/** @returns {Bootstrap | null} */
function readBootstrap() {
  const el = document.getElementById('bootstrap')
  if (!el?.textContent) {
    return null
  }
  try {
    return /** @type {Bootstrap} */ (JSON.parse(el.textContent))
  } catch {
    return null
  }
}

/**
 * The project as the header names it.
 * @param {Bootstrap} bootstrap
 * @returns {import('./header-bar.js').ProjectLink}
 */
function projectLinkOf(bootstrap) {
  // The hosted viewer serves no project page, so there the project's home is its repository.
  const home = isViewer() ? `${currentHost().webBase}/${bootstrap.project}` : bootstrap.base
  return { slug: bootstrap.project, home, reopenIn: bootstrap.reopenIn }
}

/**
 * @param {string} version
 * @param {PrBundle} [bundle]
 */
function footerHtml(version, bundle) {
  const canvas = bundle?.canvas
    ? `<span>canvas <span class="mono">${esc(bundle.canvas.headSha.slice(0, 7))}</span> · ${esc(bundle.canvas.source)}</span>`
    : ''
  // The hosted viewer runs no AI and has no local app behind it: the browser talks to the forge.
  const where = isViewer()
    ? `hosted viewer · your browser talks to ${esc(hostLabel())} directly`
    : `local review app · ${esc(hostLabel())} operations and AI requests contact their services`
  return `<footer><span>pr-review ${esc(version)}</span>${canvas}<span>${where}</span></footer>`
}

/** @param {ReadonlyArray<string>} warnings */
function bannerHtml(warnings) {
  return warnings.length === 0
    ? ''
    : `<div class="banner" role="status">${warnings.map(w => esc(w)).join(' · ')}</div>`
}

/**
 * @param {unknown} err
 * @returns {import('./contract-types.js').ErrorEnvelope['error']}
 */
function toEnvelopeError(err) {
  if (!(err instanceof ApiError)) {
    return { code: 'INTERNAL', message: String(err) }
  }
  return err.hint === undefined
    ? { code: err.code, message: err.message }
    : { code: err.code, message: err.message, hint: err.hint }
}

/**
 * The patches for the bundle. The first visit builds derived/ while the bundle resolves, so the
 * parallel fetch can land before the patches exist; one more try after the bundle is enough.
 * @param {ReviewKey} prNumber
 * @param {Promise<Record<string, string> | null>} started
 * @param {string} [headSha] the canvas commit, when it is not the PR head
 */
async function settlePatches(prNumber, started, headSha) {
  const first = await started
  if (first !== null) {
    return first
  }
  const retry = headSha === undefined ? {} : { headSha }
  return fetchPatches(prNumber, retry).then(
    r => r.patches,
    () => null
  )
}

export class PrAppElement extends HTMLElement {
  /** @type {{ stop: () => void } | null} */
  poller = null
  /**
   * Reads the author's resolutions back on a reviewer's page.
   * @type {{ stop: () => void } | null}
   */
  settledPoller = null
  /** @type {Bootstrap | null} */
  bootstrap = null
  /** @type {{ stop: () => void } | null} */
  diagrams = null
  /** @type {{ stop: () => void } | null} */
  deepLinks = null
  /** @type {{ stop: () => void } | null} */
  scrollSpy = null
  /**
   * Where the reader is, and whether the canvas shows every layer, one at a time, or one attention
   * point at a time. Made once per boot, from the setting the page came with, and kept across
   * renders: it redraws with each one, and a switch of view changes the page in place.
   * @type {ReturnType<typeof initPlace> | null}
   */
  place = null
  /**
   * The reader's `readByPoints`: the page opens on the attention points, one at a time, and the
   * rail's switch moves between them and the layers. Off, the page reads the layers alone.
   */
  readByPoints = false
  /**
   * The reader chose the Files index, which the rail lists in place of the layers while the page
   * shows them. It changes the rail alone: the page stays in its layer view. Kept across renders,
   * like the view on screen; a reload opens on the layers, and the one-point view clears it.
   */
  railFiles = false
  /**
   * The folders the reader folded in the Files index, kept as that choice is.
   * @type {Set<string>}
   */
  railFolded = new Set()
  /**
   * The review session of the canvas on screen: the reader's marks and the settled points as they
   * are now, which the rail is drawn again from when the view changes.
   * @type {ReturnType<typeof createReviewSession> | null}
   */
  session = null
  /** @type {ReturnType<typeof wireReview> | null} */
  interactions = null
  /** @type {ReturnType<typeof wireChat>} */
  chat = null
  /** @type {{ stop: () => void } | null} */
  quickQuestions = null
  /** The pane that holds the review alone, on a page without AI Chat. */
  /** @type {ReturnType<typeof wireReviewPane>} */
  reviewPane = null
  /** The reader asked to read the canvas of the older commit. */
  viewStale = false
  /**
   * The canvas generation this page can start and watch, made on the first screen that has an
   * agent to run it. Kept across renders, like the job it follows.
   * @type {ReturnType<typeof createGeneration> | null}
   */
  generation = null

  connectedCallback() {
    // Once per element: the content is re-rendered on every flip, the element itself is not.
    wireCopyCommands(this)
    wireWrapCommands(this)
    wireEnvBadge(this)
    void this.boot()
  }

  disconnectedCallback() {
    this.stopPolling()
    this.settledPoller?.stop()
    this.settledPoller = null
    this.generation?.stop()
    this.generation = null
    this.diagrams?.stop()
    this.diagrams = null
    this.deepLinks?.stop()
    this.deepLinks = null
    this.scrollSpy?.stop()
    this.scrollSpy = null
    this.place?.stop()
    this.place = null
    this.interactions?.stop()
    this.interactions = null
    this.stopChat()
  }

  stopChat() {
    this.chat?.stop()
    this.chat = null
    this.quickQuestions?.stop()
    this.quickQuestions = null
    this.reviewPane?.stop()
    this.reviewPane = null
  }

  async boot() {
    this.bootstrap = readBootstrap()
    if (!this.bootstrap) {
      this.innerHTML = errorCardHtml({ code: 'INTERNAL', message: 'missing bootstrap data' })
      return
    }
    setHost(this.bootstrap.host)
    setViewer(this.bootstrap.viewer)
    setApiBase(this.bootstrap.base)
    // The reading level the canvas opens at comes from the settings file with the page, so the
    // first draw hides what the reader asked for.
    setFoldLevel(this, this.bootstrap.foldLevel)
    setChosenDiffLayout(this.bootstrap.diffLayout)
    setStartCollapsed(this.bootstrap.startCollapsed)
    applyPointColors(this.bootstrap.pointColors, document.documentElement)
    document.documentElement.toggleAttribute('data-full-width-text', this.bootstrap.fullWidthText)
    setInlineHide(this.bootstrap, this)
    applyToastCorner(this.bootstrap.toastCorner)
    applyPointsDensity(
      document.documentElement,
      this.bootstrap.compactPoints,
      typeof localStorage === 'undefined' ? null : localStorage
    )
    this.place?.stop()
    this.readByPoints = this.bootstrap.readByPoints
    this.place = initPlace(this, {
      view: this.readByPoints ? 'points' : this.bootstrap.layerView,
      layersView: this.bootstrap.layerView,
      onView: view => this.viewShown(view),
    })
    const patchesPromise = fetchPatches(this.bootstrap.prNumber).then(
      r => r.patches,
      () => null
    )
    /** @type {PrBundle} */
    let bundle
    try {
      bundle = await fetchBundle(this.bootstrap.prNumber)
    } catch (err) {
      this.innerHTML =
        bareHeaderHtml({
          host: location.host,
          project: projectLinkOf(this.bootstrap),
          theme: readTheme(document.documentElement),
          skin: readSkin(document.documentElement),
        }) +
        errorCardHtml(toEnvelopeError(err)) +
        footerHtml(this.bootstrap.version)
      qs('#retry', this)?.addEventListener('click', () => void this.boot())
      this.wireAppearance()
      return
    }
    await this.render(bundle, patchesPromise)
    // The home page's generate button lands here with `?generate=1`: the dialog opens on the
    // screen it asked for, and the flag leaves the URL so a reload does not open it again.
    const url = new URL(location.href)
    if (url.searchParams.has('generate')) {
      url.searchParams.delete('generate')
      // oxlint-disable-next-line no-restricted-properties -- drops the flag; the reader stays where they are.
      history.replaceState(history.state, '', url)
      this.generation?.open(bundle)
    }
  }

  /**
   * @param {PrBundle} bundle
   * @param {Promise<Record<string, string> | null>} [patchesPromise]
   */
  async render(bundle, patchesPromise) {
    const { bootstrap: boot, place } = this
    if (!boot || !place) {
      return
    }
    this.stopPolling()
    this.settledPoller?.stop()
    this.settledPoller = null
    const drawn = drawnCanvas(bundle, this.viewStale)
    const staleSha = bundle.status === 'stale' ? bundle.stale?.canvasHeadSha : undefined
    const patches =
      drawn !== null
        ? await settlePatches(
            boot.prNumber,
            patchesPromise ??
              fetchPatches(boot.prNumber, staleSha === undefined ? {} : { headSha: staleSha }).then(
                r => r.patches,
                () => null
              ),
            staleSha
          )
        : {}
    // Check after the requests finish, before tearing down the current screen: the reader may
    // have kept typing while the refresh was loading.
    const hasUnfinishedText =
      this.chat?.holdsUnsent() === true ||
      [...this.querySelectorAll('.composer-box textarea, #msg, #signoff-dialog[open] textarea')].some(
        el => el instanceof HTMLTextAreaElement && el.value !== el.defaultValue
      )
    if (hasUnfinishedText && !window.confirm('Discard unfinished text and update the review?')) {
      return
    }
    // A refresh in place draws over a canvas, and leaves the reader's scroll alone.
    const opens = this.session === null
    this.session = null
    this.diagrams?.stop()
    this.diagrams = null
    this.deepLinks?.stop()
    this.deepLinks = null
    this.scrollSpy?.stop()
    this.scrollSpy = null
    this.interactions?.stop()
    this.interactions = null
    this.stopChat()
    const now = new Date()
    setAuthorSignOffReason(bundle.authorSignOffReason)
    const header = renderHeader(bundle, {
      host: location.host,
      theme: readTheme(document.documentElement),
      skin: readSkin(document.documentElement),
      now,
      project: this.bootstrap ? projectLinkOf(this.bootstrap) : undefined,
      drawn,
    })
    const chatEnabled = bundle.chat.enabled
    const storage = typeof localStorage === 'undefined' ? null : localStorage
    // A docked chat starts the way the reader last left it, or minimized with chatStartMinimized.
    const chatMinimized = chatEnabled && (bundle.chat.startMinimized === true || readChatMinimized(storage))
    // The renderers read this while they build the cards, so it is set before the first one.
    setChatEnabled(chatEnabled)
    setMentionCanvas(bundle.mentionCanvas)
    setPendingOnHost(bundle.comments.pendingReview)
    if (drawn !== null) {
      const { artifact, files, on } = drawn
      // The server says whether this reader resolves points here: the author, on the current head's canvas.
      setSelfReview(bundle.selfReview, artifact.settled, bundle.canvasComment)
      const backgroundOpen = opensBackground(boot.backgroundOpen, bundle)
      const paths = pathSet(files)
      // The context is set before any <pr-file> connects, so each card renders once, when visible.
      setRenderContext({
        artifact,
        files,
        patches,
        headSha: on.headSha,
        mergeBaseSha: on.mergeBaseSha,
        comments: bundle.comments.reviewComments,
        state: bundle.state,
        now,
        // From the same commit as the patches, so the rendered view of a file matches its diff.
        readFile: (path, side) =>
          fetchFile(boot.prNumber, path, side, staleSha === undefined ? {} : { headSha: staleSha }).then(
            r => r.text
          ),
      })
      defineLayerElements()
      const staleBar =
        bundle.status === 'stale' && bundle.stale
          ? staleBarHtml(bundle.stale, bundle.local)
          : bundle.carriedOver
            ? carriedOverBarHtml(bundle.carriedOver)
            : ''
      const marksBar =
        bundle.marksCarriedFrom === undefined
          ? ''
          : marksCarriedBarHtml(
              bundle.marksCarriedFrom,
              bundle.canvas?.headSha ?? '',
              bundle.canvas?.manifest?.mergeBaseSha ?? ''
            )
      this.innerHTML =
        header +
        bannerHtml(bundle.warnings) +
        `<div class="layout${chatEnabled && !chatMinimized ? '' : ' no-chat'}">${renderRail(artifact, bundle.state, { switchable: this.readByPoints, list: this.railList(place.view), folded: this.railFolded })}<main id="main">${staleBar}${marksBar}${renderOverview(bundle, { paths, now, backgroundOpen })}${renderLayers(artifact, files, bundle.state, bundle.comments.reviewComments, on)}</main>${chatEnabled ? renderChatShell({ enabled: true, width: readChatWidth(storage), minimized: chatMinimized }) : reviewPaneHtml()}</div>` +
        footerHtml(boot.version, bundle)
      // A bar the reader dismissed goes before the review wiring measures the outdated bar.
      wireBarDismissal(this, storage)
      // The screen is interactive from here: reviewed state, dismissals, threads, and posting.
      // A stale canvas shows the diff of an older commit, so nothing is posted from it: a line
      // number of that commit means something else on the head a comment would land on.
      const capabilities =
        bundle.status === 'stale'
          ? {
              canComment: /** @type {const} */ (false),
              tokenKind: bundle.capabilities.tokenKind,
              login: bundle.capabilities.login,
              // The viewer generates nothing: there, the author publishes the next canvas.
              reason: `this canvas is for ${bundle.stale?.relation === 'other-base' ? 'an older diff of this commit' : 'an older commit'}; ${isViewer() ? 'posting waits for a canvas of the current head' : 'generate one for the current head to post'}`,
            }
          : bundle.capabilities
      const canvasManifest = bundle.canvas?.manifest ?? null
      const session = createReviewSession({
        prNumber: boot.prNumber,
        artifact,
        files,
        state: bundle.state,
        capabilities,
        headSha: bundle.pr.headSha,
        mergeBaseSha: bundle.pr.mergeBaseSha,
        // The marks are keyed to the canvas on the page, so every mark names it, with the merge base
        // its diff runs from.
        ...(bundle.canvas === undefined ? {} : { canvasSha: bundle.canvas.headSha }),
        ...(canvasManifest === null ? {} : { canvasMergeBaseSha: canvasManifest.mergeBaseSha }),
      })
      this.session = session
      const interactions = wireReview(this, session, {
        place,
        chat: () => this.chat,
        openReview: () => (this.chat ?? this.reviewPane)?.openReview(),
        uncover: () => (this.chat ?? this.reviewPane)?.uncover(),
        openSettings: el =>
          void openSettingsDialog(this, el, { onSaved: data => this.settingsSaved(data, bundle) }),
        setLayerView: (view, at) => this.switchLayerView(view, at),
        foldDir: (dir, folded) => void (folded ? this.railFolded.add(dir) : this.railFolded.delete(dir)),
      })
      this.interactions = interactions
      if (chatEnabled) {
        this.chat = wireChat({
          root: this,
          prNumber: boot.prNumber,
          session,
          ...(bundle.chat.threadPerPlace === undefined ? {} : { threadPerPlace: bundle.chat.threadPerPlace }),
          minimized: chatMinimized,
          onProposed: (what, comment, el) => interactions.onProposedComment(what, comment, el),
          onResolution: (what, resolution, el) => interactions.onProposedResolution(what, resolution, el),
        })
        this.quickQuestions = wireQuickQuestions(this, {
          onPick: (context, question) => {
            if (question === null) {
              this.chat?.ask(context)
            } else {
              this.chat?.askQuestion(context, question)
            }
          },
        })
      } else {
        this.reviewPane = wireReviewPane(this)
      }
      if (bundle.status === 'stale') {
        this.startPolling(next => next.status === 'ready')
      }
      // A reviewer's page follows the author's resolutions while it stays open. The author's own
      // page has them from the server's answer to each settlement.
      // The hosted viewer has no settle route to ask.
      if (
        typeof boot.prNumber === 'number' &&
        !isViewer() &&
        bundle.status === 'ready' &&
        !bundle.selfReview &&
        bundle.canvas
      ) {
        this.settledPoller = pollSettled(boot.prNumber, bundle.canvas.headSha, answer => {
          if (answer.generatedAt !== artifact.generatedAt) {
            // A newer generation for this commit was imported; its resolutions belong to it.
            this.settledPoller?.stop()
            this.settledPoller = null
            toast(this, 'the author shared a newer canvas for this commit; refresh to load it', {
              tone: 'note',
            })
            return
          }
          const added = session.takeSettled(answer)
          if (added.length > 0) {
            // A resolved point leaves the page, but a draft about it stays in the review: say so.
            const drafted = added.filter(fp => pendingForPoint(session.state, fp).length > 0).length
            const about =
              added.length === 1 ? 'draft on it' : `draft${drafted === 1 ? '' : 's'} on ${drafted} of them`
            const kept = drafted === 0 ? '' : `; your review keeps your ${about}`
            toast(
              this,
              `the author resolved ${added.length === 1 ? 'a point' : `${added.length} points`}${kept}; show the resolved ones from the overview`,
              { tone: 'note' }
            )
          }
        })
      }
    } else {
      const screen = bundle.status === 'stale' ? renderStaleState(bundle) : renderEmptyState(bundle)
      this.innerHTML =
        header +
        bannerHtml(bundle.warnings) +
        `<div class="layout no-chat"><nav class="rail" aria-label="Review layers"><ul class="tree"><li><a href="#empty-state" aria-current="location"><span class="t">Overview</span><span class="m">no canvas yet</span></a></li></ul></nav><main id="main">${screen}</main></div>` +
        footerHtml(boot.version, bundle)
      // A canvas published from the harness shows up here without a reload.
      this.startPolling(next => next.status === 'ready')
    }
    // Mermaid is fetched only when this screen holds a diagram, and again on a theme flip.
    this.diagrams = initDiagrams(this)
    // One layer or one point at a time hides the rest before the URL is followed, so a link into a
    // layer lands on a layer that is showing.
    place.redraw()
    // The cards are in the page now, so a link in the URL has something to land on.
    this.deepLinks = initDeepLinks(this, { jumpOnInit: opens })
    if (opens) place.open()
    this.followRail()
    this.wireCommands(bundle)
  }

  /**
   * The header's skin and theme commands, on every screen and on the error screen too. A failed
   * save says so in a toast, since the next load would come back in the old look.
   */
  wireAppearance() {
    wireAppearanceCommands(this, (what, saved) => {
      if (!saved) toast(this, `could not save the ${what} to settings.yml`, { tone: 'failed' })
    })
  }

  /** @param {PrBundle} bundle */
  wireCommands(bundle) {
    // The review screen routes this through the delegated handler; the empty and stale screens
    // have no such handler, so the command is wired here for every screen.
    const settings = qs('#settings', this)
    if (settings instanceof HTMLElement && this.interactions === null) {
      settings.addEventListener(
        'click',
        () => void openSettingsDialog(this, settings, { onSaved: data => this.settingsSaved(data, bundle) })
      )
    }
    this.wireAppearance()
    const boot = this.bootstrap
    if (!boot) {
      return
    }
    // With an agent to run it, the page generates the canvas itself; without one, it gives the
    // skill command to run in Claude Code or Codex and waits for the canvas that command publishes.
    if (bundle.chat.enabled) {
      this.generation ??= createGeneration(this, {
        prNumber: boot.prNumber,
        onEnded: job => this.generationEnded(job),
        onError: message => toast(this, message, { tone: 'failed' }),
      })
      this.generation.attach(bundle)
    }
    const generation = bundle.chat.enabled ? this.generation : null
    const openDialog =
      generation === null
        ? () => {
            openRegenerateDialog(this, bundle.skillCommand)
            this.startPolling(next => canvasChanged(bundle, next))
          }
        : () => generation.open(bundle)
    qs('#regenerate', this)?.addEventListener('click', openDialog)
    qs('#stale-generate', this)?.addEventListener('click', openDialog)
    qs('#generate-start', this)?.addEventListener('click', openDialog)
    const exportZip = qs('#export-zip', this)
    if (exportZip instanceof HTMLElement) {
      exportZip.addEventListener('click', () => {
        // The canvas on screen is the one to export, which is the older one on the stale screen.
        const headSha = bundle.canvas?.headSha
        void runCommand(exportZip, () => exportCanvasZip(boot.prNumber, headSha ? { headSha } : {}), {
          pendingLabel: 'exporting…',
        })
      })
    }
    const fetchShared = qs('#fetch-shared', this)
    if (fetchShared instanceof HTMLElement) {
      fetchShared.addEventListener('click', () => {
        void runCommand(
          fetchShared,
          async () => {
            // Imported or not, the answer changes the callout, so the screen is drawn again.
            await fetchSharedCanvas(boot.prNumber)
            await this.reload()
          },
          { pendingLabel: 'fetching…' }
        )
      })
    }
    const refresh = qs('#refresh', this)
    if (refresh instanceof HTMLElement) {
      refresh.addEventListener('click', () => {
        void runCommand(refresh, () => this.reload({ refresh: true }), { pendingLabel: 'refreshing…' })
      })
    }
    const viewStale = qs('#view-stale', this)
    viewStale?.addEventListener('click', () => {
      this.viewStale = true
      void this.render(bundle)
    })
    // Importing a canvas a teammate attached is a pull request thing; local work has no thread
    // to attach one to, and the local screens draw no drop zone.
    if (typeof boot.prNumber === 'number') {
      wireDropZone(this, {
        prNumber: boot.prNumber,
        importImpl: importCanvas,
        onImported: () => void this.reload(),
      })
    }
  }

  /**
   * The view on screen changed: the rail lists what goes with it, with its current item in view,
   * and the scrollspy follows it.
   * @param {import('./layer-views.js').PageView} view
   */
  viewShown(view) {
    qs('nav.rail', this)?.setAttribute('data-list', this.railList(view))
    this.redrawRail()
    showRailCurrent(qs('nav.rail a[aria-current]', this))
    this.followRail()
  }

  /**
   * What the rail lists with `view` on screen: the stops of the one-point view, else the files when
   * the reader chose them, else the layers.
   * @param {import('./layer-views.js').PageView | undefined} view
   * @returns {'points' | 'layers' | 'files'}
   */
  railList(view) {
    return view === 'points' ? 'points' : this.railFiles ? 'files' : 'layers'
  }

  /**
   * The scrollspy marks the section being read in the rail, whatever the rail lists. A page read stop
   * by stop marks its stop in the rail itself.
   */
  followRail() {
    this.scrollSpy?.stop()
    this.scrollSpy = this.place?.inStops === true ? null : initScrollSpy(this)
  }

  /** Draws the rail again from the review session's marks and settled points. */
  redrawRail() {
    const ctx = getRenderContext()
    if (ctx !== null && this.session !== null) {
      refreshRail(
        this,
        { ...ctx.artifact, settled: this.session.settled },
        this.session.state,
        this.railFolded
      )
    }
  }

  /**
   * The rail's switch between the one-point view, the layers, which open in the layer view the
   * settings choose, and the Files index, which lists the files in the rail over those same layers.
   * It changes this page only: a reload opens on what the settings say.
   * @param {string} choice `points`, `layers` or `files`
   * @param {string} [place] where to open, as `#id`; by default where the reader is
   */
  switchLayerView(choice, place) {
    const lv = this.place
    if (lv === null || (choice !== 'points' && choice !== 'layers' && choice !== 'files')) {
      return
    }
    this.railFiles = choice === 'files'
    const next = choice === 'points' ? 'points' : lv.layersView
    if (lv.view !== next) {
      // The rail is drawn for the new view as the view changes.
      lv.switchView(next, place)
    } else {
      // Between the layers and the files the page stays where it is: only the rail changes.
      this.viewShown(next)
    }
  }

  /**
   * The settings the dialog saved, applied to the open page without a reload. Turning
   * `readByPoints` on opens the attention points, turning it off the layers, and a new `layerView`
   * shows in place of the layers on screen, and is where the rail's switch leads from the points.
   * @param {import('./contract-types.js').SettingsResponse} data
   * @param {PrBundle} bundle
   */
  settingsSaved(data, bundle) {
    const boot = this.bootstrap
    if (boot && boot.backgroundOpen !== data.settings.backgroundOpen) {
      boot.backgroundOpen = data.settings.backgroundOpen
      const background = qs('#overview details.background', this)
      if (background instanceof HTMLDetailsElement)
        background.open = opensBackground(boot.backgroundOpen, bundle)
    }
    const { readByPoints, layerView } = data.settings
    const turned = readByPoints !== this.readByPoints
    const points = turned ? readByPoints : this.place?.view === 'points'
    const next = points ? 'points' : layerView
    // The one-point view lists its stops; leaving it lists the layers again.
    if (points) this.railFiles = false
    this.readByPoints = readByPoints
    this.place?.setLayersView(layerView)
    qs('nav.rail', this)?.toggleAttribute('data-switchable', readByPoints)
    // A change of view moves the page as the rail's switch does, so the URL names where it opens.
    if (this.place?.view !== next) this.place?.switchView(next)
    // The switch comes and goes with the setting, also when the view on screen stays.
    if (turned) this.redrawRail()
    this.chat?.followSettings(data.settings)
    applyPointColors(data.settings.pointColors, document.documentElement)
    document.documentElement.toggleAttribute('data-full-width-text', data.settings.fullWidthText)
    // The dialog fine-tunes the switch; the header button and the i key own on and off.
    setInlineHide({ ...data.settings, hideInline: getInlineHide().hideInline }, this)
    applyToastCorner(data.settings.toastCorner)
    setChosenDiffLayout(data.settings.diffLayout)
    this.interactions?.applyDiffLayout()
    const density = document.documentElement.dataset['points']
    applyPointsDensity(
      document.documentElement,
      data.settings.compactPoints,
      typeof localStorage === 'undefined' ? null : localStorage
    )
    // A stop shows its open point whole, so it is drawn again under the new density.
    if (document.documentElement.dataset['points'] !== density && this.place?.view === 'points') {
      this.place.redraw()
    }
  }

  /**
   * A job this page watched has ended. A ready canvas is loaded; the dialog comes back over
   * it when the reader had it open, or when sharing failed and the reader has an upload to do.
   * @param {import('./contract-types.js').GenerationJob} job
   */
  async generationEnded(job) {
    const wasOpen = this.querySelector('#generate-dialog')?.hasAttribute('open') === true
    if (job.phase !== 'done') {
      if (!wasOpen) {
        toast(
          this,
          job.phase === 'cancelled'
            ? 'canvas generation stopped'
            : `canvas generation failed: ${job.error?.message ?? 'open the generation dialog for details'}`,
          { tone: job.phase === 'cancelled' ? 'note' : 'failed' }
        )
      }
      return
    }
    await this.reload().catch(() => undefined)
    if (wasOpen || job.sharing?.status === 'failed') {
      this.generation?.showLast()
    } else {
      toast(this, 'canvas ready')
    }
  }

  /**
   * Re-reads the bundle and re-renders, after an import changed what the server holds. With
   * `refresh` the server asks GitHub again instead of answering from its caches.
   * @param {{ refresh?: boolean }} [opts]
   */
  async reload(opts = {}) {
    const boot = this.bootstrap
    if (!boot) {
      return
    }
    const next = await fetchBundle(boot.prNumber, opts.refresh === true ? { refresh: true } : {})
    await this.render(next)
  }

  /**
   * One poller at a time. When `until` holds, the new bundle replaces the screen.
   * @param {(bundle: PrBundle) => boolean} until
   */
  startPolling(until) {
    const boot = this.bootstrap
    // The hosted viewer reads GitHub again only when the reader refreshes, so asking it on a timer
    // would only spend the reader's rate limit on the same answer.
    if (!boot || isViewer()) {
      return
    }
    this.stopPolling()
    this.poller = pollBundle(boot.prNumber, {
      until,
      onBundle: next => {
        if (until(next)) {
          this.poller = null
          void this.render(next)
        }
      },
    })
  }

  stopPolling() {
    this.poller?.stop()
    this.poller = null
  }
}

if (!customElements.get('pr-app')) {
  customElements.define('pr-app', PrAppElement)
}
