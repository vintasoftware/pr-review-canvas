// Type-only bridge so the browser modules (JSDoc) see the same contract as the server.

export type {
  CarriedOverInfo,
  CanvasRelation,
  Capabilities,
  ChatStatus,
  ErrorEnvelope,
  FileResponse,
  ImportResult,
  PatchesResponse,
  PostCommentResponse,
  PostReviewResponse,
  PrBundle,
  PublicHost,
  ReviewBodyResponse,
  ReviewBootstrap,
  ReviewSummary,
  SharedCanvasFetchResponse,
  SharedCanvasInfo,
  StaleInfo,
  StateResponse,
} from '../../src/contract/api.js'
export type {
  ChatCheckoutEvent,
  ChatEvent,
  ChatHistoryResponse,
  ChatThreadsResponse,
  ChatTurn,
} from '../../src/contract/chat.js'
export type {
  AgentPulse,
  GenerationJob,
  GenerationResponse,
  GenerationSkill,
  GenerationSkillResponse,
} from '../../src/contract/generation.js'
export type {
  CanvasCoverage,
  CoverageState,
  FileCoverage,
  MeasuredFileCoverage,
} from '../../src/contract/coverage.js'
export type { ReviewKey } from '../../src/contract/review-key.js'
export type {
  CanvasSharing,
  SettledResponse,
  SettleInput,
  SettleResponse,
} from '../../src/contract/self-review.js'
export type {
  CommentsPayload,
  IssueComment,
  PostCommentInput,
  ReviewComment,
} from '../../src/contract/comments.js'
export type {
  Annotation,
  BackgroundTopic,
  CodeFold,
  Diagram,
  FileEntry,
  FoldLevel,
  Hunk,
  Layer,
  LayerFile,
  Point,
  Pr,
  ReviewArtifact,
  RiskTag,
  Settlement,
  Side,
  TestEntry,
} from '../../src/contract/review-artifact.js'
export type {
  AgentAvailability,
  AgentProbeResult,
  AgentsResponse,
  AppearanceInput,
  AppearanceResponse,
  ChatAgent,
  CheckoutsResponse,
  Settings,
  SettingsInput,
  SettingsResponse,
  Theme,
} from '../../src/contract/settings.js'
export type { PrState } from '../../src/contract/state.js'
export type { AddPendingInput, AddPendingReplyInput, PendingComment } from '../../src/contract/pending.js'
export type { ReviewEvent } from '../../src/contract/reviews.js'
