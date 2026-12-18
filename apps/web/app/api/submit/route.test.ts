import { beforeEach, describe, expect, it, vi } from "vitest";

const apiKeysTable = {
  keyHash: "keyHash",
  id: "id",
  lastUsedAt: "lastUsedAt",
  userId: "userId",
};
const submissionsTable = {
  userId: "userId",
  source: "source",
  dateRangeStart: "dateRangeStart",
  dateRangeEnd: "dateRangeEnd",
  id: "id",
  totalTokens: "totalTokens",
};
const usersTable = { id: "id", lastSubmissionAt: "lastSubmissionAt" };
const userSessionsTable = { userId: "userId", sessionId: "sessionId" };
const badgesTable = { id: "id" };
const userBadgesTable = { userId: "userId", badgeId: "badgeId" };

const findApiKeyMock = vi.fn();
const findBadgesMock = vi.fn();
const findUserBadgeMock = vi.fn();
const updateWhereMock = vi.fn();
const updateSetMock = vi.fn(() => ({ where: updateWhereMock }));
const updateMock = vi.fn(() => ({ set: updateSetMock }));
const txApiKeySetWhereMock = vi.fn();
const txApiKeySetMock = vi.fn(() => ({ where: txApiKeySetWhereMock }));
const txUserSetWhereMock = vi.fn();
const txUserSetMock = vi.fn(() => ({ where: txUserSetWhereMock }));
const txUpdateSetWhereMock = vi.fn();
const txUpdateSetMock = vi.fn(() => ({ where: txUpdateSetWhereMock }));
const txUpdateMock = vi.fn((table: unknown) => {
  if (table === apiKeysTable) {
    return { set: txApiKeySetMock };
  }

  if (table === usersTable) {
    return { set: txUserSetMock };
  }

  return { set: txUpdateSetMock };
});
const insertValuesMock = vi.fn();
const insertMock = vi.fn(() => ({ values: insertValuesMock }));
const txSubmissionInsertValuesMock = vi.fn();
const txSessionInsertValuesMock = vi.fn();
const txSessionOnConflictMock = vi.fn();
const txBadgeInsertValuesMock = vi.fn();
const txInsertMock = vi.fn((table: unknown) => {
  const valuesFor = (table: unknown) => {
    if (table === submissionsTable) {
      return txSubmissionInsertValuesMock;
    }

    if (table === userBadgesTable) {
      return txBadgeInsertValuesMock;
    }

    return txSessionInsertValuesMock;
  };

  return {
    values: vi.fn((value: unknown) => {
      valuesFor(table)(value);
      return { onConflictDoUpdate: txSessionOnConflictMock };
    }),
  };
});
const txDeleteWhereMock = vi.fn();
const txDeleteMock = vi.fn(() => ({ where: txDeleteWhereMock }));
const selectWhereMock = vi.fn();
const selectFromMock = vi.fn(() => ({ where: selectWhereMock }));
const selectMock = vi.fn(() => ({ from: selectFromMock }));
const txSelectWhereMock = vi.fn();
const txSelectFromMock = vi.fn(() => ({ where: txSelectWhereMock }));
const txSelectMock = vi.fn(() => ({ from: txSelectFromMock }));
const transactionMock = vi.fn();

const calculateLevelMock = vi.fn(() => ({ level: 3 }));

const validPayload = {
  totalTokens: 150000,
  totalCost: 1.2,
  inputTokens: 100000,
  outputTokens: 30000,
  cacheCreationTokens: 10000,
  cacheReadTokens: 10000,
  modelsUsed: ["claude-sonnet-4-6"],
  dailyBreakdown: [
    {
      date: "2026-04-10",
      inputTokens: 100000,
      outputTokens: 30000,
      cacheCreationTokens: 10000,
      cacheReadTokens: 10000,
      totalTokens: 150000,
      totalCost: 1.2,
      modelsUsed: ["claude-sonnet-4-6"],
    },
  ],
  dateRange: { start: "2026-04-10", end: "2026-04-10" },
};

function createRequest(body: unknown = validPayload): Request {
  return new Request("http://localhost/api/submit", {
    method: "POST",
    headers: { Authorization: "Bearer klic_test" },
    body: JSON.stringify(body),
  });
}

