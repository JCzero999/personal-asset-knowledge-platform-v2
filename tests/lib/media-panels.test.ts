import { describe, expect, it } from "vitest";

import { MEDIA_GROUPS } from "@/lib/media-groups";
import {
  MEDIA_PANEL_IDS,
  MEDIA_PANEL_META,
  isMediaPanelId,
  mediaPanelIdForSatellite,
} from "@/lib/media-panels";
import { OPERATIONS_GALAXY, nodeById } from "@/lib/operations-galaxy";
import { isOperationPanelId, operationPanelNode } from "@/lib/operation-panels";

describe("自媒体运营面板注册表", () => {
  it("面板 id 与 media-groups 的锚点一一对应", () => {
    const anchors = MEDIA_GROUPS.flatMap((group) => [...group.anchors]);
    expect([...MEDIA_PANEL_IDS]).toEqual(anchors);
    for (const id of MEDIA_PANEL_IDS) {
      expect(MEDIA_PANEL_META[id].href).toBe(`/admin/media#${id}`);
      expect(isMediaPanelId(id)).toBe(true);
      expect(mediaPanelIdForSatellite(id)).toBe(id);
    }
  });

  it("自媒体运营的每颗卫星都带面板 id，深链仍是原锚点", () => {
    const media = nodeById("media");
    expect(media).not.toBeNull();
    for (const planet of media!.planets) {
      for (const satellite of planet.satellites) {
        expect(satellite.panel).toBe(satellite.id);
        expect(mediaPanelIdForSatellite(satellite.id)).toBe(satellite.id);
        expect(satellite.href).toBe(`/admin/media#${satellite.id}`);
      }
    }
  });

  it("非自媒体节点不挂自媒体面板，改挂自己的运营面板", () => {
    for (const node of OPERATIONS_GALAXY) {
      if (node.id === "media") continue;
      for (const planet of node.planets) {
        for (const satellite of planet.satellites) {
          const panel = satellite.panel;
          expect(isMediaPanelId(panel)).toBe(false);
          expect(isOperationPanelId(panel)).toBe(true);
          if (isOperationPanelId(panel)) {
            expect(operationPanelNode(panel)).toBe(node.id);
          }
        }
      }
    }
  });

  it("不认识的 id 返回 null，不硬猜面板", () => {
    expect(mediaPanelIdForSatellite("media-made-up")).toBeNull();
    expect(isMediaPanelId("media-made-up")).toBe(false);
  });
});
