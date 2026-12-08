import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { videoJobs } from "../../src/server/db/schema";

/**
 * 迁移 0045：video_jobs 增加本地合成状态与成片参数。
 *
 * 只验证结构与默认值；真实库应用在交付说明里单独记录。
 */

describe("视频合成迁移 0045", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  function columns(table: string): string[] {
    return (
      handle.sqlite.prepare(`pragma table_info('${table}')`).all() as { name: string }[]
    ).map((row) => row.name);
  }

  it("video_jobs 增加合成字段，旧行默认未合成", () => {
    const cols = columns("video_jobs");
    expect(cols).toEqual(
      expect.arrayContaining([
        "render_status",
        "render_started_at",
        "render_finished_at",
        "render_duration_sec",
        "render_width",
        "render_height",
        "render_note",
        "render_error",
        "render_report_json",
      ]),
    );

    const at = "2026-12-09T00:00:00.000Z";
    handle.db
      .insert(videoJobs)
      .values({
        id: "job-render-1",
        ownerSub: "owner",
        sourceKind: "pack",
        sourceId: "pack-1",
        platform: "douyin",
        title: "视频",
        status: "reviewed",
        scriptJson: "{}",
        storyboardJson: "{}",
        qaJson: "{}",
        createdAt: at,
        updatedAt: at,
      })
      .run();

    const row = handle.sqlite
      .prepare(
        "select render_status, render_report_json, render_duration_sec from video_jobs where id = ?",
      )
      .get("job-render-1");
    expect(row).toEqual({
      render_status: "none",
      render_report_json: "{}",
      render_duration_sec: null,
    });
  });

  it("可以写入 ready / failed 与成片参数", () => {
    const at = "2026-12-09T00:00:00.000Z";
    handle.db
      .insert(videoJobs)
      .values({
        id: "job-render-2",
        ownerSub: "owner",
        sourceKind: "pack",
        sourceId: "pack-1",
        platform: "douyin",
        title: "视频",
        status: "reviewed",
        scriptJson: "{}",
        storyboardJson: "{}",
        qaJson: "{}",
        renderStatus: "ready",
        renderFinishedAt: at,
        renderDurationSec: 12.5,
        renderWidth: 1080,
        renderHeight: 1920,
        renderReportJson: '{"version":1}',
        createdAt: at,
        updatedAt: at,
      })
      .run();

    const row = handle.sqlite
      .prepare(
        "select render_status, render_duration_sec, render_width, render_height from video_jobs where id = ?",
      )
      .get("job-render-2");
    expect(row).toEqual({
      render_status: "ready",
      render_duration_sec: 12.5,
      render_width: 1080,
      render_height: 1920,
    });
  });
});
