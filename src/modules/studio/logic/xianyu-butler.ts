import { createHash } from "node:crypto";

import { sanitizeOutboundText } from "@/lib/outbound-sanitizer";

/**
 * 闲管家开放平台的官方接口客户端（ADR-056）。
 *
 * 事实来源（2026-12 检索到的公开文档）：
 * - 基础地址 `https://open.goofish.pro`；
 * - 创建商品 `POST /api/open/product/create`；
 * - 上架商品 `POST /api/open/product/publish`；
 * - 查询参数 `appid`、`timestamp`、`sign`；
 * - `body_md5 = md5(JSON body)`，
 *   `sign = md5(app_id,app_secret,body_md5,timestamp,mch_id,mch_secret)`；
 * - 成功码是 `code = 0`。
 *
 * 边界：
 * - 没有完整配置时不发请求，由调用方记 `skipped`；
 * - 不抓网页、不用个人 Cookie、不逆向接口；
 * - 官方没有无物流的自动发货接口。知识包的发货链接由本系统提供，
 *   由管家侧的自动发货消息发送，不在代码里调用不存在的发货接口。
 */

export const XIANYU_BUTLER_BASE_URL = "https://open.goofish.pro";
export const XIANYU_CREATE_PRODUCT_PATH = "/api/open/product/create";
export const XIANYU_PUBLISH_PRODUCT_PATH = "/api/open/product/publish";

const REQUEST_TIMEOUT_MS = 15_000;

export interface XianyuEnvSource {
  XIANYU_BUTLER_BASE_URL?: string;
  XIANYU_BUTLER_APP_ID?: string;
  XIANYU_BUTLER_APP_SECRET?: string;
  XIANYU_BUTLER_MCH_ID?: string;
  XIANYU_BUTLER_MCH_SECRET?: string;
  XIANYU_BUTLER_USER_NAME?: string;
  XIANYU_BUTLER_CHANNEL_CAT_ID?: string;
  XIANYU_BUTLER_IMAGE_URLS?: string;
  XIANYU_BUTLER_PROVINCE?: string;
  XIANYU_BUTLER_CITY?: string;
  XIANYU_BUTLER_DISTRICT?: string;
  XIANYU_BUTLER_STOCK?: string;
  XIANYU_BUTLER_ITEM_BIZ_TYPE?: string;
  XIANYU_BUTLER_SP_BIZ_TYPE?: string;
}

export interface XianyuConfig {
  baseUrl: string;
  appId: string;
  appSecret: string;
  mchId: string;
  mchSecret: string;
  userName: string;
  channelCatId: string;
  images: string[];
  province: number;
  city: number;
  district: number;
  stock: number;
  itemBizType: number;
  spBizType: number;
}

export interface XianyuConfigRead {
  config: XianyuConfig;
  missing: string[];
}

