import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase, registerOwner, ThemeRevisionState, withTenant } from "../src/index.js";

function urls() {
  const migrationUrl = process.env.DATABASE_MIGRATION_URL;
  const applicationUrl = process.env.DATABASE_URL;
  assert.ok(migrationUrl && applicationUrl, "Set both database URLs before running the database tests.");
  return { migrationUrl, applicationUrl };
}

async function register(label: string) {
  const { migrationUrl } = urls();
  const migrator = createDatabase(migrationUrl);
  const slug = `rev-${label}-${randomUUID().slice(0, 8)}`;
  const identity = await registerOwner(migrator, {
    email: `${slug}@example.com`,
    passwordHash: "not-a-real-hash",
    name: `Revision fixture ${label}`,
    slug,
  });
  await migrator.$disconnect();
  return identity;
}

const config = { settings: {}, templates: {}, groups: {} };

test("theme revisions are isolated per tenant and published revisions are immutable", async () => {
  const { migrationUrl, applicationUrl } = urls();
  const migrator = createDatabase(migrationUrl);
  const application = createDatabase(applicationUrl);
  const [first, second] = await Promise.all([register("a"), register("b")]);

  try {
    // Tenant A creates a draft and its store theme pointer.
    const draft = await withTenant(application, first.tenantId, async (tx) => {
      const revision = await tx.themeRevision.create({
        data: { tenantId: first.tenantId, themeId: "atelier", themeVersion: "1.0.0", number: 1, config, createdById: first.userId },
      });
      await tx.storeTheme.create({
        data: { tenantId: first.tenantId, themeId: "atelier", themeVersion: "1.0.0", draftRevisionId: revision.id, revisionCounter: 1 },
      });
      return revision;
    });

    // Neither the other tenant nor a connection without context sees the rows.
    assert.equal(await application.themeRevision.count(), 0);
    assert.equal(await application.storeTheme.count(), 0);
    await withTenant(application, second.tenantId, async (tx) => {
      assert.equal(await tx.themeRevision.count(), 0);
      assert.equal(await tx.storeTheme.count(), 0);
      assert.equal(await tx.themeRevision.findFirst({ where: { id: draft.id } }), null);
    });

    // A tenant cannot write rows for another tenant, nor point at its revisions.
    await assert.rejects(
      withTenant(application, second.tenantId, (tx) =>
        tx.themeRevision.create({
          data: { tenantId: first.tenantId, themeId: "atelier", themeVersion: "1.0.0", number: 2, config },
        }),
      ),
    );
    const ownDraft = await withTenant(application, second.tenantId, (tx) =>
      tx.themeRevision.create({
        data: { tenantId: second.tenantId, themeId: "atelier", themeVersion: "1.0.0", number: 1, config },
      }),
    );
    await assert.rejects(
      withTenant(application, second.tenantId, (tx) =>
        tx.storeTheme.create({
          data: { tenantId: second.tenantId, themeId: "atelier", themeVersion: "1.0.0", draftRevisionId: draft.id },
        }),
      ),
    );
    await assert.rejects(
      withTenant(application, second.tenantId, (tx) =>
        tx.themeRevision.create({
          data: { tenantId: second.tenantId, themeId: "atelier", themeVersion: "1.0.0", number: 1, config },
        }),
      ),
      "revision numbers are unique per tenant",
    );
    assert.equal(ownDraft.number, 1);

    // Structural rules: config must be an object, a published revision needs its date.
    await assert.rejects(
      withTenant(application, first.tenantId, (tx) =>
        tx.themeRevision.create({
          data: { tenantId: first.tenantId, themeId: "atelier", themeVersion: "1.0.0", number: 9, config: [] },
        }),
      ),
    );
    await assert.rejects(
      withTenant(application, first.tenantId, (tx) =>
        tx.themeRevision.create({
          data: { tenantId: first.tenantId, themeId: "atelier", themeVersion: "1.0.0", number: 9, config, state: ThemeRevisionState.PUBLISHED },
        }),
      ),
    );

    // The draft may change its content; identity columns are frozen.
    await withTenant(application, first.tenantId, (tx) =>
      tx.themeRevision.update({
        where: { tenantId_id: { tenantId: first.tenantId, id: draft.id } },
        data: { config: { settings: { bodyFont: "serif" }, templates: {}, groups: {} } },
      }),
    );
    await assert.rejects(
      withTenant(application, first.tenantId, (tx) =>
        tx.$executeRaw`UPDATE theme_revisions SET number = 7 WHERE id = ${draft.id}::uuid`,
      ),
    );

    // Once published, a revision can never change again, not even through SQL.
    await withTenant(application, first.tenantId, (tx) =>
      tx.themeRevision.update({
        where: { tenantId_id: { tenantId: first.tenantId, id: draft.id } },
        data: { state: ThemeRevisionState.PUBLISHED, publishedAt: new Date(), publishedById: first.userId },
      }),
    );
    await assert.rejects(
      withTenant(application, first.tenantId, (tx) =>
        tx.themeRevision.update({
          where: { tenantId_id: { tenantId: first.tenantId, id: draft.id } },
          data: { config: { settings: {}, templates: {}, groups: {}, tampered: true } },
        }),
      ),
      /immutable/i,
    );
    await assert.rejects(
      withTenant(application, first.tenantId, (tx) =>
        tx.themeRevision.update({
          where: { tenantId_id: { tenantId: first.tenantId, id: draft.id } },
          data: { state: ThemeRevisionState.DRAFT, publishedAt: null },
        }),
      ),
      /immutable/i,
    );
    // The application role has no DELETE privilege on revision history.
    await assert.rejects(
      withTenant(application, first.tenantId, (tx) => tx.themeRevision.deleteMany({ where: { tenantId: first.tenantId } })),
    );
    assert.equal(
      (await withTenant(application, first.tenantId, (tx) => tx.themeRevision.findUniqueOrThrow({ where: { id: draft.id } }))).state,
      ThemeRevisionState.PUBLISHED,
    );
  } finally {
    const tenantIds = [first.tenantId, second.tenantId];
    const userIds = [first.userId, second.userId];
    await migrator.$transaction([
      migrator.storeTheme.deleteMany({ where: { tenantId: { in: tenantIds } } }),
      migrator.themeRevision.deleteMany({ where: { tenantId: { in: tenantIds } } }),
      migrator.membership.deleteMany({ where: { tenantId: { in: tenantIds } } }),
      migrator.tenant.deleteMany({ where: { id: { in: tenantIds } } }),
      migrator.user.deleteMany({ where: { id: { in: userIds } } }),
    ]);
    await Promise.all([migrator.$disconnect(), application.$disconnect()]);
  }
});
