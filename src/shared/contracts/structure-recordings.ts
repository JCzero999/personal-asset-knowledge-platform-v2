/**
 * 跨模块缝：本地录屏素材（ADR-104）。
 *
 * 视频合成需要把结构库里导入的本地录屏当作可选画面素材；只从这里取
 * 只读文件信息，不直接进 structure 的 logic 目录、也不读写 structure 的表。
 */
export {
  getRecordingMaterialsByIds,
  type RecordingMaterial,
} from "@/modules/structure/logic/recordings";
