import { redirect } from "next/navigation";

/** `/flows` 本身不是页面，直接进主流程。 */
export default function FlowsIndexPage() {
  redirect("/flows/main");
}
