import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { candidatesFromDouyin, candidatesFromX } from "../../src/modules/demand/logic/channels";
import { collectDemandTopics } from "../../src/modules/demand/logic/collect";
import {
  createManualDemandTopic,
  reviewDemandTopic,
} from "../../src/modules/demand/logic/demand-service";
import { readDemandCollectLastRun } from "../../src/modules/demand/logic/demand-state";
import { sanitizePublicUrl, stripIdentityText } from "../../src/modules/demand/logic/identity";
import { runDemandCollectTick } from "../../src/modules/demand/logic/tick";

const actor = { sub: "owner-1", userId: "u1", permissions: ["settings:write"] };

describe("需求主题", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterAll(() => {
    handle.close();
  });

  it("表里没有评论者身份列", () => {
    const cols = handle.sqlite.prepare("select name from pragma_table_info('demand_topics')").all() as {
      name: string;
    }[];
    const names = cols.map((col) => col.name);
    for (const banned of ["author", "author_id", "username", "avatar", "uid", "raw_payload", "commenter"]) {
      expect(names).not.toContain(banned);
    }
  });

  it("手写题目进入待审核，且不写入资产表", () => {
    const before = handle.sqlite.prepare("select count(*) as n from objects").get() as { n: number };
    const view = createManualDemandTopic(handle.db, actor, {
      topicText: "新手怎么整理笔记",
      author: "SECRETNICK",
    });
    const after = handle.sqlite.prepare("select count(*) as n from objects").get() as { n: number };

    expect(view.status).toBe("pending");
    expect(view.channel).toBe("manual");
    expect(after.n).toBe(before.n);
    const stored = JSON.stringify(handle.sqlite.prepare("select * from demand_topics").all());
    expect(stored).not.toContain("SECRETNICK");
  });

  it("待审核可以通过，通过之后不能再改", () => {
    const created = createManualDemandTopic(handle.db, actor, { topicText: "第二题怎么做封面" });
    expect(reviewDemandTopic(handle.db, actor, created.id, { status: "approved" }).status).toBe("approved");
    expect(() => reviewDemandTopic(handle.db, actor, created.id, { status: "rejected" })).toThrow(/已经审过/);
  });

  it("待审核可以拒绝", () => {
    const created = createManualDemandTopic(handle.db, actor, { topicText: "第三条先拒绝" });
    expect(reviewDemandTopic(handle.db, actor, created.id, { status: "rejected" }).status).toBe("rejected");
  });

  it("去掉账号，并且不收下渠道响应里的作者字段", () => {
    expect(stripIdentityText("想学 @alice 的剪辑 https://x.com/alice/status/123")).not.toContain("alice");

    const douyin = candidatesFromDouyin({
      data: {
        error_code: 0,
        list: [{ sentence: "怎么做知识库", hot_level: 999001, author: { nickname: "SECRETNICK", uid: "SECRETUID" } }],
      },
    });
    expect(douyin[0]?.topicText).toBe("怎么做知识库");
    expect(JSON.stringify(douyin)).not.toContain("SECRET");
    expect(JSON.stringify(douyin)).not.toContain("999001");

    const posts = candidatesFromX({
      data: [{ id: "1234567890123456789", text: "封面教程 @bob", author_id: "999888" }],
      includes: { users: [{ username: "alice_handle", profile_image_url: "https://cdn.example/avatar.png" }] },
    });
    expect(posts[0]?.sourceUrl).toBe("https://x.com/i/web/status/1234567890123456789");
    const packed = JSON.stringify(posts);
    expect(packed).not.toContain("alice_handle");
    expect(packed).not.toContain("999888");
    expect(packed).not.toContain("@bob");
    expect(packed).not.toContain("avatar.png");
  });

  it("X 的状态链接去掉用户名，带 /user/ 的链接拒绝", () => {
    expect(sanitizePublicUrl("https://x.com/someone/status/1234567890")).toEqual({
      ok: true,
      url: "https://x.com/i/web/status/1234567890",
    });
    expect(sanitizePublicUrl("https://example.com/user/abc").ok).toBe(false);
  });

  it("没配密钥时跳过，并且不发起请求", async () => {
    let called = false;
    const report = await collectDemandTopics(handle.db, actor, {
      trigger: "manual",
      env: {
        NODE_ENV: "test" as const,
        DOUYIN_CLIENT_KEY: "",
        DOUYIN_CLIENT_SECRET: "",
        X_BEARER_TOKEN: "",
        X_DEMAND_QUERY: "",
      },
      fetchImpl: (async () => {
        called = true;
        throw new Error("不应该请求");
      }) as typeof fetch,
    });

    expect(called).toBe(false);
    expect(report.inserted).toBe(0);
    expect(report.channels.map((item) => item.status)).toEqual(["skipped", "skipped"]);
  });

  it("没到点不收集", async () => {
    const result = await runDemandCollectTick(handle.db, {
      now: new Date(2026, 11, 4, 3, 0, 0),
      hour: 4,
      env: { NODE_ENV: "test" },
      fetchImpl: (async () => {
        throw new Error("不应该请求");
      }) as typeof fetch,
    });
    expect(result).toBeNull();
  });

  it("到点但没有密钥时记下跳过，同一天不重复跑", async () => {
    const now = new Date(2026, 11, 5, 4, 15, 0);
    const env = {
      NODE_ENV: "test" as const,
      DOUYIN_CLIENT_KEY: "",
      DOUYIN_CLIENT_SECRET: "",
      X_BEARER_TOKEN: "",
      X_DEMAND_QUERY: "",
    };
    const result = await runDemandCollectTick(handle.db, {
      now,
      hour: 4,
      env,
      fetchImpl: (async () => {
        throw new Error("不应该请求");
      }) as typeof fetch,
    });

    expect(result?.channels.map((item) => item.status)).toEqual(["skipped", "skipped"]);
    expect(readDemandCollectLastRun(handle.db)).toBe("2026-12-05");

    const again = await runDemandCollectTick(handle.db, {
      now,
      hour: 4,
      env,
      fetchImpl: (async () => {
        throw new Error("不应该请求");
      }) as typeof fetch,
    });
    expect(again).toBeNull();
  });

  it("同一官方热点只入库一次，令牌和作者不落库", async () => {
    const env = {
      NODE_ENV: "test" as const,
      DOUYIN_CLIENT_KEY: "key-123456",
      DOUYIN_CLIENT_SECRET: "secret-123456",
      X_BEARER_TOKEN: "",
      X_DEMAND_QUERY: "",
    };
    const fetchImpl = (async (url: string) => {
      if (String(url).includes("client_token")) {
        return new Response(JSON.stringify({ data: { access_token: "tok-123456789", error_code: 0 } }));
      }
      return new Response(JSON.stringify({
        data: { error_code: 0, list: [{ sentence: "同一热点词", author: { nickname: "SECRETNICK" } }] },
      }));
    }) as typeof fetch;

    const first = await collectDemandTopics(handle.db, actor, { trigger: "manual", env, fetchImpl });
    const second = await collectDemandTopics(handle.db, actor, { trigger: "manual", env, fetchImpl });

    expect(first.channels[0]?.inserted).toBe(1);
    expect(second.channels[0]?.duplicates).toBe(1);
    const stored = JSON.stringify(handle.sqlite.prepare("select * from demand_topics").all());
    expect(stored).not.toContain("SECRETNICK");
    expect(stored).not.toContain("tok-123456789");
    expect(stored).not.toContain("secret-123456");
  });
});
