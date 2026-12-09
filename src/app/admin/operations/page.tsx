import { AdminForbidden } from "@/components/admin-shell";
import { OperationsEntry } from "@/components/operations-entry";
import { NavRail } from "@/components/nav-rail";
import { hasPermission } from "@/server/authz";
import { resolveAuthMode } from "@/server/roles";
import { requireSession } from "@/server/session";

export const dynamic = "force-dynamic";

/**
 * 运营河系首页（ADR-111）。
 *
 * 「运营」图标现在落在这里：全宽、只有图标栏，没有第二列运营目录。
 * 右上角「列表」切回六个运营页（带第二列目录与页内目录）；偏好与
 * 最近访问的列表页都记在 localStorage，移动端首次进入仍回列表。
 */
export default async function OperationsPage() {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return (
      <AdminForbidden
        session={session}
        area="运营"
        permission="system:read"
        active="/admin/operations"
      />
    );
  }

  const canWrite = hasPermission(session, "settings:write");
  const signOutHref = resolveAuthMode() === "logto" ? "/api/logto/sign-out" : null;

  return (
    <div className="app-frame operations-frame" data-surface="cosmic">
      <NavRail session={session} active="operations" signOutHref={signOutHref} />
      <main className="record-detail operations-detail">
        <OperationsEntry canWrite={canWrite} />
      </main>
    </div>
  );
}
