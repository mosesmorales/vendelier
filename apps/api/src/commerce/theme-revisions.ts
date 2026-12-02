import { BadRequestException, ConflictException, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { ThemeRevisionState, type Prisma } from "@vendelier/database";
import {
  ATELIER_THEME_ID,
  ATELIER_THEME_VERSION,
  defaultThemeConfig,
  resolveThemeConfig,
  validateThemeConfig,
  type ThemeConfig,
} from "@vendelier/theme-engine";
import { requireTenantMedia } from "./media-access.js";

export const HISTORY_LIMIT = 30;

type Transaction = Prisma.TransactionClient;

export interface ThemeRevisionView {
  id: string;
  number: number;
  config: ThemeConfig;
  publishedAt: string | null;
  restoredFromNumber: number | null;
}

export interface ThemeEditorState {
  /** Counter the next write must present; any write that used an older value gets a 409. */
  version: number;
  draft: { id: string; number: number; config: ThemeConfig; updatedAt: string };
  published: ThemeRevisionView | null;
  history: Array<Omit<ThemeRevisionView, "config">>;
}

export const conflict = () =>
  new ConflictException("The theme has changed. Reload the editor before saving, publishing or restoring.");

/** Validates merchant input and the media it references. Nothing is written when it fails. */
export async function checkedConfig(tx: Transaction, tenantId: string, input: unknown) {
  const result = validateThemeConfig(input);
  if (!result.ok) {
    throw new BadRequestException({
      statusCode: 400,
      error: "Bad Request",
      message: "The theme configuration is not valid.",
      issues: result.issues,
    });
  }
  await requireTenantMedia(tx, tenantId, ...result.mediaIds);
  return { config: result.config, mediaIds: result.mediaIds };
}

/** Creates the tenant's draft revision on first use. The advisory lock makes concurrent first requests safe. */
async function ensureStoreTheme(tx: Transaction, tenantId: string, userId: string) {
  const existing = await tx.storeTheme.findUnique({ where: { tenantId } });
  if (existing) return existing;

  await tx.$queryRaw`
    SELECT 1 AS locked FROM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(${`vendelier-theme-init:${tenantId}`}, 0))
  `;
  const raced = await tx.storeTheme.findUnique({ where: { tenantId } });
  if (raced) return raced;

  const draft = await tx.themeRevision.create({
    data: {
      tenantId,
      themeId: ATELIER_THEME_ID,
      themeVersion: ATELIER_THEME_VERSION,
      number: 1,
      state: ThemeRevisionState.DRAFT,
      config: defaultThemeConfig() as unknown as Prisma.InputJsonValue,
      createdById: userId,
    },
  });
  return tx.storeTheme.create({
    data: {
      tenantId,
      themeId: ATELIER_THEME_ID,
      themeVersion: ATELIER_THEME_VERSION,
      draftRevisionId: draft.id,
      revisionCounter: 1,
    },
  });
}

function revisionView(row: {
  id: string;
  number: number;
  config: Prisma.JsonValue;
  publishedAt: Date | null;
  restoredFrom: { number: number } | null;
}): ThemeRevisionView {
  return {
    id: row.id,
    number: row.number,
    config: resolveThemeConfig(row.config),
    publishedAt: row.publishedAt?.toISOString() ?? null,
    restoredFromNumber: row.restoredFrom?.number ?? null,
  };
}

export async function readEditorState(tx: Transaction, tenantId: string, userId: string): Promise<ThemeEditorState> {
  await ensureStoreTheme(tx, tenantId, userId);
  const store = await tx.storeTheme.findUniqueOrThrow({
    where: { tenantId },
    include: {
      draftRevision: true,
      publishedRevision: { include: { restoredFrom: { select: { number: true } } } },
    },
  });
  const history = await tx.themeRevision.findMany({
    where: { tenantId, state: ThemeRevisionState.PUBLISHED },
    orderBy: { number: "desc" },
    take: HISTORY_LIMIT,
    select: { id: true, number: true, publishedAt: true, restoredFrom: { select: { number: true } } },
  });
  return {
    version: store.draftVersion,
    draft: {
      id: store.draftRevision.id,
      number: store.draftRevision.number,
      config: resolveThemeConfig(store.draftRevision.config),
      updatedAt: store.draftRevision.updatedAt.toISOString(),
    },
    published: store.publishedRevision ? revisionView(store.publishedRevision) : null,
    history: history.map((row) => ({
      id: row.id,
      number: row.number,
      publishedAt: row.publishedAt?.toISOString() ?? null,
      restoredFromNumber: row.restoredFrom?.number ?? null,
    })),
  };
}

/**
 * Takes the optimistic lock on the draft: the counter moves only when the caller read the current value.
 * The row lock held until commit also serializes concurrent writers.
 */
async function bumpDraftVersion(tx: Transaction, tenantId: string, expected: number) {
  const { count } = await tx.storeTheme.updateMany({
    where: { tenantId, draftVersion: expected },
    data: { draftVersion: { increment: 1 } },
  });
  if (count !== 1) throw conflict();
}

export async function saveDraft(
  tx: Transaction,
  tenantId: string,
  userId: string,
  expectedVersion: number,
  input: unknown,
) {
  await ensureStoreTheme(tx, tenantId, userId);
  const { config, mediaIds } = await checkedConfig(tx, tenantId, input);
  await bumpDraftVersion(tx, tenantId, expectedVersion);
  const store = await tx.storeTheme.findUniqueOrThrow({ where: { tenantId }, select: { draftRevisionId: true } });
  await tx.themeRevision.update({
    where: { tenantId_id: { tenantId, id: store.draftRevisionId } },
    data: {
      config: config as unknown as Prisma.InputJsonValue,
      mediaIds,
      themeVersion: ATELIER_THEME_VERSION,
    },
  });
}

/**
 * Freezes the draft as the new live revision and opens a fresh draft with the same content.
 * Validation runs again on the stored draft, so an invalid revision can never replace the published one.
 */
export async function publishDraft(tx: Transaction, tenantId: string, userId: string, expectedVersion: number) {
  await ensureStoreTheme(tx, tenantId, userId);
  await bumpDraftVersion(tx, tenantId, expectedVersion);
  const store = await tx.storeTheme.findUniqueOrThrow({
    where: { tenantId },
    include: { draftRevision: true },
  });
  const { config, mediaIds } = await checkedConfig(tx, tenantId, store.draftRevision.config);
  const now = new Date();
  await tx.themeRevision.update({
    where: { tenantId_id: { tenantId, id: store.draftRevisionId } },
    data: {
      config: config as unknown as Prisma.InputJsonValue,
      mediaIds,
      state: ThemeRevisionState.PUBLISHED,
      publishedAt: now,
      publishedById: userId,
    },
  });
  const nextDraft = await tx.themeRevision.create({
    data: {
      tenantId,
      themeId: store.themeId,
      themeVersion: ATELIER_THEME_VERSION,
      number: store.revisionCounter + 1,
      state: ThemeRevisionState.DRAFT,
      config: config as unknown as Prisma.InputJsonValue,
      mediaIds,
      createdById: userId,
    },
  });
  await tx.storeTheme.update({
    where: { tenantId },
    data: {
      publishedRevisionId: store.draftRevisionId,
      draftRevisionId: nextDraft.id,
      revisionCounter: store.revisionCounter + 1,
      themeVersion: ATELIER_THEME_VERSION,
    },
  });
}

/**
 * Rolls the live theme back to an earlier published revision. History stays linear and immutable:
 * the old configuration is published again as a new revision that records where it came from.
 * The working draft is left alone.
 */
export async function restoreRevision(
  tx: Transaction,
  tenantId: string,
  userId: string,
  expectedVersion: number,
  revisionId: string,
) {
  await ensureStoreTheme(tx, tenantId, userId);
  await bumpDraftVersion(tx, tenantId, expectedVersion);
  const source = await tx.themeRevision.findFirst({
    where: { tenantId, id: revisionId, state: ThemeRevisionState.PUBLISHED },
  });
  if (!source) throw new NotFoundException("Revision not found.");

  const result = validateThemeConfig(source.config);
  if (!result.ok) {
    throw new UnprocessableEntityException("That revision is no longer compatible with the current theme.");
  }
  await requireTenantMedia(tx, tenantId, ...result.mediaIds);

  const store = await tx.storeTheme.findUniqueOrThrow({ where: { tenantId } });
  const restored = await tx.themeRevision.create({
    data: {
      tenantId,
      themeId: store.themeId,
      themeVersion: ATELIER_THEME_VERSION,
      number: store.revisionCounter + 1,
      state: ThemeRevisionState.PUBLISHED,
      config: result.config as unknown as Prisma.InputJsonValue,
      mediaIds: result.mediaIds,
      createdById: userId,
      publishedById: userId,
      publishedAt: new Date(),
      restoredFromId: source.id,
    },
  });
  await tx.storeTheme.update({
    where: { tenantId },
    data: { publishedRevisionId: restored.id, revisionCounter: store.revisionCounter + 1 },
  });
}

/** Live configuration of a store, or `null` when the merchant has not published a theme yet. */
export async function publishedThemeConfig(tx: Transaction, tenantId: string) {
  const store = await tx.storeTheme.findUnique({
    where: { tenantId },
    select: { publishedRevision: { select: { config: true, mediaIds: true } } },
  });
  return store?.publishedRevision
    ? { config: resolveThemeConfig(store.publishedRevision.config), mediaIds: store.publishedRevision.mediaIds }
    : null;
}

/** Draft configuration for the editor preview, with defaults when nothing has been saved. */
export async function draftThemeConfig(tx: Transaction, tenantId: string) {
  const store = await tx.storeTheme.findUnique({
    where: { tenantId },
    select: { draftRevision: { select: { config: true } } },
  });
  return store ? resolveThemeConfig(store.draftRevision.config) : defaultThemeConfig();
}
