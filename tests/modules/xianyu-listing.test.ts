import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createManualDemandTopic, reviewDemandTopic } from "../../src/modules/demand/logic/demand-service";
import { generateKnowledgePack } from "../../src/modules/studio/logic/generation";
import {
  listListingsForPack,
  resolveDeliveryPack,
  startXianyuListing,
} from "../../src/modules/studio/logic/listing-service";
import {
  buildXianyuProductBody,
  readXianyuConfig,
  sanitizeXianyuTitle,
  xianyuSign,
} from "../../src/modules/studio/logic/xianyu-butler";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const actor = {
  sub: "owner-1",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const modelOutput = JSON.stringify({
  title: "把零散笔记整理成可复用资料",
  summary: "先按问题归档，再给每条笔记补一句能被搜索到的结论。",
  audience: "适合笔记很多但找不回来的人。",
  keyPoints: ["先按问题归档", "每条笔记补一句结论"],
  steps: ["列出笔记", "按问题重命名"],
  checklist: ["能搜到", "不重复"],
  cautions: [],
  evidenceIds: [],
});

const fullEnv = {
  XIANYU_BUTLER_APP_ID: "app-id",
  XIANYU_BUTLER_APP_SECRET: "app-secret",
  XIANYU_BUTLER_MCH_ID: "mch-id",
  XIANYU_BUTLER_MCH_SECRET: "mch-secret",
  XIANYU_BUTLER_USER_NAME: "shop-name",
  XIANYU_BUTLER_CHANNEL_CAT_ID: "cat-hash",
  XIANYU_BUTLER_IMAGE_URLS: "https://example.com/cover.jpg",
  XIANYU_BUTLER_PROVINCE: "110000",
  XIANYU_BUTLER_CITY: "110100",
  XIANYU_BUTLER_DISTRICT: "110101",
};

describe("闲鱼上架", () => {
  let handle: DatabaseHandle;
  let packId: string;

  beforeAll(async () => {
    handle = openDatabase({ file: ":memory:" });
    const topic = createManualDemandTopic(handle.db, actor, { topicText: "笔记怎么整理" });
    reviewDemandTopic(handle.db, actor, topic.id, { status: "approved" });
    const pack = await generateKnowledgePack(handle.db, actor, topic.id, {
      chat: async () => modelOutput,
      model: "test-model",
    });
    packId = pack.id;
  });

  afterAll(() => {
    handle.close();
  });

  it("签名是确定性的 32 位十六进制", () => {
    const input = {
      appId: "a",
      appSecret: "b",
      body: "{}",
      timestamp: "1700000000",
      mchId: "c",
      mchSecret: "d",
    };
    const first = xianyuSign(input);
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(xianyuSign(input)).toBe(first);
    expect(xianyuSign({ ...input, body: '{"x":1}' })).not.toBe(first);
  });

  it("标题去掉 emoji 并截到 60 字", () => {
    const title = sanitizeXianyuTitle(`${"知".repeat(70)}🔥`);
    expect(title).toHaveLength(60);
    expect(title).not.toContain("🔥");
  });

  it("商品描述不再写下载链接，摘要里的链接与微信会被过滤", () => {
    const config = readXianyuConfig(fullEnv).config;
    const body = buildXianyuProductBody(config, {
      packId: "pack-1",
      title: "整理笔记的方法",
      summary: "先按问题归档。看 https://example.com/x，微信：abc12345",
      generatedMarker: "generated-content",
      priceFen: 800,
    });
    const shop = (body.publish_shop as { title: string; content: string }[])[0];
    expect(shop.content).toContain("交付文件");
    expect(shop.content).not.toContain("下载链接");
    expect(shop.content).not.toContain("example.com");
    expect(shop.content).not.toContain("微信");
  });

  it("配置不全时列出缺项，不发请求", async () => {
    const read = readXianyuConfig({});
    expect(read.missing).toContain("XIANYU_BUTLER_APP_ID");
    expect(read.missing).toContain("XIANYU_BUTLER_IMAGE_URLS");

    let called = false;
    const listing = await startXianyuListing(handle.db, actor, packId, 800, {
      env: {},
      fetchImpl: (async () => {
        called = true;
        throw new Error("不应该请求");
      }) as typeof fetch,
    });

    expect(called).toBe(false);
    expect(listing.state).toBe("skipped");
    expect(listing.lastError).toContain("XIANYU_BUTLER_APP_ID");
    expect(listing.deliveryUrl).toContain("/api/commerce/delivery/");
  });

  it("配置完整时先创建再上架，记下商品编号", async () => {
    const calls: { url: string; body: unknown }[] = [];
    const listing = await startXianyuListing(handle.db, actor, packId, 800, {
      env: fullEnv,
      fetchImpl: (async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init.body)) });
        if (String(url).includes("/product/create")) {
          return Response.json({ code: 0, msg: "ok", data: { product_id: "product-1" } });
        }
        return Response.json({ code: 0, msg: "ok", data: {} });
      }) as unknown as typeof fetch,
    });

    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toContain("https://open.goofish.pro/api/open/product/create?appid=app-id");
    expect(calls[1]!.url).toContain("/api/open/product/publish");
    expect(calls[0]!.body).toMatchObject({
      price: 800,
      outer_id: packId,
      publish_shop: [{ user_name: "shop-name", title: "把零散笔记整理成可复用资料" }],
    });
    expect(calls[1]!.body).toMatchObject({ product_id: "product-1", user_name: "shop-name" });
    expect(listing.state).toBe("listed");
    expect(listing.externalProductId).toBe("product-1");
  });

  it("已上架的商品能通过交付 token 取到正文；未上架时取不到", async () => {
    const listings = listListingsForPack(handle.db, actor.sub, packId);
    const listed = listings.find((item) => item.state === "listed");
    expect(listed).toBeTruthy();

    const delivery = resolveDeliveryPack(handle.db, listed!.deliveryToken);
    expect(delivery).not.toBeNull();
    expect(delivery!.bodyMarkdown).toContain("generated-content");

    const skipped = listings.find((item) => item.state === "skipped");
    expect(skipped).toBeTruthy();
    expect(resolveDeliveryPack(handle.db, skipped!.deliveryToken)).toBeNull();
  });

  it("官方接口报错时记 failed，不抛到进程外", async () => {
    const topic = createManualDemandTopic(handle.db, actor, { topicText: "第二个要卖的题目" });
    reviewDemandTopic(handle.db, actor, topic.id, { status: "approved" });
    const pack = await generateKnowledgePack(handle.db, actor, topic.id, {
      chat: async () => modelOutput,
      model: "test-model",
    });

    const listing = await startXianyuListing(handle.db, actor, pack.id, 800, {
      env: fullEnv,
      fetchImpl: (async () => Response.json({ code: 401, msg: "签名错误" })) as unknown as typeof fetch,
    });

    expect(listing.state).toBe("failed");
    expect(listing.lastError).toContain("签名错误");
  });
});