function text(value: string | undefined): string {
  return (value ?? "").trim();
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number((value ?? "").trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function readImages(raw: string | undefined): string[] {
  return text(raw)
    .split(",")
    .map((item) => item.trim())
    .filter((item) => /^https?:\/\//i.test(item))
    .slice(0, 6);
}

export function readXianyuConfig(
  env: XianyuEnvSource = process.env as XianyuEnvSource,
): XianyuConfigRead {
  const config: XianyuConfig = {
    baseUrl: text(env.XIANYU_BUTLER_BASE_URL) || XIANYU_BUTLER_BASE_URL,
    appId: text(env.XIANYU_BUTLER_APP_ID),
    appSecret: text(env.XIANYU_BUTLER_APP_SECRET),
    mchId: text(env.XIANYU_BUTLER_MCH_ID),
    mchSecret: text(env.XIANYU_BUTLER_MCH_SECRET),
    userName: text(env.XIANYU_BUTLER_USER_NAME),
    channelCatId: text(env.XIANYU_BUTLER_CHANNEL_CAT_ID),
    images: readImages(env.XIANYU_BUTLER_IMAGE_URLS),
    province: positiveInt(env.XIANYU_BUTLER_PROVINCE, 0),
    city: positiveInt(env.XIANYU_BUTLER_CITY, 0),
    district: positiveInt(env.XIANYU_BUTLER_DISTRICT, 0),
    stock: positiveInt(env.XIANYU_BUTLER_STOCK, 100),
    itemBizType: positiveInt(env.XIANYU_BUTLER_ITEM_BIZ_TYPE, 2),
    spBizType: positiveInt(env.XIANYU_BUTLER_SP_BIZ_TYPE, 1),
  };

  const missing: string[] = [];
  if (!config.appId) missing.push("XIANYU_BUTLER_APP_ID");
  if (!config.appSecret) missing.push("XIANYU_BUTLER_APP_SECRET");
  if (!config.mchId) missing.push("XIANYU_BUTLER_MCH_ID");
  if (!config.mchSecret) missing.push("XIANYU_BUTLER_MCH_SECRET");
  if (!config.userName) missing.push("XIANYU_BUTLER_USER_NAME");
  if (!config.channelCatId) missing.push("XIANYU_BUTLER_CHANNEL_CAT_ID");
  if (config.images.length === 0) missing.push("XIANYU_BUTLER_IMAGE_URLS");
  if (!config.province || !config.city || !config.district) missing.push("XIANYU_BUTLER_PROVINCE / CITY / DISTRICT");

  return { config, missing };
}

function md5(value: string): string {
  return createHash("md5").update(value, "utf8").digest("hex");
}

/** 官方文档的签名：六个字段用逗号拼起来再取 MD5。 */
export function xianyuSign(input: {
  appId: string;
  appSecret: string;
  body: string;
  timestamp: string;
  mchId: string;
  mchSecret: string;
}): string {
  const bodyMd5 = md5(input.body);
  return md5(
    `${input.appId},${input.appSecret},${bodyMd5},${input.timestamp},${input.mchId},${input.mchSecret}`,
  );
}

/** 闲鱼标题不接受 emoji；这里去掉，长度按官方 60 字上限截断。 */
export function sanitizeXianyuTitle(raw: string): string {
  const cleaned = raw
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, 60).trim();
}

export interface XianyuProductInput {
  packId: string;
  title: string;
  summary: string;
  generatedMarker: string;
  priceFen: number;
}

export interface XianyuProductResult {
  productId: string;
}

type FetchLike = typeof fetch;

interface OfficialResponse {
  code?: unknown;
  msg?: unknown;
  message?: unknown;
  data?: unknown;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function responseMessage(body: OfficialResponse | null): string {
  const raw = body?.msg ?? body?.message;
  return typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 160) : "官方接口返回失败";
}

function responseCode(body: OfficialResponse | null): number | null {
  const code = body?.code;
  if (typeof code === "number") return code;
  if (typeof code === "string" && /^\d+$/.test(code)) return Number(code);
  return null;
}

function productIdFrom(data: unknown): string | null {
  const record = asRecord(data);
  if (!record) return null;
  for (const key of ["product_id", "productId", "id"]) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

async function postOfficial(
  config: XianyuConfig,
  path: string,
  body: Record<string, unknown>,
  fetchImpl: FetchLike,
): Promise<{ ok: true; body: OfficialResponse } | { ok: false; reason: string }> {
  const bodyText = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const sign = xianyuSign({
    appId: config.appId,
    appSecret: config.appSecret,
    body: bodyText,
    timestamp,
    mchId: config.mchId,
    mchSecret: config.mchSecret,
  });
  const url = `${config.baseUrl.replace(/\/+$/, "")}${path}?appid=${encodeURIComponent(config.appId)}&timestamp=${timestamp}&sign=${sign}`;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: bodyText,
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, reason: "连不上闲管家官方接口" };
  }

  const json = (await response.json().catch(() => null)) as OfficialResponse | null;
  if (!response.ok) {
    return { ok: false, reason: responseMessage(json) || `官方接口返回 HTTP ${response.status}` };
  }
  const code = responseCode(json);
  if (code !== 0) {
    return { ok: false, reason: responseMessage(json) };
  }
  return { ok: true, body: json ?? {} };
}

export function buildXianyuProductBody(
  config: XianyuConfig,
  input: XianyuProductInput,
): Record<string, unknown> {
  const title =
    sanitizeXianyuTitle(sanitizeOutboundText(input.title).text) || "生成知识包";
  // 商品描述也走统一出站过滤：模型生成的摘要若带链接 / 联系方式会被移除。
  // 固定句不再写「下载链接」，避免平台把商品描述判成站外引流（ADR-126）。
  const content = sanitizeOutboundText(
    [
      input.summary,
      "",
      `本商品为系统生成内容（标记：${input.generatedMarker}），不是使用者实践过的原始知识。`,
      "付款后按闲管家的自动发货设置发送交付文件。",
    ].join("\n"),
  ).text;

  return {
    item_biz_type: config.itemBizType,
    sp_biz_type: config.spBizType,
    channel_cat_id: config.channelCatId,
    price: input.priceFen,
    express_fee: 0,
    stock: config.stock,
    outer_id: input.packId,
    publish_shop: [
      {
        user_name: config.userName,
        title,
        content,
        images: config.images,
        province: config.province,
        city: config.city,
        district: config.district,
      },
    ],
  };
}

/** 创建商品并立即上架。任一步失败都返回可行动原因，不抛到进程外。 */
export async function createAndPublishXianyuProduct(
  config: XianyuConfig,
  input: XianyuProductInput,
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true; productId: string } | { ok: false; productId: string | null; reason: string }> {
  const created = await postOfficial(
    config,
    XIANYU_CREATE_PRODUCT_PATH,
    buildXianyuProductBody(config, input),
    fetchImpl,
  );
  if (!created.ok) return { ok: false, productId: null, reason: created.reason };

  const productId = productIdFrom(created.body.data);
  if (!productId) {
    return { ok: false, productId: null, reason: "官方接口没有返回商品 id" };
  }

  const published = await postOfficial(
    config,
    XIANYU_PUBLISH_PRODUCT_PATH,
    { product_id: productId, user_name: config.userName },
    fetchImpl,
  );
  if (!published.ok) return { ok: false, productId, reason: published.reason };

  return { ok: true, productId };
}
