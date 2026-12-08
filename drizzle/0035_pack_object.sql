-- 生成知识包自动进外库草稿
--
-- 生成完成后自动建一条外库作品草稿（type=work / library=external /
-- status=draft），把它的 id 记在生成物上，便于追溯与页面跳转。
-- 人工「存进知识库」仍走 pack_asset_links，两者互不替代。

ALTER TABLE `generated_packs` ADD COLUMN `object_id` TEXT REFERENCES objects(id);
