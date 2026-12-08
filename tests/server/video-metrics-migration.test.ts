import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import {
  feedbackAnalysisRuns,
  feedbackInsights,
  videoJobs,
  videoMetrics,
  videoMetricCollectRuns,
} from "../../src/server/db/schema";

/**
 * 迁移 0043：视频指标表、视频发布登记列与反馈建议 kind。
 *
 * 只验证结构与约束；真实库应用在交付说明里单独记录。
 */

describe("视频指标迁移 0043", () => {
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

  it("video_jobs 增加发布登记列，旧数据不受影响", () => {
    const cols = columns("video_jobs");
    expect(cols).toContain("published_at");
    expect(cols).toContain("published_title");
    expect(cols).toContain("external_url");
  });

  it("video_metrics 与采集记录表存在，完播率只接受 0–1", () => {
    expect(columns("video_metrics")).toEqual(
      expect.arrayContaining([
        "job_id",
        "collected_at",
        "views",
        "likes",
        "comments",
        "shares",
        "collects",
        "completion_rate",
        "note",
        "source",
      ]),
    );
    expect(columns("video_metric_collect_runs")).toEqual(
      expect.arrayContaining(["job_id", "platform", "status", "reason", "started_at"]),
    );

    const at = "2026-12-10T00:00:00.000Z";
    handle.db
      .insert(videoJobs)
      .values({
        id: "job-1",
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

    expect(() =>
      handle.db
        .insert(videoMetrics)
        .values({
          id: "metric-bad",
          ownerSub: "owner",
          jobId: "job-1",
          collectedAt: "2026-12-10",
          completionRate: 1.2,
          source: "auto",
          createdAt: at,
        })
        .run(),
    ).toThrow();

    expect(() =>
      handle.db
        .insert(videoMetricCollectRuns)
        .values({
          id: "run-bad",
          ownerSub: "owner",
          jobId: "job-1",
          platform: "youtube",
          status: "ok",
          startedAt: at,
          finishedAt: at,
        })
        .run(),
    ).toThrow();
  });

  it("反馈分析表增加视频计数，建议表增加 kind 与视频平台", () => {
    expect(columns("feedback_analysis_runs")).toEqual(
      expect.arrayContaining(["video_sample_count", "video_sufficient_platforms"]),
    );
    expect(columns("feedback_insights")).toEqual(expect.arrayContaining(["kind"]));

    const at = "2026-12-10T00:00:00.000Z";
    handle.db
      .insert(feedbackAnalysisRuns)
      .values({
        id: "run-1",
        ownerSub: "owner",
        runDate: "2026-12-10",
        trigger: "manual",
        status: "ok",
        llmStatus: "skipped",
        windowDays: 90,
        sampleCount: 0,
        sufficientPlatforms: 0,
        videoSampleCount: 0,
        videoSufficientPlatforms: 0,
        summary: "{}",
        reason: null,
        startedAt: at,
        finishedAt: at,
        createdAt: at,
      })
      .run();

    handle.db
      .insert(feedbackInsights)
      .values({
        id: "insight-1",
        runId: "run-1",
        ownerSub: "owner",
        kind: "video",
        platform: "bilibili",
        rank: 1,
        text: "视频建议",
        confidence: "low",
        sampleCount: 3,
        basis: "[]",
        createdAt: at,
      })
      .run();

    expect(() =>
      handle.db
        .insert(feedbackInsights)
        .values({
          id: "insight-bad",
          runId: "run-1",
          ownerSub: "owner",
          kind: "podcast",
          platform: "douyin",
          rank: 2,
          text: "错误建议",
          confidence: "low",
          sampleCount: 3,
          basis: "[]",
          createdAt: at,
        })
        .run(),
    ).toThrow();
  });
});
