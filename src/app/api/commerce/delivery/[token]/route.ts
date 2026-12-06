import { getDb } from "@/server/db/client";
import { contentDisposition } from "@/server/http/content-disposition";
import { fail } from "@/server/http/respond";
import { generatedPackFileName } from "@/lib/generated-pack";
import { resolveDeliveryPack } from "@/modules/studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 公开的交付链接。凭据是随机 token，不需要登录。
 * 只放行已上架或已下架的商品；正文自带「生成内容」标记。
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const pack = resolveDeliveryPack(getDb(), token);
  if (!pack) return fail("NOT_FOUND", "链接无效或商品尚未上架");

  return new Response(pack.bodyMarkdown, {
    status: 200,
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "content-disposition": contentDisposition(generatedPackFileName(pack.packTitle, new Date())),
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
