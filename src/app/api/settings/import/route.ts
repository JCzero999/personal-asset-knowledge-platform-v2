import { ValidationError } from "@/domain/errors";
import { getDb } from "@/server/db/client";
import { requirePermission, toActor } from "@/server/authz";
import { fromError, ok } from "@/server/http/respond";
import { readImportBudget, updateImportBudget } from "@/server/services/import-budget-service";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 导入提炼预算（ADR-040）：每批上限、每日上限与当天已用。
 *
 * GET 用 `source` 标注是保存值还是默认值；PUT 只写传了的字段，
 * 越界一律 400 并指名 `field`，不静默纠正。
 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "settings:read", "只有管理员可以查看导入预算");
  if (denied) return denied;

  try {
    return ok(readImportBudget(getDb()));
  } catch (error) {
    return fromError(error);
  }
}

export async function PUT(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write", "只有管理员可以修改导入预算");
  if (denied) return denied;

  try {
    const body = await request.json().catch(() => {
      throw new ValidationError("请求体不是合法 JSON");
    });

    return ok(updateImportBudget(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