vi.mock("@klic/db", () => ({
  db: {
    query: {
      apiKeys: { findFirst: findApiKeyMock },
      badges: { findMany: findBadgesMock },
      userBadges: { findFirst: findUserBadgeMock },
    },
    update: updateMock,
    insert: insertMock,
    select: selectMock,
    transaction: transactionMock,
  },
  apiKeys: apiKeysTable,
  submissions: submissionsTable,
  users: usersTable,
  userSessions: userSessionsTable,
  badges: badgesTable,
  userBadges: userBadgesTable,
}));
vi.mock("drizzle-orm", () => ({
  eq: (...args: unknown[]) => args,
  and: (...args: unknown[]) => args,
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    strings,
    values,
  }),
}));
vi.mock("@klic/shared", () => ({
  calculateLevel: calculateLevelMock,
}));

describe("submit route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.DATABASE_URL = "postgres://test";
    txSelectWhereMock.mockResolvedValue([{ total: 150000 }]);
    findApiKeyMock.mockResolvedValue({
      userId: "u1",
      id: "k1",
      lastUsedAt: null,
    });
    findBadgesMock.mockResolvedValue([
      { id: "badge-150k", condition: { type: "tokens", threshold: 150000 } },
      { id: "badge-200k", condition: { type: "tokens", threshold: 200000 } },
      { id: "badge-streak", condition: { type: "streak", threshold: 7 } },
    ]);
    findUserBadgeMock.mockResolvedValue(null);
    transactionMock.mockImplementation(
      async (
        callback: (tx: {
          query: {
            apiKeys: { findFirst: typeof findApiKeyMock };
            badges: { findMany: typeof findBadgesMock };
            userBadges: { findFirst: typeof findUserBadgeMock };
          };
          update: typeof txUpdateMock;
          insert: typeof txInsertMock;
          delete: typeof txDeleteMock;
          select: typeof txSelectMock;
        }) => Promise<unknown>,
      ) =>
        callback({
          query: {
            apiKeys: { findFirst: findApiKeyMock },
            badges: { findMany: findBadgesMock },
            userBadges: { findFirst: findUserBadgeMock },
          },
          update: txUpdateMock,
          insert: txInsertMock,
          delete: txDeleteMock,
          select: txSelectMock,
        }),
    );
  });

  it("returns 401 without bearer token", async () => {
    const { POST } = await import("./route");
    const res = await POST(
      new Request("http://localhost/api/submit", { method: "POST" }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 400 for invalid payload", async () => {
    const { POST } = await import("./route");
    const res = await POST(createRequest({ bad: true }));
    expect(res.status).toBe(400);
  });

  it("returns 401 for an unknown API key", async () => {
    findApiKeyMock.mockResolvedValue(null);
    const { POST } = await import("./route");
    const res = await POST(createRequest());
    expect(res.status).toBe(401);
    expect(transactionMock).not.toHaveBeenCalled();
    expect(txSubmissionInsertValuesMock).not.toHaveBeenCalled();
  });

  it("returns 200 with the computed level for the first valid submission", async () => {
    const { POST } = await import("./route");
    const res = await POST(createRequest());

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      success: true,
      level: 3,
      totalTokens: 150000,
    });
    expect(transactionMock).toHaveBeenCalledTimes(1);
    // Key usage is stamped inside the transaction
    expect(txUpdateMock).toHaveBeenCalledWith(apiKeysTable);
    expect(txApiKeySetMock).toHaveBeenCalledWith(
      expect.objectContaining({ lastUsedAt: expect.any(Date) }),
    );
    // No out-of-transaction writes
    expect(updateMock).not.toHaveBeenCalled();
    expect(insertMock).not.toHaveBeenCalled();
    expect(selectMock).not.toHaveBeenCalled();
  });

  it("saves rate limits to the user row when provided", async () => {
    const updatedAt = "2026-04-10T11:00:00.000Z";
    const { POST } = await import("./route");
    const res = await POST(
      createRequest({
        ...validPayload,
        rateLimits: {
          fiveHourUsedPct: 85.5,
          sevenDayUsedPct: 40,
          fiveHourResetsAt: 1775822400,
          sevenDayResetsAt: null,
          updatedAt,
        },
      }),
    );

    expect(res.status).toBe(200);
    expect(txUpdateMock).toHaveBeenCalledWith(usersTable);
    expect(txUserSetMock).toHaveBeenCalledWith({
      fiveHourUsedPct: "85.5",
      sevenDayUsedPct: "40",
      fiveHourResetsAt: new Date(1775822400 * 1000),
      sevenDayResetsAt: null,
      rateLimitUpdatedAt: new Date(updatedAt),
    });
  });

  it("replaces only the submissions from the same source", async () => {
    const { POST } = await import("./route");
    const res = await POST(
      createRequest({
        ...validPayload,
        source: "my-source",
        totalTokens: 200000,
        totalCost: 2.5,
        inputTokens: 120000,
        outputTokens: 40000,
        cacheCreationTokens: 20000,
        cacheReadTokens: 20000,
        dateRange: { start: "2026-04-09", end: "2026-04-10" },
      }),
    );

    expect(res.status).toBe(200);
    expect(txDeleteMock).toHaveBeenCalledWith(submissionsTable);
    expect(txDeleteWhereMock).toHaveBeenCalledTimes(1);
    expect(txDeleteWhereMock).toHaveBeenCalledWith([
      ["userId", "u1"],
      ["source", "my-source"],
    ]);
    expect(txSubmissionInsertValuesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        source: "my-source",
        totalTokens: 200000,
        totalCost: "2.5",
        dateRangeStart: "2026-04-09",
        dateRangeEnd: "2026-04-10",
      }),
    );
  });

  it("upserts sessions on the userId+sessionId conflict target", async () => {
    const { POST } = await import("./route");
    const res = await POST(
      createRequest({
        ...validPayload,
        hostname: "work-laptop",
        sessions: [
          {
            sessionId: "s1",
            projectName: "proj",
            totalTokens: 150000,
            totalCost: 1.2,
            inputTokens: 100000,
            outputTokens: 30000,
            cacheCreationTokens: 10000,
            cacheReadTokens: 10000,
            modelsUsed: ["claude-sonnet-4-6"],
            turnsCount: 12,
            sessionStart: "2026-04-10T09:00:00.000Z",
            sessionEnd: "2026-04-10T10:00:00.000Z",
            toolCounts: { Edit: 3 },
            taskCategories: { coding: 5 },
          },
        ],
      }),
    );

    expect(res.status).toBe(200);
    expect(txSessionInsertValuesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        sessionId: "s1",
        source: "default",
        hostname: "work-laptop",
        toolCounts: { Edit: 3 },
        taskCategories: { coding: 5 },
        sessionStart: new Date("2026-04-10T09:00:00.000Z"),
      }),
    );
    expect(txSessionOnConflictMock).toHaveBeenCalledWith({
      target: ["userId", "sessionId"],
      set: expect.objectContaining({
        totalTokens: 150000,
        source: "default",
        hostname: "work-laptop",
      }),
    });
  });

  it("computes the level from the summed token total of all sources", async () => {
    txSelectWhereMock.mockResolvedValue([{ total: 275000 }]);
    const { POST } = await import("./route");
    const res = await POST(createRequest());

    expect(res.status).toBe(200);
    expect(txSelectMock).toHaveBeenCalledWith({
      total: expect.objectContaining({ values: ["totalTokens"] }),
    });
    expect(calculateLevelMock).toHaveBeenCalledWith(275000);
    expect(txUserSetMock).toHaveBeenCalledWith({ level: 3 });
    await expect(res.json()).resolves.toEqual({
      success: true,
      level: 3,
      totalTokens: 275000,
    });
  });

  it("awards eligible token badges for a valid payload", async () => {
    const { POST } = await import("./route");
    const res = await POST(createRequest());

    expect(res.status).toBe(200);
    expect(findBadgesMock).toHaveBeenCalledTimes(1);
    // Only the eligible 150k badge is checked; 200k threshold is not reached
    expect(findUserBadgeMock).toHaveBeenCalledTimes(1);
    expect(txBadgeInsertValuesMock).toHaveBeenCalledTimes(1);
    expect(txBadgeInsertValuesMock).toHaveBeenCalledWith({
      userId: "u1",
      badgeId: "badge-150k",
    });
  });

  it("does not re-award an existing token badge", async () => {
    findUserBadgeMock.mockResolvedValue({
      userId: "u1",
      badgeId: "badge-150k",
    });
    const { POST } = await import("./route");
    const res = await POST(createRequest());

    expect(res.status).toBe(200);
    expect(txBadgeInsertValuesMock).not.toHaveBeenCalled();
  });
});
