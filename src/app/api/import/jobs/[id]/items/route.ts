import { ValidationError } from "@/domain/errors";
import { getDb } from "@/server/db/client";
import { created, fromError } from "@/server/http/respond";
import { uploadImportItem } from "@/server/services/import-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 逐份上传一个文件（multipart，字段 `file`）。
 *
 * 逐份而不是一次 100 个：`formData()` 会把整包读进内存，100 × 20MB 不可接受；
 * 逐份上传还能给出真实的单文件进度与重复判定。
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "object:write");
  if (denied) return denied;

  try {
    const { id } = await params;

    const formData = await request.formData().catch(() => {
      throw new ValidationError("请求必须是 multipart/form-data");
    });

    const result = await uploadImportItem(getDb(), toActor(session!), id, formData);
    return created(result);
  } catch (error) {
    return fromError(error);
  }
}
